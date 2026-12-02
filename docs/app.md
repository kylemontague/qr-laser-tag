# The app

`apps/mobile` is an Expo (React Native) app for Android and iOS: the way to play with a scanner, with the phone locked in a pocket.

![App screens: queue, your turn, your games, booth phone](images/app-screens.png)

## Building it

Bluetooth needs native code, so use a **development build**, not Expo Go.

```bash
cd apps/mobile
npx expo install --check
npx expo run:android          # Android phone connected by USB
npx expo run:ios --device     # iPhone; needs Xcode on a Mac
```

For testing against a server on your own Wi-Fi, build Android with `QRLT_LOCAL_DEV=1` so it trusts the local test certificate; see [LOCAL.md](../LOCAL.md#4-the-app). That setting only affects builds made with it.

**Without a scanner:** the app has a built-in **simulator** controller, so you can join and play by tapping on screen (games can refuse simulator players; booth games do).

**Screen previews:** `npm run gallery -w @qrlt/mobile` shows every screen in a browser with sample data, one per URL hash, such as `#queue-called`.

## What it does

- **One scanner for every code:** **Scan a code** recognises a game's join code, the booth's queue code, a player card or a recovery code.
- **Joining and playing:** connect a scanner (or the simulator), scan your bib, play. The game screen shows health, ammo, score and lobby steps, including linking your papers.
- **The booth queue:** sign up, see your start time, get buzzed, check in and join in one tap, or show your player card.
- **Your games:** history, cached on the phone so it opens instantly and offline, with your recovery code.
- **Booth phone mode** for phones the booth lends out; see [booth.md](booth.md#player-cards-and-booth-phones).

## The app icon

The icon is "two friends": two friendly QR faces in the team colours, leaning in, because the game is about meeting people. The standard (house) edition is pale sky with coral and teal; on Android it is an adaptive icon, with a single-colour version for themed icons.

Events can have their own edition, such as **CHI 2027** (bridge yellow, coral, sky blue and the CHI sparkles). Phones can only switch between icons built into the app, so each edition ships with the app (`apps/mobile/assets/icons/`, registered in `app.json` through `expo-alternate-app-icons`). When a player joins a game in an event whose look names an edition, the app asks once whether to use it; on iPhone the system then confirms with its own notice. **Use the standard app icon** on the home screen switches back. Booth phones never change icon.

To add an edition for another conference: draw it with `assets/icon-source.py`, add it to `app.json` and `ICON_EDITIONS` in `src/appIcon.ts`, name it as the preset's `appIcon` in `packages/server/src/proceedings/themes.ts`, and release the app before the conference.

## The event's look

When a player joins an event's game, opens its queue or looks at their games there, the app wears the event's look (colours, typeface, the CHI 2027 bridge), and returns to QR Laser Tag's own look on the home screen. See [theming.md](theming.md#in-the-app).

## Screen-off play

Open **Screen-off play and diagnostics** from the game screen.

- **Android:** on by default. Joining a game starts a foreground service (type `connectedDevice`) with a persistent notification and a partial wake lock, released when the player leaves. This keeps Bluetooth, the server connection and sounds working with the screen locked. It must start while the app is open, which is why it starts on joining. The service is `modules/qrlt-keepalive`.
- **iOS (experimental, off by default):** Bluetooth survives locking (background mode `bluetooth-central`), but iOS suspends the app's network connection. Turning the switch on plays a quiet looping game soundscape using background audio, which keeps the app running. It relies on the audio being a genuine part of the game, and App Store review may question it; it is fine for TestFlight and ad hoc builds.
- **Without either:** the screen stays on, and **Pocket mode** shows a black screen that uses little battery on OLED phones.

The diagnostics screen records time in the background, messages received while locked, heartbeat round-trip times, silences and reconnects; **Share report** exports them as JSON.

## Push notifications

The app schedules local notifications for its call time with no setup. For push notifications from the server (a gap opening early, a missed check-in):

1. In `apps/mobile`, run `eas init`. This adds `extra.eas.projectId` to the app config.
2. Run `eas credentials` to add an Apple push key and, for Android, a Firebase project's `google-services.json`.
3. Rebuild the app. It then registers an Expo push token when it joins a queue, and the server sends through Expo's push service. Set `EXPO_ACCESS_TOKEN` on the server only if you turn on Expo's enhanced push security.

## App links: the phone camera opens the app

The app claims `https://lasqr.sigchi.app/join/…`, `/queue/…` and `/card/…` (iOS universal links and Android App Links), so scanning any of those codes with the phone's own camera opens the app at the right place. Without the app, the same links open web pages. Each platform checks a file on the domain first, which the server publishes once it knows the app's signing details:

| Setting | Where to find it |
| --- | --- |
| `APPLE_TEAM_ID` | Apple Developer account, Membership details (10 characters). |
| `ANDROID_CERT_SHA256` | The SHA-256 fingerprint of the key that signs the app. With Play App Signing: Play Console, Setup, App signing. With EAS: `eas credentials`. For a local debug build: `keytool -list -v -keystore android/app/debug.keystore -storepass android`. Several can be given, separated by commas. |

Set them in the server's environment (see `deploy/.env.example`). Until then, `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` return 404, and links open in the browser. After setting them, reinstall the app so the phone checks again. The app's identifier is `app.sigchi.lasqr`; if you change it, also set `IOS_BUNDLE_ID` and `ANDROID_PACKAGE` on the server.
