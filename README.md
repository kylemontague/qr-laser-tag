# QR Laser Tag

Prototype implementation of the *QR Code Laser Tag* architecture (v0.1): an authoritative game server with a referee console and scoreboard, a versioned game protocol, a hardware-independent controller layer, an Expo (React Native) gateway app for Android and iOS, and a browser-based camera mode for trying it out.

**How it is played.** Every game is two teams against each other. Players use the installed app with a handheld barcode scanner, so the phone stays locked in a pocket while they move; the app keeps the scanner connected and plays sounds with the screen off. The browser offers only a camera "try it" mode (the screen must stay on), for judges, spectators and quick demos. Players without the app can borrow a booth phone using their player card.

```mermaid
flowchart LR
  subgraph phone[Mobile app · apps/mobile]
    C[Controller adapter<br/>BLE GATT or simulator] --> T[ShotTracker]
    T --> G[GameClient]
    G --> F[Audio + haptics]
  end
  S[Scanner] <-->|BLE| C
  G <-->|WebSocket, protocol v1| E[GameSession engine<br/>packages/server]
  W[Camera play page /play] <-->|same protocol| E
  E --> D[Scoreboard /display/CODE]
  A[Referee console /admin] --> E
```

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/protocol` | Message schemas (Zod), target code format, game rules and rule validation. Shared by everything. |
| `packages/controller` | Logical controller events and commands, the simulator, a BLE GATT adapter, the trigger verifier, and scanner profiles. The Netum profile is built on Arcade Controller Kit's protocol code. |
| `packages/gateway` | Platform-free phone logic: `GameClient` (WebSocket, resume, heartbeats, link statistics) and `ShotTracker` (controller events to protocol). Used by the app and the camera page. |
| `packages/server` | Game engine, WebSocket and REST transport, and the web pages in `public/`: referee console, scoreboard, camera play. Also the practice-dummy bot and target sheets. |
| `apps/mobile` | Expo app: join, scanner pairing and BLE inspector, game screen, simulator, pocket mode, screen-off play and diagnostics. `modules/qrlt-keepalive` is the Android foreground service. |
| `apps/web` | Source of the browser pages, bundled into `packages/server/public/assets/`: the camera try-it page (`play.ts`), the booth queue (`queue.ts`) and play history with player cards and recovery codes (`history.ts`). |
| `deploy` | Docker Compose with Caddy for automatic HTTPS. |

## Quick start

Requires Node 22+.

```bash
npm install
npm test                                   # 35 tests, including replays of real scanner captures
ADMIN_TOKEN=changeme npm run server        # builds the camera page, then starts on :8080
```

Then open `http://localhost:8080/admin`, sign in with the token, and set up a game. The console shows the game code, players, their vests and controllers, and lets you change teams and rules (until the start), remove players, and start or end the game. It links to the scoreboard (for a TV or projector), the camera player link, and printable target sheets.

To test alone, add a practice dummy wearing vest 99 and shoot at its code:

```bash
npm run bot -w @qrlt/server -- <GAME_CODE> 99
```

Target sheets come from `/targets?vests=1-12&arena=AMMO1&size=18` on the server, or `npm run targets -w @qrlt/server -- --vests 1-12 --out targets.html`.

### How players join

1. The referee creates a game and opens the scoreboard. Before the start it shows a **join code**: a QR code for a web address such as `https://lasqr.sigchi.app/join/3D1F57`, which carries both the server and the game.
2. Players scan it with the app (**Scan a code**), or with the phone's own camera, which opens the app if installed (app links) or a browser page leading to the app.
3. Names are asked for once and remembered on the device.
4. Each player connects their scanner and **scans their own vest**. That sets their vest number and, depending on the referee's choice, their team:
   - **From the vest they scan** (default for new games): the referee lists which vests belong to which team, e.g. `red: 01-06` and `blue: 07-12`. A vest not on the list is refused with a message.
   - **Players choose**: team buttons appear in the lobby.
   - **Balanced automatically**: the server evens out team sizes.
   The referee can move anyone, and anyone still without a team at the start is placed automatically. Vests can't be changed once a game is running.
5. Players tap **I'm ready**. The scoreboard shows who has joined, by team, and who is ready.

Teams are mapped on the server rather than printed into the vest codes, following the design document's rule that a code identifies a target and carries no game information, so a vest can change team between games without reprinting. Target sheets printed from the console (`/targets?session=CODE`) carry a team-coloured band to help sort the kit.

The join code uses the address the scoreboard was opened on. If that is `localhost`, the server substitutes its own network address so phones can reach it; set `PUBLIC_URL` to choose the address explicitly. Behind a proxy, `X-Forwarded-Host` and `X-Forwarded-Proto` are used.

### Mobile app

BLE needs native code, so use a **development build**, not Expo Go.

```bash
cd apps/mobile
npx expo install --check
npx expo run:android          # or: npx expo run:ios (needs Xcode on a Mac)
```

Join with `ws://<your-computer's-LAN-IP>:8080/ws` (or `wss://lasqr.sigchi.app/ws` when deployed, which is the app's default), the game code and a vest number.

### Proceedings mode (experimental branch)

On the `proceedings-mode` branch, games can belong to a **conference event** with an imported programme, so the scoreboard celebrates players' research as they play.

1. **Create an event** in the referee console (Conference events, then Set up a new event).
2. **Import the programme:** upload a SIGCHI programme export (schemeVersion 7, as for CUI 2026 and CHI), or give a feed address such as `https://chidigitalexperience.org/data/chi2027/latest.json` and use Refresh as the schedule changes. CHI-sized files (about 12 MB) import in well under a second.
3. **Check the messages:** new events start with the organisers' sign-off from the review doc ("QR Laser Tag: scoreboard message library", reviewed 1 December 2026): 107 lines approved, 29 rejected, recorded in `packages/server/src/proceedings/review.ts`. Approve, reject or edit lines for a particular event in its Scoreboard messages section; "Reset to reviewed decisions" undoes that. Only approved lines are ever shown. Numbering matches the doc (cc-1 is calling card 1, and so on).
4. **Create games for the event.** In the lobby, players can link themselves to their author entry, choose a topic and write their own lines. Their own lines appear only after you approve them and tick "Checked at booth" against their badge.
5. **Play.** Each hit shows a card on the scoreboard: the shooter's calling card, the hit player's last words (often promoting their next talk, with time and room), their institution, paper, award and a QR code to the paper. Worms-style commentary appears between hits. When the game ends, a closing ceremony shows awards and credits, with higher scorers on screen for longer.

6. **Past proceedings (optional):** add earlier programmes to the event, such as CHI 2023 to 2026 (`https://chidigitalexperience.org/data/chi2025/latest.json` and so on) or other SIGCHI conferences. Players who aren't authors this year can find their papers there; they tick each entry that's theirs, so nobody is matched by name alone. This enables relationship lines (co-authors, same institution, same topic, rival home venues), discovery lines pointing to their other papers, and commentary for first-timers and regulars.
7. **Attendees:** players with no papers can tick "first time at this conference" and pick a paper from this year's programme to champion; the scoreboard promotes it when they play, and the ceremony has a Most Generous Reader award.

8. **Run the booth (optional):** the event's Booth section runs short games back to back with a queue. Open `/booth/<event>` on the big screen: it follows the current game and shows a QR code to `/queue/<event>`, where people sign up on their phones, see when their game starts, are buzzed when called (sound, vibration and, where the browser allows, a notification) and check in. Anyone who misses check-in loses their place, and people who ticked "happy to fill a gap" take empty places early. Game length, changeover, when players are called, when check-in closes, players per team (3 means 3v3), automatic start and how far ahead people can book are all settings to tune at the venue; upcoming games are re-planned at once. Each game holds at most two teams of that size.
9. **Play history:** every player gets a profile on joining, and every finished game is saved. `/me/<event>` lists a phone's games and the people played with or against, with their papers; `/game/<event>/<code>` replays a game: teams, stats, awards, and every hit in order with the running score.

Events, approvals, profiles, past proceedings and finished games are saved in `DATA_DIR` (default `./data`); games in progress stay in memory.

For demos without real people's names, `npm run demo-programme -w @qrlt/server -- demo.json 2027-05-10` writes a small fictional programme, and `ADMIN_TOKEN=... npm run demo-play -w @qrlt/server -- <GAME_CODE>` plays a scripted three-player match on it.

**Consent.** Real authors appear on the scoreboard only when they link their own profile in a game. The author search is public, as the programme itself is.

### Design preview

`npm run gallery -w @qrlt/mobile` opens every app screen in a browser with sample data (Bluetooth is stubbed), one per URL hash, e.g. `#game-running`. `npm run seed -w @qrlt/server -- <CODE> ws://localhost:8080/ws --start` fills a game with sample players for reviewing the referee console and scoreboard.

### Try it: the practice arena for judges and visitors

`https://<server>/try` is an always-open practice game for anyone with a laptop and a phone. The laptop shows the scoreboard, a join code and two practice players' bibs; the phone scans the join code (a stable `/try/join` link that always leads to the current game) and aims its camera at the bibs on screen. Players get a bib number automatically. A game starts when the first visitor joins, lasts four minutes, ends with the closing ceremony, and the next waits for the next visitor. The practice players ("Reviewer Two" and "Session Chair") tag visitors back now and then and champion papers from the programme. It runs in a "Try QR Laser Tag (demo)" event with a fictional programme dated around today; import a real programme into that event in the console to use real papers instead. Turn it off with `TRY_DEMO=0`.

### Testing on your own Wi-Fi

[LOCAL.md](LOCAL.md) runs everything on your computer with Docker Desktop, with HTTPS on your network address so phones on the same Wi-Fi can use the camera, the queue and the app: `./deploy/local/start.sh` (or `start.ps1` on Windows), then install the local root certificate on test phones once.

### Trying it in a browser (camera only)

`https://<server>/play/<GAME_CODE>` lets anyone try the game by aiming their phone's camera, with no install. It leads with "Open in the app", because real games need the app: a browser stops when the screen locks. Browsers only allow the camera on HTTPS (or `localhost`). A shot counts if the code's centre is inside the yellow circle. Uses the native `BarcodeDetector` where available, otherwise jsQR. Camera players are allowed in ordinary games unless the referee turns them off, and refused in booth games unless the booth's "Allow phone-camera players" setting is on; a refused browser player is told the game needs the app.

### Player cards, booth phones and recovery codes

- **Player card** (e.g. `HJJ-808`): from the queue page or the app, a player shows a QR code that lasts 10 minutes and works once. Showing it checks them in. A booth phone scans it and plays that game as them, with their papers and history, then forgets them ("Next player" after the game, automatic after 90 seconds).
- **Booth phone mode**: on the app's home screen, "Booth phone mode (for referees)". The phone then waits for player cards instead of playing as its owner. Keep its scanner paired between players.
- **Recovery code** (e.g. `K7QXM-2PA9B`): permanent; shown on "Your games" in the app or on the web. Scanning it in the app, or typing it on `/me/<event>`, restores a player's games on another phone or browser. Anyone holding it can see those games, so players are told to keep it to themselves.

### Notifications for the booth queue

The app buzzes players when it's their turn even with the phone locked:

- **Local notifications** need no setup: the app schedules one for its expected call time and moves it whenever the time changes.
- **Push notifications** cover what the app can't predict (a gap opening early, a missed check-in). They need the app built with an EAS project: run `eas init` in `apps/mobile` (this adds `extra.eas.projectId` to the app config), then `eas credentials` to add an Apple push key and, for Android, a Firebase project's `google-services.json`. The server sends through Expo's push service; set `EXPO_ACCESS_TOKEN` on the server only if you turn on Expo's enhanced push security.

The browser queue page can only buzz while open, or through browser notifications where allowed (Android; on iPhone only when added to the home screen).

## Netum NT-1228BL and Arcade Controller Kit

The scanner support is built on [Arcade Controller Kit](https://github.com/kylemontague/arcade-controller-kit) (Apache-2.0), pinned to commit `4197f300`:

- **In the app**, `packages/controller/src/netum.ts` reuses the kit's transport-independent protocol code: the FFF0/FFF1/FFF2 identifiers, the stream router that separates reading-start packets (`05 F6 00 00 02 FF 03`) and command replies from scans, the reply parser, and the command framing. Only the Bluetooth transport differs (react-native-ble-plx instead of Web Bluetooth).
- **In the browser**, scanners are no longer offered: a browser can't keep the connection when the screen locks. `apps/web/src/KitScannerController.ts` (the kit used directly through Web Bluetooth) is kept for development but not reachable from the play page.

Tests replay the kit's real hardware captures through the app's decoder and check the documented counts: five reading starts for five empty pulls, one for a held pull, starts plus codes for successful scans, and no command reply or acknowledgement ever becoming a target. Command bytes are checked against the captured writes.

### Counting missed shots

Out of the box the scanner counts hits only. In the app, tap **Count missed shots** before the game starts. Following the kit's manual-attempts setup, this:

1. switches the scanner to held-trigger mode over Bluetooth (`%SCMD#00#`);
2. shows the reading-start enable code (3030A31) for the player to scan with the scanner;
3. checks for 3 seconds that the scanner is silent, then asks for five pulls at a blank wall, which must produce exactly five reading starts and no decodes.

Only after that does a reading start count as a trigger press. The check is repeated on each connection, since nothing can be read back from the scanner to confirm its settings. As the kit documents, the scanner sends no release or failed-read message, so a miss is confirmed when the shot window ends. The default shot window is now 3 seconds, the kit's attempt window, so a player can hold the trigger while finding the target. Each player's controller and whether misses count are shown in the referee console.

The scanner keeps these settings when switched off. To turn reporting off, use the disable code in the kit's trigger test page; the kit notes that disabling has not yet been confirmed to work reliably.

### Feedback on the scanner

The scanner has one beep sound, so the game uses it only for server-confirmed hits. The scanner's own read beep still sounds on every decode; the referee can mute it with the `sound` command, but that also silences the hit beep.

## Adding another scanner

Create a `ScannerProfile` in `packages/controller/src/profiles.ts`: UUIDs (or leave them out to auto-discover), a decoder from notification bytes to `trigger_pressed`, `trigger_released`, `target_detected` and `scan_failed`, and optionally a command encoder. Add it to `SCANNER_PROFILES`. For a scanner with a native vendor SDK instead, wrap the SDK in an Expo module and implement `Controller` around it.

## How the spec maps to the code

- **Authoritative server.** All health, ammo, score, cooldown, respawn and timing decisions are in `GameSession`. Clients only play provisional "fire" feedback.
- **Shot correlation.** Each trigger press gets a shot ID carried by `fire`, `target_detected` and `shot_ended`; each shot resolves once. A decode can arrive before the acceptance.
- **Missed and rejected shots.** Misses resolve at the shot window deadline, or 400 ms after release so a decode in flight still counts. Rejected shots cost nothing and late decodes for them are ignored quietly.
- **Capabilities are negotiated.** Decode-only controllers send explicit "implicit" shots, never invented trigger events. The referee can require trigger-capable controllers, or refuse camera or simulator players.
- **Duplicates and reconnection.** Message IDs are deduplicated per player. Clients never queue gameplay messages while offline; the server closes a disconnected player's open shots, and a resume gets a fresh snapshot.
- **Controller commands.** Only known commands are applied; a write without device acknowledgement is reported as `unverified`, never `confirmed`.

## Screen-off play

Open **Screen-off play and diagnostics** from the game screen.

- **Android:** on by default. Joining a game starts a foreground service (type `connectedDevice`) with a persistent notification and a partial wake lock, released when the player leaves. This keeps Bluetooth, the server connection and sounds working with the screen locked. It must start while the app is open, which is why it starts on joining rather than when the game begins.
- **iOS (experimental, off by default):** the BLE link already survives locking, but iOS suspends the app's network connection, so damage messages stop arriving. Turning the switch on plays a quiet looping game soundscape using background audio, which keeps the app running. This should work, but it relies on the audio being a genuine part of the game, and App Store review may question it. It is fine for TestFlight and ad hoc builds.
- **Without either:** the screen stays on during play, and **Pocket mode** shows a black screen that uses little battery on OLED phones.

The diagnostics screen records time in the background, server messages and scanner events received while locked, heartbeat round-trip times, silences over 10 seconds and reconnects. **Share report** exports the figures and an event log as JSON. A useful phase 3 test: lock the phone for five minutes during a game while someone shoots your vest and you shoot the dummy, then compare the counts.

## Deployment at lasqr.sigchi.app

The server runs in Docker behind Caddy, which handles HTTPS. **[DEPLOY.md](DEPLOY.md) walks through hosting on DigitalOcean step by step.** In short:

```bash
cd deploy
cp .env.example .env      # set ACME_EMAIL and ADMIN_TOKEN
docker compose up -d --build
```

Conference events, approvals, profiles and past proceedings are kept in a Docker volume; games are held in memory. `deploy/update.sh` updates and restarts, `deploy/backup.sh` saves the data. For local testing without the domain, `TLS_CERT=cert.pem TLS_KEY=key.pem npm run server` serves HTTPS directly.

### App links: the phone camera opens the app

The app is set up to claim `https://lasqr.sigchi.app/join/...`, `/queue/...` and `/card/...` (iOS universal links and Android App Links), so scanning a join code, the booth's queue code, a player card or a recovery code with the phone's own camera opens the app at the right place. Without the app, the same links open web pages. Each platform checks a file on the domain before allowing this, and the server publishes both once it knows the app's signing details:

| Setting | Where to find it |
| --- | --- |
| `APPLE_TEAM_ID` | Apple Developer account, Membership details (10 characters). |
| `ANDROID_CERT_SHA256` | The SHA-256 fingerprint of the key that signs the installed app. With Play App Signing: Play Console, Setup, App signing. With EAS: `eas credentials`. For a local debug build: `keytool -list -v -keystore android/app/debug.keystore -storepass android`. Several fingerprints can be given, separated by commas (for example debug and release). |

Set them in the environment when starting the server (see `deploy/docker-compose.yml`). Until they are set, `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` return 404, and links simply open in the browser. After setting them, reinstall the app so the phone re-checks.

The app's identifier is `app.sigchi.lasqr` on both platforms (`apps/mobile/app.json`); if you change it, also set `IOS_BUNDLE_ID` and `ANDROID_PACKAGE` on the server.

## Known limits and next steps

- The Android service and iOS soundscape have not yet been compiled and run on devices. The Kotlin module follows Expo 58's module template and autolinks, but expect to fix small build issues on first `expo run:android`.
- The Docker setup has not been run in this environment.
- The app's Netum support is tested against recorded captures, not yet on a live scanner over react-native-ble-plx.
- Two scanners in one game is untested on hardware (as in the kit).
- Shot window, cooldown, damage and aim-circle size should be tuned from arena trials.
- No player accounts: a player's games are found through a token on their device; the recovery code moves it to another device. The referee token is the only staff credential.
- Notifications on locked phones, booth phones handing over between players, and push delivery need testing on real devices; push also needs the EAS setup above.
- Games are always two teams; free-for-all and three or more teams were removed to keep running, scoring and the scoreboard simple.
