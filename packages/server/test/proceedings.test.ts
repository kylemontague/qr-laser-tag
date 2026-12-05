import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normaliseProgramme, personFacts, searchPeople, topicFromSession, ProgrammeError } from "../src/proceedings/programme";
import { whenPhrase, talkStatus } from "../src/proceedings/when";
import { EventStore } from "../src/proceedings/events";
import { GameFeed, fillLine } from "../src/proceedings/feed";
import { GameSession } from "../src/engine";
import { vestCode } from "@qrlt/protocol";

const RAW = JSON.parse(readFileSync(new URL("./fixtures/CUI_2026_program.json", import.meta.url), "utf8"));
const CUI = normaliseProgramme(RAW);
const JOHANNA = 259770; // University of Bremen
const SMIT = 259774; // Northeastern University

test("imports the CUI 2026 export", () => {
  assert.equal(CUI.conference.name, "CUI 2026");
  assert.equal(CUI.conference.timeZone, "Europe/Berlin");
  assert.equal(CUI.counts.contents, 116); // 120 minus 4 breaks
  assert.equal(CUI.counts.people, 345); // authors only
  assert.equal(CUI.people[JOHANNA]?.institution, "University of Bremen");
  assert.throws(() => normaliseProgramme({ schemeVersion: 6 }), ProgrammeError);
  assert.throws(() => normaliseProgramme("nope"), ProgrammeError);
});

test("finds authors regardless of accents and order", () => {
  assert.equal(searchPeople(CUI, "hohn")[0]?.name, "Sviatlana Höhn");
  assert.equal(searchPeople(CUI, "desai smit")[0]?.id, SMIT);
  assert.deepEqual(searchPeople(CUI, "x"), []);
});

test("person facts pick the next talk and a topic", () => {
  const before = CUI.conference.start!;
  const f = personFacts(CUI, JOHANNA, before)!;
  assert.equal(f.institution, "University of Bremen");
  assert.ok(f.works.length >= 2);
  assert.equal(f.works[0]!.type, "Paper");
  assert.ok(f.talk && f.talk.start > before);
  assert.equal(topicFromSession("Session 2: Trust and Agency"), "Trust and Agency");
  assert.equal(topicFromSession("Virtual Session 1: Human-Centered CUI Design"), "Human-Centered CUI Design");
  assert.equal(topicFromSession("Posters"), null);
  // After the conference, the most recent talk is used
  const after = personFacts(CUI, JOHANNA, CUI.conference.end! + 86_400_000)!;
  assert.ok(after.talk && after.talk.end < CUI.conference.end! + 86_400_000);
});

test("talk times read naturally in the conference time zone", () => {
  const tz = "Europe/Berlin";
  const start = Date.parse("2026-07-21T09:00:00Z"); // 11:00 in Bremen
  assert.equal(whenPhrase(start, start - 20 * 60_000, tz), "in 20 minutes");
  assert.equal(whenPhrase(start, start - 90 * 60_000, tz), "in 1 hour 30 minutes");
  assert.equal(whenPhrase(start, Date.parse("2026-07-21T05:00:00Z"), tz), "today at 11:00");
  assert.equal(whenPhrase(start, Date.parse("2026-07-20T12:00:00Z"), tz), "tomorrow at 11:00");
  assert.equal(whenPhrase(start, Date.parse("2026-07-17T12:00:00Z"), tz), "on Tuesday at 11:00");
  assert.equal(whenPhrase(start, Date.parse("2026-07-01T12:00:00Z"), tz), "on 21 July at 11:00");
  assert.equal(talkStatus(start, start + 3600_000, start + 60_000), "during");
  assert.equal(talkStatus(start, start + 3600_000, start - 60 * 60_000), "soon");
});

test("lines fill their slots, or are skipped when a slot is missing", () => {
  assert.equal(fillLine("tell {targetInstitution} that {target} won't be in.", { targetInstitution: "Northumbria University", target: "Kyle" }), "Tell Northumbria University that Kyle won't be in.");
  assert.equal(fillLine("Read \"{paper}\".", { paper: null }), null);
});

function setupFeed(now: { t: number }) {
  const store = new EventStore(null, { reviewedDefaults: false });
  const ev = store.create("CUI 2026 test");
  ev.claimPolicyVersion = undefined; // exercise compatibility projections for old event records
  store.importProgramme(ev, RAW, { kind: "file", url: null, revision: null });
  const sent: unknown[] = [];
  const game = new GameSession("FEED01", { teams: ["red", "blue"], respawnMs: 1000 }, () => now.t, (_id, b) => sent.push(b));
  const links = new Map<string, string>();
  const feed = new GameFeed(game, store, ev, (pid) => store.profileByToken(links.get(pid) ?? "")?.profile ?? null, () => now.t, () => 0);
  const join = (name: string, vest: string, personId: number | null) => {
    const r = game.join(name);
    assert.ok(r.ok);
    const caps = { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" as const };
    let n = 0;
    const send = (b: object) => game.handle(r.playerId, { v: 1, id: `${name}-${n++}`, ...b } as never);
    send({ type: "controller_status", connected: true, capabilities: caps });
    send({ type: "register_vest", vestId: vest });
    send({ type: "ready", ready: true });
    if (personId !== null) {
      const p = store.upsertProfile(ev, null, { personId, displayName: name, topic: null });
      links.set(r.playerId, p.token);
      game.renamePlayer(r.playerId, p.displayName);
    }
    return { id: r.playerId, send };
  };
  return { store, ev, game, feed, join };
}

test("a hit card carries an approved calling card and the target's work", () => {
  const now = { t: CUI.conference.start! };
  const { store, ev, game, feed, join } = setupFeed(now);
  store.setLine(ev, "ci-1", "approved"); // Tell {targetInstitution} that {target} won't be coming in next week.
  const a = join("A", "01", SMIT);
  const b = join("B", "02", JOHANNA);
  game.start();
  a.send({ type: "fire", shotId: "s1" });
  a.send({ type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  const card = feed.since(0).cards.find((c) => c.kind === "hit")!;
  assert.equal(card.shooter?.name, "Smit Desai");
  assert.equal(card.target?.institution, "University of Bremen");
  assert.equal(card.lines[0]?.text, "Tell University of Bremen that Johanna Rockstroh won't be coming in next week.");
  assert.ok(card.work?.title);
  assert.ok(card.work?.talk?.when.startsWith("on "));
  void b;
});

test("unapproved lines never appear; eliminations add schedule-aware last words", () => {
  const now = { t: CUI.conference.start! };
  const { store, ev, game, feed, join } = setupFeed(now);
  const a = join("A", "01", SMIT);
  join("B", "02", JOHANNA);
  game.updateRules({ damage: { front: 100, back: 100 } });
  game.start();
  a.send({ type: "fire", shotId: "s1" });
  a.send({ type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  const first = feed.since(0).cards.find((c) => c.kind === "elimination")!;
  assert.deepEqual(first.lines, []); // nothing approved yet

  store.setLine(ev, "sch-1", "approved"); // Who's going to present "{talk}" {when}?
  now.t += 2000;
  game.tick(); // respawn
  a.send({ type: "fire", shotId: "s2" });
  a.send({ type: "target_detected", shotId: "s2", code: vestCode("02", "back") });
  const second = feed.since(first.seq).cards.find((c) => c.kind === "elimination")!;
  assert.match(second.lines.find((l) => l.role === "last")!.text, /^Who's going to present ".+" on \w+ at \d\d:\d\d\?$/);
});

test("commentary follows approvals and triggers; the ceremony scales screen time", () => {
  const now = { t: CUI.conference.start! };
  const { store, ev, game, feed, join } = setupFeed(now);
  store.setAll(ev, "approved");
  const a = join("A", "01", SMIT);
  const b = join("B", "02", JOHANNA);
  join("C", "03", null);
  game.start();
  for (let i = 0; i < 3; i++) {
    a.send({ type: "fire", shotId: `s${i}` });
    a.send({ type: "target_detected", shotId: `s${i}`, code: vestCode("02", "front") });
    now.t += 7000;
    game.tick();
  }
  const texts = feed.since(0).cards.filter((c) => c.kind === "commentary").map((c) => c.lines[0]!.text);
  assert.ok(texts.some((t) => t.startsWith("First hit of the game: Smit Desai")));
  assert.ok(texts.some((t) => /streak of 3/.test(t) || /3 hits on Johanna/.test(t)));
  game.end();
  const c = feed.ceremony!;
  assert.equal(c.awards[0]?.award, "Best Paper Award");
  assert.equal(c.awards[0]?.player.name, "Smit Desai");
  assert.equal(c.credits.at(-1)?.player.name, "Smit Desai"); // winner closes the show
  assert.equal(c.credits.at(-1)?.seconds, 20);
  assert.ok(c.credits.every((x) => x.seconds >= 5));
  assert.ok(c.credits.find((x) => x.player.name === "Johanna Rockstroh")!.works.length > 0);
  void b;
});

test("custom lines need approval and a verified profile", () => {
  const now = { t: CUI.conference.start! };
  const { store, ev } = setupFeed(now);
  const p = store.upsertProfile(ev, null, { personId: SMIT, displayName: "x", topic: "metaphors", customCalling: "Metaphorically speaking, you're out." });
  assert.equal(store.customLine(p, "calling"), null);
  store.reviewProfile(ev, p.id, { calling: "approved" });
  assert.equal(store.customLine(p, "calling"), null); // not verified yet
  store.reviewProfile(ev, p.id, { verified: true });
  assert.equal(store.customLine(p, "calling"), "Metaphorically speaking, you're out.");
  // Editing the line sends it back for review
  store.upsertProfile(ev, p.token, { personId: SMIT, displayName: "x", topic: "metaphors", customCalling: "Changed it." });
  assert.equal(store.customLine(p, "calling"), null);
});

test("events persist to disk and reload", () => {
  const dir = mkdtempSync(join(tmpdir(), "qrlt-"));
  const a = new EventStore(dir, { reviewedDefaults: false });
  const ev = a.create("Persisted");
  a.importProgramme(ev, RAW, { kind: "file", url: null, revision: null });
  a.setLine(ev, "cc-2", "approved", "Reviewer 2 has entered the building.");
  const p = a.upsertProfile(ev, null, { personId: JOHANNA, displayName: "J", topic: null });
  a.flush();
  const b = new EventStore(dir, { reviewedDefaults: false });
  const again = b.get(ev.id)!;
  assert.equal(again.programme?.counts.people, 345);
  assert.equal(b.approved(again, "calling")[0]?.text, "Reviewer 2 has entered the building.");
  assert.equal(b.profileByToken(p.token)?.profile.personId, JOHANNA);
});

test("finished games: one file each, small summaries in memory, older single-file histories moved over", async () => {
  const { existsSync, readdirSync, writeFileSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "qrlt-games-"));
  const rec = (code: string, profileId: string | null) => ({
    code, startedAt: 1, endedAt: Number(code.replace(/\D/g, "")) || 2, mode: "team_deathmatch", teamScores: { red: 10, blue: 0 },
    players: [{ playerId: "p1", profileId, name: "A", team: "red", institution: null, score: 10, hits: 1, eliminations: 0, deaths: 0, shots: 2, accuracy: 50, works: [] }],
    timeline: [{ at: 1, kind: "hit" as const, shooter: "A", shooterTeam: "red", target: "B", targetTeam: "blue", points: 10, lines: [], teamScores: { red: 10 } }],
    awards: [],
  });
  const a = new EventStore(dir, { reviewedDefaults: false });
  const ev = a.create("Games");
  a.addGameRecord(ev, rec("G1", "prof-1"));
  a.addGameRecord(ev, rec("G2", "prof-1"));
  a.flush();
  assert.deepEqual(readdirSync(join(dir, `${ev.id}.games`)).sort(), ["G1.json", "G2.json"]);
  assert.equal("timeline" in ev.games[0]!, false); // summaries only in memory

  // An older version kept every game in one file: it is moved to one file per game
  writeFileSync(join(dir, `${ev.id}.games.json`), JSON.stringify([rec("G3", "prof-2")]));
  const b = new EventStore(dir, { reviewedDefaults: false });
  const again = b.get(ev.id)!;
  assert.equal(existsSync(join(dir, `${ev.id}.games.json`)), false);
  assert.deepEqual(again.games.map((g) => g.code).sort(), ["G1", "G2", "G3"]);
  assert.equal(b.gamesOf(again, "prof-1").length, 2);
  assert.equal(b.gameRecord(again, "G3")?.timeline.length, 1); // full record read from its file
  assert.equal(b.gameRecord(again, "../G1"), null);
});
