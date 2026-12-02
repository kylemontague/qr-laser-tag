# Theming an event

Each conference event can give the scoreboard, players' pages and the app its own look, so the game feels part of the event rather than a visitor to it. Organisers choose it when they set up the event (**Set up a new event**, then **Look**), and can change it later in the event's **Look and feel**. For now the choices are CHI 2027 Pittsburgh and QR Laser Tag's own look; the colour, typeface and logo settings in Look and feel are there for organisers who want their own.

![The scoreboard in the CHI 2027 theme: Pittsburgh navy, a yellow bridge across the top, coral and sky-blue teams](images/theme-chi2027-dark.png)

## What a theme sets

- **A starting point:** the QR Laser Tag default (hi-vis yellow on slate) or **CHI 2027 Pittsburgh**.
- **Light or dark:** follow each screen's setting, or always light or always dark. A big screen in a bright hall may read better always light.
- **Typeface:** Barlow (the default signage type), Rubik (rounded, with bold italic headings), Atkinson Hyperlegible (designed for readers with low vision) or the device's own.
- **Six colours for each of light and dark:** background, panels, text, accent, red team and blue team. Secondary text, dividers, text on buttons and team colours, and focus rings are worked out from these.
- **The bridge:** a yellow bridge arch across the top of the scoreboard, in the accent colour.
- **A logo** (PNG, JPEG or WebP, up to 300 KB), shown on the scoreboard, the try-it page and the queue. Only use a logo you have permission to use, such as one the conference supplies; SVG files aren't accepted, as they can carry scripts.

Pages for the event wear the theme from their next load: the booth scoreboard and queue, game scoreboards, players' join and history pages, and the try-it page when the theme is set on its demo event. The referee console keeps the default look.

## In the app

When a player scans an event's join code, opens its booth queue or looks at their games there, the server sends the event's look with it, and the app wears it for as long as the player is in that event; the home screen keeps QR Laser Tag's own look. The app follows the theme's light or dark choice (or the phone's setting, when the theme follows each screen), uses the theme's typeface (Barlow, Rubik and Atkinson Hyperlegible are built into the app, so nothing downloads mid-game), shows the event's name at the top, and draws the bridge above the game clock and on "It's your turn". Titles and big numbers use the theme's display type (Rubik's heavy italic for CHI 2027); subheadings and codes stay upright, for calm reading. Games in history show a "Won" or "Lost" badge rather than relying on colour.

![The app in the CHI 2027 theme: lobby, in game, your turn and your games](images/app-chi2027.png)

A look can also come with its own **app icon edition**, built into the app (CHI 2027 has one); players are offered it once when they join the event's game. See [app.md](app.md#the-app-icon).

To preview the app's screens in a theme, run the screen gallery (`npm run gallery -w @qrlt/mobile`) and add `@chi2027` (or `@chi2027-light`) to a preview's address, such as `#game-running@chi2027`.

## The CHI 2027 theme

It follows the identity of CHI 2027, themed "Bridges" after Pittsburgh's yellow bridges: bridge yellow (`#f4b32b`), Pittsburgh navy (`#294270`, with `#1b2a4a` for dark backgrounds), coral for the red team and sky blue for the blue team, with Rubik's heavy italic for headings and numbers, echoing the slant of the CHI 27 lettering. The theme uses the conference's colours and spirit but not its logo; organisers can add the official logo themselves.

A few colours are adjusted so that every pairing passes the contrast checks: the dark-mode coral is lighter (`#f79495`) so it reads on navy, and in light mode the teams use deeper shades (`#c8323a`, `#245f94`) so white text on them stays readable.

![The CHI 2027 theme in light mode](images/theme-chi2027-light.png)

## Contrast checks

Every theme must pass these WCAG 2.2 AA checks, in both light and dark, before it can be saved; the console shows the result as you change colours:

| Check | Needs |
| --- | --- |
| Text on the background, and on panels | 4.5:1 |
| Secondary text on panels | 4.5:1 |
| Text on accent buttons | 4.5:1 |
| Red team and error text on panels | 4.5:1 |
| Text on each team colour (the scoreboard's team totals) | 4.5:1 |
| Each team colour against the background | 3:1 |
| Focus rings against the background | 3:1 |
| Red and blue teams look different | 60° apart in hue |

Focus rings use the accent where it stands out, and the text colour where it doesn't (a yellow ring is nearly invisible on white).

![Look and feel in the referee console](images/console-theme.png)

## How it works

`packages/server/src/proceedings/themes.ts` holds the presets, the colour maths, the checks and the stylesheet (`/theme/<event>.css`). As the server sends a page that belongs to an event, it adds that stylesheet and marks the page for the mode, bridge and logo, so the page never flashes the default look first. Pages use only the shared colour and type names from `assets/style.css`, which the theme redefines. Tests: `packages/server/test/themes.test.ts`.

In the app, `apps/mobile/src/screens/ui.tsx` (`applyTheme`) switches the shared colours, typefaces and styles; the theme arrives with the game's welcome, the queue's updates and the history (`EventTheme` in `packages/protocol/src/theme.ts`), already worked out and contrast-checked by the server.
