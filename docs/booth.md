# Running a booth

The booth runs short games back to back with a queue, so people sign up while watching and are ready when their turn comes. Set it up in the referee console: open an event, then its **Booth** section.

## What people see

1. **The booth scoreboard** (`/booth/<event>`, on a big screen) follows whichever game is current. During play, a **Play next** panel shows a QR code for the queue, the next start time and places left; between games it becomes the check-in board for the next game. It lets each game's closing ceremony finish before moving on.
2. **Signing up:** the QR code opens the queue (`/queue/<event>`) in the app or the browser. The phone shows the game they're in, its start time and a countdown.
3. **The call:** a few minutes before their game, phones chime and vibrate, and show a notification if allowed. With the app, this works with the phone locked.
4. **Check-in** closes shortly before the start. Anyone called who hasn't checked in loses their place, and people who ticked **happy to fill a gap** take it, often games early.
5. **Playing:** checked-in players join from their phone in one tap, or show their **player card** to borrow a booth phone.
6. **Afterwards:** their phone links to the game's replay, their games, and the queue again.

![The booth settings and upcoming games in the referee console](images/console-booth.png)

## Settings to tune at the venue

| Setting | Default | |
| --- | --- | --- |
| Game length | 4 minutes | |
| Changeover between games | 4 minutes | kit handover and briefing |
| Call players this long before | 6 minutes | |
| Check-in closes this long before | 2 minutes | |
| Players per team | 3 | 3 means 3v3; each game holds two teams |
| Book up to this many games ahead | 8 | |
| Queue open for sign-ups | on | closing stops new sign-ups; booked games carry on |
| Start games automatically | on | otherwise the referee presses **Start now** |
| Allow phone-camera players | off | booth games need the app and a scanner; turn on for a try-it demo |

Saving re-plans upcoming games at once. With smaller teams, the latest sign-ups move to later games. A game that runs long pushes the next ones back; nobody's game moves earlier than the time they were given. The console lists every booked game with each person's status, with **Start now** and a remove button.

## Player cards and booth phones

Players without the app can borrow a booth phone:

- **Player card** (such as `HJJ-808`): shown on the queue page or in the app. It lasts 10 minutes and works once; showing it also checks the player in. If they've been called, it carries their game too.
- **Booth phone mode:** on the app's home screen, **Booth phone mode (for referees)**. The phone then waits for player cards. Scanning one plays that player's game as them, with their papers and history; after the game it forgets them (**Next player**, or automatically after 90 seconds). Keep its scanner paired between players.

## Notifications

- **The app** schedules a local notification for its expected call time and moves it whenever the time changes; this needs no setup. **Push notifications** from the server cover what it can't predict (a gap opening early, a missed check-in); they need the app built with an EAS project, see [app.md](app.md#push-notifications).
- **The browser queue page** buzzes while it's open, and through browser notifications where allowed (Android; on iPhone only when added to the home screen).

## The try-it arena

`/try` is an always-open practice game for judges and visitors with a laptop and a phone. The laptop shows the scoreboard, a join code and two practice players' bibs (Reviewer Two and Session Chair); the phone scans the join code (`/try/join`, which always leads to the current game) and aims its camera at the bibs on screen. Players get a bib number automatically.

A game starts when the first visitor joins and lasts four minutes; the practice players tag back now and then and champion papers from the programme. After the closing ceremony, the next game waits for the next visitor. It runs in a **Try QR Laser Tag (demo)** event with a fictional programme dated around today; import a real programme into that event to show real papers. Turn it off with `TRY_DEMO=0`.

## How it is built

`packages/server/src/proceedings/booth.ts` (the rotation and queue, driven by a clock so the whole timetable is tested in fast-forward), `cards.ts` (player cards and recovery codes), `try.ts` (the arena), `http.ts` (routes and the `/queue` WebSocket). Pages: `apps/web/src/queue.ts`, `packages/server/public/display.html` (booth mode), `packages/server/public/try.html`. App: `apps/mobile/src/screens/QueueScreen.tsx`, `LoanerScreen.tsx`, `src/notify.ts`. Tests: `packages/server/test/booth*.test.ts`, `try.test.ts`.
