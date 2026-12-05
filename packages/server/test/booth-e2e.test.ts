import { test } from "node:test";
import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import WebSocket from "ws";
import { QueueServerMessage, vestCode } from "@qrlt/protocol";
import { startServer } from "../src/server";
import { TestClient } from "../scripts/client";

/** A phone on the queue page. */
class QueuePhone {
  ws: WebSocket;
  states: Extract<QueueServerMessage, { type: "state" }>[] = [];
  errors: string[] = [];
  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString()) as QueueServerMessage;
      if (m.type === "state") this.states.push(m);
      else this.errors.push(m.message);
    });
  }
  open() {
    return new Promise<void>((r) => this.ws.once("open", () => r()));
  }
  send(m: object) {
    this.ws.send(JSON.stringify(m));
  }
  async until(pred: (s: Extract<QueueServerMessage, { type: "state" }>) => boolean, ms = 3000) {
    const end = Date.now() + ms;
    for (;;) {
      const s = [...this.states].reverse().find(pred);
      if (s) return s;
      if (Date.now() > end) throw new Error(`timed out; last state ${JSON.stringify(this.states.at(-1)?.entry)} errors ${this.errors}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  }
}

test("booth end to end: queue, call, check in, play, history", async () => {
  const srv = startServer({ port: 0, adminToken: "secret", tickMs: 20, reviewedDefaults: true });
  await new Promise((r) => srv.http.once("listening", r));
  const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  const h = { authorization: "Bearer secret", "content-type": "application/json" };
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  try {
    const ev = (await call("POST", "/api/events", { name: "Booth test" })).body;
    // 1v1, called immediately: settings changed as they would be at the venue
    const cfg = await call("POST", `/api/events/${ev.id}/booth/config`, { maxTeamSize: 1, callMinutes: 6, checkInCloseMinutes: 2, gameMinutes: 3, autoStart: false, allowCameraPlayers: false });
    assert.equal(cfg.status, 200);
    assert.equal((await call("POST", `/api/events/${ev.id}/booth/config`, { maxTeamSize: 99 })).status, 400);

    // The scoreboard's sign-up code points at the queue page
    const qi = await (await fetch(`${base}/queue-info/${ev.id}`)).json();
    assert.match(qi.url, new RegExp(`/queue/${ev.id}$`));
    assert.equal((await fetch(`${base}/queue/${ev.id}`)).status, 200);

    const phones = [new QueuePhone(`${base.replace("http", "ws")}/queue`), new QueuePhone(`${base.replace("http", "ws")}/queue`)];
    await Promise.all(phones.map((p) => p.open()));
    phones.forEach((p) => p.send({ type: "hello", eventId: ev.id, token: null }));
    phones[0]!.send({ type: "signup", name: "Ada", singleRider: false });
    phones[1]!.send({ type: "signup", name: "Bo", singleRider: true });

    // Both are called for game 1 straight away, with a start time and a code
    const called = await Promise.all(phones.map((p) => p.until((s) => s.entry?.status === "called" && !!s.entry.game?.code)));
    const code = called[0]!.entry!.game!.code!;
    assert.equal(called[1]!.entry!.game!.code, code);
    assert.ok(called[0]!.entry!.game!.plannedStart > Date.now());
    assert.equal(called[0]!.booth.next?.n, 1);

    // They check in, then join the game with the profile the queue gave them
    phones.forEach((p) => p.send({ type: "checkin" }));
    await Promise.all(phones.map((p) => p.until((s) => s.entry?.status === "checked_in")));
    const caps = { triggerPress: true, triggerRelease: false, scanFailed: false, commands: [], source: "scanner" as "scanner" | "camera" };
    const players = await Promise.all(
      called.map(async (st, i) => {
        const c = new TestClient(`${base.replace("http", "ws")}/ws`);
        await c.open();
        c.send({ type: "join", sessionCode: code, displayName: st.entry!.name, profileTokens: [st.entry!.profileToken] });
        await c.waitFor("welcome");
        const prof = await c.waitFor("profile");
        assert.equal(prof.token, st.entry!.profileToken); // the queue's profile, so the game reaches their history
        // Booth games refuse phone-camera aiming: they need the app and a scanner
        c.send({ type: "controller_status", connected: true, capabilities: { ...caps, source: "camera" } });
        assert.equal((await c.waitFor("error")).code, "controller_required");
        c.send({ type: "controller_status", connected: true, capabilities: { ...caps, source: "scanner" } });
        c.send({ type: "register_vest", vestId: `0${i + 1}` });
        return c;
      }),
    );
    // A third person cannot crowd into a full 1v1
    const extra = new TestClient(`${base.replace("http", "ws")}/ws`);
    await extra.open();
    extra.send({ type: "join", sessionCode: code, displayName: "Crasher" });
    assert.equal((await extra.waitFor("error")).code, "game_full");

    // The referee starts it (automatic start is off); it shows as playing
    const admin = (await call("GET", `/api/events/${ev.id}/booth`)).body;
    const slot = admin.slots.find((s: { n: number }) => s.n === 1);
    assert.equal(slot.people.length, 2);
    await call("POST", `/api/events/${ev.id}/booth/start-now`, { slotId: slot.id });
    await phones[0]!.until((s) => s.entry?.status === "playing");
    await players[0]!.waitFor("game_event");
    players[0]!.send({ type: "fire", shotId: "x" });
    players[0]!.send({ type: "target_detected", shotId: "x", code: vestCode("02", "front") });
    await players[0]!.waitFor("shot_result");
    await call("POST", `/api/sessions/${code}/end`, {});
    await phones[0]!.until((s) => s.entry?.status === "done");

    // History: the game, the timeline, and the people played with
    const token = called[0]!.entry!.profileToken;
    const hist = await (await fetch(`${base}/api/events/${ev.id}/history`, { headers: { "x-profile-token": token } })).json();
    assert.equal(hist.you.displayName, "Ada");
    assert.equal(hist.games.length, 1);
    assert.equal(hist.games[0].result, "won");
    assert.equal(hist.people[0].name, "Bo");
    assert.equal(hist.people[0].opponent, 1);
    const rec = await (await fetch(`${base}/api/events/${ev.id}/games/${code}`)).json();
    assert.equal(rec.game.timeline.find((e: { kind: string }) => e.kind === "hit").shooter, "Ada");
    assert.equal(rec.game.players.length, 2);
    assert.equal((await fetch(`${base}/api/events/${ev.id}/history`, { headers: { "x-profile-token": "nope" } })).status, 404);

    // Player cards: one use, carry the player to a booth phone
    const mk = async (kind: string, tok: string) =>
      (await fetch(`${base}/api/events/${ev.id}/cards`, { method: "POST", headers: { "content-type": "application/json", "x-profile-token": tok }, body: JSON.stringify({ kind }) })).json();
    const redeem = async (code: string, purpose: string) =>
      fetch(`${base}/api/cards/${encodeURIComponent(code)}/redeem`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose }) });
    const card = await mk("card", token);
    assert.match(card.code, /^[0-9A-Z]{3}-[0-9A-Z]{3}$/);
    const qrPng = await fetch(`${base}${card.qr}`);
    assert.equal(qrPng.headers.get("content-type"), "image/png");
    const used = await (await redeem(card.code.toLowerCase(), "loaner")).json();
    assert.match(used.profileToken, /^loan_/);
    assert.notEqual(used.profileToken, token, "A one-game loan must not reveal the permanent event profile token.");
    assert.equal(used.displayName, "Ada");
    assert.equal(used.loaner, true);
    assert.equal((await redeem(card.code, "loaner")).status, 404); // works once
    // Recovery codes: permanent, the same each time, restore the history elsewhere
    const recovery = await mk("recovery", token);
    assert.match(recovery.code, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    assert.equal((await mk("recovery", token)).code, recovery.code);
    const restored = await (await redeem(recovery.code.replace("-", " "), "restore")).json();
    assert.equal(restored.profileToken, token);
    assert.equal((await redeem(recovery.code, "restore")).status, 200);
    assert.equal((await redeem("ZZZZZ-ZZZZZ", "restore")).status, 404);

    // Ada can queue again for another game
    phones[0]!.send({ type: "rejoin" });
    await phones[0]!.until((s) => s.entry?.status !== "done" && !!s.entry?.game && s.entry.game.n > 1);

    players.forEach((c) => c.close());
    extra.close();
    phones.forEach((p) => p.ws.close());
  } finally {
    srv.close();
  }
});
