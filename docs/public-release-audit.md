# Public-release audit — 4 December 2026

Review of the source tree, all 22 reachable local Git commits, dependencies, server boundaries, native Android configuration, Docker packaging and evaluator instructions. The baseline was `01a5917`; this document describes the uncommitted preparation changes made after it. No GitHub push or repository-visibility change is part of these local checks.

## Findings and changes

| Finding | Impact | Resolution |
| --- | --- | --- |
| Unbounded printable-target loop for non-finite / very large numbers | High: an unauthenticated request could block the server | Validate safe integer ranges and finite size at the route and generator; reject malformed ranges with 400; cap generated sheets |
| No WebSocket error listener for oversized/invalid frames | High: emitted protocol errors could terminate the Node process | Attach error handling to both socket endpoints; regression sends oversized frames and verifies server health |
| Programme DNS checked separately from the actual fetch | Medium: DNS rebinding could reach a private service after passing the check | Pin each HTTPS connection to its approved address while retaining normal TLS hostname verification; revalidate every redirect |
| Hexadecimal IPv4-mapped IPv6 bypassed private-address detection | Medium: import could reach local addresses | Normalise mapped addresses and reject non-global / transition IPv6 ranges; regression includes loopback and metadata equivalents |
| Programme size checked after buffering an entire chunked response | Medium: an imported feed could exceed the intended memory bound | Count received bytes and terminate at 60 MiB; keep the existing import timeout |
| JSON responses lacked an explicit cache prohibition | Low: token-authenticated profile/admin responses should not be retained by shared caches | Send `Cache-Control: no-store` on JSON API responses; verify the header |
| Local Android trust configured in `src/main` | Medium: release builds from a LAN prebuild could retain user-CA trust and cleartext transport | Move it to `src/debug`, migrate old main resources/attributes, test idempotence and inspect the effective release manifest |
| Background-service module registered without its Android implementation in Git | Reproducibility: a fresh build silently lacked the advertised service | Include module build files, a non-exported connected-device service and Expo bridge; non-sticky service releases its bounded wake lock on stop |
| Scanner dependency resolved through GitHub SSH | Reproducibility and supply-chain verification | Use the same exact commit as a public HTTPS archive with a SHA-512 lockfile integrity value |
| Generated browser bundles tracked beside source | Stale build / review noise | Exclude generated entries and chunks; build them before root tests, startup and Docker packaging; retain hand-authored `events.js`, HTML, CSS and images |
| Narrow ignore rules, outdated docs and no ongoing secret scan | Publication hygiene | Broaden credential/build exclusions, add checksum-pinned Gitleaks CI, read-only workflow permissions and Dependabot; refresh main README, judge guide and testing instructions |

## Secrets, history and data

- Gitleaks 8.30.1 scanned all 22 reachable commits. Six alerts were reviewed: all were the same dummy referee token in `security.test.ts` and `themes.test.ts`. Exact historical fingerprints are in `.gitleaksignore`; there is no broad test-directory exemption. Current tests use an obvious non-secret token instead.
- A supplemental pattern scan of 912 reachable Git objects found no private keys, recognised GitHub/AWS/API credentials, credential-bearing HTTP URLs or personal home-directory paths. Tracked historical filenames contained no `.env`, signing keys, app binaries, backup archives or live `data/` files.
- The publication snapshot is also scanned separately for newly added files. Scanner captures remain attributed public protocol fixtures. The CUI 2026 programme fixture contains real **public** author/affiliation data under its stated CC BY-NC-SA 4.0 licence; no email/phone/password/token/address fields or email strings were found. Fictional sample data is used for Try Me and screenshots. The public fixture is retained because import tests depend on its real schema.
- Local environment files and live data are retained locally and excluded; deleting them is unnecessary for a Git push. Broader ignore rules cover environment variants, signing keys, mobile binaries, private service configuration, editor state and test-browser output. Docker additionally excludes these, archives and build directories.
- Commit author names/emails and intentionally public project credit remain part of normal Git history. The scan covers reachable local refs, not unknown remote branches, forks or third-party caches. No history rewrite was needed or performed.

## Verification

- **Fresh source snapshot on Node 22 in Linux:** `npm ci` and `npm run check` passed without Git or GitHub credentials. All **118 tests** passed (22 controller, 81 server, 8 gateway, 7 mobile); browser bundles were absent before the build. Typechecks passed across all workspaces. The final local suite also passed.
- **Dependencies:** full `npm audit` reported **0 known vulnerabilities** after the HTTPS archive change.
- **Secrets:** full-history Gitleaks passed with the six precisely reviewed historical dummy-token fingerprints; the final publication snapshot was separately checked for new files.
- **Android:** debug APK and release main manifest generated successfully from a regenerated project. Debug uses `@xml/qrlt_local_network`; release has neither that config nor an explicit cleartext opt-in. The restored service is present and `exported=false` in both variants.
- **Docker:** the image built, started healthy and served `/try`. A separate, isolated Compose stack verified the local root-certificate endpoint and an IP-based HTTPS handshake using that root with certificate verification enabled. Test services and their temporary data were removed afterward.
- **Browser:** Try Me scoreboard and join form loaded with no page errors. A synthetic camera stream containing a practice QR exercised the real decoder, fired a shot, reduced ammo from 20 to 19, increased score to 10 and produced a research hit card. This does not replace physical camera/scanner testing.
- **Other:** a real public HTTPS fetch passed through the DNS-pinned downloader; local Markdown file links and `git diff --check` passed. Unused mobile hit/elimination sound files and their unreachable playback entries were removed; phone sound policy tests remain in place.

Technical references for the fixes: [Node HTTPS request options](https://nodejs.org/api/https.html#httpsrequesturl-options-callback), [Android network security configuration](https://developer.android.com/privacy-and-security/security-config), [Android foreground service types](https://developer.android.com/about/versions/14/changes/fgs-types-required), [Gitleaks](https://github.com/gitleaks/gitleaks).

## Remaining limits and operational risks

- This is a source review and regression exercise, not an independent penetration test or a guarantee of zero risk. Dependency advisories are a point-in-time result.
- Profile/resume/recovery credentials are bearer secrets. Server-side profile/recovery values remain readable in the private data volume; protect backups and delete event data according to the stated retention policy. One shared referee token is still used.
- The server validates rules and scoring but cannot cryptographically prove that a client reported a genuine optical scan or hardware trigger. This is a social conference game, not an anti-cheat system for high-stakes competition.
- Public scoreboards, programme searches and finished-game records intentionally expose the data those screens show. Use fictional names for evaluation. Imported private programmes and live player records must never be committed.
- The local Compose setup publishes plain HTTP and uses `local` as its development referee token. Use a trusted LAN only; do not expose it to the internet. Public hosting must use the separate production Compose file, HTTPS, a random token, correct `PUBLIC_URL`/`SOURCE_URL` and restricted backend access.
- Node and Caddy container images use maintained tags rather than immutable digests. Dependabot is configured; deliberate dependency/image updates and rerunning checks are still necessary. The scanner archive has a pinned commit and integrity hash, but relies on public GitHub availability.
- Android builds and discovery/connection were exercised on a Pixel. Final physical pairing practice/audio, multi-controller handover, long screen-off sessions, locked-phone notifications and iOS hardware remain unverified. The newly restored Android foreground service compiles; its long-running behaviour needs device testing.
- The local TLS smoke test verifies the stack and IP-address TLS handshake, not certificate installation on every phone/OS. Windows launcher instructions are documented but were not executed on this macOS host.

## Before publication

1. Review `git diff` and the new files; commit the intended source/docs changes. Keep generated app projects, `node_modules`, local environment files and live event data excluded. No commit was created by this audit.
2. In GitHub settings, enable private vulnerability reporting and secret scanning/push protection where available. `SECURITY.md` refers reporters to private reporting; it must actually be enabled.
3. Set the repository description to: **“Conference laser tag with Bluetooth barcode scanners, QR bibs and a research-aware scoreboard. Includes a camera-based Try Me demo.”** Suggested topics: `qr-code`, `bluetooth`, `react-native`, `expo`, `human-computer-interaction`, `conference`, `game`.
4. Check the published credit, software citation, licence and third-party provenance reflect the team's intended attribution. Public programme data retains its separate terms; imported feeds are not relicensed by the application.
5. After pushing, ensure both CI workflows pass before directing judges to [JUDGES.md](../JUDGES.md). Set the deployed `SOURCE_URL` to the actual public source URL. No hosted demo URL or store listing is assumed by the guide.

Related: [SECURITY.md](../SECURITY.md), [earlier security audit](security-audit.md), [JUDGES.md](../JUDGES.md).
