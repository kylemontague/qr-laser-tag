import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AddressInfo } from "node:net";
import { vestCode } from "@qrlt/protocol";
import { startServer } from "../src/server";
import { TestClient } from "../scripts/client";

const FILE = readFileSync(new URL("./fixtures/CUI_2026_program.json", import.meta.url));

test("proceedings mode end to end: event, import, profiles, hit card", async () => {
  const srv = startServer({ port: 0, adminToken: "secret", tickMs: 20, reviewedDefaults: false });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  const h = { authorization: "Bearer secret", "content-type": "application/json" };
  const call = async (method: string, path: string, body?: unknown, raw?: Buffer) => {
    const r = await fetch(base + path, { method, headers: h, body: raw ? new Uint8Array(raw) : body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  try {
    const ev = (await call("POST", "/api/events", { name: "CUI 2026 trial" })).body;
    assert.match(ev.id, /^EV[0-9A-F]{4}$/);
    const eventRecord = srv.events.get(ev.id)!;
    eventRecord.claimPolicyVersion = undefined; // this fixture tests the compatibility adapter for pre-refresh profiles
    srv.events.saveMetadata(eventRecord);
    assert.equal((await call("POST", `/api/events/${ev.id}/programme`, undefined, Buffer.from("{bad"))).status, 400);
    const imp = await call("POST", `/api/events/${ev.id}/programme`, undefined, FILE);
    assert.equal(imp.status, 200);
    assert.equal(imp.body.counts.people, 345);
    await call("POST", `/api/events/${ev.id}/library`, { lineId: "ci-1", status: "approved" });

    // Author search is public
    const found = await (await fetch(`${base}/api/events/${ev.id}/people?q=rockstroh`)).json();
    assert.equal(found.people[0].institution, "University of Bremen");

    const game = (await call("POST", "/api/sessions", { rules: {}, eventId: ev.id })).body;
    assert.equal(game.eventId, ev.id);

    const caps = { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" as const };
    const join = async (name: string, vest: string, personId: number) => {
      const c = new TestClient(`${base.replace("http", "ws")}/ws`);
      await c.open();
      c.send({ type: "join", sessionCode: game.code, displayName: name });
      const w = await c.waitFor("welcome");
      assert.equal(w.event?.id, ev.id);
      const auto = await c.waitFor("profile"); // every player gets a profile on joining
      c.send({ type: "profile_set", personId, topic: null });
      const prof = await c.waitFor("profile", (m) => m.profile.personId === personId);
      assert.equal(prof.token, auto.token); // the same profile, now linked
      c.send({ type: "controller_status", connected: true, capabilities: caps });
      c.send({ type: "register_vest", vestId: vest });
      c.send({ type: "ready", ready: true });
      await c.waitFor("state", (m) => m.self.ready);
      return { c, prof };
    };
    const a = await join("Smit", "01", 259774);
    const b = await join("Jo", "02", 259770);
    assert.equal(b.prof.profile.institution, "University of Bremen");
    assert.ok(b.prof.profile.works.length > 0);

    // The profile token reattaches in a later connection
    const c2 = new TestClient(`${base.replace("http", "ws")}/ws`);
    await c2.open();
    c2.send({ type: "join", sessionCode: game.code, displayName: "Later", profileTokens: ["unknown", b.prof.token] });
    await c2.waitFor("welcome");
    assert.equal((await c2.waitFor("profile")).profile.displayName, "Johanna Rockstroh");
    c2.close();

    await call("POST", `/api/sessions/${game.code}/start`, {});
    await a.c.waitFor("game_event");
    a.c.send({ type: "fire", shotId: "x1" });
    a.c.send({ type: "target_detected", shotId: "x1", code: vestCode("02", "front") });
    await a.c.waitFor("shot_result");

    const feed = await (await fetch(`${base}/api/sessions/${game.code}/feed?since=0`)).json();
    const hit = feed.cards.find((c: { kind: string }) => c.kind === "hit");
    assert.equal(hit.lines[0].text, "Tell University of Bremen that Johanna Rockstroh won't be coming in next week.");
    assert.equal(feed.event.name, "CUI 2026 trial");

    // Referee view of the event: library and profiles
    const detail = (await call("GET", `/api/events/${ev.id}`)).body;
    assert.equal(detail.library.length, 136);
    assert.equal(detail.profiles.length, 2); // the later connection reused Johanna's profile
    assert.equal(detail.games[0], game.code);

    // QR endpoint only serves paper links
    assert.equal((await fetch(`${base}/qr?u=${encodeURIComponent("https://evil.example/")}`)).status, 400);
    assert.equal((await fetch(`${base}/qr?u=${encodeURIComponent("https://doi.org/10.1145/1")}`)).status, 200);

    await call("POST", `/api/sessions/${game.code}/end`, {});
    const cer = (await (await fetch(`${base}/api/sessions/${game.code}/ceremony`)).json()).ceremony;
    assert.equal(cer.credits.length, 3); // Smit, Johanna, and the later connection
    a.c.close();
    b.c.close();
  } finally {
    srv.close();
  }
});
