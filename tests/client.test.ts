import { describe, expect, it } from "vitest";
import {
  createSmtpsClient,
  encodeBase64Utf8,
  sendSmtpsEmail,
  SmtpsError,
  type SmtpsSocket,
  type SocketConnector,
} from "../src/index.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * In-memory mock SMTPS server simulating RFC 5321 dialogue over WHATWG streams
 * (matching Cloudflare Workers `cloudflare:sockets`).
 */
function createMockSmtpsConnector(options: {
  greeting?: string;
  onCommand?: (command: string, index: number) => string | null | undefined;
  hangAfterGreeting?: boolean;
}) {
  const sentChunks: string[] = [];
  let closed = false;
  let connectedAddress: { hostname: string; port: number } | null = null;
  let commandIndex = 0;
  let inDataMode = false;
  let dataBuffer = "";

  const connector: SocketConnector = (address) => {
    connectedAddress = address;
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;

    const pushReply = (reply: string) => {
      controllerRef?.enqueue(encoder.encode(reply));
    };

    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller;
        pushReply(options.greeting ?? "220 smtp.mock.test ESMTP ready\r\n");
      },
    });

    const writable = new WritableStream<Uint8Array>({
      write(chunk) {
        const text = decoder.decode(chunk);
        sentChunks.push(text);

        if (options.hangAfterGreeting === true) {
          return;
        }

        if (inDataMode) {
          dataBuffer += text;
          if (dataBuffer.endsWith("\r\n.\r\n")) {
            inDataMode = false;
            const custom = options.onCommand?.("DATA_BODY", commandIndex);
            commandIndex += 1;
            pushReply(custom ?? "250 2.0.0 OK id=mock-msg-1\r\n");
          }
          return;
        }

        const cmd = text.replace(/\r\n$/, "");
        const custom = options.onCommand?.(cmd, commandIndex);
        commandIndex += 1;
        if (custom === null) {
          controllerRef?.close();
          return;
        }
        if (custom !== undefined) {
          if (cmd === "DATA" && custom.startsWith("354")) {
            inDataMode = true;
          }
          pushReply(custom);
          return;
        }

        if (cmd.startsWith("EHLO ")) {
          pushReply(
            "250-smtp.mock.test at your service\r\n250-AUTH LOGIN PLAIN\r\n250 SIZE 35882577\r\n",
          );
        } else if (cmd === "AUTH LOGIN") {
          pushReply("334 VXNlcm5hbWU6\r\n");
        } else if (cmd.startsWith("AUTH PLAIN ")) {
          pushReply("235 2.7.0 Accepted\r\n");
        } else if (cmd.startsWith("MAIL FROM:") || cmd.startsWith("RCPT TO:")) {
          pushReply("250 2.1.0 OK\r\n");
        } else if (cmd === "DATA") {
          inDataMode = true;
          pushReply("354 Go ahead\r\n");
        } else if (cmd === "QUIT") {
          pushReply("221 Bye\r\n");
        } else if (commandIndex === 3) {
          pushReply("334 UGFzc3dvcmQ6\r\n");
        } else if (commandIndex === 4) {
          pushReply("235 2.7.0 Accepted\r\n");
        } else {
          pushReply("250 OK\r\n");
        }
      },
    });

    const socket: SmtpsSocket = {
      readable,
      writable,
      close() {
        closed = true;
        return Promise.resolve();
      },
    };
    return socket;
  };

  return {
    connector,
    getSent: () => sentChunks,
    isClosed: () => closed,
    getAddress: () => connectedAddress,
  };
}

describe("createSmtpsClient & sendSmtpsEmail", () => {
  it("completes a full AUTH LOGIN delivery with multi-line EHLO, CC/BCC, and whitespace-stripped App Password", async () => {
    const mock = createMockSmtpsConnector({});
    const client = createSmtpsClient({
      host: "smtp.gmail.com",
      auth: { user: "sender@gmail.com", pass: "abcd efgh ijkl mnop" },
      defaultFrom: "Open Vichar <sender@gmail.com>",
      ehloDomain: "open-vichar.pages.dev",
      connect: mock.connector,
    });

    const result = await client.send({
      to: "user@example.com",
      cc: "cc@example.com",
      bcc: "bcc@example.com",
      subject: "Hello from Cloudflare Workers",
      text: "Hello text",
      html: "<p>Hello html</p>",
    });

    expect(mock.getAddress()).toEqual({ hostname: "smtp.gmail.com", port: 465 });
    expect(mock.isClosed()).toBe(true);
    expect(result.accepted).toEqual(["user@example.com", "cc@example.com", "bcc@example.com"]);
    expect(result.response).toContain("250 2.0.0 OK");
    expect(result.messageId).toMatch(/^<[0-9a-f-]+@open-vichar\.pages\.dev>$/);

    const transcript = mock.getSent();
    expect(transcript[0]).toBe("EHLO open-vichar.pages.dev\r\n");
    expect(transcript[1]).toBe("AUTH LOGIN\r\n");
    expect(transcript[2]).toBe(`${encodeBase64Utf8("sender@gmail.com")}\r\n`);
    expect(transcript[3]).toBe(`${encodeBase64Utf8("abcdefghijklmnop")}\r\n`);
    expect(transcript[4]).toBe("MAIL FROM:<sender@gmail.com>\r\n");
    expect(transcript[5]).toBe("RCPT TO:<user@example.com>\r\n");
    expect(transcript[6]).toBe("RCPT TO:<cc@example.com>\r\n");
    expect(transcript[7]).toBe("RCPT TO:<bcc@example.com>\r\n");
    expect(transcript[8]).toBe("DATA\r\n");
    expect(transcript[9]).toContain("\r\n.\r\n");
    expect(transcript[10]).toBe("QUIT\r\n");
  });

  it("supports AUTH PLAIN via one-shot sendSmtpsEmail", async () => {
    const mock = createMockSmtpsConnector({});
    const result = await sendSmtpsEmail({
      host: "smtp.fastmail.com",
      port: 465,
      auth: {
        user: "bot@fastmail.com",
        pass: "my secret pass",
        method: "PLAIN",
        stripPassWhitespace: false,
      },
      connect: mock.connector,
      message: {
        from: "bot@fastmail.com",
        to: "reader@example.com",
        subject: "AUTH PLAIN test",
        text: "Works cleanly",
      },
    });

    expect(result.accepted).toEqual(["reader@example.com"]);
    expect(mock.getSent()[1]).toBe(
      `AUTH PLAIN ${encodeBase64Utf8("\u0000bot@fastmail.com\u0000my secret pass")}\r\n`,
    );
    expect(mock.isClosed()).toBe(true);
  });

  it("throws typed SmtpsError on authentication rejection and still closes socket", async () => {
    const mock = createMockSmtpsConnector({
      onCommand: (cmd, index) => {
        if (index === 3) {
          return "535 5.7.8 Username and Password not accepted\r\n";
        }
        return undefined;
      },
    });

    const client = createSmtpsClient({
      host: "smtp.gmail.com",
      auth: { user: "sender@gmail.com", pass: "wrong" },
      connect: mock.connector,
    });

    await expect(
      client.send({
        from: "sender@gmail.com",
        to: "user@example.com",
        subject: "Test",
        text: "Body",
      }),
    ).rejects.toMatchObject({
      name: "SmtpsError",
      stage: "auth",
      code: 535,
    });
    expect(mock.isClosed()).toBe(true);
  });

  it("throws timeout SmtpsError when server stalls and cleans up socket", async () => {
    const mock = createMockSmtpsConnector({ hangAfterGreeting: true });
    const client = createSmtpsClient({
      host: "smtp.slow.test",
      auth: { user: "a@b.com", pass: "secret" },
      timeoutMs: 40,
      connect: mock.connector,
    });

    await expect(
      client.send({
        from: "a@b.com",
        to: "c@d.com",
        subject: "Timeout check",
        text: "Hi",
      }),
    ).rejects.toMatchObject({
      name: "SmtpsError",
      stage: "timeout",
    });
    expect(mock.isClosed()).toBe(true);
  });

  it("validates client config upfront", () => {
    expect(() =>
      createSmtpsClient({
        host: "   ",
        auth: { user: "a@b.com", pass: "pw" },
      }),
    ).toThrow(SmtpsError);

    expect(() =>
      createSmtpsClient({
        host: "smtp.gmail.com",
        port: 99999,
        auth: { user: "a@b.com", pass: "pw" },
      }),
    ).toThrow(SmtpsError);

    expect(() =>
      createSmtpsClient({
        host: "smtp.gmail.com",
        auth: { user: "", pass: "pw" },
      }),
    ).toThrow(SmtpsError);
  });
});
