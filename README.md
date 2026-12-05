<p align="center"><img src="docs/images/banner.jpg" alt="Academics in QR bibs playing tag with handheld scanners at a conference, with the scoreboard behind them." width="100%"></p>

# QR Laser Tag

**Tag your colleagues. Celebrate their research.** A conference game played with barcode scanners and printed QR bibs, where every hit introduces someone's research on a shared scoreboard.

Players carry a Bluetooth scanner connected to their phone. They scan opponents' bibs to tag them; the server decides damage, ammo, respawns and scores. The scoreboard pairs the action with papers, institutions, co-author connections and upcoming talks. A closing ceremony celebrates the players and their work.

Built for CHI 2027's Interactive Demo and Digital Experience Competition, with support for other SIGCHI programmes. This is a research prototype; it is not an official ACM/SIGCHI service.

**Competition judges: start with [JUDGES.md — Try Me](JUDGES.md).** It walks through a laptop demo, a phone browser on local Wi-Fi, a scripted match and the optional Android/scanner route. The browser demo needs no native app, scanner or account.

![The Try Me page, with its scoreboard, join code and practice bibs](docs/images/try-page.png)

## Run it locally

Install **Node.js 22** (see [.nvmrc](.nvmrc)), then open a terminal in this directory:

```bash
npm ci
npm start
```

Open **http://localhost:8080/try** for the practice game. The server prints a random referee token for **http://localhost:8080/admin**. Leave the terminal running; stop with **Ctrl+C**. Dependencies come from npm and one commit-pinned, integrity-checked public GitHub archive; no GitHub account or SSH key is required.

A webcam works on `localhost`. For phone browsers, use local HTTPS:

```bash
./deploy/local/start.sh
```

Windows: `.\deploy\local\start.ps1`. This needs Docker Desktop. Follow [LOCAL.md](LOCAL.md) to trust the local test certificate on your test devices. The script prints your LAN address: **HTTPS on 8443**, plain HTTP/WebSocket on **8080**, certificate download on **8081**. Use this setup only on a trusted network.

The demo includes fictional people and papers. Live profiles and game records are written to ignored `data/` (or a Docker volume); no real event data is needed to try the project.

## What it does

- **Two-team tag:** join by QR, register a bib, tag opponents, reload and respawn. Front and back hits can have different damage. The server validates input and decides game outcomes.
- **Research on the scoreboard:** paper cards, awards, talk times and rooms, institutions, topics and relationships. Players select the papers they claim; staff verify the claim at the event before it appears publicly. Players can also recommend another paper.
- **Conference proceedings:** import known conference feeds or files, inspect source metadata and warnings, refresh safely on a schedule, and roll back to the previous snapshot. Author links are saved only by explicit selection and may be carried across events with a separate private ownership credential.
- **A booth queue:** sign-up, check-in, no-show replacement, gap filling and short games back to back; booth phones can be loaned to players.
- **An ending worth watching:** awards, research credits and personal game history.
- **Event theming:** a house style and CHI 2027 preset across web and native screens, with contrast checks.
- **Simple controller pairing:** discover a compatible Netum, identify it with loud cues, then scan a phone-specific practice target and test one miss. Gameplay mutes the scanner and uses phone sound; returning it restores high volume and releases the connection.
- **A camera-based Try Me:** the same server and phone/game logic, without special hardware. Keep the browser screen open during play.

![A scoreboard hit card connecting players and their research](docs/images/theme-chi2027-dark.png)

## Native apps and hardware

The Expo / React Native app targets Android and iOS. It needs a **development build**, not Expo Go, because Bluetooth and local native modules are required. For Android on a trusted local network:

```bash
cd apps/mobile
QRLT_LOCAL_DEV=1 npx expo run:android --device --port 8082
```

Install Android Studio, its SDK and a compatible Java runtime first. On PowerShell, set `$env:QRLT_LOCAL_DEV="1"` before the Expo command. Debug-only network configuration permits the local certificate and plain WebSockets; release builds exclude it. Metro uses port 8082 here to avoid the local certificate server on 8081.

The supported scanner profile is the **Netum NT212 family**, tested with the NT-1228BL using the [Arcade Controller Kit](https://github.com/kylemontague/arcade-controller-kit). Connection validation checks its GATT channels and module reply; an advertised name alone is insufficient. Event staff prepare BLE mode and trigger reporting once, then each player completes the short practice.

See [docs/app.md](docs/app.md) for builds, app links, notifications and screen previews; [docs/scanners.md](docs/scanners.md) for hardware setup and limitations. No App Store / Play Store release is supplied by this repository.

Event staff can configure named verifier credentials with `VERIFIER_TOKENS` and research consent/export through the `RESEARCH_*` variables. Research export is disabled by default; do not enable it until the owner has approved the research process and exact consent text. See [.env.example](.env.example) for safe placeholders.

## Development and validation

```bash
npm run check          # typecheck, build browser assets, run all tests
npm run build:server   # bundle the server for deployment
npm audit              # current npm advisory check
```

Browser bundles are generated from `apps/web/src` and intentionally excluded from version control. `npm start`, `npm test` and Docker build them before use. Hand-authored HTML, styles, images and `public/assets/events.js` remain tracked.

CI runs checks, dependency audit, a Docker build/start smoke test and a full-history secret scan. Dependabot checks npm packages, Docker and GitHub Actions. See [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes.

## Project status

The server, browser workflows, controller protocol, pairing logic and phone sound policy have automated tests. Android builds and discovery/connection have been exercised on a Pixel with a Netum. Full physical pairing practice, the final audio lifecycle, multiple scanners, prolonged screen-off play and locked-phone notifications still need hardware validation. iOS hardware behaviour remains unverified. The gallery contains sample-state previews, not evidence of those physical tests.

This audit is not a guarantee that the prototype has no vulnerabilities. Read [SECURITY.md](SECURITY.md) and the [public-release audit](docs/public-release-audit.md) before hosting it for others. The LAN configuration uses a development referee token and exposes plain HTTP; [DEPLOY.md](DEPLOY.md) describes public HTTPS hosting with a random secret and a private backend.

## Documentation

| Guide | What it covers |
| --- | --- |
| [JUDGES.md](JUDGES.md) | Competition evaluation: Try Me on a computer, phone browser, scripted match and Android |
| [LOCAL.md](LOCAL.md) | Local Wi-Fi, Docker, HTTPS certificates and connection troubleshooting |
| [TESTING.md](TESTING.md) | Automated and manual checks, queue, profiles and hardware limits |
| [DEPLOY.md](DEPLOY.md) | Public server deployment and backups |
| [docs/how-it-plays.md](docs/how-it-plays.md) | Joining, rules, teams and referee controls |
| [docs/conference.md](docs/conference.md) | Programme imports, player profiles, messages, ceremony and privacy |
| [docs/booth.md](docs/booth.md) | Queue settings, loaner phones and player cards |
| [docs/app.md](docs/app.md) | Native builds, screen-off behaviour, push and app links |
| [docs/scanners.md](docs/scanners.md) | Supported Netum protocol and event-team preparation |
| [docs/architecture.md](docs/architecture.md) | Packages, protocol and data storage |
| [docs/theming.md](docs/theming.md) | Event presets, fonts and contrast checks |
| [SECURITY.md](SECURITY.md) | Reporting vulnerabilities, protections and deployment checklist |
| [docs/public-release-audit.md](docs/public-release-audit.md) | Publication checks, fixes, evidence and remaining risks |

## Repository layout

| Path | Purpose |
| --- | --- |
| `packages/protocol` | Shared message schemas, game rules and QR formats |
| `packages/controller` | Scanner protocol, compatibility checks, pairing practice and simulator used by tests/gallery |
| `packages/gateway` | Shared game connection, resume, heartbeat and shot tracking |
| `packages/server` | Authoritative game engine, conference features, web pages and API |
| `apps/web` | Camera player, profiles, queue and history browser source |
| `apps/mobile` | Native app, Expo modules and screen gallery |
| `deploy` | Production and local Docker/Caddy configurations |

## Licence, credit and data

[GNU AGPL v3.0 only](LICENSE), with [additional terms](ADDITIONAL-TERMS.md) covering attribution and marking modified versions. Keep the visible source credit and set `SOURCE_URL` to your published source when deploying. [CONTRIBUTING.md](CONTRIBUTING.md) explains contribution terms. GitHub can generate a software citation from [CITATION.cff](CITATION.cff).

The Arcade Controller Kit and its captured scanner fixtures remain Apache-2.0. The public CUI 2026 programme fixture retains its CC BY-NC-SA 4.0 terms; other demo people and papers are fictional. See [NOTICE](NOTICE) and the fixture provenance. Do not commit imported private programmes, live player records, recovery codes, signing keys or environment files.

The banner illustration was AI-generated from the team's brief. AI assistants helped write code, documentation and draft scoreboard lines; organiser review and moderation are part of the message workflow.
