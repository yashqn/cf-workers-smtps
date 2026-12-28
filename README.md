# `cf-workers-smtps`

Zero-dependency RFC 5321 SMTPS (implicit TLS on port `465`) transactional email client built natively for **Cloudflare Workers** using `cloudflare:sockets`.

Send transactional emails directly from Cloudflare Workers Free Tier using Gmail App Passwords, Zoho Mail, Fastmail, iCloud+, or any SMTPS provider — **no Nodemailer polyfills, no third-party SaaS lock-in, and zero runtime dependencies**.

Originally extracted from [Open Vichar](https://open-vichar.pages.dev).

## Features

- **Zero runtime dependencies** — pure TypeScript + Web APIs (`TextEncoder`, `crypto.randomUUID`, `btoa`, `cloudflare:sockets`).
- **Cloudflare Workers Free Tier native** — runs well inside the 10 ms CPU budget with implicit TLS (`secureTransport: "on"`).
- **RFC 5321 / RFC 5322 compliant** — multi-line reply handling, `AUTH LOGIN` & `AUTH PLAIN`, UTF-8 Base64 subjects & display names (emoji, Devanagari, etc.), `multipart/alternative` (plain text + HTML), `cc` / `bcc` envelope routing, and dot-stuffing.
- **Injection-hardened** — strips CR/LF control characters across envelope addresses, subjects, display names, and custom headers; never leaks `bcc` into MIME headers.
- **Typed errors & timeout safety** — `SmtpsError` exposes `stage`, SMTP `code`, and server `response`, with automatic socket/lock cleanup in `finally`.
- **Testable** — inject a custom `connect` socket function for deterministic unit tests without network calls.

## Installation

```bash
npm install cf-workers-smtps
```

## Quick Start (Cloudflare Workers + Gmail App Password)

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
      defaultFrom: `Open Vichar <${env.SMTP_USER}>`,
      ehloDomain: "example.com",
    });

    const result = await mailer.send({
      to: "reader@example.com",
      subject: "Your verification code",
      text: "Your 6-digit code is 482910.",
      html: "<p>Your 6-digit code is <strong>482910</strong>.</p>",
    });

    return Response.json({ ok: true, messageId: result.messageId });
  },
};
```

### One-Shot Helper

```ts
import { sendSmtpsEmail } from "cf-workers-smtps";

await sendSmtpsEmail({
  host: "smtp.fastmail.com",
  auth: { user: "bot@example.com", pass: env.SMTP_PASS, method: "PLAIN" },
  message: {
    from: { name: "Open Vichar", email: "bot@example.com" },
    to: ["alice@example.com", "bob@example.com"],
    bcc: "audit@example.com",
    replyTo: "support@example.com",
    subject: "Welcome to Open Vichar · विचार",
    text: "Thanks for joining!",
  },
});
```

## Requirements & Notes

- **Cloudflare Workers**: Requires `compatibility_date >= "2023-05-15"` for `cloudflare:sockets`. Note that Cloudflare Workers permits outbound TCP on port `465` (implicit TLS SMTPS), while port `25` is blocked.
- **Gmail**: Enable 2-Step Verification on your Google account, generate an App Password, and connect to `smtp.gmail.com:465`. Spaces in the 16-character App Password are stripped automatically unless `stripPassWhitespace: false` is set.
- **Error Handling**: Catch `SmtpsError` to inspect `err.stage` (`"validation" | "connect" | "greeting" | "ehlo" | "auth" | "envelope" | "data" | "timeout"`), `err.code`, and `err.response`.

## Development

```bash
npm install
npm run check         # typecheck + prettier + eslint + vitest + build + pack:smoke
npm run test:coverage # run unit tests with V8 coverage thresholds
```

## License

MIT © [Yash Kaushik](https://github.com/yashqn)
