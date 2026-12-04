# Try QR Laser Tag — a guide for competition judges

**Tag your colleagues. Celebrate their research.** QR Laser Tag turns a conference into a game: players tag QR bibs with handheld scanners, while a shared scoreboard introduces their papers, talks and connections. The phone links a controller to the authoritative game server and provides sound and vibration.

This guide lets you evaluate the game on your own computer, then on a phone on your local Wi-Fi. **The browser demo needs no scanner, native app, account, competition credentials or external programme download.** It comes with fictional people and papers. A camera is needed for interactive browser play; a scripted match is available without one.

![The Try Me scoreboard, join code and practice bibs](docs/images/try-page.png)

## Choose a route

| Route | What you need | What you can evaluate |
| --- | --- | --- |
| Laptop browser | Node.js 22.13+ (22.x), npm; webcam plus a printed/displayed bib for interactive play | Scoreboard, camera aiming, hits, health, ammo and closing ceremony |
| Laptop + phone browser | Docker Desktop; both devices on the same trusted Wi-Fi | The intended two-screen Try Me experience, without building the app |
| Scripted match | Node.js 22 and npm; no camera | Conference profiles, research cards, relationships and ceremony |
| Android app + scanner | Android SDK/Android Studio, JDK, USB phone, compatible Netum scanner | Pairing practice, trigger/miss detection, phone feedback and controller release |

Internet is needed to install dependencies and download Docker images. The sample game runs locally afterward. Public Google Fonts may be requested by browser themes; system fallbacks work without them. Push notifications and imported programme URLs use external services only when configured or requested.

## 1. Start on one computer

Download this repository (GitHub's **Code → Download ZIP**, then extract it), or clone its public URL. Open a terminal **in the project directory**, the one containing `package.json`.

Install [Node.js 22](https://nodejs.org/en/download) (22.13 or later in the 22.x line, with npm), then run:

```bash
npm ci
npm start
```

Leave the terminal running. Open **http://localhost:8080/try**. This is the **Try Me** page; the front page at `/` is an introduction. The server chooses a random referee token and prints it in the terminal, but you do not need it for Try Me.

The first launch builds the browser code. Stop the server with **Ctrl+C**. Run these commands from the repository root, not `apps/mobile`.

### Play using a webcam

1. Keep `/try` visible as the scoreboard. Open **http://localhost:8080/try/join** in a second browser window.
2. Enter a nickname, choose **Try it with my phone's camera**, and allow camera access. This label also works with a computer webcam. The practice game starts automatically when you join.
3. Aim the webcam at an **opposing-team** practice bib. You can print the bibs shown on `/try`, or display **http://localhost:8080/try/bib/91.svg** or **/try/bib/92.svg** on another screen. A webcam cannot see a bib displayed on its own screen without a second display, printout or mirror.
4. Centre the QR inside the aiming circle and press **Fire** (or **Space**). Check health, ammo and the scoreboard. **Reload** replenishes ammo. Practice opponents return fire.
5. After about four minutes, watch the awards and research credits. The next visitor gets a new practice game.

Your webcam stream is decoded on your device; it is not uploaded to the game server. Use a made-up nickname: the local server stores profiles and game records under ignored `data/`.

## 2. Try Me from your phone on the same Wi-Fi

Use the Docker setup for this route. Phone browsers require **HTTPS** for camera access; `http://<laptop-IP>:8080` will not enable the phone's camera.

1. Start Docker Desktop. Stop the Node server from section 1 if it is using port 8080.
2. From the project root, run:

   macOS / Linux:

   ```bash
   ./deploy/local/start.sh
   ```

   Windows PowerShell:

   ```powershell
   .\deploy\local\start.ps1
   ```

3. The script prints your computer's LAN address. For example, the scoreboard is **https://192.168.1.20:8443/try** and the certificate is **http://192.168.1.20:8081/root.crt**. Substitute the address actually printed.
4. Install the local test certificate on each testing device. Follow the exact [iPhone / Android steps in LOCAL.md](LOCAL.md#2-install-the-test-certificate-on-each-phone-once); on iPhone, enable full trust after installing the profile. Trust it on the computer too if you use its HTTPS page. This is a local development certificate; remove it when finished testing.
5. Open the **LAN-address `/try` page on the laptop**, scan its join QR with the phone's normal camera, then choose **Try it with my phone's camera**. Allow camera and sound. Point the phone at an opposing-team bib on the laptop and press **Fire**.

You should see the hit on the laptop and changes to health and ammo on the phone. Keep the browser and screen open: screen-off play is a native-app feature.

**Ports:** `8443` is HTTPS; `8080` is plain HTTP / WebSocket for native development; `8081` serves the local root certificate. Opening `https://<IP>:8080` causes `ERR_SSL_PROTOCOL_ERROR`. Do not forward these local-testing ports to the internet. The local referee token defaults to `local`, for trusted-network demos only.

**If the phone cannot connect:** check both devices are on the same Wi-Fi, disable VPNs, and allow Docker through the computer's private-network firewall. Guest/conference Wi-Fi often blocks device-to-device traffic. Try `http://<IP>:8081` first; if that cannot load, solve the network/firewall issue before the certificate. For a wrong IP, use `LAN_HOST=192.168.1.20 ./deploy/local/start.sh` (PowerShell: set `$env:LAN_HOST="192.168.1.20"` before running the script).

Stop Docker services from the root with:

```bash
docker compose -f deploy/local/docker-compose.yml down
```

That keeps test data. Adding `-v` deletes local game data **and** its certificate authority; devices then need the new certificate next time.

## 3. Watch the conference features without a camera

With the Node server from section 1 running, open `/admin` and enter the generated token printed in its terminal. In another terminal at the project root:

```bash
npm run demo-programme -w @qrlt/server -- demo-programme.json
```

1. In the console, **Set up a new event** and **Import file**, choosing the generated `demo-programme.json`.
2. **Create a game for this event** and open its **Scoreboard** link. Note the game code.
3. Run the following with that code. The script asks the API to start the game, so set the same referee token shown in the server terminal:

   macOS / Linux:

   ```bash
   ADMIN_TOKEN='<token-from-terminal>' npm run demo-play -w @qrlt/server -- <GAME_CODE> ws://localhost:8080/ws
   ```

   PowerShell:

   ```powershell
   $env:ADMIN_TOKEN="<token-from-terminal>"
   npm run demo-play -w @qrlt/server -- <GAME_CODE> ws://localhost:8080/ws
   ```

Watch taunts, co-author/institution connections, paper cards and talk times, followed by the ceremony. Programme linking and message moderation are available in the console. [TESTING.md](TESTING.md) covers the booth queue, profiles and game history in more depth. Remove the generated `demo-programme.json` when you no longer need it; it is ignored by Git.

## 4. Optional: test the native Android app with a scanner

This route needs a compatible Netum NT212-family BLE scanner (tested model: NT-1228BL), prepared by the event team with trigger reporting enabled. Bluetooth requires a **native development build**; Expo Go cannot run it. A browser gallery is only a visual preview.

1. Run `npm ci` from the root if you have only used Docker so far.
2. Install Android Studio and its Android SDK, configure `ANDROID_HOME`, and use a Java version supported by the generated Gradle wrapper. Android Studio's bundled Java is the starting point; verify `java -version` and `apps/mobile/android/gradlew --version` after prebuild. See [the app build guide](docs/app.md#building-it).
3. Enable Android developer options / USB debugging, connect an unlocked phone by USB and accept its authorisation prompt. Confirm it appears as `device` in `adb devices`.
4. Start the Docker LAN server from section 2, then build from `apps/mobile`:

   ```bash
   cd apps/mobile
   QRLT_LOCAL_DEV=1 npx expo run:android --device --port 8082
   ```

   PowerShell: `$env:QRLT_LOCAL_DEV="1"` then `npx expo run:android --device --port 8082`.

5. Leave Metro running on port 8082. If the phone cannot reach it over Wi-Fi, use USB and `adb reverse tcp:8082 tcp:8082`. Metro's usual port 8081 is occupied by the certificate server in this setup.
6. In the app choose **Type the code instead** and enter the current Try Me game code from `/try`, with server **ws://<laptop-IP>:8080/ws**. This avoids needing certificate trust for the native test. The browser route still needs HTTPS.
7. Choose **Find controller**. Allow Bluetooth permissions. The controller identifies itself loudly and lights up. Scan the unique QR on the phone with the scanner, then perform the blank-target trigger practice. When pairing succeeds, the scanner mutes and the phone supplies gameplay sounds.
8. Scan an opposing practice bib. **Play again** keeps the controller; **Finish and return controller** restores high volume, attempts power-off and releases Bluetooth.

If preparation is needed, use **Event team setup** on the home screen; the player flow intentionally hides setup barcodes and diagnostics. [docs/scanners.md](docs/scanners.md) describes supported firmware/protocol and setup. A BLE write succeeding does not prove the controller physically powered off.

The iOS source and build instructions are included, but iOS hardware and screen-off behaviour remain unverified. Android discovery and connection were exercised on a Pixel; end-to-end pairing practice, final audio behaviour, multiple controllers and long screen-off sessions still need physical testing. There is no prebuilt store app required or supplied by this guide.

## What to look for

- A hit tells a story about the people playing: their papers, institutions, connections and next talks.
- Joining, aiming, ammo, health, respawn and team play all use the same authoritative server in the web and native paths.
- The booth queue supports short back-to-back games; the closing ceremony celebrates the players' research.
- Scanner pairing checks both device compatibility and that the scanner in your hand is connected to your phone.

Automated validation: `npm run check`. Public hosting is a separate configuration in [DEPLOY.md](DEPLOY.md); the LAN demo is for trusted test networks.
