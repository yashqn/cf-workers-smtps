import { SmtpsError } from "./errors.js";
import { buildMimeMessage, dotStuff, encodeBase64Utf8, sanitizeHeaderValue } from "./mime.js";
import type {
  EmailMessage,
  SendEmailResult,
  SendSmtpsEmailOptions,
  SmtpsClient,
  SmtpsClientConfig,
  SmtpsErrorStage,
  SmtpsSocket,
  SocketConnector,
} from "./types.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const DEFAULT_PORT = 465;
const DEFAULT_TIMEOUT_MS = 15_000;

async function resolveDefaultConnector(): Promise<SocketConnector> {
  try {
    const specifier = "cloudflare:sockets";
    const mod = (await import(specifier)) as { connect?: SocketConnector };
    if (typeof mod.connect !== "function") {
      throw new Error("Module `cloudflare:sockets` did not export a `connect` function.");
    }
    return mod.connect;
  } catch (cause: unknown) {
    throw new SmtpsError(
      "Could not load `cloudflare:sockets`. Run inside Cloudflare Workers (with compatibility_date >= 2023-05-15) or pass a custom `connect` function.",
      { stage: "connect", cause },
    );
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new SmtpsError(`SMTPS ${label} timed out after ${String(timeoutMs)}ms.`, {
          stage: "timeout",
        }),
      );
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/**
 * Creates a reusable RFC 5321 implicit-TLS SMTPS client for Cloudflare Workers.
 * Opens a fresh TLS socket per `send()` call (ideal for stateless Workers isolates)
 * and guarantees socket cleanup in `finally`.
 */
export function createSmtpsClient(config: SmtpsClientConfig): SmtpsClient {
  const host = sanitizeHeaderValue(config.host);
  if (host.length === 0) {
    throw new SmtpsError("SMTPS `host` must be a non-empty hostname.", { stage: "validation" });
  }
  const port = config.port ?? DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SmtpsError(`Invalid SMTPS port: ${String(port)}`, { stage: "validation" });
  }
  const user = sanitizeHeaderValue(config.auth.user);
  const rawPass = config.auth.pass;
  const pass = config.auth.stripPassWhitespace === false ? rawPass : rawPass.replace(/\s+/g, "");
  if (user.length === 0 || pass.length === 0) {
    throw new SmtpsError("SMTPS `auth.user` and `auth.pass` are required.", {
      stage: "validation",
    });
  }
  const authMethod = config.auth.method ?? "LOGIN";
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function send(message: EmailMessage): Promise<SendEmailResult> {
    const built = buildMimeMessage({
      message,
      defaultFrom: config.defaultFrom,
      ehloDomain: config.ehloDomain,
    });

    const ehloHost =
      sanitizeHeaderValue(
        config.ehloDomain ?? built.from.email.split("@")[1] ?? "workers.dev",
      ).replace(/[^a-zA-Z0-9.-]/g, "") || "workers.dev";

    const connectFn = config.connect ?? (await resolveDefaultConnector());

    let socket: SmtpsSocket;
    try {
      socket = connectFn({ hostname: host, port }, { secureTransport: "on", allowHalfOpen: false });
    } catch (cause: unknown) {
      throw new SmtpsError(`Failed to connect to SMTPS server ${host}:${String(port)}.`, {
        stage: "connect",
        cause,
      });
    }

    const reader = socket.readable.getReader();
    const writer = socket.writable.getWriter();
    let buffer = "";

    const readResponse = async (
      stage: SmtpsErrorStage,
    ): Promise<{ code: number; text: string }> => {
      const lines: string[] = [];
      for (;;) {
        let idx = buffer.indexOf("\n");
        while (idx === -1) {
          const chunk = await withTimeout(reader.read(), timeoutMs, `${stage} read`);
          if (chunk.done) {
            throw new SmtpsError("SMTPS connection closed unexpectedly by remote server.", {
              stage,
            });
          }
          buffer += decoder.decode(chunk.value, { stream: true });
          idx = buffer.indexOf("\n");
        }
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        lines.push(line);
        // RFC 5321 Section 4.2.1: final line of a reply has a space after the 3-digit reply code.
        if (/^\d{3}(?: |$)/.test(line)) {
          return {
            code: Number.parseInt(line.slice(0, 3), 10),
            text: lines.join("\n"),
          };
        }
      }
    };

    const sendCommand = async (
      cmd: string,
      expectedCodes: readonly number[],
      stage: SmtpsErrorStage,
    ): Promise<{ code: number; text: string }> => {
      await withTimeout(writer.write(encoder.encode(`${cmd}\r\n`)), timeoutMs, `${stage} write`);
      const res = await readResponse(stage);
      if (!expectedCodes.includes(res.code)) {
        throw new SmtpsError(
          `SMTPS ${stage} rejected (${String(res.code)}): ${res.text.slice(0, 240)}`,
          { stage, code: res.code, response: res.text },
        );
      }
      return res;
    };

    try {
      // 1. Server greeting (220)
      const greeting = await readResponse("greeting");
      if (greeting.code !== 220) {
        throw new SmtpsError(
          `SMTPS greeting rejected (${String(greeting.code)}): ${greeting.text.slice(0, 240)}`,
          { stage: "greeting", code: greeting.code, response: greeting.text },
        );
      }

      // 2. EHLO
      await sendCommand(`EHLO ${ehloHost}`, [250], "ehlo");

      // 3. Authentication (AUTH LOGIN or AUTH PLAIN)
      if (authMethod === "PLAIN") {
        const token = encodeBase64Utf8(`\u0000${user}\u0000${pass}`);
        await sendCommand(`AUTH PLAIN ${token}`, [235], "auth");
      } else {
        await sendCommand("AUTH LOGIN", [334], "auth");
        await sendCommand(encodeBase64Utf8(user), [334], "auth");
        await sendCommand(encodeBase64Utf8(pass), [235], "auth");
      }

      // 4. Envelope MAIL FROM + RCPT TO
      await sendCommand(`MAIL FROM:<${built.from.email}>`, [250], "envelope");
      for (const recipient of built.envelopeRecipients) {
        await sendCommand(`RCPT TO:<${recipient}>`, [250, 251], "envelope");
      }

      // 5. DATA + RFC 5321 dot-stuffed MIME payload
      await sendCommand("DATA", [354], "data");
      const stuffed = dotStuff(built.raw);
      await withTimeout(
        writer.write(encoder.encode(`${stuffed}\r\n.\r\n`)),
        timeoutMs,
        "data write",
      );
      const dataRes = await readResponse("data");
      if (dataRes.code !== 250) {
        throw new SmtpsError(
          `SMTPS DATA rejected (${String(dataRes.code)}): ${dataRes.text.slice(0, 240)}`,
          { stage: "data", code: dataRes.code, response: dataRes.text },
        );
      }

      // 6. Best-effort QUIT
      await writer.write(encoder.encode("QUIT\r\n")).catch(() => undefined);

      return {
        messageId: built.messageId,
        accepted: built.envelopeRecipients,
        response: dataRes.text,
      };
    } finally {
      reader.releaseLock();
      writer.releaseLock();
      await socket.close().catch(() => undefined);
    }
  }

  return { send };
}

/** One-shot helper to send a single transactional email over SMTPS. */
export async function sendSmtpsEmail(options: SendSmtpsEmailOptions): Promise<SendEmailResult> {
  const { message, ...clientConfig } = options;
  const client = createSmtpsClient(clientConfig);
  return client.send(message);
}
