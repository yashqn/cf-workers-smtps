/** Structured email address with optional display name. */
export interface EmailAddress {
  name?: string;
  email: string;
}

/** Input accepted anywhere an email address is expected (`"Name <a@b.com>"`, `"a@b.com"`, or `{ name, email }`). */
export type EmailAddressInput = string | EmailAddress;

/** Minimal WHATWG-streams TLS socket interface matching Cloudflare Workers `cloudflare:sockets`. */
export interface SmtpsSocket {
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

/** Socket connect function signature compatible with `import { connect } from "cloudflare:sockets"`. */
export type SocketConnector = (
  address: { hostname: string; port: number },
  options: { secureTransport: "on"; allowHalfOpen: false },
) => SmtpsSocket;

/** Supported SMTP authentication mechanisms over implicit TLS (port 465). */
export type SmtpsAuthMethod = "LOGIN" | "PLAIN";

/** SMTP authentication credentials. */
export interface SmtpsAuthConfig {
  user: string;
  pass: string;
  /** Authentication mechanism (`"LOGIN"` default for broad Gmail/Zoho/Fastmail support). */
  method?: SmtpsAuthMethod;
  /**
   * Strips whitespace from `pass` before encoding (enabled by default because Gmail
   * displays 16-character App Passwords in 4-character space-separated groups).
   */
  stripPassWhitespace?: boolean;
}

/** Configuration for `createSmtpsClient`. */
export interface SmtpsClientConfig {
  /** SMTPS server hostname (e.g. `"smtp.gmail.com"`, `"smtp.zoho.com"`, `"smtp.fastmail.com"`). */
  host: string;
  /** Implicit TLS SMTPS port (defaults to `465`). */
  port?: number;
  /** SMTP authentication credentials. */
  auth: SmtpsAuthConfig;
  /** Default `From` address used when a message omits `from`. */
  defaultFrom?: EmailAddressInput;
  /** Domain sent in the `EHLO` greeting and `Message-ID` header. */
  ehloDomain?: string;
  /** Per-operation socket timeout in milliseconds (defaults to `15000`). */
  timeoutMs?: number;
  /** Optional custom socket connector (defaults to `cloudflare:sockets` `connect`). */
  connect?: SocketConnector;
}

/** Outbound transactional email message. */
export interface EmailMessage {
  /** Sender address (optional if `defaultFrom` was set on the client). */
  from?: EmailAddressInput;
  /** Primary recipient(s). */
  to: EmailAddressInput | readonly EmailAddressInput[];
  /** Carbon-copy recipient(s). */
  cc?: EmailAddressInput | readonly EmailAddressInput[];
  /** Blind carbon-copy recipient(s) — included in SMTP `RCPT TO`, never written to MIME headers. */
  bcc?: EmailAddressInput | readonly EmailAddressInput[];
  /** Optional `Reply-To` address. */
  replyTo?: EmailAddressInput;
  /** Email subject (UTF-8 supported via RFC 2047 Base64 encoding). */
  subject: string;
  /** Plain-text body (at least one of `text` or `html` is required). */
  text?: string;
  /** HTML body (when paired with `text`, sent as `multipart/alternative`). */
  html?: string;
  /** Optional custom RFC 5322 headers (sanitized against CRLF header injection). */
  headers?: Record<string, string>;
}

/** One-shot options for `sendSmtpsEmail`. */
export interface SendSmtpsEmailOptions extends SmtpsClientConfig {
  message: EmailMessage;
}

/** Metadata returned after the SMTP server accepts the message (`250 OK`). */
export interface SendEmailResult {
  /** Generated RFC 5322 `Message-ID` header value. */
  messageId: string;
  /** All envelope recipient addresses accepted by the server. */
  accepted: string[];
  /** Final SMTP server response text after `DATA`. */
  response: string;
}

/** Protocol stage where an `SmtpsError` occurred. */
export type SmtpsErrorStage =
  "validation" | "connect" | "greeting" | "ehlo" | "auth" | "envelope" | "data" | "timeout";

/** Reusable SMTPS client instance returned by `createSmtpsClient`. */
export interface SmtpsClient {
  send(message: EmailMessage): Promise<SendEmailResult>;
}
