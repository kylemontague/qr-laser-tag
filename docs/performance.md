# Performance review, 1 December 2026

A review of where QR Laser Tag spends data, memory and processing time, with changes that keep the game exactly as it plays: same rules, same messages at the same moments, same screens. Every change was measured before and after, and checked with the test suite and in a browser.

## Results

| What | Before | After | Change |
| --- | --- | --- | --- |
| Data each phone receives in a 4-minute 5v5 game | 1,067 KB (267 KB a minute) | 306 KB (77 KB a minute) | 71% less |
| Messages each phone receives | 3.4 a second | 3.4 a second | unchanged |
| Play page script, phones with built-in QR detection (Android Chrome) | 615 KB (152 KB compressed) | 35 KB (12 KB compressed) | 94% less |
| Play page script, phones without it (iPhone) | 615 KB (152 KB compressed) | 163 KB (57 KB compressed) | 73% less |
| Visiting a page again | full download | "not modified" (headers only) | |
| Server memory | 124 MB (two processes) | 70 MB idle, 79 MB during play | 44% less |
| Application files in the Docker image | about 50 MB of packages | 1.5 MB | |
| Author search across five CHI-sized programmes | 20.6 ms | 1.3 ms | 16 times faster |
| Event saves while players join | up to 5 a second | at most 1 a second | |
| Finished games held in memory | every game, with every hit | small summaries, plus the 30 most recently opened | |

Server processing for a whole game was already small (about 165 ms of CPU for four minutes of a 5v5 game) and is unchanged.

## What changed

1. **Phones no longer receive the full scoreboard.** Every state message carried every player's row, though neither the app nor the browser shows it; the big screen fetches it separately. Phones now get the team scores, clock, status and their own stats. (`packages/server/src/engine.ts`, `flush`.)
2. **A smaller browser script.** The browser checks the server's messages with a light check (valid JSON, protocol version, a message type) instead of bundling the full schema library, which made up 72% of the script; the app and the server keep the full checks. The QR decoder (jsQR) now loads only on browsers without built-in QR detection, and starts loading as soon as the camera opens, so the first shot isn't delayed. (`packages/gateway/src/GameClient.ts`, `apps/web/src/CameraController.ts`, `packages/protocol` marked free of side effects.)
3. **Caching.** Pages and scripts carry a content fingerprint (ETag), so browsers revalidate and get "not modified" when nothing changed; split-out scripts have the fingerprint in their name and are cached for a year. The server keeps files in memory and re-reads one only when it changes on disk.
4. **A precompiled server.** The Docker image runs the server as one compiled file instead of compiling TypeScript at start, which used a second Node process. The image carries only that file and the web pages.
5. **One file per finished game.** Game records (up to about 170 KB each for a busy game) were kept in memory and rewritten into one growing file after every game. Each game now has its own file; memory holds short summaries for history lists, and full records are read when someone opens a game. Older data is moved over automatically.
6. **Fewer saves.** Profile changes are gathered and written at most once a second, and a steady stream of changes can't postpone a save.
7. **A reusable search index.** Author names are split into words once per programme and reused by every search, rather than on every search. This also keeps the server's single thread free for game messages while people type at the booth.
8. **No redundant redraws.** The big-screen scoreboard replaces its team totals and player list only when they change.

## Checked and left as they are

- **Camera aiming** already decodes only during the shot window after Fire (not continuously) and shrinks frames to 640 pixels first. Cropping further could miss close-range shots, so it is unchanged.
- **Server processing per message** is small: schema validation, the game rules and the scoreboard cards together use a few milliseconds per second of play.
- **WebSocket compression** stays off: messages are small, and compressing them would cost more processing than it saves.
- **Big-screen polling** (once a second) is cheap on the server and keeps the scoreboard simple; WebSocket push would save little.

## Measuring it yourself

```bash
npm run bench:game -w @qrlt/server      # traffic per phone and server CPU for a 5v5 game
npm run bench:search -w @qrlt/server    # author search at CHI scale (needs a CHI feed file)
```

`bench:search` reads `/tmp/chi2026.json` by default; download a feed from the competition site, or pass another programme file.
