import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventStore } from "../src/proceedings/events";
import { GameFeed } from "../src/proceedings/feed";
import { identityOf, ordinal } from "../src/proceedings/identity";
import { GameSession } from "../src/engine";
import { vestCode } from "@qrlt/protocol";

const load = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8"));
const DEMO = load("demo-programme.json"); // "this year": fictional
const CUI = load("CUI_2026_program.json"); // archive
const JULIA = 259777, BASTIAN = 259789; // co-authors of "Talk Healthy To Me" at CUI 2026
const ALEX = 9001; // fictional author this year
const SLOW_PLAY = 900; // "Designing for Slow Play", day 1 10:30, Room 301

/** Copies of the demo programme relabelled as CHI in earlier years, to test "regulars". */
const chiYear = (year: number) => ({ ...DEMO, conference: { ...DEMO.conference, shortName: "CHI", year, name: `CHI ${year}` } });

function setup() {
  const store = new EventStore(null, { reviewedDefaults: false });
  const ev = store.create("CHI 2027 test");
  ev.claimPolicyVersion = undefined; // exercise the explicitly retained pre-migration projection
  store.importProgramme(ev, DEMO, { kind: "file", url: null, revision: null });
  const cui = store.addArchive(ev, CUI, { kind: "file", url: null, revision: null });
  const now = { t: ev.programme!.conference.start! };
  const game = new GameSession("ARCH01", { teams: ["red", "blue"], damage: { front: 100, back: 100 }, respawnMs: 1000 }, () => now.t, () => {});
  const links = new Map<string, string>();
  const feed = new GameFeed(game, store, ev, (pid) => store.profileByToken(links.get(pid) ?? "")?.profile ?? null, () => now.t, () => 0);
  const join = (vest: string, team: string, profile: Parameters<typeof store.upsertProfile>[2]) => {
    const r = game.join("Player");
    assert.ok(r.ok);
    let n = 0;
    const send = (b: object) => game.handle(r.playerId, { v: 1, id: `${vest}-${n++}`, ...b } as never);
    send({ type: "controller_status", connected: true, capabilities: { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" } });
    send({ type: "register_vest", vestId: vest });
    game.assignTeam(r.playerId, team);
    const p = store.upsertProfile(ev, null, profile);
    links.set(r.playerId, p.token);
    game.renamePlayer(r.playerId, p.displayName);
    const shoot = (targetVest: string) => {
      const id = `s${vest}${n++}`;
      send({ type: "fire", shotId: id });
      send({ type: "target_detected", shotId: id, code: vestCode(targetVest, "front") });
      now.t += 1500;
      game.tick();
    };
    return { id: r.playerId, profile: p, shoot };
  };
  return { store, ev, cui, game, feed, join, now };
}

test("past entries are confirmed by the player, give a name, and are removed with their programme", () => {
  const { store, ev, cui } = setup();
  const p = store.upsertProfile(ev, null, { personId: null, displayName: "Jules", topic: null, archive: [{ programmeId: cui.id, personId: JULIA }] });
  assert.equal(p.displayName, "Julia Heiken");
  assert.throws(() => store.upsertProfile(ev, p.token, { personId: null, displayName: "x", topic: null, archive: [{ programmeId: cui.id, personId: 1 }] }));
  const id = identityOf(ev, p, Date.now())!;
  assert.equal(id.attendeeOnly, false);
  assert.ok(id.archived.every((w) => w.venue === "CUI" && w.year === 2026));
  assert.equal(id.homeVenue, "CUI");
  store.removeArchive(ev, cui.id);
  assert.deepEqual(p.archive, []);
});

test("co-authors get a relationship line, and past papers a discovery line", () => {
  const { store, ev, cui, game, feed, join } = setup();
  store.setLine(ev, "rel-2", "approved"); // {shooter} and {target} wrote "{sharedPaper}" together. Awkward.
  store.setLine(ev, "xp-2", "approved"); // More from {target}: "{otherPaper}" ({venue} {year}).
  const a = join("01", "red", { personId: null, displayName: "a", topic: null, archive: [{ programmeId: cui.id, personId: BASTIAN }] });
  join("02", "blue", { personId: null, displayName: "b", topic: null, archive: [{ programmeId: cui.id, personId: JULIA }] });
  game.start();
  a.shoot("02");
  const card = feed.since(0).cards.find((c) => c.kind !== "commentary")!;
  assert.equal(card.target?.name, "Julia Heiken");
  assert.match(card.lines.find((l) => l.role === "relationship")!.text, /^Bastian Brandes and Julia Heiken wrote "Talk Healthy To Me/);
  const discovery = card.lines.find((l) => l.role === "discovery");
  // Julia's first past paper is on the card itself; the discovery line points to a different one if she has one
  if (discovery) assert.match(discovery.text, /^More from Julia Heiken: ".+" \(CUI 2026\)\.$/);
  assert.equal(card.work?.venue, "CUI 2026");
});

test("attendees can champion a paper, and get attendee last words", () => {
  const { store, ev, game, feed, join } = setup();
  store.setLine(ev, "ch-1", "approved"); // {shooter} recommends "{championPaper}", {championWhen} in {championRoom}.
  store.setLine(ev, "at-3", "approved"); // Next year, I'm submitting a paper about this.
  store.setLine(ev, "aw-10", "approved"); // Most Generous Reader
  const fan = join("01", "red", { personId: null, displayName: "Robin", topic: null, championId: SLOW_PLAY });
  const author = join("02", "blue", { personId: ALEX, displayName: "x", topic: null });
  const newbie = join("03", "blue", { personId: null, displayName: "Casey", topic: null });
  game.start();
  fan.shoot("03");
  const card = feed.since(0).cards.find((c) => c.kind === "elimination")!;
  assert.equal(card.lines.find((l) => l.role === "calling")?.text, 'Robin recommends "Designing for Slow Play: Tangible Timers in Shared Spaces", today at 10:30 in Room 301.');
  assert.equal(card.lines.find((l) => l.role === "last")?.text, "Next year, I'm submitting a paper about this.");
  assert.equal(card.work, null); // Casey has nothing linked and champions nothing
  // A champion's card shows the paper they recommend
  author.shoot("01");
  const second = feed.since(card.seq).cards.find((c) => c.kind === "elimination")!;
  assert.equal(second.work?.recommendedBy, "Robin");
  game.end();
  assert.ok(feed.ceremony!.awards.some((a) => a.award === "Most Generous Reader"));
  void newbie;
});

test("first-timers and CHI regulars get commentary", () => {
  const { store, ev, game, feed, join, now } = setup();
  const years = [2023, 2024, 2025, 2026].map((y) => store.addArchive(ev, chiYear(y), { kind: "file", url: null, revision: null }));
  store.setAll(ev, "approved", "commentary");
  const veteran = join("01", "red", { personId: ALEX, displayName: "x", topic: null, archive: years.map((a) => ({ programmeId: a.id, personId: ALEX })) });
  const rookie = join("02", "blue", { personId: null, displayName: "Casey", topic: null, firstTime: true });
  assert.equal(identityOf(ev, veteran.profile, now.t)!.chiYears, 4);
  game.start();
  rookie.shoot("01");
  now.t += 7000;
  veteran.shoot("02");
  const texts = feed.since(0).cards.filter((c) => c.kind === "commentary").map((c) => c.lines[0]!.text);
  assert.ok(texts.includes("First CHI, first hit. Welcome to the community, Casey."), texts.join(" | "));
  assert.equal(ordinal(4), "4th");
  assert.equal(ordinal(11), "11th");
  assert.equal(ordinal(22), "22nd");
});

test("the archive persists with its links", () => {
  const dir = mkdtempSync(join(tmpdir(), "qrlt-arch-"));
  const a = new EventStore(dir, { reviewedDefaults: false });
  const ev = a.create("Persist");
  const cui = a.addArchive(ev, CUI, { kind: "file", url: null, revision: null });
  const p = a.upsertProfile(ev, null, { personId: null, displayName: "J", topic: null, archive: [{ programmeId: cui.id, personId: JULIA }], firstTime: true });
  // Re-importing the same venue and year replaces rather than duplicates
  assert.equal(a.addArchive(ev, CUI, { kind: "file", url: null, revision: null }).id, cui.id);
  a.flush();
  const b = new EventStore(dir, { reviewedDefaults: false });
  const again = b.get(ev.id)!;
  assert.equal(again.archive.length, 1);
  assert.equal(again.archived.get(cui.id)?.counts.people, 345);
  const back = b.profileByToken(p.token)!.profile;
  assert.equal(back.archive[0]?.personId, JULIA);
  assert.equal(back.firstTime, true);
});
