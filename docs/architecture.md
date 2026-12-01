# Architecture

```mermaid
flowchart LR
  subgraph phone[App on the phone · apps/mobile]
    C[Controller adapter<br/>Bluetooth scanner or simulator] --> T[ShotTracker]
    T --> G[GameClient]
    G --> F[Sounds + vibration]
  end
  S[Barcode scanner] <-->|Bluetooth| C
  G <-->|WebSocket, protocol v1| E[Game engine<br/>packages/server]
  W[Browser try-it page] <-->|same protocol| E
  Q[Queue · app or browser] <-->|WebSocket /queue| B[Booth]
  B --> E
  E --> D[Scoreboard]
  A[Referee console] --> E
  P[Conference programme] --> E
```

## Packages

| Package | Role |
| --- | --- |
| `packages/protocol` | Zod schemas for every message (game and queue), bib and target codes, game rules and rule validation. Shared by server, app and web. |
| `packages/controller` | Controller events (`trigger_pressed`, `target_detected`, …) and commands; the simulator; the Bluetooth adapter and scanner profiles; the reading-start verifier. |
| `packages/gateway` | Platform-free phone logic used by both the app and the browser: `GameClient` (WebSocket, resume, heartbeats, link statistics) and `ShotTracker` (controller events to protocol messages). |
| `packages/server` | `engine.ts` (the game rules), `server.ts` (HTTP and WebSockets), `proceedings/` (conference events, programme, messages, profiles, booth, cards, try-it arena), and the web pages in `public/`. |
| `apps/mobile` | The Expo app. `src/runtime.ts` holds its state; `src/screens/` the screens. |
| `apps/web` | The browser pages (`play.ts`, `queue.ts`, `history.ts`), bundled with esbuild into `packages/server/public/assets/`. |

## Design principles

- **The server is authoritative.** Health, ammo, score, cooldowns, respawns and timing are decided in `GameSession`. Phones only play provisional feedback for firing.
- **Codes carry no game state.** A bib code identifies a target; teams, scores and meaning live on the server, so kit can be reused between games.
- **Shots are correlated.** Each trigger pull gets a shot ID carried by `fire`, `target_detected` and `shot_ended`, and resolves once. A read can arrive before the server accepts the shot.
- **Controller capabilities are negotiated, never assumed.** A scanner that can't report trigger pulls sends explicit "implicit" shots; nothing invents a trigger event. Referees can require trigger-capable controllers, or refuse camera or simulator players.
- **No fabricated events.** Message IDs are deduplicated per player; phones never queue gameplay while offline; a disconnected player's open shots are closed; a resumed connection gets a fresh snapshot. Commands without a device acknowledgement are reported as unverified.
- **Always two teams.** Simpler to run, follow and score.

## Data

| What | Where | How long |
| --- | --- | --- |
| Games in progress | server memory | until the game ends or the server restarts |
| Conference events, programmes, message decisions, profiles, past proceedings, booth settings | `DATA_DIR` (JSON files; a Docker volume when deployed) | until the event or profile is deleted |
| Finished game records | `DATA_DIR/<event>.games/`, one file per game; summaries in memory | until the event is deleted |
| A player's identity | a random token on their phone (app secure storage or browser storage) | until cleared; a recovery code restores it |
| Booth queue | server memory | until the server restarts |

## Tests

82 automated tests in `packages/*/test/`: the game rules, controller decoding against real scanner captures, the gateway, programme import (CUI 2026 and fictional data), linking across programmes, scoreboard messages and the reviewed sign-off, the ceremony, the booth timetable in fast-forward, player cards and recovery codes, and end-to-end runs over real WebSockets. See [TESTING.md](../TESTING.md).
