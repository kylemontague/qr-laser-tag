import { test } from "node:test";
import assert from "node:assert/strict";
import { EventStore } from "../src/proceedings/events";
import { LIBRARY } from "../src/proceedings/library";
import { reviewedStatus } from "../src/proceedings/review";

test("new events start with the organisers' reviewed decisions", () => {
  const store = new EventStore(null);
  const ev = store.create("CHI 2027");
  const count = (kind: string) => {
    const lines = store.library(ev).filter((l) => l.kind === kind);
    return `${lines.filter((l) => l.status === "approved").length}/${lines.length}`;
  };
  assert.deepEqual(
    Object.fromEntries(["calling", "last", "schedule", "commentary", "award", "relationship", "discovery"].map((k) => [k, count(k)])),
    { calling: "31/38", last: "26/40", schedule: "7/12", commentary: "17/18", award: "16/18", relationship: "8/8", discovery: "2/2" },
  );
  // Every line in the library was reviewed
  assert.deepEqual(LIBRARY.filter((l) => reviewedStatus(l.id) === "pending").map((l) => l.id), []);
  // Spot checks against the doc
  assert.equal(reviewedStatus("cc-15"), "rejected"); // N = 1. Effect size: enormous.
  assert.equal(reviewedStatus("ci-1"), "approved"); // Tell {targetInstitution}...
  assert.equal(reviewedStatus("aw-4"), "rejected"); // Best Reviewer
  assert.equal(reviewedStatus("ch-3"), "rejected"); // Promise me you'll go to...
});

test("event changes override the defaults, and reset returns to them", () => {
  const store = new EventStore(null);
  const ev = store.create("CHI 2027");
  store.setLine(ev, "cc-15", "approved");
  store.setLine(ev, "cc-1", "rejected");
  const status = (id: string) => store.library(ev).find((l) => l.id === id)!.status;
  assert.equal(status("cc-15"), "approved");
  assert.equal(status("cc-1"), "rejected");
  store.resetLines(ev, "calling");
  assert.equal(status("cc-15"), "rejected");
  assert.equal(status("cc-1"), "approved");
});

test("rejected awards never appear; alternatives take turns; at most seven awards", async () => {
  const { GameSession } = await import("../src/engine");
  const { GameFeed } = await import("../src/proceedings/feed");
  const { vestCode } = await import("@qrlt/protocol");
  const names = new Set<string>();
  for (let round = 0; round < 12; round++) {
    const store = new EventStore(null); // reviewed defaults
    const ev = store.create("CHI 2027");
    let t = 1_000_000;
    const game = new GameSession("AWARD1", { teams: ["red", "blue"], damage: { front: 50, back: 50 }, respawnMs: 500, fireCooldownMs: 0 }, () => t, () => {});
    const links = new Map<string, string>();
    let r = round;
    const feed = new GameFeed(game, store, ev, (pid) => store.profileByToken(links.get(pid) ?? "")?.profile ?? null, () => t, () => ((r = (r * 7 + 3) % 10) / 10));
    const players = ["01", "02", "03", "04"].map((vest, i) => {
      const j = game.join(`P${i}`);
      assert.ok(j.ok);
      let n = 0;
      const send = (b: object) => game.handle(j.playerId, { v: 1, id: `${vest}-${n++}`, ...b } as never);
      send({ type: "controller_status", connected: true, capabilities: { triggerPress: true, triggerRelease: true, scanFailed: true, commands: [], source: "simulator" } });
      send({ type: "register_vest", vestId: vest });
      game.assignTeam(j.playerId, i % 2 ? "blue" : "red");
      const p = store.upsertProfile(ev, null, { personId: null, displayName: `P${i}`, topic: null, firstTime: i === 0 });
      links.set(j.playerId, p.token);
      return { vest, send };
    });
    game.start();
    // Plenty of shots, hits, knockouts and team-mate shots so every award has a winner
    for (let k = 0; k < 24; k++) {
      const [a, b] = [players[k % 4]!, players[(k + 1) % 4]!];
      const id = `s${k}`;
      a.send({ type: "fire", shotId: id });
      a.send({ type: "target_detected", shotId: id, code: vestCode(b.vest, "front") });
      t += 600;
      game.tick();
      const m = `m${k}`;
      a.send({ type: "fire", shotId: m });
      a.send({ type: "target_detected", shotId: m, code: vestCode(players[(k + 2) % 4]!.vest, "front") }); // a team-mate
      t += 600;
      game.tick();
    }
    game.end();
    const awards = feed.ceremony!.awards.map((a) => a.award);
    assert.ok(awards.length <= 7, awards.join(", "));
    assert.ok(!awards.includes("Best Reviewer") && !awards.includes("Self-Citation Award"), awards.join(", "));
    assert.equal(awards[0], "Best Paper Award");
    awards.forEach((a) => names.add(a));
  }
  // Over several games, more than one name appears for the accuracy award
  const accuracyNames = ["Sharpest Eye", "Methods Award", "Most Rigorous", "Reproducibility Award"].filter((n) => names.has(n));
  assert.ok(accuracyNames.length >= 2, [...names].join(", "));
  assert.ok(names.has("Best Newcomer"), [...names].join(", "));
});
