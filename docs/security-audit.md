# Security audit, 1 December 2026

For the current publication checks and further fixes, see [the public-release audit of 4 December 2026](public-release-audit.md).

A review of the whole repository (server, web pages, app, deployment) against common web and API risks (OWASP Top 10 and the OWASP API Security Top 10), with fixes made and tested in the same change. Severity reflects impact and how easily it could be exploited in this project's setting: a public game server at a conference, players on shared Wi-Fi, referees with a secret token.

## Summary

Fourteen findings: one high, eight medium, five low. All high and medium findings are fixed, each with an automated test; the low ones are fixed or recorded below as accepted risks. Seven tests were added (65 in the server, 80 in total), and every page was checked in a browser under the new Content Security Policy with no violations.

The design held up well. The server is authoritative; messages are validated against schemas; the referee token is compared in constant time; file serving resists path tricks; everything shown from players or programmes was already escaped; secrets are random and long; and the containers already ran as a non-root user.

## Findings

| # | Finding | Severity | Status |
| --- | --- | --- | --- |
| 1 | The app sent all its profile tokens, for every server, to any server a join link named | High | Fixed |
| 2 | An empty `ADMIN_TOKEN` matched an empty token, opening the referee console | Medium | Fixed |
| 3 | No limit on guessing the referee token | Medium | Fixed |
| 4 | Programme import could be redirected into private networks (server-side request forgery) | Medium | Fixed |
| 5 | Rate limits trusted a forgeable `X-Forwarded-For` header | Medium | Fixed |
| 6 | No security headers or Content Security Policy from the application; any site could call the API from a browser (CORS `*`) | Medium | Fixed |
| 7 | An error after a response had started could crash the server | Medium | Fixed |
| 8 | No limits on WebSocket connections or message rates; unbounded queue sign-ups and automatic profiles | Medium | Fixed |
| 9 | A recovery-code link could silently replace the games on a phone or browser | Medium | Fixed |
| 10 | Requesting a directory caused a server error | Low | Fixed |
| 11 | Unbounded search text | Low | Fixed |
| 12 | Containers kept default Linux capabilities | Low | Fixed |
| 13 | Three moderate audit findings in Expo's build tooling (`minimatch` through `@expo/fingerprint`) | Low | Fixed 2 December 2026, see below |
| 14 | Player and recovery tokens are stored unhashed on the server | Low | Accepted, see below |

### 1. The app leaked profile tokens to other servers (High)

**What:** on joining a game or the booth queue, the app sent every profile token it held, across all conferences and servers, to the server named in the link. A crafted join link or QR code pointing at another server would have collected them; with a token, anyone could read that player's games and change their profile.

**Fix:** tokens are stored per server (`origin|event`) and only ever sent to the server that issued them; queue places likewise (`apps/mobile/src/runtime.ts`). The web pages were not affected, as browsers keep storage per site.

### 2. Empty referee token (Medium)

**What:** `ADMIN_TOKEN=` (set but empty, easy in a `.env` file) produced an empty token, which matched an empty `Authorization` header. The template's placeholder (`change-me`) would also have worked as a real password.

**Fix:** empty values get a random token (printed at startup); placeholders and common values refuse to start; short tokens print a warning (`src/security.ts`, `adminTokenFrom`). Test: `security.test.ts`.

### 3. Guessing the referee token (Medium)

**Fix:** 20 wrong tokens per address per 10 minutes, then `429` until the window passes. Test: `security.test.ts`.

### 4. Server-side request forgery in programme import (Medium)

**What:** only referees can import, but the import fetched any `https://` address and followed redirects, including to plain `http://` and to private addresses such as DigitalOcean's metadata service (`169.254.169.254`). A feed's `version.json` could also redirect the fetch.

**Fix:** `fetchPublic` resolves every name and refuses private, loopback, link-local, carrier-grade NAT and multicast addresses (IPv4 and IPv6), refuses anything but `https`, and checks each redirect itself (at most three). Test: `security.test.ts`.

### 5. Forgeable client address (Medium)

**What:** the rate limit on recovery codes used the first `X-Forwarded-For` value, which a client can set, so the limit could be dodged.

**Fix:** the server trusts `X-Forwarded-For` only with `TRUST_PROXY=1` (set in the production Compose file, where Caddy is the only way in), and then uses the last entry. Caddy was checked to replace a forged header with the real client address.

### 6. Headers, Content Security Policy and CORS (Medium)

**What:** security headers came only from Caddy, so other setups had none; nothing stopped another site framing the referee console; and every response, including the referee API, allowed any origin (`Access-Control-Allow-Origin: *`). The API needs the token, so CORS alone was not exploitable, but it granted more than needed.

**Fix:** every response carries `nosniff`, a strict referrer policy, `X-Frame-Options: SAMEORIGIN`, `Cross-Origin-Opener-Policy` and a `Permissions-Policy` allowing only the camera. HTML pages get a Content Security Policy: scripts only from the server or as the page's own inline scripts by SHA-256 hash, `frame-ancestors 'self'`, `object-src 'none'`, `base-uri 'none'`. Cross-origin access is no longer granted (all pages are same-origin; the app isn't subject to CORS).

### 7. Crash on late errors (Medium)

**What:** if a request failed after its response had started, the error handler tried to send a second response, throwing inside the handler; Node treats that unhandled rejection as fatal, so one request could stop the server.

**Fix:** the handler ends such responses instead (`res.destroy()`).

### 8. Resource limits (Medium)

**Fix:** at most 4,000 WebSocket connections, and 300 per address (generous because a conference's Wi-Fi may put everyone behind one address); game connections may send 40 messages a second on average, queue connections 5, or they are closed; the queue holds at most 600 active places; an event holds at most 25,000 player profiles; finished queue places are trimmed. Tests: `security.test.ts`.

### 9. Silent profile replacement (Medium)

**What:** opening a recovery-code link (in the app, or "Restore" on the web) replaced the phone's or browser's profile for that event without warning, so someone could swap your games for theirs and then see the games you played next.

**Fix:** both now ask before replacing a different profile already there.

### 10 to 12. Low

Directory requests under `/assets/` return `404`; search text is capped at 100 characters; containers drop all Linux capabilities and forbid privilege escalation (Caddy keeps only binding ports 80 and 443), and the server starts its TypeScript runner directly rather than through `npx`.

## Checked and found sound

- **Injection and XSS:** no database or shell; every value from players (names, topics, own lines) or imported programmes (titles, institutions, rooms) is escaped before it reaches HTML; notices and banners use plain text; links from programmes must be `https://`; the paper QR endpoint accepts only DOI and ACM Digital Library links.
- **Authentication:** constant-time token comparison; the console keeps the token in session storage only; the referee API uses a bearer header, so cross-site request forgery doesn't apply.
- **Input validation:** every WebSocket message is parsed against a Zod schema; message size limits (4 KB game, 2 KB queue); request body limits (64 KB, 60 MB for referee programme uploads).
- **Path traversal:** files are served only from `public/`, after normalising the path.
- **Secrets:** generated with `crypto.randomBytes` or `crypto.randomInt`; none in the repository or the image (`.env` and data are excluded); errors return a generic message without internals; tokens are not logged.
- **Game integrity:** shots are correlated and deduplicated; the server decides every hit; phones can't invent events.
- **Dependencies:** `npm audit` finds no known vulnerabilities in the server or web dependencies.

## Accepted risks and recommendations

1. **Expo build tooling advisories (finding 13), resolved 2 December 2026.** The three moderate audit findings were two advisories in `minimatch@10.2.6`, propagated to its parents `@expo/fingerprint` and `expo`: [glob-pattern amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [incorrect literal escaping](https://github.com/advisories/GHSA-c859-jr93-m5j4). The root `package.json` overrides only `@expo/fingerprint@0.22.0`'s `minimatch` to patched `11.0.8`. This crosses a major version, so fingerprint generation is checked on the mobile project. Remove the override once Expo uses a patched version; do not use `npm audit fix --force`, which currently proposes downgrading Expo to SDK 52.

   Install-script warnings are separate from these vulnerabilities. The root `allowScripts` policy approves the reviewed versions `esbuild@0.28.2` (prepares and validates its platform binary, with an npm download fallback) and `fsevents@2.3.3` (optional macOS watcher; npm reports a lockfile install-script marker, although the installed package has no install lifecycle script). Approvals are version-pinned so upgrades need review. Use `npm approve-scripts --allow-scripts-pending` to list unreviewed entries; with npm 11.21.3, unreviewed scripts still run by default, so the warning does not mean installation failed or scripts were blocked.
2. **Unhashed tokens at rest (finding 14).** Profile tokens and recovery codes are stored as issued in `DATA_DIR`, so anyone who can read the server's data volume could act as those players. The volume is only on the server, and holds nothing more sensitive than the scoreboard showed. Recommendation: store SHA-256 hashes of tokens and issue recovery codes once (shown at creation only), when there is time to change the profile flow.
3. **Bearer secrets.** Recovery codes and player cards work for whoever holds them, by design (no accounts). The pages tell players to keep recovery codes private; player cards expire after 10 minutes and work once.
4. **One referee token.** All referees share it, and it can't be revoked without a restart. Recommendation for larger events: individual referee accounts.
5. **Public programme search and game records.** Author search and finished games are public by design (the programme is public; game records hold what the scoreboard showed). Game codes are random, not secret.
6. **Scanner dependency (updated 4 December 2026).** The Arcade Controller Kit now uses a public HTTPS archive pinned to the same exact commit, with a SHA-512 integrity value in `package-lock.json`. Installs no longer resolve through GitHub SSH. Public archive availability is still an external dependency.
7. **Container base image** is pinned by tag (`node:22-slim`), not by digest. Recommendation: pin by digest and update deliberately, or let Dependabot propose updates.
8. **Local testing setup** publishes plain HTTP on port 8080 to the local network, for app development. Use it only on a trusted network ([LOCAL.md](../LOCAL.md)).

## How to re-run the checks

```bash
npm run check                    # typecheck and all tests, including security.test.ts
npm audit --omit=dev             # known vulnerabilities in production dependencies
```

Every push runs the typecheck and tests, builds the Docker image and checks that it starts (`.github/workflows/ci.yml`).
