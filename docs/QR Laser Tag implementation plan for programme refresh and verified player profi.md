# QR Laser Tag: implementation plan for programme refresh and verified player profiles

Dec 3, 2026 · @Kyle Montague

## Purpose and scope

This plan tells AI coding agents how to add five capabilities to QR Laser Tag. Each capability is a work package (WP) with requirements, tasks and tests.

1. **WP1:** Import the past CHI programmes (CHI 2023 to CHI 2026) and programmes from other SIGCHI conferences, and show a verification report in the referee console.
2. **WP2:** Refresh the current programme automatically, but only when it changed, and only at safe times.
3. **WP3:** Let players find themselves across this year and past programmes, with a filter by institution.
4. **WP4:** Verify that a player is the author that they claim to be, before the scoreboard shows their papers.
5. **WP5:** Let players link their own entries across years, and keep these links as a stable author identity.

The plan does not change code. The owner and the AI agents do the implementation.

### Writing rules

This plan uses ASD-STE100 Simplified Technical English. Agents must keep these rules in code comments, commit messages and documentation for this work:

- Write one instruction or one fact in each sentence.
- Use the active voice and the simple tenses.
- Use "must" for a mandatory requirement and "should" for a recommendation.
- Use the terms below with one meaning only.

### Terms

| Term | Meaning |
| --- | --- |
| Server | The game server in `packages/server`. |
| Console | The referee console at `/admin`. |
| Event | A conference event in the server, for example "CHI 2027 interactive demo". |
| Feed | A programme address that publishes `latest.json` and `version.json`. |
| Current programme | The programme of the event (`ev.programme`). |
| Past programme | A programme in the archive of the event (`ev.archive`). |
| Revision | The number in `version.json` that increases when the feed changes. |
| Refresh | A check of the feed, then an import if the feed changed. |
| Quiet window | A period when the booth is closed, for example a paper session. |
| Claim | A link from a player profile to an author in a programme. |
| Verified claim | A claim that a staff member confirmed at the booth, or that the player confirmed with ORCID sign-in. |
| Staff member | A person who works at the booth and has access to the console. |

WP5 adds two terms. An **entry** is one person in one edition, for example the author with `importedId` X in CHI 2025. An **author identity** is the set of entries that one player confirmed as theirs, with a stable ID.

## Current state

The console can already import a programme, refresh it by hand and show a summary for verification. Past programmes, scheduled refresh, an institution filter and verified claims are not complete.

| Capability | Status now | Code |
| --- | --- | --- |
| Import a SIGCHI export (`schemeVersion 7`) from a file or an address | Done. Other versions are refused. | `src/proceedings/programme.ts` (`normaliseProgramme`), `http.ts` (`importInto`) |
| Read `version.json` and use the immutable revision file | Done, but the server downloads the programme on each refresh, also when the revision did not change. | `http.ts` (`fetchProgramme`) |
| Refresh by hand | Done: **Refresh from the address** in the console. | `events.js`, route `POST /api/events/:id/programme/refresh` |
| Summary for verification | Done: conference name, dates, time zone, counts of authors, contributions, institutions and presentations, source address, revision and import time. | `events.js` (`renderEvent`) |
| Past programmes | Partly done. The referee adds one file or one address at a time. There is no list of known feeds, no upload of several files, and no report for each file. | `events.ts` (archive), `events.js` |
| Scheduled refresh | Not done. | None |
| Player search across programmes | Done: name search, accents ignored, 8 results for each programme. | `programme.ts` (`searchPeople`), route `GET /api/events/:id/people` |
| Filter by institution | Not done. | None |
| Claims across programmes | Done: the player ticks each entry that is theirs. | `identity.ts`, `events.ts` (`archive` links) |
| Verification of a claim | Partly done. **Checked at booth** sets `verified`, but `verified` only controls the player's own taunt and last words. The scoreboard shows claimed papers without a check. | `events.ts` (`verified`, `customLine`) |

### How to import and verify a programme now

1. Open the console at `/admin` and sign in with the referee token.
2. Select the event, or select **Set up a new event**.
3. In **Programme**, type the feed address, for example `https://chidigitalexperience.org/data/chi2026/latest.json`.
4. Select **Import from address**.
5. Compare the summary with the feed: the conference name, the dates and the counts.
6. To add a past programme, use **Past proceedings** and type its address.
7. To get a newer revision, select **Refresh from the address**.
8. To test the import, create a game for the event and search for a known author in the lobby.

### Facts about the feeds

The competition publishes these feeds ([programme data page](https://chidigitalexperience.org/programme-data/), read on 1 December 2026):

| Feed | Address | What it is | Use in the game |
| --- | --- | --- | --- |
| CHI 2026 | `https://chidigitalexperience.org/data/chi2026/latest.json` | The full CHI 2026 programme. Real data, frozen. | Past programme |
| CHI 2025 | `https://chidigitalexperience.org/data/chi2025/latest.json` | The full CHI 2025 programme. Real data, frozen. | Past programme |
| CHI 2024 | `https://chidigitalexperience.org/data/chi2024/latest.json` | The full CHI 2024 programme. Real data, frozen. | Past programme |
| CHI 2023 | `https://chidigitalexperience.org/data/chi2023/latest.json` | The full CHI 2023 programme. Real data, frozen. | Past programme |
| Sandbox | `https://chidigitalexperience.org/data/sandbox/latest.json` | A synthetic programme at CHI 2027 scale. Deliberately awkward. | Tests only |
| CHI 2027 | `https://chidigitalexperience.org/data/chi2027/latest.json` | The real CHI 2027 programme, from April 2027. It changes until the end of the conference. | Current programme |

Each feed also publishes `version.json` at the same place, for example `https://chidigitalexperience.org/data/chi2027/version.json`. It contains `edition`, `revision`, `generated_at`, `latest_url` and `revision_url`.

- Revision files do not change after publication. The server can keep them.
- `latest.json` can be up to 10 minutes old because of caching. Read `version.json` with a unique query string, then download `revision_url`.
- Fair use: do not read `version.json` more than once each 30 seconds.
- All feeds use the native export, `schemeVersion 7`. Programme exports from other SIGCHI conferences use the same format.
- The programme files contain no email addresses and no data about attendees. For each author, the only data is the name, the institutions and, in some future files, an ORCID iD.
- The export contains time slots of type `SESSION`, `BREAK` and `LUNCH`, and session types such as `Paper`, `Poster`, `Interactivity and Creativity` and `Break`.
- The data licence is CC BY-NC-SA 4.0. The licence travels in each file, in the field `cc_licence`.

### Author identifiers across years

No identifier links an author through all four CHI feeds, and no feed contains ORCID iDs. The field `importedId` links an author from CHI 2023 to CHI 2025, but not to CHI 2026. These figures come from an analysis of the four feeds with Claude on 3 December 2026.

| Years | Shared `importedId` values | Same family name for a shared ID |
| --- | --- | --- |
| CHI 2023 and CHI 2024 | 1,731 | 99.7% |
| CHI 2024 and CHI 2025 | 2,094 | 99.9% |
| CHI 2023 and CHI 2025 | 1,669 | Not checked |
| CHI 2025 and CHI 2026 | 0 | Not applicable |
| Any earlier year and CHI 2026 | 2 | Not applicable |

- `importedId` comes from the submission system: the field `source` is `PCS` for more than 99% of people. CHI 2026 uses new values.
- 1,045 authors have the same `importedId` in CHI 2023, CHI 2024 and CHI 2025.
- 2,850 people have the same full name in CHI 2025 and CHI 2026, but no shared ID.
- A shared ID with a different family name (0.1% to 0.3%) can be a change of name, or an error.
- The person `id` is different in each edition. It is stable only within one edition.

Author IDs, paper IDs and submission IDs are local to one conference. No identifier links CHI with the other SIGCHI conferences. Across conferences, the only signals are the name, the institutions and, if a file contains it, the ORCID iD.

## WP1: Import past programmes

WP1 adds CHI 2023 to CHI 2026 to an event in one step, and lets the referee upload programme files from other SIGCHI conferences. It gives a verification report for each import. The importer already refuses files that are not `schemeVersion 7`.

### Requirements

- **FR-1.1:** The console must show a list of known feeds, with a checkbox for each feed: CHI 2026, CHI 2025, CHI 2024 and CHI 2023. Use the addresses in the feed table in Current state. All four must be selected by default.
- **FR-1.2:** The console must import all selected feeds with one action: **Add selected programmes**.
- **FR-1.3:** The server must check `schemeVersion` before it imports a feed. If the value is not 7, the server must skip the feed and give the reason.
- **FR-1.4:** The server must not add the same edition twice. It must compare `conference.shortName` and `conference.year` with the past programmes of the event.
- **FR-1.5:** For each feed, the console must show the result: imported, skipped or failed, with a reason.
- **FR-1.6:** For each import, the console must show a verification report (see below).
- **FR-1.7:** The list of known feeds must be in one file, so that a person can add a new year without other changes.
- **FR-1.8:** The server should keep the revision and the SHA-256 hash of each imported file.

### Other SIGCHI conferences

Other SIGCHI conferences, for example CSCW, DIS, UIST, IUI and CUI, publish programme exports in the same format (`schemeVersion 7`). The referee must be able to add them as past programmes.

- **FR-1.9:** The console must accept several programme files in one upload, by a file picker or by drag and drop.
- **FR-1.10:** The console must also accept a list of addresses, one address on each line.
- **FR-1.11:** The server must process each file or address separately, with the same checks as the known feeds (FR-1.3, FR-1.4) and the same verification report (FR-1.6).
- **FR-1.12:** The server must name each past programme from the file: `conference.shortName` and `conference.year`, for example "CSCW 2025". The referee can change the name.
- **FR-1.13:** The size limit of 60 MB must apply to each file, not to the total upload.
- **FR-1.14:** The sandbox feed is synthetic. The console must show it only in a separate **Test data** list, and must mark it "Test only". Do not add it to an event that players use.

Tasks for this part:

1. Change the **Past proceedings** form to accept several files and a list of addresses.
2. Send each file in its own request to the existing route `POST /api/events/:id/archive`. This keeps the 60 MB limit for each file.
3. Send the addresses to the new batch route (WP1 task 4).
4. Show one result line and one verification report for each file or address.

### Verification report

The report must show these values for each imported programme:

| Value | Source | Check |
| --- | --- | --- |
| Conference name and year | `conference.name`, `conference.year` | Matches the selected feed. |
| Dates and time zone | `conference.startDate`, `endDate`, `timeZoneName` | Dates are in the correct year. |
| Revision and generation time | `version.json` | Not empty for CHI Digital Experience feeds. |
| SHA-256 hash of the file | Calculated by the server | Shown so that two imports can be compared. |
| Counts of authors, contributions, institutions, presentations | `prog.counts` | Not zero. |
| Warnings | Calculated by the server | Authors with no affiliation, contributions with no DOI, sessions with no time slot. |

### Tasks

1. Create `packages/server/src/proceedings/feeds.ts` with the list of known feeds: label, address, edition and use (past programme, current programme or tests). Copy the addresses from the feed table in Current state.
2. In `fetchProgramme`, return the revision, `generated_at` and the SHA-256 hash of the downloaded text.
3. In `normaliseProgramme`, collect the warnings and return them with the programme.
4. Add the route `POST /api/events/:id/archive/batch` with a list of feed addresses.
5. For each address, fetch, check, import and record the result. Do not stop if one feed fails.
6. In `events.js`, add the feed list and the button to the **Past proceedings** section.
7. Show the results and the verification report for each feed.

### Notes for agents

- Import feeds one after the other, not in parallel. A CHI programme is about 12 MB.
- Keep the current one-address form. It is necessary for conferences that are not in the list.
- Past programmes are frozen. Do not include them in the scheduled refresh (WP2).

## WP2: Scheduled refresh with change detection

WP2 refreshes the current programme at set times on each conference day. A refresh imports only when the feed changed, and only in a quiet window, so that games always use the latest data.

### Change detection

1. Read `version.json` with a unique query string, for example `?t=<time>`.
2. Compare `revision` with the revision of the current programme.
3. If the revision is the same, stop. Record "no change".
4. If the revision is different, download the file at `revision_url`.
5. Calculate the SHA-256 hash of the file. If the hash is the same as the current hash, stop. Record "no change".
6. Validate the file with `normaliseProgramme`. If validation fails, keep the current programme. Record the error.
7. Replace the current programme with the new programme in one step.
8. Record the new revision, the hash, the counts and the time.

If a feed has no `version.json`, use the hash of `latest.json` for step 5. Also send `If-None-Match` with the last `ETag` when the server gives one.

### Requirements

- **FR-2.1:** The server must not import a programme when the revision and the hash did not change.
- **FR-2.2:** The server must validate a new programme before it replaces the current programme.
- **FR-2.3:** The server must keep the previous programme, so that a referee can go back to it with one action: **Use the previous version**.
- **FR-2.4:** The server must not refresh while a game of the event is running, or while the booth calls players for the next game. It must wait and try again after 2 minutes, for a maximum of 30 minutes.
- **FR-2.5:** The server must keep a refresh log for each event: time, trigger, result, revision, hash and counts.
- **FR-2.6:** After an import, the server must check each claim. If a claimed author is not in the new programme, the console must show a warning for that profile.
- **FR-2.7:** The server must not read `version.json` more than once each 30 seconds for each feed.
- **FR-2.8:** Scheduled refresh must apply only to the current programme. Past programmes are frozen.

### Two ways to set the times

The referee chooses one mode in a new console section, **Programme refresh**.

**Mode A, set times.** The referee adds times of day, for example 07:30, 11:45 and 15:30. The server uses the time zone of the conference (`conference.timeZoneName`), not the time zone of the server. The referee can turn refresh on or off for each day.

**Mode B, from the schedule.** The server calculates the times from the programme:

1. Find the booth-open periods: time slots of type `BREAK` or `LUNCH`, and sessions of the types that the referee selects, for example `Poster` and `Interactivity and Creativity`. Do not select `Event` by default: it also contains keynotes. The referee can add the evening reception by hand.
2. For each booth-open period, set a refresh at the start minus a lead time. The default lead time is 15 minutes.
3. Make sure that each refresh time is in a quiet window. If it is not, move it earlier to the end of the previous booth-open period.
4. Add one early refresh each day, 60 minutes before the first session.
5. Merge refresh times that are less than 30 minutes apart.
6. Show the calculated times in the console. The referee approves them, or changes to Mode A.

In both modes, the console shows the next three refresh times and a button **Refresh now**.

&#91;embedded content: example conference day in Mode B · refreshes 15 minutes before each booth-open period\]

Each refresh happens in a paper session, when the booth is closed, so that the next break or demo session uses the latest programme.

### Tasks

1. Change `fetchProgramme` to do the change detection above.
2. Add the fields `hash`, `etag`, `generatedAt` and `previous` to `EventSource` in `events.ts`.
3. Create `packages/server/src/proceedings/refresh.ts` with the scheduler. Give it a clock and a fetch function as inputs, so that tests can control them.
4. Run the scheduler from the server's existing ticker. Do not use a system cron job: the server holds the state of the games.
5. Store the refresh settings and the log in the event record.
6. Add routes to read and save the settings, read the log, refresh now and go back to the previous version.
7. Add the **Programme refresh** section to `events.js`.

### Notes for agents

- A refresh keeps person IDs. IDs are stable within an edition, so claims stay valid.
- A refresh must not interrupt the scoreboard. The scoreboard reads the new programme for the next card.
- During the conference, a refresh with no change takes one small request. It is safe to check every 30 minutes in quiet windows, in addition to the set times.

## WP3: Find yourself and build your profile

WP3 changes the search so that a player sees each candidate author as a card, with a filter by institution. The player selects their own card, then adds missing papers from similar cards (WP5).

### The player's steps

1. The player opens **Link your papers** in the app or in the browser lobby.
2. The player types two or more letters of their name.
3. The list shows a card for each candidate author. Each card shows the name, the institution, the years and the paper titles. Entries that share an importedId show as one card with several years.
4. If there are many results, the player selects an institution from the list of institutions in the results.
5. The player selects their result.
6. The next screen shows all papers of that person, grouped by year. Each paper has a checkbox.
7. The player ticks each paper that is theirs.
8. The player sets a topic, a first-time flag and, if they want, a calling card and last words.
9. The profile shows the status **Waiting for verification** (see WP4).

### Requirements

- **FR-3.1:** The search must use the current programme and all past programmes of the event.
- **FR-3.2:** The search must not join entries automatically, except entries with the same importedId or the same ORCID iD. All other similar entries are suggestions only. The player decides (WP5).
- **FR-3.3:** The search must not tick a paper for the player. The player must tick each paper.
- **FR-3.4:** The search must give an institution filter. The filter must show the institutions in the current results, with a count for each.
- **FR-3.5:** The search must ignore accents, case and the order of names. This is already done.
- **FR-3.6:** The search must rank results in this order: authors in the current programme, then authors with recent papers, then other authors.
- **FR-3.7:** The search must return in less than 50 ms for an event with the current programme and four past programmes.
- **FR-3.8:** If the player is not an author, the player must be able to continue without a claim. The player can champion a paper instead.

### Tasks

1. In `programme.ts`, add a normalised institution to each person in the search index. Use the existing `cleanInstitution`.
2. In `identity.ts`, add a function that groups search results into candidates. Use the rules in FR-3.2.
3. Change the route `GET /api/events/:id/people` to return candidates. Add the parameter `institution`.
4. Return a list of institutions with counts for the current results.
5. In the app (`ProfileScreen.tsx`) and the browser lobby (`play.ts`), show the candidates, the institution filter and the papers by year.
6. Keep the existing claim format (`personId` and `archive` links). Do not change stored profiles.

### Notes for agents

- All data in the search is public programme data. Do not log search queries with player identifiers.
- Names with non-Latin scripts occur in the feeds. Test the search with the sandbox feed, which has these names on purpose.

## WP4: Verify a claim

WP4 makes sure that the scoreboard shows a player's papers only after the claim is verified. The programme files contain no email addresses, so the main method is a check at the booth. If a programme file contains ORCID iDs, an author with an ORCID iD can also verify by signing in with ORCID.

### Claim states

| State | Meaning | What the scoreboard shows |
| --- | --- | --- |
| No claim | The player did not link papers. | Name, team, championed paper. |
| Claimed | The player ticked papers. Nobody checked them. | Name and team only. |
| Verified | A staff member confirmed the claim, or the player signed in with the ORCID iD of the claimed author. | Name, institution, papers, talks. |
| Rejected | A staff member did not confirm the claim. | Name and team only. The player can make a new claim. |

### Which method a player sees

**FR-4.11:** If the claimed author has an ORCID iD in a programme file, the profile must show **Verify with ORCID** first and **Verify at the booth instead** below it. In all other cases, the profile must show only **Verify at the booth**.

A player can change to the booth at any time.

### Method 1: Verification at the booth (the main method)

This method is the same as the method that the team used for the slide bingo game.

1. The player selects **Verify at the booth** on the profile screen.
2. The phone shows a QR code and a 6-character code. The code is valid for 10 minutes and works once.
3. The player goes to a staff member at the booth.
4. The staff member scans the QR code with the console or with a booth phone.
5. The staff screen shows the claimed name, institution and papers.
6. The staff member compares the claimed name with the name on the conference badge.
7. If the names are the same, the staff member selects **Confirm**.
8. If the names are different, the staff member selects **Reject** and gives a reason.
9. The player's phone shows the result.

### Method 2: Sign in with ORCID (optional)

This method is possible only for an author whose entry in a programme file has an ORCID iD. The CHI 2023 to CHI 2026 feeds contain no ORCID iDs, so build this method only when a file contains them. ORCID sign-in uses the free ORCID public API, with the scope /authenticate.

1. The player selects **Verify with ORCID**.
2. The phone opens the ORCID sign-in page. The player signs in to ORCID.
3. ORCID sends the player back to the server with the player's ORCID iD.
4. If the ORCID iD is the same as the ORCID iD of the claimed author, the server marks the claim as verified.
5. If the ORCID iDs are different, the server keeps the claim as **Claimed**, and the player can verify at the booth.

The server uses ORCID only to confirm the ORCID iD. It must not keep the ORCID access token.

### Reading ORCID iDs

- **FR-4.12:** If a programme file contains an ORCID iD for an author, the importer must read it and store it with the person. Confirm the field name in the first file that contains ORCID iDs.
- **FR-4.13:** The importer must accept an ORCID iD only in the standard form, four groups of four characters, for example `0000-0002-1825-0097`, and must check the last character.
- **FR-4.14:** The verification report (WP1) must show how many authors have an ORCID iD.

Tasks for this part:

1. In `programme.ts`, read the ORCID iD in `normaliseProgramme` when the file contains it. Add `orcid` to the person record.
2. Add the count of authors with an ORCID iD to the verification report.

### Requirements

- **FR-4.1:** The scoreboard, the ceremony and the history must show claimed papers only when the claim is verified.
- **FR-4.2:** A change to a claim must set the state back to **Claimed**. This applies to the current programme and to past programmes.
- **FR-4.3:** A verification code must be single-use and valid for 10 minutes. Use the existing code system in `cards.ts` with a new kind, `verify`.
- **FR-4.4:** The server must record who verified a claim, when, and with which method.
- **FR-4.5:** Staff must use a **verifier** access token. This token must give access only to the verification routes, not to the full console.
- **FR-4.6:** The staff screen must show the claimed name in large text, so that the staff member can compare it with a badge quickly.
- **FR-4.7:** For Method 2, the sign-in state must be single-use, valid for 10 minutes and bound to one profile.
- **FR-4.8:** For Method 2, the server must limit sign-in attempts to 5 for each profile each day.
- **FR-4.9:** For Method 2, the server must store only the result: the ORCID iD, the time and the method. It must not store ORCID access tokens.
- **FR-4.10:** The console must let a referee set an event option: **Show claims before verification**. The default must be off.

### Tasks

1. In `events.ts`, add `claimState`, `verifiedAt`, `verifiedBy` and `verifyMethod` to `Profile`. Keep `verified` as a derived value for old data.
2. In `feed.ts` and `identity.ts`, use only verified claims for cards, the ceremony and history.
3. In `cards.ts`, add the kind `verify`. Reuse the rate limit for redeem attempts.
4. Add the verifier token to the server settings (`VERIFIER_TOKEN`) and check it on the verification routes.
5. Add a console page **Verify players** with a camera scanner, the claim details and the buttons **Confirm** and **Reject**.
6. In the app and the browser lobby, show the claim state and the button **Verify at the booth**.
7. For Method 2, only when a programme file contains ORCID iDs: register an ORCID public API client, then add the sign-in route and the return route.

### Notes for agents

- Do not scan conference badges. Staff read the badge with their eyes. The game uses its own QR codes only.
- A verification does not end when a game ends. It is valid for the whole event.

## WP5: Player-curated author links

WP5 lets players link their own entries across programmes. The server keeps these links as a stable author identity. This gives players more papers on the scoreboard, and gives the owner a clean record of each author across years.

### Why players do the matching

- No identifier links an author through all years or across conferences (see Author identifiers across years). The only signals are names, institutions and, if present, ORCID iDs.
- Names change, and authors use different forms of their names, initials and scripts.
- A wrong automatic match puts the wrong papers on a public screen.

The player knows which papers are theirs. The server only suggests.

### The player's steps

1. The player selects their own card (WP3). The profile shows their papers by year.
2. The profile asks: **Are any of your SIGCHI papers missing?**
3. If the player selects **Yes**, the profile shows similar cards from all programmes.
4. Each similar card shows the name, the institution, the year, the paper titles and the co-authors.
5. The player ticks each card that is theirs, then selects **Add to my profile**.
6. If the player's name changed, the player can search for a paper title instead of a name.
7. The player can remove an entry at any time.
8. At the booth, the staff member sees all entries of the player and verifies them together (WP4).

### Ranking of similar cards

The server ranks a card higher for each of these signals. A signal never adds a card to a profile without the player.

| Signal | Example |
| --- | --- |
| Same `importedId` | Within CHI only, from CHI 2023 to CHI 2025. Never across conferences. Ticked by default; the player can untick. |
| Same ORCID iD | Only if a future feed contains ORCID iDs. Ticked by default. |
| Same family name and first initial | "M. García" and "María García" |
| A name variant | Accents removed, hyphens, middle names, two family names |
| Same institution in any year | An earlier affiliation of the player |
| A shared co-author | A co-author on a paper that the player already claimed |

### The author identity

- The server creates an **author identity** when a player makes the first claim. It has a stable ID, for example `AU-7K2Q9`, that is never used again.
- An author identity contains entries. An entry is one person in one edition: the edition (for example "CHI 2025"), `importedId` and the person `id`.
- Each entry records how it was linked: `importedId`, ORCID, player or staff, and when.
- Author identities are stored for the whole server, not for one event. A player who returns to CHI 2027 keeps the identity and adds the new entry.
- If two identities claim the same entry, the console shows a conflict. The scoreboard shows neither claim until a staff member decides.

### Requirements

- **FR-5.1:** After the player selects a card, the profile must ask **Are any of your SIGCHI papers missing?**
- **FR-5.2:** The server must rank similar cards with the signals above. It must tick a card by default only for the same `importedId` or the same ORCID iD.
- **FR-5.3:** The player must be able to add and remove entries before verification. A change after verification must set the state back to **Claimed** (FR-4.2).
- **FR-5.4:** The search must also find entries by paper title.
- **FR-5.5:** The server must keep author identities for the whole server, with a stable ID that is never used again.
- **FR-5.6:** The server must record how and when each entry was linked.
- **FR-5.7:** The server must show conflicts in the console and must not show conflicting claims on a public screen.
- **FR-5.8:** If a feed contains ORCID iDs, the server must use them as a strong signal.
- **FR-5.9:** The scoreboard, the ceremony and history must use all verified entries of the player.
- **FR-5.10:** The console must give an export of author links: identity ID, edition, `importedId`, person `id`, how it was linked and whether it is verified. The export must not contain player tokens or player names.
- **FR-5.11:** The export must contain only the links of players who agreed to the research use. The agreement must be separate from playing, and a player must be able to withdraw it.

> **Warning:** Get ethics approval before you use the linked author data for research. A history of an author across years is personal data. If you publish a dataset made from the programme data, it must carry the same licence (CC BY-NC-SA 4.0).

### Tasks

1. Create `packages/server/src/proceedings/authors.ts` with the store of author identities. Store it in `DATA_DIR`, outside the event files.
2. In `identity.ts`, add the ranking of similar cards with the signals above.
3. Add routes to get suggestions for a profile, add an entry, remove an entry, list conflicts and export the links.
4. In the app (`ProfileScreen.tsx`) and the browser lobby (`play.ts`), add the **missing papers** steps and the search by paper title.
5. In the console, show all entries on the **Verify players** page (WP4), and add a **Conflicts** list and an **Export author links** button.
6. Change the existing claims (`personId` and `archive` links) into author identities when the server starts. Keep the old fields until all data is moved.

### Tests

- Entries with the same `importedId` in CHI 2023 and CHI 2024 are suggested and ticked by default.
- A family name with and without accents is suggested; nothing is added without the player.
- Two players who claim the same entry make one conflict, and the scoreboard shows neither claim.
- A player without the research agreement is not in the export.
- A returning player in a new event keeps the same identity ID.

## Data, privacy and security

These changes must keep the protections in `SECURITY.md` and `docs/security-audit.md`. The new risk is wrong claims on a public screen.

- **NFR-1:** Fetch feeds only with `fetchPublic`. It refuses private network addresses and checks each redirect.
- **NFR-2:** Keep the 60 MB size limit and the 30-second time limit for each download.
- **NFR-3:** Add the verifier routes to the guessing limit for tokens (20 wrong tokens for each address in 10 minutes).
- **NFR-4:** Do not show a verification code or an ORCID sign-in code in logs.
- **NFR-5:** Do not store ORCID access tokens. Store only the ORCID iD and the time of the check (FR-4.9).
- **NFR-6:** Tell players what the verification records: the claim, the time, the method and the staff member. Add this to the privacy text in the lobby.
- **NFR-7:** Add the programme licence notice where the game shows programme data: the scoreboard, the history pages and the app. The pages do not show it now. Suggested text: "Programme data © ACM CHI 2027, licensed under CC BY-NC-SA 4.0."
- **NFR-8:** A rejected claim must not appear on any public screen, also not in history.

> **Warning:** Do not use names from the programme to find or contact authors outside the game. The competition provides programme data only, with no attendee directory.

## Tests and acceptance

Each work package is complete when its automated tests pass, `npm run check` passes, and the acceptance steps pass on a local server (`LOCAL.md`). Use the fake clock and the fake fetch in tests. Do not call the real feeds in automated tests.

| WP | Automated tests | Acceptance steps |
| --- | --- | --- |
| WP1 | Batch import of four feeds; a feed with `schemeVersion 6` is skipped with a reason; a duplicate edition is skipped; warnings are counted. | Add CHI 2023 to 2026 to a new event. The console shows four reports with non-zero counts. |
| WP2 | Same revision: no download. Same hash: no import. Bad file: current programme stays. A running game delays the refresh. Mode B times from the CUI 2026 test file are correct in the conference time zone. Rollback restores the previous programme. | Set three times for today. The log shows each refresh at its time. With no feed change, the log shows "no change". |
| WP3 | One candidate for a person in two programmes; the institution filter reduces the results; no paper is ticked automatically; the search takes less than 50 ms with five CHI-sized programmes. | Search for a known CHI author with a common family name. Filter by institution. Tick two papers from two years. |
| WP4 | Claimed papers do not appear on cards before verification; a code works once and expires after 10 minutes; the verifier token cannot open other routes; a changed claim needs a new verification. | Claim papers on a phone. The scoreboard shows only the name. Verify at the booth with a second device. The next hit card shows the papers. |

### Regression checks

- All existing tests must pass, especially `proceedings*.test.ts`, `archive.test.ts`, `booth*.test.ts` and `security.test.ts`.
- Run the accessibility check (`docs/ui-audit.md`) on the new console sections and lobby screens.
- Run `npm run bench:search -w @qrlt/server` before and after WP3. The result must stay below 50 ms.

## Order of work and open decisions

Do the work packages in this order: WP1, WP4, WP3, WP5, then WP2. WP4 comes early because the scoreboard shows unchecked claims now. WP2 must be complete before the CHI 2027 feed starts in April 2027.

| Order | Work package | Why this position | Depends on |
| --- | --- | --- | --- |
| 1 | WP1: Import past programmes | Small. It gives the data for WP3, WP5 and the tests. | None |
| 2 | WP4: Verify a claim, Method 1 (booth) | It closes the largest risk now: wrong papers on a public screen. | None |
| 3 | WP3: Find yourself | It uses the past programmes from WP1 and the claim states from WP4. | WP1, WP4 |
| 4 | WP5: Player-curated author links | It extends the profile from WP3 and the verification from WP4 to all years. | WP1, WP3, WP4 |
| 5 | WP2: Scheduled refresh | It is necessary only when the CHI 2027 feed changes, from April 2027. | None |
| Optional | WP4: Method 2 (ORCID sign-in) | Only when a programme file contains ORCID iDs. | WP4 Method 1 |

Give each work package to an agent as a separate task. Give the agent this plan, `docs/architecture.md`, `CONTRIBUTING.md` and the files named in the tasks.

### Decisions for the owner

- [ ] Keep **Show claims before verification** off by default (FR-4.10)?
- [ ] Which session types count as booth-open at CHI 2027? Confirm when the CHI 2027 programme is published.
- [ ] Default refresh times for Mode A: 07:30, 11:45 and 15:30 conference time?
- [ ] If a programme file contains ORCID iDs, register an ORCID public API client and build Method 2 (FR-4.12)?
- [ ] One verifier token for all staff, or one token for each staff member? One token for each person gives a better record.
- [ ] Which other SIGCHI conference files to add first, for example CSCW, DIS or UIST?
- [ ] Approve the wording of the licence notice (NFR-7).
- [ ] Get ethics approval for the research use of author links (WP5), and approve the wording of the research agreement for players.
- [ ] Who decides conflicts between two claims for the same entry: any staff member, or the owner only?
