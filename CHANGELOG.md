# Changelog

All notable changes to `cf-workers-smtps` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-30

### Changed

- Rewrote `README.md` with complete API reference tables, provider setup matrix, error-stage guide, security notes, and standalone examples.
- Replaced project-specific test fixtures with generic RFC 2606 example domains (`example.com`).
- Removed external project-board automation workflow so the repository remains fully standalone.

## [0.1.0] - 2026-12-28

### Added

- Initial standalone release.
- Zero-dependency RFC 5321 SMTPS (implicit TLS / port `465`) client over `cloudflare:sockets` (`createSmtpsClient`, `sendSmtpsEmail`).
- `AUTH LOGIN` (default, with automatic App Password whitespace stripping) and `AUTH PLAIN`.
- RFC 5322 / MIME builder (`buildMimeMessage`) with UTF-8 Base64 subjects and display names, 76-character RFC 2045 Base64 wrapping, `multipart/alternative` (plain text + HTML), `cc` / `bcc` envelope routing, CRLF header-injection hardening, and RFC 5321 dot-stuffing.
- Typed `SmtpsError` with protocol stage, SMTP status code, server response, and per-operation timeout protection.
- GitHub Actions CI and OIDC npm Trusted Publishing release workflow.
