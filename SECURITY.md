# Security

## Reporting a vulnerability

Please report security problems privately, through the repository's **Security → Report a vulnerability** (GitHub private vulnerability reporting), rather than in a public issue. We aim to reply within a week. Include what you found, how to reproduce it, and what it affects.

## Supported versions

Fixes go into `main`. There are no maintained older releases yet.

## How the system is protected

| Area | Protection |
| --- | --- |
| Referee console | A single secret token (`ADMIN_TOKEN`), compared in constant time and kept only for the browser session. Empty or placeholder tokens are refused; 20 wrong tries per address per 10 minutes, then refused. |
| Players | No accounts or passwords. Each player's phone holds random tokens (144 to 192 bits) for its profile and queue place. Recovery codes (50 bits) and player cards (30 bits, 10 minutes, single use) are limited to 30 tries per address per 10 minutes. |
| Game rules | Decided only on the server; every message is validated against a schema and deduplicated. |
| Web pages | A strict Content Security Policy (scripts only from the server or by hash), framing only by the same site, `nosniff`, a strict referrer policy and camera-only permissions. Everything from players or imported programmes is escaped before display. No cross-origin access is granted. |
| Programme import | Referee only; public internet only (private, local and cloud-metadata addresses refused, also after redirects); size and time limits. |
| Denial of service | Request body limits; WebSocket message size and rate limits; connection limits overall and per address; ceilings on queue sign-ups and player profiles per event. |
| Transport | HTTPS with automatic certificates and HSTS through Caddy; secure WebSockets. |
| Containers | Non-root user, all Linux capabilities dropped (Caddy keeps only binding ports 80 and 443), no privilege escalation, no secrets in the image. |
| Code | Typecheck and tests on every push; dependencies audited (see [docs/security-audit.md](docs/security-audit.md)). |

## Deployment checklist

- [ ] `ADMIN_TOKEN` is long and random (`openssl rand -hex 24`), and only referees know it.
- [ ] The game server is reachable only through Caddy (the production Compose file publishes only ports 80 and 443). Set `TRUST_PROXY=1` only in that arrangement.
- [ ] `PUBLIC_URL` is the public address, so QR codes never point anywhere else.
- [ ] `SOURCE_URL` points at your version's source code (AGPL).
- [ ] The firewall allows only 22, 80 and 443, and SSH uses keys.
- [ ] Back up the data volume (`deploy/backup.sh`); it holds profiles and game records.
- [ ] Delete events and profiles after the conference, as players were told.
- [ ] For local Wi-Fi testing (`deploy/local`), use a trusted network: port 8080 is published without HTTPS for app development.

## Public repository hygiene

Keep `.env*`, signing keys, private programme exports, player data and backups out of Git and Docker build contexts. Only `.env.example` templates should be published. A full-history Gitleaks scan runs in CI; exact historical dummy test tokens are documented in `.gitleaksignore`. Enable GitHub private vulnerability reporting and secret scanning in repository settings before publication. The latest review and remaining limits are in [docs/public-release-audit.md](docs/public-release-audit.md).

## Known limitations

See [docs/security-audit.md](docs/security-audit.md#accepted-risks-and-recommendations).
