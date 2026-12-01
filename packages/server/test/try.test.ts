import { test } from "node:test";
import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import { vestCode } from "@qrlt/protocol";
import { GameSession } from "../src/engine";
import { EventStore } from "../src/proceedings/events";
import { TryArena } from "../src/proceedings/try";
import { startServer } from "../src/server";

function setup() {
  const clock = { t: Date.parse("2026-12-02T15:00:00Z") };
  const events = new EventStore(null);
  const sessions = new Map<string, GameSession>();
  const links = new Map<string, string>();
  let n = 0;
  const arena = new TryArena({
    events,
    sessions,
    createSession: (rules) => {
      const g = new GameSession(`TRY${++n}`, rules, () => clock.t, () => {});
      sessions.set(g.code, g);
      return g;
    },
    link: (code, pid, token) => links.set(`${code}:${pid}`, token),
    now: () => clock.t,
    rnd: () => 0.1, // practice shots always land, quickly
  });
  return { clock, events, sessions, links, arena };
}

test("the practice arena: two practice players, automatic bibs, starts when someone joins", () => {
  const { clock, events, arena, links } = setup();
  const view = arena.view("https://example.org");
  assert.equal(view.joinUrl, "https://example.org/try/join");
  assert.deepEqual(view.bots.map((b) => [b.vest, b.bib]), [["91", vestCode("91", "front")], ["92", vestCode("92", "front")]]);
  assert.notEqual(view.bots[0]!.team, view.bots[1]!.team); // one on each team
  const ev = events.list()[0]!;
  assert.ok(ev.programme && ev.programme.counts.contents > 0); // fictional programme, dated from tomorrow
  assert.equal(links.size, 2); // practice players have profiles (they champion papers)
  assert.ok(Object.values(ev.profiles).every((p) => p.championId !== null));

  const g = arena.current();
  assert.equal(g.status, "lobby");
  const me = g.join("Judge");
  assert.ok(me.ok);
  assert.equal(g.playerState(me.playerId)!.vestId, "01"); // no bib to scan
  g.handle(me.playerId, { v: 1, id: "c", type: "controller_status", connected: true, capabilities: { triggerPress: true, triggerRelease: false, scanFailed: false, commands: [], source: "camera" } } as never);
  arena.tick();
  assert.equal(g.status, "running");

  // The judge tags the practice player on the other team
  const team = g.playerState(me.playerId)!.team;
  const opponent = view.bots.find((b) => b.team !== team)!;
  g.handle(me.playerId, { v: 1, id: "f", type: "fire", shotId: "s1" } as never);
  g.handle(me.playerId, { v: 1, id: "t", type: "target_detected", shotId: "s1", code: opponent.bib } as never);
  assert.equal(g.playerState(me.playerId)!.hits, 1);

  // Practice players tag back after a while
  for (let i = 0; i < 40; i++) {
    clock.t += 1000;
    g.tick();
    arena.tick();
  }
  assert.ok(g.playerState(me.playerId)!.health < 100 || g.playerState(me.playerId)!.deaths > 0);

  // When the game ends, the next one waits for the next visitor, with the same practice players' profiles
  g.end();
  const next = arena.current();
  assert.notEqual(next.code, g.code);
  assert.equal(next.status, "lobby");
  assert.equal(Object.values(ev.profiles).filter((p) => p.displayName === "Reviewer Two").length, 1);
});

test("try routes: page, stable join link, bib codes", async () => {
  const srv = startServer({ port: 0, adminToken: "x", tickMs: 50, publicUrl: "https://192.168.1.20:8443", sourceUrl: "https://github.com/example/qr-laser-tag" });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  try {
    const t = await (await fetch(`${base}/api/try`)).json();
    assert.equal(t.joinUrl, "https://192.168.1.20:8443/try/join"); // QR codes use the public address
    const join = await fetch(`${base}/try/join`, { redirect: "manual" });
    assert.equal(join.status, 302);
    assert.equal(join.headers.get("location"), `/join/${t.code}`);
    assert.equal((await fetch(`${base}/try/bib/91.svg`)).headers.get("content-type"), "image/svg+xml");
    assert.equal((await fetch(`${base}/try`)).status, 200);
    assert.equal((await fetch(`${base}/display/try`)).status, 200);
    // The licence credit's link to the source code (AGPL)
    const source = await fetch(`${base}/source`, { redirect: "manual" });
    assert.equal(source.headers.get("location"), "https://github.com/example/qr-laser-tag");
    assert.match(await (await fetch(`${base}/try`)).text(), /free software \(AGPL-3\.0\)/);
  } finally {
    srv.close();
  }
});
