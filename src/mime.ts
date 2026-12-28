import { SmtpsError } from "./errors.js";
import type { EmailAddress, EmailAddressInput, EmailMessage } from "./types.js";

const encoder = new TextEncoder();
const RESERVED_HEADERS = new Set([
  "from",
  "to",
  "cc",
  "bcc",
  "reply-to",
  "subject",
  "date",
  "message-id",
  "mime-version",
  "content-type",
  "content-transfer-encoding",
]);

/** Encodes a UTF-8 string into standard Base64 without Node `Buffer` dependencies. */
export function encodeBase64Utf8(text: string): string {
  const bytes = encoder.encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < slice.length; j += 1) {
      binary += String.fromCharCode(slice[j] ?? 0);
    }
  }
  return btoa(binary);
}

/** Wraps Base64 output at 76 characters per line per RFC 2045 Section 6.8. */
export function wrapBase64Lines(base64: string, lineLength = 76): string {
  if (base64.length <= lineLength) {
    return base64;
  }
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += lineLength) {
    lines.push(base64.slice(i, i + lineLength));
  }
  return lines.join("\r\n");
}

/** Strips CR/LF control characters to prevent RFC 5322 header injection. */
export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function isPlausibleEmail(email: string): boolean {
  if (email.length < 3 || email.length > 254) {
    return false;
  }
  if (/[\s\r\n<>]/.test(email)) {
    return false;
  }
  const atIndex = email.indexOf("@");
  return atIndex > 0 && atIndex === email.lastIndexOf("@") && atIndex < email.length - 1;
}

/** Parses `"Display Name <user@example.com>"`, `"user@example.com"`, or `{ name, email }`. */
export function parseEmailAddress(input: EmailAddressInput): EmailAddress {
  if (typeof input === "object") {
    const email = sanitizeHeaderValue(input.email).replace(/[<>]/g, "").trim();
    if (!isPlausibleEmail(email)) {
      throw new SmtpsError(`Invalid email address: "${input.email}"`, { stage: "validation" });
    }
    const cleanName = input.name !== undefined ? sanitizeHeaderValue(input.name) : "";
    return cleanName.length > 0 ? { name: cleanName, email } : { email };
  }

  const trimmed = sanitizeHeaderValue(input);
  const angleMatch = /^(.*)<([^<>]+)>$/.exec(trimmed);
  if (angleMatch !== null) {
    const rawName = (angleMatch[1] ?? "").replace(/^["']|["']$/g, "").trim();
    const email = (angleMatch[2] ?? "").trim();
    if (!isPlausibleEmail(email)) {
      throw new SmtpsError(`Invalid email address: "${input}"`, { stage: "validation" });
    }
    return rawName.length > 0 ? { name: rawName, email } : { email };
  }

  if (!isPlausibleEmail(trimmed)) {
    throw new SmtpsError(`Invalid email address: "${input}"`, { stage: "validation" });
  }
  return { email: trimmed };
}

/** Encodes a string as an RFC 2047 UTF-8 Base64 header word when non-ASCII characters exist. */
function encodeHeaderWordIfNeeded(text: string): string {
  const clean = sanitizeHeaderValue(text);
  if (/^[\x20-\x7e]*$/.test(clean)) {
    return clean;
  }
  return `=?UTF-8?B?${encodeBase64Utf8(clean)}?=`;
}

/** Formats an `EmailAddress` cleanly for RFC 5322 `From`/`To`/`Cc`/`Reply-To` headers. */
export function formatEmailAddress(address: EmailAddress): string {
  if (address.name === undefined || address.name.length === 0) {
    return `<${address.email}>`;
  }
  const cleanName = sanitizeHeaderValue(address.name);
  if (/^[\x20-\x7e]*$/.test(cleanName)) {
    const escaped = cleanName.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    return `"${escaped}" <${address.email}>`;
  }
  return `${encodeHeaderWordIfNeeded(cleanName)} <${address.email}>`;
}

/** Applies RFC 5321 Section 4.5.2 transparency dot-stuffing to a CRLF message payload. */
export function dotStuff(rawMessage: string): string {
  return rawMessage.replace(/(^|\r\n)\./g, "$1..");
}

function normalizeAddressList(
  input: EmailAddressInput | readonly EmailAddressInput[] | undefined,
): EmailAddress[] {
  if (input === undefined) {
    return [];
  }
  const items: readonly EmailAddressInput[] = Array.isArray(input)
    ? (input as readonly EmailAddressInput[])
    : [input as EmailAddressInput];
  return items.map((entry) => parseEmailAddress(entry));
}

export interface BuiltMimeMessage {
  from: EmailAddress;
  envelopeRecipients: string[];
  messageId: string;
  raw: string;
}

/**
 * Builds a complete, injection-hardened RFC 5322 / MIME email payload
 * (plain text, HTML, or `multipart/alternative`).
 */
export function buildMimeMessage(params: {
  message: EmailMessage;
  defaultFrom?: EmailAddressInput | undefined;
  ehloDomain?: string | undefined;
  date?: Date | undefined;
}): BuiltMimeMessage {
  const { message } = params;
  const fromInput = message.from ?? params.defaultFrom;
  if (fromInput === undefined) {
    throw new SmtpsError("Missing sender: provide `message.from` or `client.defaultFrom`.", {
      stage: "validation",
    });
  }

  const from = parseEmailAddress(fromInput);
  const toList = normalizeAddressList(message.to);
  const ccList = normalizeAddressList(message.cc);
  const bccList = normalizeAddressList(message.bcc);

  if (toList.length === 0) {
    throw new SmtpsError("At least one `to` recipient is required.", { stage: "validation" });
  }
  if (message.text === undefined && message.html === undefined) {
    throw new SmtpsError("At least one of `text` or `html` body content is required.", {
      stage: "validation",
    });
  }

  const replyTo = message.replyTo !== undefined ? parseEmailAddress(message.replyTo) : undefined;
  const senderDomain = from.email.split("@")[1] ?? "workers.dev";
  const domain =
    sanitizeHeaderValue(params.ehloDomain ?? senderDomain).replace(/[^a-zA-Z0-9.-]/g, "") ||
    "workers.dev";
  const messageId = `<${crypto.randomUUID()}@${domain}>`;
  const cleanSubject = sanitizeHeaderValue(message.subject);

  const headers: string[] = [
    `From: ${formatEmailAddress(from)}`,
    `To: ${toList.map(formatEmailAddress).join(", ")}`,
  ];

  if (ccList.length > 0) {
    headers.push(`Cc: ${ccList.map(formatEmailAddress).join(", ")}`);
  }
  if (replyTo !== undefined) {
    headers.push(`Reply-To: ${formatEmailAddress(replyTo)}`);
  }

  headers.push(
    `Subject: =?UTF-8?B?${encodeBase64Utf8(cleanSubject)}?=`,
    `Date: ${(params.date ?? new Date()).toUTCString()}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
  );

  if (message.headers !== undefined) {
    for (const [rawKey, rawValue] of Object.entries(message.headers)) {
      const key = sanitizeHeaderValue(rawKey);
      if (!/^[A-Za-z0-9-]+$/.test(key)) {
        throw new SmtpsError(`Invalid custom header name: "${rawKey}"`, { stage: "validation" });
      }
      if (RESERVED_HEADERS.has(key.toLowerCase())) {
        continue;
      }
      headers.push(`${key}: ${encodeHeaderWordIfNeeded(rawValue)}`);
    }
  }

  let body: string;
  if (message.text !== undefined && message.html !== undefined) {
    const boundary = `cfsmtps_${crypto.randomUUID().replaceAll("-", "")}`;
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = [
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase64Lines(encodeBase64Utf8(message.text)),
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase64Lines(encodeBase64Utf8(message.html)),
      `--${boundary}--`,
    ].join("\r\n");
  } else if (message.html !== undefined) {
    headers.push('Content-Type: text/html; charset="UTF-8"');
    headers.push("Content-Transfer-Encoding: base64");
    body = wrapBase64Lines(encodeBase64Utf8(message.html));
  } else {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    headers.push("Content-Transfer-Encoding: base64");
    body = wrapBase64Lines(encodeBase64Utf8(message.text ?? ""));
  }

  const seenRecipients = new Set<string>();
  const envelopeRecipients: string[] = [];
  for (const addr of [...toList, ...ccList, ...bccList]) {
    const lower = addr.email.toLowerCase();
    if (!seenRecipients.has(lower)) {
      seenRecipients.add(lower);
      envelopeRecipients.push(addr.email);
    }
  }

  return {
    from,
    envelopeRecipients,
    messageId,
    raw: `${headers.join("\r\n")}\r\n\r\n${body}`,
  };
}
