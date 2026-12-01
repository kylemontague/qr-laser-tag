import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ClientMessage, ControllerCapabilities, GameRules, GameRulesPatch, ServerMessageBody, vestCode, arenaCode } from "@qrlt/protocol";
import { GameSession } from "../src/engine";

type Body = Exclude<ClientMessage, { type: "join" }> extends infer M
  ? M extends unknown
    ? Omit<M, "v" | "id">
    : never
  : never;

const FULL: ControllerCapabilities = {
  triggerPress: true,
  triggerRelease: true,
  scanFailed: true,
  commands: [],
  source: "simulator",
};
const DECODE_ONLY: ControllerCapabilities = { ...FULL, triggerPress: false, triggerRelease: false, scanFailed: false };

function setup(rules: Partial<GameRules> = {}) {
  let now = 1_000_000;
  const inbox = new Map<string, ServerMessageBody[]>();
  const game = new GameSession("TEST", rules, () => now, (id, body) => {
    if (!inbox.has(id)) inbox.set(id, []);
    inbox.get(id)!.push(body);
  });

  const send = (pid: string, body: Body, id: string = randomUUID()) =>
    game.handle(pid, { v: 1, id, ...body } as Exclude<ClientMessage, { type: "join" }>);

  function player(name: string, vest: string, caps = FULL) {
    const r = game.join(name);
    assert.ok(r.ok);
    const id = r.playerId;
    send(id, { type: "controller_status", connected: true, capabilities: caps });
    send(id, { type: "register_vest", vestId: vest });
    send(id, { type: "ready", ready: true });
    return { id, token: r.resumeToken };
  }

  const msgs = (pid: string) => inbox.get(pid) ?? [];
  const of = <T extends ServerMessageBody["type"]>(pid: string, type: T) =>
    msgs(pid).filter((m): m is Extract<ServerMessageBody, { type: T }> => m.type === type);
  const last = <T extends ServerMessageBody["type"]>(pid: string, type: T) => of(pid, type).at(-1);
  const clear = () => inbox.clear();
  const advance = (ms: number) => {
    now += ms;
    game.tick();
  };
  return { game, send, player, msgs, of, last, clear, advance };
}

test("successful shot: shooter gets hit, target gets damage, ammo consumed", () => {
  const t = setup();
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  assert.notEqual(t.game.playerState(a.id)!.team, t.game.playerState(b.id)!.team);
  t.game.start();
  t.clear();

  t.send(a.id, { type: "fire", shotId: "s1" });
  assert.equal(t.last(a.id, "shot_accepted")?.ammo, 11);
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "back") });

  const result = t.last(a.id, "shot_result")!;
  assert.equal(result.outcome, "hit");
  assert.equal(result.damage, 34);
  const dmg = t.last(b.id, "damage_received")!;
  assert.equal(dmg.health, 66);
  assert.equal(dmg.zone, "back");
  assert.equal(t.game.playerState(a.id)!.score, 10);
});

test("a shot resolves only once", () => {
  const t = setup();
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  assert.equal(t.game.playerState(b.id)!.health, 75);
});

test("replayed messages (same message id) are ignored", () => {
  const t = setup();
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" }, "m1");
  t.send(a.id, { type: "fire", shotId: "s1" }, "m1");
  t.send(a.id, { type: "fire", shotId: "s1" }, "m2"); // same shot, new message id: idempotent
  assert.equal(t.game.playerState(a.id)!.ammo, 11);
  t.advance(400);
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") }, "m3");
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") }, "m3");
  assert.equal(t.game.playerState(b.id)!.health, 75);
});

test("miss after the shot window consumes ammo; late decode is expired", () => {
  const t = setup({ shotWindowMs: 1_500 });
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  t.game.start();
  t.clear();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.advance(1_600);
  assert.equal(t.last(a.id, "shot_result")?.outcome, "miss");
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  assert.equal(t.game.playerState(b.id)!.health, 100);
  assert.equal(t.game.playerState(a.id)!.ammo, 11);
});

test("release does not cancel a decode in flight; miss follows after grace", () => {
  const t = setup();
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.send(a.id, { type: "shot_ended", shotId: "s1", reason: "released" });
  t.advance(100);
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  assert.equal(t.game.playerState(b.id)!.health, 75);

  t.clear();
  t.advance(300);
  t.send(a.id, { type: "fire", shotId: "s2" });
  t.send(a.id, { type: "shot_ended", shotId: "s2", reason: "released" });
  t.advance(450);
  assert.equal(t.last(a.id, "shot_result")?.outcome, "miss");
});

test("rejections: cooldown, empty, not running; rejected shots cost nothing", () => {
  const t = setup({ maxAmmo: 2 });
  const a = t.player("Alice", "01");
  t.player("Bob", "02");

  t.send(a.id, { type: "fire", shotId: "s0" });
  assert.equal(t.last(a.id, "shot_rejected")?.reason, "not_running");

  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.send(a.id, { type: "fire", shotId: "s2" });
  assert.equal(t.last(a.id, "shot_rejected")?.reason, "cooldown");
  t.advance(400);
  t.send(a.id, { type: "fire", shotId: "s3" }); // second round
  t.advance(400);
  t.send(a.id, { type: "fire", shotId: "s4" });
  assert.equal(t.last(a.id, "shot_rejected")?.reason, "no_ammo");
  assert.equal(t.game.playerState(a.id)!.shotsFired, 2);

  // A decode sent before the rejection arrived is ignored quietly
  t.clear();
  t.send(a.id, { type: "target_detected", shotId: "s4", code: vestCode("02", "front") });
  assert.equal(t.of(a.id, "error").length, 0);
});

test("reload refills after the reload time", () => {
  const t = setup({ maxAmmo: 2 });
  const a = t.player("Alice", "01");
  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.send(a.id, { type: "action", action: "reload" });
  t.send(a.id, { type: "fire", shotId: "s2" });
  assert.equal(t.last(a.id, "shot_rejected")?.reason, "reloading");
  t.advance(3_000);
  assert.equal(t.game.playerState(a.id)!.ammo, 2);
});

test("elimination and respawn", () => {
  const t = setup({ damage: { front: 50, back: 50 }, respawnMs: 5_000 });
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  t.advance(400);
  t.send(a.id, { type: "fire", shotId: "s2" });
  t.send(a.id, { type: "target_detected", shotId: "s2", code: vestCode("02", "back") });
  assert.equal(t.last(a.id, "shot_result")?.outcome, "eliminated");
  assert.equal(t.last(b.id, "damage_received")?.eliminated, true);

  t.send(b.id, { type: "fire", shotId: "b1" });
  assert.equal(t.last(b.id, "shot_rejected")?.reason, "eliminated");

  t.advance(400);
  t.send(a.id, { type: "fire", shotId: "s3" });
  t.send(a.id, { type: "target_detected", shotId: "s3", code: vestCode("02", "back") });
  assert.equal(t.last(a.id, "shot_result")?.outcome, "target_down");

  t.advance(5_000);
  assert.equal(t.of(b.id, "respawned").length, 1);
  assert.equal(t.game.playerState(b.id)!.health, 100);
  assert.equal(t.game.playerState(a.id)!.score, 70);
});

test("no friendly fire in team mode; self-hits do nothing", () => {
  const t = setup({ teams: ["red", "blue"] });
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  const c = t.player("Cara", "03");
  t.game.assignTeam(c.id, t.game.playerState(a.id)!.team);
  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("03", "front") });
  assert.equal(t.last(a.id, "shot_result")?.outcome, "friendly");
  t.advance(400);
  t.send(a.id, { type: "fire", shotId: "s2" });
  t.send(a.id, { type: "target_detected", shotId: "s2", code: vestCode("01", "front") });
  assert.equal(t.last(a.id, "shot_result")?.outcome, "self");
  assert.equal(t.game.playerState(c.id)!.health, 100);
  void b;
});

test("vest assignment conflicts are rejected", () => {
  const t = setup();
  t.player("Alice", "01");
  const r = t.game.join("Bob");
  assert.ok(r.ok);
  t.send(r.playerId, { type: "register_vest", vestId: "01" });
  assert.equal(t.last(r.playerId, "error")?.code, "vest_taken");
});

test("decode-only controllers create explicit implicit shots, when allowed", () => {
  const t = setup();
  const a = t.player("Alice", "01", DECODE_ONLY);
  const b = t.player("Bob", "02");
  t.game.start();
  t.send(a.id, { type: "target_detected", shotId: "d1", code: vestCode("02", "front") });
  assert.equal(t.last(a.id, "shot_accepted")?.implicit, true);
  assert.equal(t.game.playerState(b.id)!.health, 75);
});

test("decode-only controllers are refused when the mode requires triggers", () => {
  const t = setup({ allowDecodeOnlyControllers: false });
  const r = t.game.join("Alice");
  assert.ok(r.ok);
  t.send(r.playerId, { type: "controller_status", connected: true, capabilities: DECODE_ONLY });
  assert.equal(t.last(r.playerId, "error")?.code, "controller_required");
  assert.equal(t.game.playerState(r.playerId)!.controllerReady, false);
});

test("disconnect closes open shots; resume restores the same player with fresh state", () => {
  const t = setup();
  const a = t.player("Alice", "01");
  const b = t.player("Bob", "02");
  t.game.start();
  t.send(a.id, { type: "fire", shotId: "s1" });
  t.game.disconnect(a.id);
  const r = t.game.join("ignored", a.token);
  assert.ok(r.ok && r.resumed && r.playerId === a.id);
  // The stale shot is not replayed as a new hit
  t.send(a.id, { type: "target_detected", shotId: "s1", code: vestCode("02", "front") });
  assert.equal(t.game.playerState(b.id)!.health, 100);
  // And the player must report the controller again before firing
  t.send(a.id, { type: "fire", shotId: "s2" });
  assert.equal(t.last(a.id, "shot_rejected")?.reason, "not_ready");
});

test("arena pickups refill ammo and respect cooldowns", () => {
  const t = setup({ maxAmmo: 5, arenaTargets: { AMMO1: { effect: "ammo", amount: 5, cooldownMs: 30_000 } } });
  const a = t.player("Alice", "01");
  t.game.start();
  for (let i = 0; i < 3; i++) {
    t.send(a.id, { type: "fire", shotId: `s${i}` });
    t.advance(400);
  }
  assert.equal(t.game.playerState(a.id)!.ammo, 2);
  t.send(a.id, { type: "fire", shotId: "p1" });
  t.send(a.id, { type: "target_detected", shotId: "p1", code: arenaCode("AMMO1") });
  assert.equal(t.last(a.id, "shot_result")?.outcome, "pickup");
  assert.equal(t.game.playerState(a.id)!.ammo, 5);
});

test("match ends at the time limit", () => {
  const t = setup({ durationMs: 60_000 });
  const a = t.player("Alice", "01");
  t.game.start();
  t.advance(60_000);
  assert.equal(t.game.status, "ended");
  assert.ok(t.of(a.id, "game_event").some((e) => e.event === "ended"));
});

test("referee can remove a player, which frees their vest", () => {
  const t = setup();
  const a = t.player("Alice", "01");
  assert.equal(t.game.removePlayer(a.id), true);
  assert.equal(t.last(a.id, "error")?.code, "removed");
  const b = t.player("Bob", "01");
  assert.equal(t.game.playerState(b.id)!.vestId, "01");
  assert.equal(t.game.join("x", a.token).ok, false); // old token no longer works
});

test("rules can change in the lobby only, and controller policy is re-checked", () => {
  const t = setup();
  const cam = { ...FULL, source: "camera" as const };
  const a = t.player("Alice", "01", cam);
  assert.equal(t.game.playerState(a.id)!.ready, true);
  assert.equal(t.game.updateRules({ allowCameraControllers: false, maxAmmo: 5 }), true);
  assert.equal(t.game.playerState(a.id)!.ready, false);
  assert.equal(t.game.playerState(a.id)!.ammo, 5);
  t.send(a.id, { type: "controller_status", connected: true, capabilities: cam });
  assert.equal(t.last(a.id, "error")?.code, "controller_required");
  t.game.start();
  assert.equal(t.game.updateRules({ maxAmmo: 9 }), false);
});

test("player state reports controller type for the referee", () => {
  const t = setup();
  const a = t.player("Alice", "01", DECODE_ONLY);
  assert.deepEqual(t.game.playerState(a.id)!.controller, { source: "simulator", decodeOnly: true });
});

test("team from vest: scanning a vest sets the vest number and its team", () => {
  const t = setup({ teamAssignment: "vest", vestTeams: { "01": "red", "02": "red", "07": "blue" } });
  const r = t.game.join("Alice");
  assert.ok(r.ok);
  assert.equal(t.game.playerState(r.playerId)!.team, "none");
  t.send(r.playerId, { type: "controller_status", connected: true, capabilities: FULL });
  t.send(r.playerId, { type: "ready", ready: true });
  assert.equal(t.last(r.playerId, "error")?.code, "not_ready");
  t.send(r.playerId, { type: "register_vest", vestId: "09" });
  assert.equal(t.last(r.playerId, "error")?.code, "vest_not_listed");
  t.send(r.playerId, { type: "register_vest", vestId: "07" });
  assert.equal(t.game.playerState(r.playerId)!.team, "blue");
  assert.equal(t.game.playerState(r.playerId)!.vestId, "07");
  // Changing vest in the lobby moves team too
  t.send(r.playerId, { type: "register_vest", vestId: "01" });
  assert.equal(t.game.playerState(r.playerId)!.team, "red");
  t.send(r.playerId, { type: "ready", ready: true });
  assert.equal(t.game.playerState(r.playerId)!.ready, true);
  t.game.start();
  t.send(r.playerId, { type: "register_vest", vestId: "02" });
  assert.equal(t.last(r.playerId, "error")?.code, "vest_locked");
});

test("players choose: team must be chosen before ready, and is fixed once started", () => {
  const t = setup({ teamAssignment: "choose" });
  const r = t.game.join("Alice");
  assert.ok(r.ok);
  t.send(r.playerId, { type: "controller_status", connected: true, capabilities: FULL });
  t.send(r.playerId, { type: "register_vest", vestId: "05" });
  t.send(r.playerId, { type: "ready", ready: true });
  assert.equal(t.last(r.playerId, "error")?.code, "no_team");
  t.send(r.playerId, { type: "choose_team", team: "green" });
  assert.equal(t.last(r.playerId, "error")?.code, "unknown_team");
  t.send(r.playerId, { type: "choose_team", team: "blue" });
  t.send(r.playerId, { type: "ready", ready: true });
  assert.equal(t.game.playerState(r.playerId)!.ready, true);
  t.game.start();
  t.send(r.playerId, { type: "choose_team", team: "red" });
  assert.equal(t.last(r.playerId, "error")?.code, "team_locked");
});

test("balanced mode ignores team choices; unassigned players get a team at the start", () => {
  const t = setup();
  const a = t.player("Alice", "01");
  t.send(a.id, { type: "choose_team", team: "red" });
  assert.equal(t.last(a.id, "error")?.code, "team_choice_off");

  const v = setup({ teamAssignment: "choose" });
  const r = v.game.join("Bob");
  assert.ok(r.ok);
  v.game.start();
  assert.ok(["red", "blue"].includes(v.game.playerState(r.playerId)!.team));
});

test("switching to team-from-vest in the lobby re-teams registered players", () => {
  const t = setup();
  const a = t.player("Alice", "03");
  t.game.updateRules({ teamAssignment: "vest", vestTeams: { "03": "red" } });
  assert.equal(t.game.playerState(a.id)!.team, "red");
  t.game.updateRules({ vestTeams: {} });
  assert.equal(t.game.playerState(a.id)!.team, "none");
  assert.equal(t.game.playerState(a.id)!.ready, false);
});

test("always two teams: other game types and team counts are refused", () => {
  assert.equal(GameRulesPatch.safeParse({ mode: "free_for_all" }).success, false);
  assert.equal(GameRulesPatch.safeParse({ teams: ["red", "blue", "green"] }).success, false);
  assert.equal(GameRulesPatch.safeParse({ teams: ["red", "blue"] }).success, true);
});

test("team size limits: games fill up, chosen and vest teams respect the limit", () => {
  const t = setup({ maxTeamSize: 1 });
  t.player("Alice", "01");
  t.player("Bob", "02");
  assert.equal(t.game.join("Carol").ok, false); // 1v1 holds two
  const full = t.game.join("Carol");
  assert.equal(!full.ok && full.code, "game_full");

  const v = setup({ maxTeamSize: 1, teamAssignment: "vest", vestTeams: { "01": "red", "02": "red", "03": "blue" } });
  const a = v.game.join("A");
  const b = v.game.join("B");
  assert.ok(a.ok && b.ok);
  v.send(a.playerId, { type: "register_vest", vestId: "01" });
  v.send(b.playerId, { type: "register_vest", vestId: "02" });
  assert.equal(v.last(b.playerId, "error")?.code, "vest_team_full");
  v.send(b.playerId, { type: "register_vest", vestId: "03" });
  assert.equal(v.game.playerState(b.playerId)!.team, "blue");

  const c = setup({ maxTeamSize: 1, teamAssignment: "choose" });
  const x = c.game.join("X");
  const y = c.game.join("Y");
  assert.ok(x.ok && y.ok);
  c.send(x.playerId, { type: "choose_team", team: "red" });
  c.send(y.playerId, { type: "choose_team", team: "red" });
  assert.equal(c.last(y.playerId, "error")?.code, "team_full");
});
