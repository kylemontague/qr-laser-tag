# How it plays

Every game is two teams playing each other, refereed from a laptop at the edge of the play area. The referee sets the rules for each game; the defaults are below.

## Joining

1. The referee creates a game in the [referee console](#the-referee-console) and opens the scoreboard on a big screen. Before the start it shows a **join code**: a QR code for an address such as `https://lasqr.sigchi.app/join/3D1F57`, which carries both the server and the game.
2. Players scan it with the app (**Scan a code**), or with the phone's own camera, which opens the app if it is installed, or a web page leading to the app.
3. Names are asked for once and remembered on the phone.
4. Each player connects their scanner and **scans their own bib**. That sets their bib number and, depending on the referee's choice, their team:
   - **Balanced automatically** (the default): the server evens out team sizes.
   - **From the bib they scan:** the referee lists which bibs belong to which team, such as `red: 01-06` and `blue: 07-12`. A bib not on the list is refused with a message.
   - **Players choose:** team buttons appear in the lobby.

   The referee can move anyone. Teams have a maximum size (players per team), and a full game refuses further players. Bibs can't be changed once a game is running.
5. Players tap **I'm ready**. The scoreboard shows who has joined, by team, and who is ready.

Teams are mapped on the server rather than printed into the bib codes, so a code identifies a target and carries no game information, and a bib can change team between games without reprinting.

In conference games, players can also link their papers in the lobby; see [conference.md](conference.md).

## During the game

A player shoots by pulling the trigger with an opponent's bib in the scanner's aiming light. The phone sends the shot to the server, which decides what happened: a hit, a miss, a team-mate, or a player already out. A confirmed hit makes the shooter's scanner beep; the target's phone sounds and vibrates. A hit from behind does more damage than one from the front, rewarding movement. Players at zero health are out until they respawn.

| Rule | Default |
| --- | --- |
| Teams | Two (red and blue), balanced automatically |
| Length | 10 minutes (booth games: 4) |
| Health | 100 |
| Damage | 25 from the front, 34 from behind |
| Magazine | 12 shots; reload takes 3 seconds |
| Time between shots | 0.3 seconds |
| Shot window | 3 seconds from trigger pull to a successful read |
| Respawn | 10 seconds |
| Scoring | 10 points per hit, 50 per knockout |
| Friendly fire | Off |

Printed **arena targets** (pick-ups) can give ammunition or health.

## The referee console

`/admin`, signed in with the `ADMIN_TOKEN` the server was started with.

- **Games:** create a game (optionally in a conference event), see its code, players, bibs and controllers, change teams and rules until the start, remove players, start and end it. Links open the scoreboard (`/display/<code>`), the camera try-it link and printable bib sheets.
- **Conference events:** the programme, scoreboard messages, players' profiles and the booth; see [conference.md](conference.md) and [booth.md](booth.md).

![The referee console: an event's programme, past proceedings and scoreboard messages](images/console-event.png)

## Bibs and targets

Bib sheets come from `/targets?vests=1-12&arena=AMMO1&size=18` on the server, or from the command line:

```bash
npm run targets -w @qrlt/server -- --vests 1-12 --out targets.html
```

Sheets printed from a game (`/targets?session=CODE`) carry a team-coloured band to help sort the kit. Bib codes look like `QLT:V:07:F` (bib 07, front) and `QLT:V:07:B` (back).

## Testing alone

A practice dummy wearing bib 99 joins a game, so you have something to shoot:

```bash
npm run bot -w @qrlt/server -- <GAME_CODE> 99
```

`npm run seed -w @qrlt/server -- <GAME_CODE> ws://localhost:8080/ws --start` fills a game with sample players, for looking at the console and scoreboard. More in [TESTING.md](../TESTING.md).
