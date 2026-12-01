import { test } from "node:test";
import assert from "node:assert/strict";
import { Booth, DEFAULT_BOOTH } from "../src/proceedings/booth";
import { GameSession } from "../src/engine";

const MIN = 60_000;

function setup(config = {}) {
  const clock = { t: Date.parse("2027-05-11T13:00:00Z") };
  const told: string[] = [];
  const games = new Map<string, GameSession>();
  let n = 0;
  const booth = new Booth({ ...DEFAULT_BOOTH, ...config }, {
    now: () => clock.t,
    createGame: (cfg) => {
      const g = new GameSession(`G${++n}`, { durationMs: cfg.gameMinutes * MIN, maxTeamSize: cfg.maxTeamSize }, () => clock.t, () => {});
      games.set(g.code, g);
      return g;
    },
    getGame: (code) => games.get(code) ?? null,
    profileFor: (name) => `profile-${name}`,
    changed: () => {},
    notify: (e, title) => told.push(`${e.name}: ${title}`),
  });
  const advance = (minutes: number) => {
    for (let i = 0; i < minutes * 6; i++) {
      clock.t += 10_000;
      for (const g of games.values()) g.tick();
      booth.tick();
    }
  };
  const sign = (name: string, singleRider = false) => {
    const e = booth.signUp(name, singleRider, null);
    assert.ok(!("error" in e));
    return e;
  };
  /** A checked-in person joins their game, as their phone would. */
  const play = (token: string) => {
    const r = booth.checkIn(token);
    assert.ok(r.ok, JSON.stringify(r));
    const g = games.get(r.code)!;
    assert.ok(g.join(booth.byToken(token)!.name).ok);
  };
  return { booth, games, clock, advance, sign, play, told };
}

test("sign-ups fill games in order, with a start time for each", () => {
  const { booth, sign } = setup({ maxTeamSize: 2 }); // 2v2: four per game
  const people = ["A", "B", "C", "D", "E"].map((n) => sign(n));
  const view = (i: number) => booth.entryView(people.at(i)!);
  assert.equal(view(0).game?.n, 1);
  assert.equal(view(3).game?.n, 1);
  assert.equal(view(4).game?.n, 2); // fifth person goes to the next game
  // Next game starts one game length plus changeover later (4 + 4 minutes by default)
  assert.equal(view(4).game!.plannedStart - view(0).game!.plannedStart, 8 * MIN);
  assert.equal(booth.publicView().next?.spaces, 0);
});

test("a full rotation: call, check in, no-show replaced by a single rider, play, next game", () => {
  const { booth, games, advance, sign, play } = setup({ maxTeamSize: 1 }); // 1v1 keeps it short
  const a = sign("A");
  const b = sign("B"); // will not turn up
  const c = sign("C", true); // happy to fill a gap; booked into game 2
  assert.equal(booth.entryView(c).game?.n, 2);

  // Game 1 is called straight away (its start is callMinutes from now)
  advance(0.2);
  assert.equal(booth.entryView(a).status, "called");
  assert.ok(booth.entryView(a).game?.code);
  play(a.token);

  // Check-in closes 2 minutes before the start: B loses the place, C takes it
  advance(4);
  assert.equal(booth.entryView(b).status, "released");
  assert.equal(booth.entryView(c).status, "called");
  assert.equal(booth.entryView(c).game?.n, 1);
  play(c.token); // a gap-filler may still check in after the deadline

  // The game starts on time, by itself
  advance(2.2);
  const g1 = games.get(booth.entryView(a).game!.code!)!;
  assert.equal(g1.status, "running");
  assert.equal(booth.entryView(a).status, "playing");

  // B can rejoin the queue, and goes to the next game
  assert.ok(booth.rejoin(b.token));
  assert.equal(booth.entryView(b).game?.n, 2);

  // The game ends after 4 minutes; the next is already being called
  advance(4.2);
  assert.equal(g1.status, "ended");
  assert.equal(booth.entryView(a).status, "done");
  assert.equal(booth.entryView(b).status, "called");
});

test("a game that runs long pushes the next one back; nobody is moved earlier", () => {
  const { booth, games, advance, sign, play } = setup({ maxTeamSize: 1 });
  const a = sign("A");
  sign("B");
  const c = sign("C");
  advance(0.2);
  play(a.token);
  advance(6);
  const g1 = games.get(booth.entryView(a).game!.code!)!;
  const planned = booth.entryView(c).game!.plannedStart;
  // The referee extends the running game by 3 minutes
  g1.endsAt = g1.endsAt! + 3 * MIN;
  advance(0.2);
  assert.equal(booth.entryView(c).game!.plannedStart - planned, 3 * MIN);
});

test("changing settings at the venue: smaller teams move the latest sign-ups to later games", () => {
  const { booth, sign } = setup({ maxTeamSize: 3 }); // 3v3: six per game
  const people = ["A", "B", "C", "D", "E", "F"].map((n) => sign(n));
  assert.ok(people.every((p) => booth.entryView(p).game?.n === 1));
  booth.configure({ maxTeamSize: 2 }); // 2v2
  const games = people.map((p) => booth.entryView(p).game?.n);
  assert.deepEqual(games, [1, 1, 1, 1, 2, 2]);
  booth.configure({ checkInCloseMinutes: 3, callMinutes: 8 });
  assert.equal(booth.config.callMinutes, 8);
});

test("an empty game is skipped, a closed queue refuses sign-ups, and the referee can start early", () => {
  const { booth, advance, sign, play } = setup({ maxTeamSize: 1 });
  const a = sign("A");
  advance(7); // A never checks in: game 1 has nobody and is skipped
  assert.equal(booth.entryView(a).status, "released");
  assert.equal(booth.adminView().slots.find((s) => s.n === 1)?.status, "done");

  const b = sign("B");
  advance(0.2);
  play(b.token);
  const slot = booth.adminView().slots.find((s) => s.status === "calling")!;
  assert.ok(booth.startNow(slot.id));
  assert.equal(booth.entryView(b).status, "playing");

  booth.configure({ open: false });
  const refused = booth.signUp("Z", false, null);
  assert.ok("error" in refused);
});

test("a booth game started or ended from its own game page is followed, not restarted", () => {
  const { booth, games, advance, sign, play } = setup({ maxTeamSize: 1 });
  const a = sign("A");
  advance(0.2);
  play(a.token);
  const code = booth.entryView(a).game!.code!;
  games.get(code)!.start(); // the referee starts it from the game page
  advance(0.2);
  assert.equal(booth.entryView(a).status, "playing");
  const started = games.get(code)!.startedAt;
  advance(6); // past the planned start: the booth must not restart it
  assert.equal(games.get(code)!.startedAt, started);
});

test("people are told when they're called, when a gap opens, and when they miss check-in", () => {
  const { booth, advance, sign, play, told } = setup({ maxTeamSize: 1 });
  const a = sign("A");
  sign("B"); // won't turn up
  sign("C", true); // fills gaps
  advance(0.2);
  play(a.token);
  advance(4);
  assert.deepEqual(told, ["A: It's your turn", "B: It's your turn", "B: You missed check-in", "C: A place came up early"]);
  assert.equal(booth.config.allowCameraPlayers, false); // booth games need the app by default
});
