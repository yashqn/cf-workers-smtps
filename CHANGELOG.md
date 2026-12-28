# Changelog

All notable changes to `cf-workers-smtps` will be documented in this file.

## [0.1.0] - 2026-12-28

### Added

- Initial release extracted from Open Vichar's Cloudflare Workers backend.
- Zero-dependency RFC 5321 SMTPS (implicit TLS / port 465) client over `cloudflare:sockets` (`createSmtpsClient`, `sendSmtpsEmail`).
- `AUTH LOGIN` (default, with automatic Gmail App Password whitespace stripping) and `AUTH PLAIN`.
- RFC 5322 / MIME builder (`buildMimeMessage`) with UTF-8 Base64 subjects/display names, 76-char RFC 2045 Base64 wrapping, `multipart/alternative` (plain text + HTML), `cc` / `bcc` envelope handling, CRLF header-injection hardening, and RFC 5321 dot-stuffing.
- Typed `SmtpsError` with protocol stage, SMTP status code, and timeout protection.
- GitHub Actions CI, OIDC npm Trusted Publishing release workflow, and GitHub Project #3 automation.
