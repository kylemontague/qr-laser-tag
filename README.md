<p align="center"><img src="docs/images/banner.jpg" alt="QR Laser Tag: Tag your colleagues. Celebrate their research. A comic illustration of academics in coral and blue QR bibs playing tag with handheld barcode scanners in a conference exhibition hall, watched by a crowd, with the scoreboard behind them." width="100%"></p>

# QR Laser Tag

**Tag your colleagues. Celebrate their research.** Laser tag with barcode scanners that puts CHI research on the big screen.

QR Laser Tag turns a conference into a game of tag that celebrates the community's research. Players aim handheld barcode scanners at QR codes printed on each other's bibs; the app on their phone, locked in a pocket, links the scanner to a game server; and a shared scoreboard shows every hit to everyone nearby, with the players' papers, talks and institutions.

Built for CHI 2027 (an Interactive Demo and the CHI Digital Experience Competition), but it works with any SIGCHI conference programme.

![The try-it page in the CHI 2027 theme: the scoreboard under a yellow bridge, a join code and two practice players' bibs](docs/images/try-page.png)

**Try it in two minutes:** run it locally ([Quick start](#quick-start)), open `/try` on a laptop, scan the join code with your phone and aim its camera at a bib on the screen. No app, scanner or account needed.

## Features

### The game

- **Two teams, scanning as the only gesture.** Scan the scoreboard to join, scan your own bib to get your number and team, scan opponents to tag them. Hits from behind count for more.
- **Cheap, everyday hardware.** Consumer Bluetooth barcode scanners (Netum NT-1228BL, through the open-source [Arcade Controller Kit](https://github.com/kylemontague/arcade-controller-kit)), printed QR bibs and players' own phones. No arena infrastructure beyond Wi-Fi.
- **An authoritative server.** Health, ammo, respawns, scoring and timing are decided on the server; phones only play feedback, so a dropped connection never invents a hit.
- **Plays with the phone locked.** The app keeps the scanner connected and plays sounds and vibration with the screen off (Android background service; iOS experimental).

### Connected to the conference

- **Every hit introduces someone's research.** The scoreboard card shows the shooter's taunt, how the two players are connected (co-authors, same institution, same topic, rival home venues), the hit player's last words and their paper, with award, talk time, room and a QR code to the ACM Digital Library.
- **Talks get promoted.** Last words plug the player's next talk: *"Who's going to present 'Designing for Slow Play' tomorrow at 10:30?"*
- **Past proceedings too.** Players link their papers from this conference and earlier SIGCHI venues, confirming each entry themselves. Attendees without papers can champion someone else's.
- **Humour about academic life, reviewed by people.** 136 lines about reviews, deadlines and citations, drafted with an AI assistant and signed off by the organisers (107 approved). Players' own lines appear only after a referee approves them.
- **A closing ceremony.** Each game ends as its own proceedings: awards (Most Cited for the player hit most, the Resubmission Award, Best Newcomer…), then credits rolling through every player's papers, longer for those who played well.

  ![The closing ceremony in the CHI 2027 theme: the Best Paper Award, with the winner's paper and its QR code](docs/images/closing-ceremony-chi2027.png)

- **Play history.** Every player can look back at their games: the timeline of hits, their stats, and the people they played with or against, with their papers.

![A hit card on the scoreboard in the CHI 2027 theme: the taunt, the co-author connection, and the paper with its award, talk time, room and QR code](docs/images/theme-chi2027-dark.png)

### Running a booth

- **A queue on the scoreboard.** Short games back to back; watchers scan a code to sign up, see when their game starts, and are buzzed when it's their turn, even with the phone locked. No-shows lose their place; people "happy to fill a gap" take it early.
- **Tunable at the venue.** Game length, changeover, call and check-in times, team size (3 means 3v3) and automatic starts are settings in the referee console; upcoming games re-plan at once.
- **Booth phones.** Players without the app borrow a booth phone: it scans their player card and plays the game as them, then forgets them.
- **Try it.** An always-open practice game at `/try` for judges and visitors, with two practice players to tag.
- **Wears the event's colours.** Organisers choose the event's look when they set it up, with a ready-made CHI 2027 theme. The scoreboard, players' pages and the app all wear it, so the game feels part of the conference. Every theme must pass WCAG AA contrast checks.

![The app in the CHI 2027 theme: the lobby, in game, your turn in the booth queue, and your games](docs/images/app-chi2027.png)

| The scoreboard in light mode | Browser pages: try it, link your papers, player card, a game's history |
| --- | --- |
| ![The scoreboard in the CHI 2027 theme, light mode](docs/images/theme-chi2027-light.png) | ![Web screens](docs/images/web-screens.png) |

## Quick start

You need **Node 22** (see `.nvmrc`) and, for the HTTPS setup phones need, **Docker Desktop**.

### On one computer (no phone)

```bash
npm install
npm run check                       # typecheck everything and run the 90 tests
ADMIN_TOKEN=local npm start         # builds the web pages, serves http://localhost:8080
```

Open `http://localhost:8080/try` for the practice game (the laptop's own camera works on `localhost`), or `http://localhost:8080/admin` (token `local`) for the referee console.

### With phones on your Wi-Fi

Phone browsers only allow the camera over HTTPS, so this runs the server with Caddy and a local certificate:

```bash
./deploy/local/start.sh             # macOS or Linux; on Windows: .\deploy\local\start.ps1
```

It prints the addresses to open; install its test certificate on each phone once. **[LOCAL.md](LOCAL.md)** has the step-by-step guide.

### Testing

**[TESTING.md](TESTING.md)** explains the automated tests and walks through manual tests: the try-it page, a booth with a queue, the conference features with sample data, and the app (including its built-in simulator, so no scanner is needed).

## Documentation

| Guide | What it covers |
| --- | --- |
| [TESTING.md](TESTING.md) | Automated tests and step-by-step manual tests |
| [LOCAL.md](LOCAL.md) | Running on your computer for phones on your Wi-Fi (Docker Desktop) |
| [DEPLOY.md](DEPLOY.md) | Hosting on a server (DigitalOcean, Docker, Caddy with automatic HTTPS) |
| [docs/how-it-plays.md](docs/how-it-plays.md) | Joining, teams, rules and the referee console |
| [docs/conference.md](docs/conference.md) | Events, programme import, profiles, scoreboard messages, ceremony, history, privacy |
| [docs/theming.md](docs/theming.md) | Theming an event: presets including CHI 2027, colours, typefaces, logos, contrast checks |
| [docs/booth.md](docs/booth.md) | The queue, its settings, player cards, booth phones, notifications, the try-it arena |
| [docs/app.md](docs/app.md) | Building the app, screen-off play, push notifications, app links |
| [docs/scanners.md](docs/scanners.md) | Netum scanners, the Arcade Controller Kit, counting missed shots, adding scanners |
| [docs/architecture.md](docs/architecture.md) | Packages, protocol, design principles, data storage |
| [SECURITY.md](SECURITY.md) | How it is protected, a deployment checklist, and reporting vulnerabilities |
| [docs/security-audit.md](docs/security-audit.md) | The security audit of 1 December 2026: findings, fixes and accepted risks |
| [docs/performance.md](docs/performance.md) | The performance review: measurements, what changed, and how to benchmark |
| [docs/ui-audit.md](docs/ui-audit.md) | The interface and accessibility audit: findings and fixes |

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/protocol` | Message schemas (Zod), bib code format, game rules. Shared by everything. |
| `packages/controller` | Controller events and commands, the simulator, the Bluetooth adapter and scanner profiles. |
| `packages/gateway` | Phone logic shared by the app and the browser: game connection, resume, heartbeats, shot tracking. |
| `packages/server` | Game engine, conference features (`src/proceedings/`), WebSocket and REST, and the web pages in `public/`. |
| `apps/mobile` | The Expo (React Native) app for Android and iOS. |
| `apps/web` | Source of the browser pages: try it, the booth queue, play history. |
| `deploy` | Docker Compose and Caddy, for a server (`deploy/`) or your own Wi-Fi (`deploy/local/`). |

## Status

A working prototype. The server, web pages and conference features are covered by automated tests and have been run end to end in browsers. The apps build for Android and iOS but have not yet been tested on phones with a live scanner; screen-off play, notifications on locked phones and push delivery need that testing. See [TESTING.md](TESTING.md#known-limits).

## How to cite

If you use QR Laser Tag in teaching, research or an event, please cite it. GitHub's **Cite this repository** button (from [CITATION.cff](CITATION.cff)) gives the reference in APA and BibTeX. A paper describing the work is in preparation for CHI 2027.

## Licence

QR Laser Tag is **free software**: [GNU Affero General Public License v3.0](LICENSE) (version 3 only), with [additional terms](ADDITIONAL-TERMS.md). In short:

- **Use it, study it, change it and share it freely**, including for teaching, research and events.
- **It stays free.** If you share a modified version, or run one as a service that people use over a network, you must make its source code available to them under the same licence.
- **Keep the credit.** Every version must keep the visible "QR Laser Tag · free software (AGPL-3.0) · Source code" credit, and modified versions must be marked as modified.
- **Commercial licences** for uses the AGPL doesn't suit may be available from the copyright holders on request.

When you deploy it, set `SOURCE_URL` to where your version's source is published; every page's credit links there through `/source`. Contributions are welcome under the terms in [CONTRIBUTING.md](CONTRIBUTING.md).

Scanner support builds on the [Arcade Controller Kit](https://github.com/kylemontague/arcade-controller-kit), which remains under the Apache License 2.0; see [NOTICE](NOTICE). Conference programme data from SIGCHI is licensed under CC BY-NC-SA 4.0. All people, institutions and papers in the screenshots and demo data are fictional. The banner illustration was created with an image-generation AI from the team's brief.

Claude (Anthropic) assisted with writing code, documentation and the draft scoreboard lines; the team reviewed all of it, and every scoreboard line was signed off before use.
