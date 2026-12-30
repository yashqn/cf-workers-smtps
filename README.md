# cf-workers-smtps

[![npm version](https://img.shields.io/npm/v/cf-workers-smtps.svg)](https://www.npmjs.com/package/cf-workers-smtps)
[![CI](https://github.com/yashqn/cf-workers-smtps/actions/workflows/ci.yml/badge.svg)](https://github.com/yashqn/cf-workers-smtps/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](./package.json)

Zero-dependency RFC 5321 SMTPS (implicit TLS on port `465`) transactional email client built natively for **Cloudflare Workers** using `cloudflare:sockets`.

Send transactional emails directly from Cloudflare Workers using Gmail App Passwords, Zoho Mail, Fastmail, iCloud+, Amazon SES, or any implicit-TLS SMTPS provider—without Node.js polyfills, external email API lock-in, or runtime dependencies.

## Features

- **Zero runtime dependencies** — Pure TypeScript built exclusively on Web Standard APIs (`TextEncoder`, `TextDecoder`, `crypto.randomUUID`, `btoa`) and `cloudflare:sockets`.
- **Cloudflare Workers native** — Uses implicit TLS (`secureTransport: "on"`) on port `465` and opens/closes a clean socket per `send()` call, fitting stateless isolates and tight CPU budgets.
- **RFC-compliant protocol & MIME engine** — Handles multi-line SMTP responses (RFC 5321 §4.2.1), `AUTH LOGIN` and `AUTH PLAIN`, RFC 2047 UTF-8 Base64 subjects and display names, RFC 2045 76-character Base64 line wrapping, `multipart/alternative` (plain text + HTML), `cc` / `bcc` envelope routing, and RFC 5321 §4.5.2 dot-stuffing.
- **Header-injection hardened** — Strips CR/LF control characters across envelope addresses, subjects, display names, and custom headers; blocks reserved header overrides; never leaks `bcc` recipients into MIME headers.
- **Typed error model & timeout protection** — Throws `SmtpsError` with structured `stage`, SMTP `code`, and server `response`, enforcing per-operation timeouts and deterministic socket cleanup in `finally`.
- **Unit-test friendly** — Supports dependency-injected `connect` (`SocketConnector`) for offline, deterministic SMTP protocol testing.

## Requirements

- **Cloudflare Workers**: `compatibility_date >= "2023-05-15"` (required for `cloudflare:sockets`).
- **Port 465 (Implicit TLS)**: Cloudflare Workers permits outbound TCP connections on port `465` (SMTPS) while blocking port `25`.
- **Node.js**: `>= 20.0.0` for local development, typechecking, and test execution.

## Installation

```bash
npm install cf-workers-smtps
```

## Quick Start

### Reusable Client in Cloudflare Workers

Store your SMTP password as a Cloudflare Worker secret (`wrangler secret put SMTP_PASS`), then initialize a client with `createSmtpsClient`:

```ts
import { createSmtpsClient } from "cf-workers-smtps";

export interface Env {
  SMTP_HOST: string;
  SMTP_USER: string;
  SMTP_PASS: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const mailer = createSmtpsClient({
      host: env.SMTP_HOST, // e.g. "smtp.gmail.com"
      port: 465,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS, // 16-char Gmail App Password (spaces auto-stripped)
      },
      defaultFrom: `Acme Support <${env.SMTP_USER}>`,
      ehloDomain: "example.com",
    });

    const result = await mailer.send({
      to: "recipient@example.com",
      subject: "Your verification code",
      text: "Your 6-digit verification code is 482910.",
      html: "<p>Your 6-digit verification code is <strong>482910</strong>.</p>",
    });

    return Response.json({
      ok: true,
      messageId: result.messageId,
      accepted: result.accepted,
    });
  },
};
```

### One-Shot Helper

For scripts or single-use handlers, call `sendSmtpsEmail` directly:

```ts
import { sendSmtpsEmail } from "cf-workers-smtps";

const result = await sendSmtpsEmail({
  host: "smtp.fastmail.com",
  auth: {
    user: "notifications@example.com",
    pass: env.SMTP_PASS,
    method: "PLAIN",
  },
  message: {
    from: { name: "Acme App", email: "notifications@example.com" },
    to: ["alice@example.com", "Bob <bob@example.com>"],
    cc: "team@example.com",
    bcc: "audit@example.com",
    replyTo: "support@example.com",
    subject: "Welcome to Acme — UTF-8 ready ✓",
    text: "Thanks for signing up!",
    html: "<p>Thanks for signing up!</p>",
    headers: {
      "X-Entity-Ref-ID": "signup-001",
    },
  },
});
```

## Provider Configuration Examples

| Provider                     | Host                                | Port  | Auth Method        | Notes                                                                                                                                                 |
| ---------------------------- | ----------------------------------- | ----- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Gmail / Google Workspace** | `smtp.gmail.com`                    | `465` | `LOGIN` (default)  | Requires 2-Step Verification and a 16-character App Password. Spaces in App Passwords are stripped automatically unless `stripPassWhitespace: false`. |
| **Zoho Mail**                | `smtp.zoho.com` (or region host)    | `465` | `LOGIN`            | Use an App-Specific Password if 2FA is enabled.                                                                                                       |
| **Fastmail**                 | `smtp.fastmail.com`                 | `465` | `PLAIN` or `LOGIN` | Create an App Password with SMTP access in Fastmail settings.                                                                                         |
| **iCloud+**                  | `smtp.mail.me.com`                  | `465` | `PLAIN` or `LOGIN` | Requires an Apple App-Specific Password.                                                                                                              |
| **Amazon SES**               | `email-smtp.<region>.amazonaws.com` | `465` | `PLAIN` or `LOGIN` | Use SES SMTP credentials (not raw IAM keys).                                                                                                          |

## API Reference

### `createSmtpsClient(config: SmtpsClientConfig): SmtpsClient`

Validates the client configuration upfront and returns a reusable `{ send }` client. Each `send()` call opens a fresh implicit-TLS socket and guarantees cleanup in `finally`.

#### `SmtpsClientConfig`

| Property      | Type                | Default                          | Description                                              |
| ------------- | ------------------- | -------------------------------- | -------------------------------------------------------- |
| `host`        | `string`            | **Required**                     | SMTPS server hostname (e.g. `"smtp.gmail.com"`).         |
| `port`        | `number`            | `465`                            | Implicit TLS port (`1`–`65535`).                         |
| `auth`        | `SmtpsAuthConfig`   | **Required**                     | Authentication credentials and mechanism.                |
| `defaultFrom` | `EmailAddressInput` | `undefined`                      | Fallback `From` address when a message omits `from`.     |
| `ehloDomain`  | `string`            | Sender domain or `"workers.dev"` | Domain sent in `EHLO` and used to generate `Message-ID`. |
| `timeoutMs`   | `number`            | `15000`                          | Per-operation socket read/write timeout in milliseconds. |
| `connect`     | `SocketConnector`   | `cloudflare:sockets` `connect`   | Optional custom socket connector (useful for testing).   |

#### `SmtpsAuthConfig`

| Property              | Type                 | Default      | Description                                                                                                                                      |
| --------------------- | -------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `user`                | `string`             | **Required** | SMTP username / email address.                                                                                                                   |
| `pass`                | `string`             | **Required** | SMTP password or App Password.                                                                                                                   |
| `method`              | `"LOGIN" \| "PLAIN"` | `"LOGIN"`    | SMTP authentication mechanism.                                                                                                                   |
| `stripPassWhitespace` | `boolean`            | `true`       | Strips whitespace from `pass` before encoding (helpful for spaced App Passwords). Set to `false` if your password intentionally contains spaces. |

### `client.send(message: EmailMessage): Promise<SendEmailResult>`

Builds an RFC 5322 MIME payload, executes the SMTPS session (`220` → `EHLO` → `AUTH` → `MAIL FROM` → `RCPT TO` → `DATA` → `QUIT`), and resolves with delivery metadata.

#### `EmailMessage`

`EmailAddressInput` accepts `"user@example.com"`, `"Display Name <user@example.com>"`, or `{ name?: string, email: string }`.

| Property  | Type                                                | Required                    | Description                                                                                                                                                                                                                        |
| --------- | --------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from`    | `EmailAddressInput`                                 | Unless `defaultFrom` is set | Sender address (`MAIL FROM` + `From` header).                                                                                                                                                                                      |
| `to`      | `EmailAddressInput \| readonly EmailAddressInput[]` | Yes                         | One or more primary recipients.                                                                                                                                                                                                    |
| `cc`      | `EmailAddressInput \| readonly EmailAddressInput[]` | No                          | Carbon-copy recipients (included in `Cc` header and `RCPT TO`).                                                                                                                                                                    |
| `bcc`     | `EmailAddressInput \| readonly EmailAddressInput[]` | No                          | Blind carbon-copy recipients (included in `RCPT TO` only, never in MIME headers).                                                                                                                                                  |
| `replyTo` | `EmailAddressInput`                                 | No                          | Optional `Reply-To` address.                                                                                                                                                                                                       |
| `subject` | `string`                                            | Yes                         | Email subject (encoded as RFC 2047 UTF-8 Base64).                                                                                                                                                                                  |
| `text`    | `string`                                            | At least `text` or `html`   | Plain-text body (`text/plain; charset="UTF-8"`).                                                                                                                                                                                   |
| `html`    | `string`                                            | At least `text` or `html`   | HTML body (`text/html; charset="UTF-8"`). Paired with `text`, emits `multipart/alternative`.                                                                                                                                       |
| `headers` | `Record<string, string>`                            | No                          | Custom RFC 5322 headers. Names must match `/^[A-Za-z0-9-]+$/`; reserved headers (`From`, `To`, `Cc`, `Bcc`, `Reply-To`, `Subject`, `Date`, `Message-ID`, `MIME-Version`, `Content-Type`, `Content-Transfer-Encoding`) are ignored. |

#### `SendEmailResult`

| Property    | Type       | Description                                                                 |
| ----------- | ---------- | --------------------------------------------------------------------------- |
| `messageId` | `string`   | Generated RFC 5322 `Message-ID` header value (e.g. `"<uuid@example.com>"`). |
| `accepted`  | `string[]` | Deduplicated list of all envelope recipient emails accepted by `RCPT TO`.   |
| `response`  | `string`   | Final SMTP server response text returned after `DATA` (`250 OK`).           |

### `sendSmtpsEmail(options: SendSmtpsEmailOptions): Promise<SendEmailResult>`

Convenience wrapper accepting all `SmtpsClientConfig` fields alongside `message: EmailMessage`.

### Error Handling (`SmtpsError`)

All validation, connection, protocol, and timeout failures throw an `SmtpsError` instance:

```ts
import { SmtpsError, sendSmtpsEmail } from "cf-workers-smtps";

try {
  await sendSmtpsEmail({/* ... */});
} catch (err) {
  if (err instanceof SmtpsError) {
    console.error("SMTPS failed", {
      stage: err.stage,
      code: err.code,
      response: err.response,
      message: err.message,
    });
  }
}
```

| `err.stage`    | Meaning                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `"validation"` | Invalid client config, malformed email address, missing sender/body, or invalid custom header name. |
| `"connect"`    | Failed to load `cloudflare:sockets` or open the TLS socket.                                         |
| `"greeting"`   | Server rejected or closed during initial `220` greeting.                                            |
| `"ehlo"`       | Server rejected `EHLO`.                                                                             |
| `"auth"`       | Authentication failed (e.g. `535` invalid credentials).                                             |
| `"envelope"`   | Server rejected `MAIL FROM` or `RCPT TO`.                                                           |
| `"data"`       | Server rejected `DATA` or the message body.                                                         |
| `"timeout"`    | A socket read or write exceeded `timeoutMs`.                                                        |

### Low-Level Utilities

The package also exports its standalone MIME and encoding helpers:

- `buildMimeMessage({ message, defaultFrom, ehloDomain, date })` — Returns `{ from, envelopeRecipients, messageId, raw }`.
- `parseEmailAddress(input)` — Parses and validates an `EmailAddressInput` into `{ name?, email }`.
- `formatEmailAddress(address)` — Formats an `EmailAddress` for RFC 5322 headers (quotes ASCII names, RFC 2047 encodes non-ASCII names).
- `sanitizeHeaderValue(value)` — Strips CR/LF characters and trims whitespace.
- `encodeBase64Utf8(text)` — Web-standard UTF-8 to Base64 encoder (no `Buffer` dependency).
- `wrapBase64Lines(base64, lineLength = 76)` — Wraps Base64 strings with CRLF per RFC 2045 §6.8.
- `dotStuff(rawMessage)` — Applies RFC 5321 §4.5.2 leading-dot transparency escaping.

## Testing

Pass a custom `connect` (`SocketConnector`) to `createSmtpsClient` or `sendSmtpsEmail` to simulate an SMTPS server in-memory without making network calls:

```ts
import { createSmtpsClient, type SocketConnector } from "cf-workers-smtps";

const mockConnect: SocketConnector = (address, options) => {
  // Return an object matching { readable, writable, close() }
  // ...
};

const mailer = createSmtpsClient({
  host: "smtp.example.test",
  auth: { user: "sender@example.com", pass: "test-secret" },
  connect: mockConnect,
});
```

## Security

- **Implicit TLS only**: Connects exclusively with `secureTransport: "on"` (no plaintext downgrade).
- **Injection resistance**: All header values and envelope addresses are stripped of `\r` and `\n`, and reserved MIME headers cannot be overwritten via `message.headers`.
- **BCC privacy**: `bcc` addresses are sent only as `RCPT TO` commands and omitted from generated MIME headers.
- **Vulnerability reporting**: See [SECURITY.md](./SECURITY.md) to report security issues privately.

## Scope & Limitations

- **Implicit TLS (port `465`) only**: Opportunistic `STARTTLS` upgrades on port `587` are not implemented.
- **Text and HTML bodies**: File attachments (`multipart/mixed`) are not currently included to keep the client minimal and focused on transactional emails.
- **Stateless per-call sockets**: Each `send()` opens and closes its own TLS connection—ideal for Cloudflare Workers isolates, not intended as a long-lived SMTP connection pool for bulk mailing.

## Development

```bash
npm install
npm run check         # typecheck + format:check + lint + test + build + pack:smoke
npm run test:coverage # run unit tests with V8 coverage thresholds
```

## License

MIT © [Yash Kaushik](https://github.com/yashqn)
