# Interface audit, 2 December 2026

A review of every web page (the scoreboard and booth, the try-it page, players' join, queue and history pages, and the referee console) for accessibility, consistency and clarity, alongside adding event themes. Each page was tested in a browser in light and dark modes with axe-core (WCAG 2.0, 2.1 and 2.2 A and AA rules, plus best practices), and reviewed by eye.

## Summary

The first run found 134 issues across 20 page views; after the fixes, all 20 pass with no issues, with both the default and CHI 2027 themes. Two further problems that automated tools don't catch were also fixed: faint keyboard focus rings, and contradictory instructions on the try-it page.

## Findings and fixes

| # | Finding | Severity | Fix |
| --- | --- | --- | --- |
| 1 | The play page disabled pinch-zoom (`user-scalable=no`), shutting out people who enlarge text | Critical | Zoom allowed; the game view itself still ignores gestures (`touch-action: none`), which was the original reason |
| 2 | Approve buttons: white on green, 3.4:1 light and 2.2:1 dark (90 elements) | Serious | A text colour chosen for the green (`--ok-ink`): white on a deeper green in light mode, dark text in dark mode |
| 3 | Red text and buttons at 4.25:1 in light mode | Serious | A deeper red (`#c4392d`) for text |
| 4 | Faded items (rejected lines, finished games, later lobby steps) dropped below the contrast minimum | Serious | Marked by dashed edges and strike-through instead of fading |
| 5 | Keyboard focus rings in yellow on light grey, about 1.5:1 (WCAG asks 3:1; axe doesn't test this) | Serious | A focus colour (`--focus`) that always stands out: the text colour in light mode, yellow in dark |
| 6 | Pages without a main region (play page, console sign-in) | Moderate | Main regions added |
| 7 | Scoreboard pages without a top-level heading for screen readers | Moderate | A visually hidden heading |
| 8 | Table headers with no text for action columns | Minor | Labelled "Actions" for screen readers |
| 9 | The try-it page showed the scoreboard's own join code and steps (a referee, a scanner and a vest), which don't apply there, and a second join code | Moderate (clarity) | In the try-it page the scoreboard says "Join with your phone to start" and "Starts as soon as someone joins"; the page's own join code is the only one |
| 10 | Team totals used white text on any team colour, which fails on light team colours | Moderate | Text on each team colour is chosen for contrast (`--red-ink`, `--blue-ink`) |

## Consistency

Every page already shared one set of colour and type names from `assets/style.css`; the few colours written directly are deliberate (white behind QR codes so cameras can read them, dark overlays on the camera view). The audit added the names the theme needs (`--focus`, `--ok-ink`, `--red-ink`, `--blue-ink`, `--display-weight`, `--display-style`), so a theme changes every page by redefining those names alone.

## Re-running it

The audit script drives each page in Chromium with Playwright, injects axe-core 4.10 and records violations; with a server running, it covers 20 page views per theme in about a minute. The same checks for themes run in the automated tests (`themes.test.ts`).
