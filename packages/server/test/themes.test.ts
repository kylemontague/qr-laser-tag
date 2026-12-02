import { test } from "node:test";
import assert from "node:assert/strict";
import { PRESETS, checkTheme, cleanTheme, contrast, derive, mix, themeCss } from "../src/proceedings/themes";

test("both presets pass every WCAG AA contrast check, light and dark", () => {
  for (const p of PRESETS) {
    const failed = checkTheme(p.settings).filter((c) => !c.pass);
    assert.deepEqual(failed, [], `${p.name}: ${JSON.stringify(failed)}`);
  }
});

test("contrast maths matches WCAG reference values", () => {
  assert.equal(Math.round(contrast("#000000", "#ffffff") * 10) / 10, 21);
  assert.equal(Math.round(contrast("#777777", "#ffffff") * 100) / 100, 4.48);
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
});

test("derived colours stay readable, and focus rings fall back to the text colour on pale backgrounds", () => {
  const light = derive({ paper: "#ffffff", surface: "#ffffff", ink: "#111111", accent: "#ffe000", red: "#c00000", blue: "#0050c0" }, false);
  assert.ok(contrast(light.inkSoft, light.paper) >= 4.5);
  assert.equal(light.focus, "#111111"); // yellow on white is too faint to show focus
  assert.ok(contrast(light.accentInk, light.accent) >= 4.5);
  const dark = derive({ paper: "#101820", surface: "#1a2430", ink: "#ffffff", accent: "#ffe000", red: "#ff6060", blue: "#60a0ff" }, true);
  assert.equal(dark.focus, "#ffe000"); // bright accent on dark shows well
});

test("a bad custom theme is caught by the checks", () => {
  const t = cleanTheme({ preset: "default", light: { paper: "#ffffff", surface: "#ffffff", ink: "#bbbbbb", accent: "#f2c230", red: "#ff9999", blue: "#ff8888" } as never });
  const failed = checkTheme(t).filter((c) => !c.pass && c.mode === "light").map((c) => c.what);
  assert.ok(failed.includes("Text on the background"));
  assert.ok(failed.some((w) => w.startsWith("Red and blue teams look different")));
});

test("settings are cleaned: unknown presets, fonts and malformed colours fall back", () => {
  const t = cleanTheme({ preset: "nope", font: "comic" as never, mode: "sideways" as never, light: { accent: "red", ink: "#123456" } as never });
  assert.equal(t.preset, "default");
  assert.equal(t.font, "barlow");
  assert.equal(t.mode, "auto");
  assert.equal(t.light.accent, "#f2c230");
  assert.equal(t.light.ink, "#123456");
});

test("the stylesheet sets every token, follows the mode, and loads its font", () => {
  const chi = cleanTheme({ preset: "chi2027" });
  const css = themeCss(chi);
  assert.match(css, /fonts\.googleapis\.com\/css2\?family=Rubik/);
  assert.match(css, /--hivis:#f4b32b/);
  assert.match(css, /--display-style:italic/);
  assert.match(css, /--motif:url\("data:image\/svg\+xml,/);
  assert.match(css, /prefers-color-scheme: dark/);
  const forced = themeCss({ ...chi, mode: "dark" });
  assert.doesNotMatch(forced, /prefers-color-scheme/);
  assert.doesNotMatch(themeCss(cleanTheme({ preset: "default", font: "system" })), /@import/);
});

test("theme routes: save only passing themes, logos must be raster images, pages wear their event's theme", async () => {
  const { startServer } = await import("../src/server");
  const srv = startServer({ port: 0, adminToken: "0123456789abcdef0123", tickMs: 50 });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as import("node:net").AddressInfo).port}`;
  const h = { authorization: "Bearer 0123456789abcdef0123", "content-type": "application/json" };
  const call = async (method: string, path: string, body?: unknown, raw?: Uint8Array) =>
    fetch(base + path, { method, headers: raw ? { authorization: h.authorization } : h, body: (raw as BodyInit | undefined) ?? (body ? JSON.stringify(body) : undefined) });
  try {
    const ev = await (await call("POST", "/api/events", { name: "Themed" })).json();
    const view = await (await call("GET", `/api/events/${ev.id}/theme`)).json();
    assert.equal(view.theme.preset, "default");
    assert.ok(view.presets.some((p: { id: string }) => p.id === "chi2027"));

    // A theme that fails contrast is refused; the CHI 2027 preset is saved
    const bad = await call("POST", `/api/events/${ev.id}/theme`, { preset: "default", light: { ink: "#eeeeee" } });
    assert.equal(bad.status, 400);
    const ok = await call("POST", `/api/events/${ev.id}/theme`, { preset: "chi2027", mode: "dark" });
    assert.equal(ok.status, 200);

    // Logos: SVG refused (scripts), PNG accepted and served
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal((await call("POST", `/api/events/${ev.id}/theme/logo`, undefined, svg)).status, 400);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    assert.equal((await call("POST", `/api/events/${ev.id}/theme/logo`, undefined, png)).status, 200);
    const logo = await fetch(`${base}/theme/${ev.id}/logo`);
    assert.equal(logo.headers.get("content-type"), "image/png");
    assert.deepEqual(new Uint8Array(await logo.arrayBuffer()), png);

    // The theme's stylesheet, and pages for the event wearing it
    const css = await (await fetch(`${base}/theme/${ev.id}.css`)).text();
    assert.match(css, /--hivis:#f4b32b/);
    const page = await (await fetch(`${base}/booth/${ev.id}`)).text();
    assert.match(page, /<html lang="en-GB" data-theme="dark" data-motif data-logo="\/theme\/EV[0-9A-F]+\/logo">/);
    assert.match(page, new RegExp(`<link rel="stylesheet" href="/theme/${ev.id}.css">`));
    const game = await (await call("POST", "/api/sessions", { rules: {}, eventId: ev.id })).json();
    assert.match(await (await fetch(`${base}/display/${game.code}`)).text(), /data-motif/);
    // Pages outside an event are left as they are
    assert.doesNotMatch(await (await fetch(`${base}/admin`)).text(), /\/theme\//);
  } finally {
    srv.close();
  }
});

test("the app gets the event's theme: on joining a game, in the queue and with its history", async () => {
  const { startServer } = await import("../src/server");
  const { TestClient } = await import("../scripts/client");
  const WebSocket = (await import("ws")).default;
  const srv = startServer({ port: 0, adminToken: "0123456789abcdef0123", tickMs: 50 });
  await new Promise((r) => srv.http.once("listening", r));
  const port = (srv.http.address() as import("node:net").AddressInfo).port;
  const base = `http://localhost:${port}`;
  const h = { authorization: "Bearer 0123456789abcdef0123", "content-type": "application/json" };
  try {
    // The look is chosen when the event is set up
    const ev = await (await fetch(`${base}/api/events`, { method: "POST", headers: h, body: JSON.stringify({ name: "CHI 2027 demo", look: "chi2027" }) })).json();
    const game = await (await fetch(`${base}/api/sessions`, { method: "POST", headers: h, body: JSON.stringify({ rules: {}, eventId: ev.id }) })).json();

    // Joining a game: the welcome carries the theme
    const c = new TestClient(`ws://localhost:${port}/ws`);
    await c.open();
    c.send({ type: "join", sessionCode: game.code, displayName: "Sam" });
    const welcome = await c.waitFor("welcome");
    const theme = welcome.event!.theme!;
    assert.equal(theme.font, "rubik");
    assert.equal(theme.motif, true);
    assert.equal(theme.dark.paper, "#1b2a4a");
    assert.equal(theme.dark.accent, "#f4b32b");
    assert.equal(theme.dark.accentInk, "#1b2a4a"); // navy on bridge yellow, the brand's own pairing
    assert.equal(theme.icon, "Chi2027"); // the app icon edition built into the app
    c.close();

    // The booth queue
    const q = new WebSocket(`ws://localhost:${port}/queue`);
    await new Promise((r) => q.once("open", r));
    const snap = new Promise<{ theme?: { font: string } }>((r) => q.on("message", (m) => r(JSON.parse(String(m)))));
    q.send(JSON.stringify({ type: "hello", eventId: ev.id, token: null, profileTokens: [] }));
    assert.equal((await snap).theme?.font, "rubik");
    q.close();

    // A plain event keeps the default look
    const plain = await (await fetch(`${base}/api/events`, { method: "POST", headers: h, body: JSON.stringify({ name: "Plain" }) })).json();
    const t = await (await fetch(`${base}/api/events/${plain.id}/theme`, { headers: h })).json();
    assert.equal(t.theme.preset, "default");
  } finally {
    srv.close();
  }
});
