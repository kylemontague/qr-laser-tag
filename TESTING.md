# Testing QR Laser Tag

Automated tests cover the game and every feature on the server. The manual tests below go from two minutes on one computer to a full booth with phones and scanners. None of them needs real people's data: the demo programme is fictional.

## Automated tests

```bash
npm install
npm run check        # typecheck every package and app, then run all tests
npm test             # tests only
```

90 tests in 16 files, about 15 seconds:

| Area | Tests in |
| --- | --- |
| Game rules: hits, damage, ammo, respawn, teams, team sizes, pick-ups, shot windows, duplicates, reconnection | `packages/server/test/engine.test.ts` |
| Scanner decoding, replaying real Netum captures from the Arcade Controller Kit | `packages/controller/test/` |
| Phone logic: connection, resume, heartbeats, shot tracking | `packages/gateway/test/` |
| Programme import (the CUI 2026 export and fictional data), author search, talk times in the conference's time zone | `packages/server/test/proceedings.test.ts` |
| Linking papers across conferences, co-authors, discovery lines, champions, first-timers | `packages/server/test/archive.test.ts` |
| The organisers' reviewed message decisions, awards and the ceremony | `packages/server/test/review.test.ts` |
| The booth timetable in fast-forward: calls, check-in, no-shows, gap-fillers, late games, settings changed at the venue | `packages/server/test/booth.test.ts` |
| End to end over real WebSockets: an event, a programme, profiles, a hit card; the queue, check-in, play, history, player cards and recovery codes | `packages/server/test/proceedings-e2e.test.ts`, `booth-e2e.test.ts` |
| The try-it arena and its routes | `packages/server/test/try.test.ts` |
| Referee and scoreboard routes | `packages/server/test/admin.test.ts` |
| Event themes: both presets pass every contrast check, colour maths, stylesheets, theme routes, logo checks, themed pages | `packages/server/test/themes.test.ts` |
| Security: referee tokens, guessing limits, headers and CSP, private-network fetches, flood and ceiling limits | `packages/server/test/security.test.ts` |
| Joining by code and link, app links, a whole game over WebSockets | `packages/server/test/join.test.ts`, `e2e.test.ts` |

GitHub Actions runs `npm run check` on every push (`.github/workflows/ci.yml`).

## 1. Try it on one computer (2 minutes, no phone)

```bash
ADMIN_TOKEN=local npm start
```

1. Open `http://localhost:8080/try`. You'll see the scoreboard, a join code and two practice players' bibs.
2. In a second browser window, open `http://localhost:8080/try/join`, choose **Try it with my phone's camera** and allow the camera. (Browsers allow the camera on `localhost` without HTTPS.)
3. Point the webcam at a bib on the other team. Show `http://localhost:8080/try/bib/92.svg` on a phone or tablet, or print it. Put it inside the yellow circle and press **Fire** (or the space bar).
4. The hit appears as a card on the scoreboard. The practice players tag you back; after four minutes the closing ceremony plays.

## 2. Watch a scripted match with the conference features (5 minutes, no phone)

This plays a short match between fictional authors, so you can see hit cards, relationships, commentary and the ceremony.

1. Make a fictional programme: `npm run demo-programme -w @qrlt/server -- demo.json 2027-05-10`
2. Open `http://localhost:8080/admin` (token `local`), choose **Set up a new event**, then **Import file** with `demo.json`.
3. **Create a game for this event**, and open its **Scoreboard** link.
4. Run the match, using the game code from the console:

   ```bash
   ADMIN_TOKEN=local npm run demo-play -w @qrlt/server -- <GAME_CODE> ws://localhost:8080/ws
   ```

5. Watch the scoreboard: a card every nine seconds, with taunts, the players' institutions, papers and talk times, and the closing ceremony at the end.

In the console, the event's **Scoreboard messages** tabs show the reviewed lines; **Players' profiles** shows the three linked players. `npm run seed -w @qrlt/server -- <GAME_CODE> ws://localhost:8080/ws --start` fills a game with more sample players.

## 3. Phones on your Wi-Fi: try it, the queue, history (15 minutes)

Set up local HTTPS so phone browsers allow the camera: follow [LOCAL.md](LOCAL.md) (run `./deploy/local/start.sh`, install the test certificate on each phone).

**Try it with a phone.** Open `https://<address>:8443/try` on the laptop, scan the join code with a phone, choose the camera and tag a bib on the laptop screen.

**The booth queue.** In the console, create an event (import `demo.json` from test 2 if you like), then in its **Booth** section:

1. Set **Players per team** to 1, **Call players** to 6 minutes, and turn on **Allow phone-camera players** (so you can test without the app). Save.
2. Open the **Booth scoreboard** link on the laptop. It shows a QR code to join the queue.
3. On two phones, scan it and **Sign up**; tick **Happy to fill a gap** on one. Both are called for game 1 straight away (the first game is called on sign-up). A third phone goes into game 2 and sees its start time and countdown.
4. On the called phones, **Check in**, then **Try in this browser**. The booth scoreboard shows who has checked in.
5. Each phone scans its own bib in the lobby. Print bibs from `https://<address>:8443/targets?vests=1-4`, or show one on another screen (`/try/bib/01.svg`, `/try/bib/02.svg`).
6. Start the game from the console (**Start now**) or wait for its time, and tag each other's bibs.
7. After the game, each phone offers **See this game** and **Your games**: the replay, the people played, and a recovery code.

To see a no-show replaced: sign up three phones for a 1v1, don't check one in, and wait for check-in to close. The "happy to fill a gap" phone is called instead.

**Player card.** On a checked-in phone, tap **Use a booth phone** to show a player card. Scanning it with the app in booth phone mode is test 4.

## 4. The app (30 minutes, needs a development build)

Build the app on a phone ([docs/app.md](docs/app.md#building-it); for local testing, build Android with `QRLT_LOCAL_DEV=1`).

1. **Join without a scanner:** **Scan a code** on a game's join code, choose the **simulator** controller (in a normal game, not a booth game), scan your bib and play by tapping.
2. **Queue in the app:** scan the booth's queue code. Sign up, lock the phone, and wait for the call: it should notify you with the phone locked (local notifications work without any push setup).
3. **Your games:** from the home screen, after playing. Turn on flight mode and open it again: it shows the games saved on the phone.
4. **Booth phone mode:** on a second phone, **Booth phone mode (for referees)**. On the first phone, open the queue's player card; scan it with the booth phone, which then joins the game as that player. After the game, **Next player** returns it to waiting.
5. **Recovery code:** from **Your games**, show the recovery code; scan it in the app on another phone, which then shows the same games.

## 5. A real scanner (with a Netum NT-1228BL)

1. In the app, connect the scanner (the controller screen lists nearby scanners), then **Count missed shots** and follow the steps.
2. Print bibs from the console (`/targets?vests=1-12`) and play a game outdoors or in a large room.
3. Lock a phone for five minutes during a game while someone tags its bib and it tags someone else; then compare the counts on the scoreboard with **Screen-off play and diagnostics → Share report**.

## Known limits

- The apps build for Android and iOS but have not yet run on phones with a live scanner. Screen-off play (Android background service, iOS background audio), notifications on locked phones, push delivery and booth phones handing over between players need testing on real devices. Push also needs the EAS setup in [docs/app.md](docs/app.md#push-notifications).
- The scanner support is tested against recorded captures from one scanner, not yet over react-native-ble-plx on a phone.
- Two scanners in one game is untested on hardware.
- Shot window, damage, cooldown and the camera's aiming circle should be tuned in playtests.
- Docker deployment has been checked with Docker Compose's and Caddy's own validators and by running the same build steps, but not yet on a real Docker host.
