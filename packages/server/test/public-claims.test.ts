import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { vestCode } from "@qrlt/protocol";
import { EventStore, type Profile } from "../src/proceedings/events";
import { emptyClaim, editClaim, decideClaim, type StoredClaim } from "../src/proceedings/claims";
import { identityOf, publicIdentityOf, sharedWork } from "../src/proceedings/identity";
import { disclosureFingerprint, projectGameRecord } from "../src/proceedings/history-projection";
import { GameFeed, type GameRecord } from "../src/proceedings/feed";
import { GameSession } from "../src/engine";

const RAW = JSON.parse(readFileSync(new URL("./fixtures/demo-programme.json", import.meta.url), "utf8"));
const ALEX = 9001, SAM = 9002;
const SLOW = 900, OTHER = 901;

function setup() {
  const store = new EventStore(null, { reviewedDefaults: false });
  const ev = store.create("Public claims test");
  store.importProgramme(ev, RAW, { kind: "file", url: null, revision: null });
  ev.claimPolicyVersion = 1;
  const now = { t: ev.programme!.conference.start! };
  const profile = (personId: number | null, papers: number[], verified = true) => {
    const p = store.upsertProfile(ev, null, { personId, displayName: "Player", topic: null });
    if (personId !== null) {
      p.claim = editClaim(emptyClaim(), { expectedRevision: 0, entries: [{ editionKey: "demo:2027", personId,
        sourceSnapshotRef: ev.source!.sourceSnapshotRef!, contentIds: papers }] }, () => ev.programme, now.t);
      if (verified) p.claim = decideClaim(p.claim, p.claim.revision, "confirm", "staff-1", "", now.t);
    } else p.claim = emptyClaim();
    return p;
  };
  return { store, ev, now, profile };
}

function gameSetup() {
  const s = setup();
  s.store.setAll(s.ev, "approved");
  const game = new GameSession("PUBLIC01", { teams: ["red", "blue"], damage: { front: 25, back: 50 }, respawnMs: 1000 }, () => s.now.t, () => {});
  const links = new Map<string, Profile>();
  const feed = new GameFeed(game, s.store, s.ev, (id) => links.get(id) ?? null, () => s.now.t, () => 0);
  const join = (vest: string, team: string, p: Profile) => {
    const result = game.join(p.displayName);
    assert.ok(result.ok);
    links.set(result.playerId, p);
    let n = 0;
    const send = (body: object) => game.handle(result.playerId, { v: 1, id: `${vest}-${n++}`, ...body } as never);
    send({ type: "controller_status", connected: true, capabilities: { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" } });
    send({ type: "register_vest", vestId: vest });
    game.assignTeam(result.playerId, team);
    return { id: result.playerId, shoot: (target: string) => {
      const shotId = `shot-${vest}-${n++}`;
      send({ type: "fire", shotId });
      send({ type: "target_detected", shotId, code: vestCode(target, "front") });
      s.now.t += 1500;
      game.tick();
    } };
  };
  return { ...s, game, feed, join };
}

test("public identity contains only explicitly selected papers and their talks", () => {
  const { ev, profile, now } = setup();
  const p = profile(ALEX, [SLOW]);
  assert.ok(identityOf(ev, p, now.t)!.works.some((w) => w.title === ev.programme!.contents[OTHER]!.title));
  const publicId = publicIdentityOf(ev, p, now.t)!;
  assert.deepEqual(publicId.works.map((w) => w.contentId), [SLOW]);
  assert.deepEqual(publicId.current!.works.map((w) => w.id), [SLOW]);
  assert.equal(publicId.current!.talk?.title, ev.programme!.contents[SLOW]!.title);
  const other = profile(9004, [OTHER]);
  assert.equal(sharedWork(publicId, publicIdentityOf(ev, other, now.t)), null, "an unselected coauthored paper does not create a public relationship");
});

test("pending, rejected, conflicted and unresolved claims hide research facts", () => {
  const { ev, profile, now } = setup();
  const p = profile(ALEX, [SLOW]);
  for (const change of [
    { state: "claimed" as const }, { state: "rejected" as const }, { conflict: true }, { unresolved: ["missing"] }, { needsSelection: true },
  ]) {
    const altered = { ...p, claim: { ...p.claim!, ...change } };
    const projected = publicIdentityOf(ev, altered, now.t)!;
    assert.deepEqual(projected.works, []);
    assert.equal(projected.current, null);
    assert.equal(projected.institution, null);
    assert.equal(projected.topic, null);
  }
  ev.showClaimsBeforeVerification = true;
  assert.equal(publicIdentityOf(ev, { ...p, claim: { ...p.claim!, state: "claimed" } }, now.t)!.works.length, 1);
  assert.equal(publicIdentityOf(ev, { ...p, claim: { ...p.claim!, state: "rejected" } }, now.t)!.works.length, 0);
  assert.equal(publicIdentityOf(ev, { ...p, claim: { ...p.claim!, conflict: true } }, now.t)!.works.length, 0);
});

test("invalid or changed author-content membership fails closed", () => {
  const { ev, profile, now } = setup();
  const p = profile(ALEX, [SLOW]);
  ev.programme = { ...ev.programme!, contents: { ...ev.programme!.contents, [SLOW]: { ...ev.programme!.contents[SLOW]!, authorIds: [SAM] } } };
  assert.deepEqual(publicIdentityOf(ev, p, now.t)!.works, []);
});

test("archives use the selected papers and canonical edition keys", () => {
  const { store, ev, profile, now } = setup();
  const past = structuredClone(RAW);
  Object.assign(past.conference, { shortName: "CHI", year: 2025, name: "CHI 2025" });
  const archive = store.addArchive(ev, past, { kind: "file", url: null, revision: null });
  const p = profile(ALEX, [SLOW]);
  p.archive = [{ programmeId: archive.id, personId: ALEX }];
  p.claim = editClaim(p.claim!, { expectedRevision: p.claim!.revision, entries: [...p.claim!.entries,
    { editionKey: "chi:2025", personId: ALEX, contentIds: [OTHER], sourceSnapshotRef: archive.source.sourceSnapshotRef! }] },
  (entry) => entry.editionKey === "chi:2025" ? ev.archived.get(archive.id)! : ev.programme, now.t);
  p.claim = decideClaim(p.claim, p.claim.revision, "confirm", "staff-1", "", now.t);
  const projected = publicIdentityOf(ev, p, now.t)!;
  assert.deepEqual(projected.archived.map((w) => w.key), ["chi:2025:901"]);
  assert.equal(projected.works.length, 2);
});

test("legacy behaviour stays intact until policy activation and champions remain recommendations", () => {
  const { ev, profile, now } = setup();
  const p = profile(ALEX, [SLOW], false);
  delete ev.claimPolicyVersion;
  assert.equal(publicIdentityOf(ev, p, now.t)!.works.length, identityOf(ev, p, now.t)!.works.length);
  ev.claimPolicyVersion = 1;
  const attendee = profile(null, []);
  attendee.championId = SLOW;
  const projected = publicIdentityOf(ev, attendee, now.t)!;
  assert.equal(projected.champion?.id, SLOW);
  assert.equal(projected.institution, null);
  assert.deepEqual(projected.works, []);
});

test("cached hit cards and ceremony research are invalidated after rejection", () => {
  const { profile, join, game, feed, ev } = gameSetup();
  const a = profile(ALEX, [SLOW]), b = profile(SAM, [SLOW]);
  const shooter = join("01", "red", a);
  join("02", "blue", b);
  let record: GameRecord | null = null;
  feed.onRecord = (value) => { record = value; };
  game.start();
  shooter.shoot("02");
  const first = feed.since(0);
  const hit = first.cards.find((c) => c.kind !== "commentary")!;
  assert.equal(hit.work?.title, ev.programme!.contents[SLOW]!.title);
  assert.equal(hit.work?.provenance?.contentId, SLOW);
  assert.equal(hit.work?.verification, "verified");
  game.end();
  assert.ok(feed.ceremony!.credits.find((c) => c.player.name === b.displayName)!.works.length);
  const stored = record as unknown as GameRecord;
  assert.ok(stored.disclosure);
  b.claim = { ...b.claim!, state: "rejected", verifiedAt: null, verifyMethod: null };
  const after = feed.since(0);
  assert.notEqual(after.generation, first.generation);
  assert.deepEqual(after.cards, []);
  const credit = feed.ceremony!.credits.find((c) => c.player.name === b.displayName)!;
  assert.deepEqual(credit.works, []);
  assert.equal(credit.player.institution, null);
  const projected = projectGameRecord(ev, stored);
  const target = projected.players.find((p) => p.profileId === b.id)!;
  assert.deepEqual(target.works, []);
  assert.equal(target.institution, null);
  assert.ok(projected.timeline.every((e) => !e.lines.length));
  assert.ok(projected.awards.every((a) => !a.line));
  assert.ok(stored.players.find((p) => p.profileId === b.id)!.works.length, "read projection must not destroy stored evidence");
  assert.equal(projected.players.find((p) => p.profileId === a.id)!.score, stored.players.find((p) => p.profileId === a.id)!.score);
});

test("legacy history omits research prose after policy activation", () => {
  const { profile, join, game, feed, ev } = gameSetup();
  const p = profile(ALEX, [SLOW]);
  join("01", "red", p);
  let record: GameRecord | null = null;
  feed.onRecord = (r) => { record = r; };
  game.start(); game.end();
  const legacy = structuredClone(record as unknown as GameRecord);
  delete legacy.disclosure;
  legacy.timeline = [{ at: 1, kind: "commentary", shooter: p.displayName, shooterTeam: "red", target: null, targetTeam: null, points: 0,
    lines: [{ role: "commentary", text: "A legacy paper title" }], teamScores: {} }];
  legacy.awards = [{ award: "Best paper", name: p.displayName, line: "A legacy institution" }];
  const projected = projectGameRecord(ev, legacy);
  assert.deepEqual(projected.players[0]!.works, []);
  assert.equal(projected.players[0]!.institution, null);
  assert.deepEqual(projected.timeline[0]!.lines, []);
  assert.equal(projected.awards[0]!.line, null);
  assert.notEqual(disclosureFingerprint(ev), "legacy");
  delete ev.claimPolicyVersion;
  assert.equal(projectGameRecord(ev, legacy), legacy);
});


test("pending author claims cannot retain approved custom research prose", () => {
  const { profile, join, game, feed } = gameSetup();
  const author = profile(ALEX, [SLOW], false);
  author.verified = true;
  author.custom.calling = { status: "approved", text: "UNVERIFIED PRIVATE PAPER" };
  author.custom.last = { status: "approved", text: "UNVERIFIED PRIVATE PAPER" };
  const shooter = join("01", "red", author);
  join("02", "blue", profile(SAM, [SLOW]));
  game.start(); shooter.shoot("02"); game.end();
  assert.doesNotMatch(JSON.stringify(feed.since(0)), /UNVERIFIED PRIVATE PAPER/);
  assert.doesNotMatch(JSON.stringify(feed.ceremony), /UNVERIFIED PRIVATE PAPER/);
});

test("recommendations stay labelled and cannot survive an edition change by numeric ID alone", () => {
  const { profile, join, game, feed, ev } = gameSetup();
  const attendee = profile(null, []);
  attendee.championId = SLOW;
  join("01", "red", attendee);
  let record: GameRecord | null = null;
  feed.onRecord = (r) => { record = r; };
  game.start(); game.end();
  const stored = record as unknown as GameRecord;
  const work = stored.players[0]!.works[0]!;
  assert.equal(work.recommendedBy, attendee.displayName);
  assert.equal(work.provenance?.kind, "recommendation");
  assert.equal(stored.players[0]!.institution, null);
  assert.equal(projectGameRecord(ev, stored).players[0]!.works.length, 1);
  ev.programme = { ...ev.programme!, conference: { ...ev.programme!.conference, venue: "OTHER", year: 2028 } };
  assert.deepEqual(projectGameRecord(ev, stored).players[0]!.works, []);
});
