# Security

Fabric is used by students, so we take security reports seriously.

## Reporting a problem

Please **don't open a public issue** for a security problem. Use GitHub's
[private vulnerability reporting](../../security/advisories/new) for this repository instead,
with steps to reproduce and the impact you expect. You'll get a reply within a week.

## What's in place

- Passwords hashed with scrypt; session tokens stored only as SHA-256 hashes
- `httpOnly`, `SameSite=Lax` session cookies, `Secure` in production
- Origin checks and JSON-only bodies on every state-changing request (CSRF protection)
- Strict Content Security Policy and security headers (Helmet)
- Rate limits on sign-up, login, class joins, tutorial checks and builds
- Input validation with zod on every route; project size limits
- FPGA builds run in WebAssembly on worker threads with time, queue and memory limits; no
  user input reaches a shell
- The Docker image runs as an unprivileged user

## Supported versions

Only the latest commit on `main` is supported.
