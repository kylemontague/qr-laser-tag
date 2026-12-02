# Conference features

Games can belong to a **conference event** with an imported programme, so the scoreboard celebrates players' research as they play. Everything here is set up in the referee console (`/admin`, **Conference events**).

## 1. Create an event and import the programme

1. **Set up a new event**, and give it a name.
2. **Import the programme**: upload a SIGCHI programme export (schemeVersion 7, as published for CHI and CUI), or give a feed address such as `https://chidigitalexperience.org/data/chi2027/latest.json` and use **Refresh** as the schedule changes. CHI-sized files (about 12 MB, 2,800 contributions, 9,700 authors) import in well under a second.
3. **Past proceedings** (optional): add earlier programmes, such as CHI 2023 to 2026 (`…/data/chi2025/latest.json` and so on) or other SIGCHI conferences, so players who aren't authors this year can find their papers there.

For demos without real people's names, `npm run demo-programme -w @qrlt/server -- demo.json 2027-05-10` writes a small fictional programme in the same format.

## 2. Players link their papers

In the lobby of a game in the event, players can **link their papers** (in the app or the browser):

- They search for their name across this year's programme and the past proceedings, and **tick each entry that is theirs**. Nobody is matched by name alone.
- They can set a short topic, mark **"first time at this conference"**, and write their own calling card and last words.
- Attendees without papers can **champion** a paper from this year's programme; the scoreboard promotes it when they play.

Every player gets a profile on joining, even without linking anything, so their games go into their history.

## 3. Scoreboard messages, reviewed by people

The game's lines are generic and academic-themed, with slots filled from the programme: `{target}`, `{institution}`, `{talk}`, `{when}`, `{room}` and so on. Only **approved** lines are ever shown.

| Kind | Shown | Example |
| --- | --- | --- |
| Calling card | on every hit, from the shooter | *"Your rebuttal has been noted. And ignored."* |
| Last words | when a player is knocked out | *"Cite my latest paper on {topic}. It's all I ask."* |
| Schedule-aware | last words promoting the player's next talk | *"Who's going to present \"{talk}\" {when}?"* |
| Relationship | how the two players are connected | *"Shot by your own co-author. Collaboration terminated."* |
| Discovery | under a card: another paper by the hit player | *"More from {target}: \"{otherPaper}\" ({venue} {year})."* |
| Commentary | game moments, Worms-style | *"{player} has been hit {count} times. Highly cited."* |
| Award | in the closing ceremony | *"Everyone referenced {player}. Some of them twice."* |

The library of 136 lines was drafted with an AI assistant and reviewed by the organisers line by line: 107 approved, 29 rejected. New events start with those decisions (`packages/server/src/proceedings/review.ts`). In an event's **Scoreboard messages** section a referee can approve, reject or edit lines for that event, and **Reset to reviewed decisions** undoes that.

Players' **own lines** appear only once the referee approves them in **Players' profiles** and ticks **Checked at booth** against the player's badge, so nobody can write lines under someone else's name.

## 4. On the scoreboard

Each hit becomes a card: the shooter's calling card, a relationship line if the players are connected, the hit player's last words if knocked out, and their work (title, award, talk time and room, and a QR code that opens it in the ACM Digital Library). Commentary appears between hits.

![The closing ceremony: an award, its winner and their paper](images/closing-ceremony.png)

When the game ends, a **closing ceremony** plays: a title card, up to seven awards (alternative names rotate between games, such as Sharpest Eye or Methods Award for the most accurate player), then credits for every player, lowest score first, with screen time growing from 5 to 20 seconds with score. An award appears only if at least one of its lines is approved.

## 5. Play history

Every finished game is saved. Players see their games at `/me/<event>` (or **Your games** in the app):

- each game's result and their score, linking to a full replay at `/game/<event>/<code>`: teams, stats, awards, and every hit in order with the taunts and running score;
- **the people they played** with or against, with their papers, so the people you played become your reading list;
- a **recovery code** that brings their games to another phone or browser.

## 6. The event's look

Give the scoreboard and players' pages the event's colours, typeface and logo in **Look and feel**; see [theming.md](theming.md).

## Privacy and consent

- Real authors appear on the scoreboard only through profiles they link themselves. The author search is public, as the programme itself is.
- There are no accounts. A random token on the player's device finds their profile and games; the recovery code moves it, and anyone holding it can see those games, so players are told to keep it to themselves.
- The server stores names, bib numbers, teams and game statistics, profiles (links to public programme entries, topic, championed paper, first-time flag, own lines), finished game records, queue places, and, for the app's queue, an Expo push token. No email, location, contacts or analytics. Camera images are decoded on the device and never sent.
- Events, profiles and game records are kept in `DATA_DIR` (a Docker volume when deployed). Delete an event in the console to remove its data; a player's profile can be removed from **Players' profiles**.

## How it is built

`packages/server/src/proceedings/`: `programme.ts` (import), `events.ts` (storage), `identity.ts` (linking across programmes), `library.ts` and `review.ts` (messages and sign-off), `feed.ts` (cards, commentary, ceremony, game records), `http.ts` (routes). Tests: `packages/server/test/proceedings*.test.ts`, `archive.test.ts`, `review.test.ts`.
