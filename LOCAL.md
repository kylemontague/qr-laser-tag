# Testing on your own Wi-Fi with Docker Desktop

Run QR Laser Tag on your computer and play from phones on the same Wi-Fi: the try-it page, the booth queue, the scoreboard and the app. Everything stays on your network.

Phone browsers only allow the camera over HTTPS, so the local setup includes Caddy with its own certificate authority. You install its root certificate on each test phone once.

## What you need

- Docker Desktop, running.
- Your computer and phones on the same Wi-Fi. Guest and conference networks often stop devices reaching each other ("client isolation"); a home network or a phone hotspot works.

## 1. Start it

macOS or Linux, from the project folder:

```bash
./deploy/local/start.sh
```

Windows, in PowerShell from the project folder:

```powershell
Set-ExecutionPolicy -Scope Process Bypass   # allows the script for this window only
.\deploy\local\start.ps1
```

The first build takes a few minutes. The script finds your computer's address on the network (for example `192.168.1.20`) and prints every address you need:

```
  On this computer      https://localhost:8443/try
  On phones             https://192.168.1.20:8443/try
  Referee console       https://192.168.1.20:8443/admin   (token: local)
  Phone certificate     http://192.168.1.20:8081/root.crt
  App server address    wss://192.168.1.20:8443/ws   or ws://192.168.1.20:8080/ws
```

If it picks the wrong address (say, a VPN's), give it yourself: `LAN_HOST=192.168.1.20 ./deploy/local/start.sh`, or in PowerShell `$env:LAN_HOST="192.168.1.20"` first.

The first time, your computer may ask whether Docker may accept incoming connections. Allow it, for private networks.

## 2. Install the test certificate on each phone (once)

### iPhone

1. In **Safari**, open the phone certificate address, e.g. `http://192.168.1.20:8081/root.crt`. Allow the download; it says a profile was downloaded.
2. **Settings → General → VPN & Device Management**: tap the downloaded profile, then **Install**.
3. **Settings → General → About → Certificate Trust Settings**: turn on full trust for **Caddy Local Authority**.

### Android

1. In **Chrome**, open the phone certificate address. It downloads `root.crt`.
2. **Settings → Security** (on some phones **Security and privacy → More security settings**) **→ Encryption and credentials → Install a certificate → CA certificate**, then choose the downloaded file. The exact menu names vary by maker; searching Settings for "certificate" finds it.

Chrome then trusts the local server. The app does too if built for local testing (step 4).

To remove the certificate after testing, use the same menus.

## 3. Play

- **Try it:** open `https://<address>:8443/try` on your computer, scan the join code with a phone, choose **Try it with my phone's camera**, and aim at a practice player's bib on the screen.
- **Referee console:** `https://<address>:8443/admin`, token `local`. Create an event, import a programme and run the booth here as you would on the real server.
- **Booth scoreboard and queue:** from the event's Booth section. The queue code on the scoreboard points at your computer's address, so phones can scan it.

Open pages with the network address rather than `localhost` when phones need to follow their QR codes. (QR codes always use the network address, whichever you open.)

## 4. The app

Build a development version on the phone. For Android, build it so it trusts the test certificate and the local server:

```bash
cd apps/mobile
QRLT_LOCAL_DEV=1 npx expo run:android --device --port 8082  # Android, USB phone
npx expo run:ios --device                      # iPhone, needs Xcode on a Mac
```

On Windows PowerShell: `$env:QRLT_LOCAL_DEV="1"; npx expo run:android --device --port 8082`.

Metro uses 8082 here because the certificate server occupies 8081. Leave Metro running; over USB you can use `adb reverse tcp:8082 tcp:8082`.

Use **Scan a code** in the app for a game’s `/join/…` or queue code. To join **Try Me**, use **Type the code instead**, the current game code shown on `/try`, and server `ws://<address>:8080/ws`; the `/try/join` QR is a browser shortcut. This plain-WebSocket route also avoids certificate trust for the native test (Android needs the local debug build).

`QRLT_LOCAL_DEV` only changes development builds you make with it; release builds never trust user-installed certificates or plain connections.

## Day to day

- **Stop:** `docker compose -f deploy/local/docker-compose.yml down`
- **After code changes:** run the start script again; it rebuilds.
- **New network or a new address:** run the start script again. Caddy issues a certificate for the new address automatically, and phones keep trusting the same root certificate.
- **Start again from nothing:** add `-v` to the stop command. This deletes local events, games and the certificate authority, so phones need the new root certificate.

## If something doesn't work

- **The phone can't open the page.** Check that it's on the same Wi-Fi, not mobile data or a guest network, and that no VPN is on. Try `http://<address>:8081` first: it should say "Install the test certificate". If that fails, the network or your computer's firewall is blocking it.
- **The browser warns about the certificate, or the camera won't start.** The certificate isn't trusted yet: on iPhone, step 3 of the certificate install is easy to miss.
- **The app can't connect.** On Android, build with `QRLT_LOCAL_DEV=1`; or use `ws://<address>:8080/ws`.
- **Nothing starts.** `docker compose -f deploy/local/docker-compose.yml logs` shows why.

## Without Docker

For quick server work you can run it directly, without HTTPS:

```bash
npm install
PUBLIC_URL=http://192.168.1.20:8080 ADMIN_TOKEN=local npm run server
```

The app can connect to `ws://<address>:8080/ws`. Phone browsers won't allow the camera over plain HTTP; use the local HTTPS setup above for browser tests.
