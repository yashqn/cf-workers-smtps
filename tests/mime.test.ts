import { describe, expect, it } from "vitest";
import {
  buildMimeMessage,
  dotStuff,
  encodeBase64Utf8,
  formatEmailAddress,
  parseEmailAddress,
  SmtpsError,
  wrapBase64Lines,
} from "../src/index.js";

describe("MIME & address helpers", () => {
  it("parses plain, angle-bracket, and structured addresses", () => {
    expect(parseEmailAddress("user@example.com")).toEqual({ email: "user@example.com" });
    expect(parseEmailAddress("Open Vichar <hello@vichar.app>")).toEqual({
      name: "Open Vichar",
      email: "hello@vichar.app",
    });
    expect(parseEmailAddress({ name: "  Yash\r\nAdmin ", email: "yash@example.com" })).toEqual({
      name: "Yash Admin",
      email: "yash@example.com",
    });
  });

  it("rejects malformed email addresses", () => {
    expect(() => parseEmailAddress("not-an-email")).toThrow(SmtpsError);
    expect(() => parseEmailAddress("bad <user@a@b.com>")).toThrow(SmtpsError);
    expect(() => parseEmailAddress({ email: "a b@example.com" })).toThrow(SmtpsError);
  });

  it("formats ASCII and UTF-8 display names cleanly", () => {
    expect(formatEmailAddress({ email: "plain@example.com" })).toBe("<plain@example.com>");
    expect(formatEmailAddress({ name: 'Open "Vichar"', email: "hi@example.com" })).toBe(
      '"Open \\"Vichar\\"" <hi@example.com>',
    );
    const formattedUtf8 = formatEmailAddress({ name: "विचार", email: "hi@example.com" });
    expect(formattedUtf8).toBe(`=?UTF-8?B?${encodeBase64Utf8("विचार")}?= <hi@example.com>`);
  });

  it("wraps Base64 output at 76 characters per RFC 2045", () => {
    const longBase64 = "A".repeat(170);
    const wrapped = wrapBase64Lines(longBase64);
    const lines = wrapped.split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toHaveLength(76);
    expect(lines[1]).toHaveLength(76);
    expect(lines[2]).toHaveLength(18);
  });

  it("applies RFC 5321 dot-stuffing to leading periods", () => {
    expect(dotStuff(".first\r\nnormal\r\n.second\r\n..third")).toBe(
      "..first\r\nnormal\r\n..second\r\n...third",
    );
  });

  it("builds multipart/alternative MIME and keeps BCC out of headers", () => {
    const built = buildMimeMessage({
      defaultFrom: "Open Vichar <noreply@vichar.app>",
      ehloDomain: "vichar.app",
      date: new Date("2026-12-28T10:00:00.000Z"),
      message: {
        to: ["Alice <alice@example.com>", "bob@example.com"],
        cc: "carol@example.com",
        bcc: ["secret@example.com", "ALICE@example.com"],
        replyTo: "support@vichar.app",
        subject: "Verify your विचार account ✨",
        text: "Your code is 123456",
        html: "<p>Your code is <b>123456</b></p>",
        headers: {
          "X-App-Name": "Open Vichar\r\nBcc: attacker@evil.com",
          From: "spoofed@evil.com",
        },
      },
    });

    expect(built.from).toEqual({ name: "Open Vichar", email: "noreply@vichar.app" });
    expect(built.envelopeRecipients).toEqual([
      "alice@example.com",
      "bob@example.com",
      "carol@example.com",
      "secret@example.com",
    ]);
    expect(built.messageId).toMatch(/^<[0-9a-f-]+@vichar\.app>$/);
    expect(built.raw).toContain('From: "Open Vichar" <noreply@vichar.app>');
    expect(built.raw).toContain("Cc: <carol@example.com>");
    expect(built.raw).toContain("Reply-To: <support@vichar.app>");
    expect(built.raw).not.toContain("secret@example.com");
    expect(built.raw).not.toContain("spoofed@evil.com");
    expect(built.raw).toContain("X-App-Name: Open Vichar Bcc: attacker@evil.com");
    expect(built.raw).toContain("Content-Type: multipart/alternative; boundary=");
    expect(built.raw).toContain(encodeBase64Utf8("Your code is 123456"));
    expect(built.raw).toContain(encodeBase64Utf8("<p>Your code is <b>123456</b></p>"));
  });

  it("supports text-only and html-only messages and rejects missing body/sender", () => {
    const textOnly = buildMimeMessage({
      message: {
        from: "a@example.com",
        to: "b@example.com",
        subject: "Hello",
        text: "Plain only",
      },
    });
    expect(textOnly.raw).toContain('Content-Type: text/plain; charset="UTF-8"');

    const htmlOnly = buildMimeMessage({
      message: {
        from: "a@example.com",
        to: "b@example.com",
        subject: "Hello",
        html: "<p>HTML only</p>",
      },
    });
    expect(htmlOnly.raw).toContain('Content-Type: text/html; charset="UTF-8"');

    expect(() =>
      buildMimeMessage({
        message: { to: "b@example.com", subject: "No sender", text: "Hi" },
      }),
    ).toThrow(SmtpsError);

    expect(() =>
      buildMimeMessage({
        message: { from: "a@example.com", to: "b@example.com", subject: "Empty" },
      }),
    ).toThrow(SmtpsError);
  });
});
