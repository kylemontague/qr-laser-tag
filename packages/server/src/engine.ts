import { randomBytes } from "node:crypto";
import {
  ClientMessage,
  ControllerCapabilities,
  DEFAULT_RULES,
  GameRules,
  GameSnapshot,
  PlayerState,
  RejectReason,
  ServerMessageBody,
  ShotOutcome,
  Zone,
  parseTargetCode,
} from "@qrlt/protocol";

/**
 * One game session. Pure logic: no sockets, no timers. Time comes from an
 * injected clock and outgoing messages go to an injected sink, so the whole
 * rulebook can be tested deterministically.
 *
 * The server calls `tick()` regularly to close expired shots, finish reloads,
 * respawn players and end the match.
 */

export type Sink = (playerId: string, body: ServerMessageBody) => void;
export type Clock = () => number;

/** After a trigger release, wait this long for a decode already in flight. */
const RELEASE_GRACE_MS = 400;
/** Remember resolved shots this long so late duplicates are recognised. */
const SHOT_RETENTION_MS = 60_000;
const SEEN_IDS_LIMIT = 500;

interface Player {
  id: string;
  resumeToken: string;
  name: string;
  team: string;
  vestId: string | null;
  health: number;
  ammo: number;
  score: number;
  hits: number;
  eliminations: number;
  deaths: number;
  shotsFired: number;
  alive: boolean;
  respawnAt: number | null;
  reloadingUntil: number | null;
  lastFireAt: number;
  ready: boolean;
  connected: boolean;
  controllerReady: boolean;
  caps: ControllerCapabilities | null;
  seenIds: Set<string>;
  seenOrder: string[];
  pickupCooldowns: Map<string, number>;
}

interface Shot {
  key: string;
  shotId: string;
  shooterId: string;
  firedAt: number;
  deadline: number;
  endedAt: number | null;
  implicit: boolean;
  outcome: ShotOutcome | null;
  resolvedAt: number | null;
}

/**
 * What happened in the game, for observers such as the scoreboard feed.
 * The engine's rules never depend on who is listening.
 */
export type GameEvent =
  | { type: "started"; at: number }
  | { type: "ended"; at: number }
  | { type: "shot"; at: number; shooterId: string; outcome: ShotOutcome; targetId?: string }
  | { type: "hit"; at: number; shooterId: string; targetId: string; zone: Zone; damage: number; eliminated: boolean }
  | { type: "pickup"; at: number; playerId: string; effect: "ammo" | "health" }
  | { type: "ammo_empty"; at: number; playerId: string };

export type JoinResult =
  | { ok: true; playerId: string; resumeToken: string; resumed: boolean }
  | { ok: false; code: string; message: string };

export class GameSession {
  readonly rules: GameRules;
  readonly createdAt: number;
  status: "lobby" | "running" | "ended" = "lobby";
  startedAt: number | null = null;
  endsAt: number | null = null;

  private players = new Map<string, Player>();
  private byToken = new Map<string, string>();
  private shots = new Map<string, Shot>();
  private dirty = new Set<string>();
  private nextPlayer = 1;
  /** Optional observer for game events (scoreboard feed, logging). */
  onEvent: ((e: GameEvent) => void) | null = null;

  constructor(
    readonly code: string,
    rules: Partial<GameRules>,
    private clock: Clock,
    private sink: Sink,
  ) {
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.createdAt = clock();
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  join(displayName: string, resumeToken?: string): JoinResult {
    if (resumeToken) {
      const id = this.byToken.get(resumeToken);
      const p = id ? this.players.get(id) : undefined;
      if (!p) return { ok: false, code: "bad_resume", message: "Unknown or expired resume token" };
      p.connected = true;
      this.markDirty(p.id);
      return { ok: true, playerId: p.id, resumeToken: p.resumeToken, resumed: true };
    }
    if (this.status === "ended") return { ok: false, code: "ended", message: "This game has ended" };
    if (this.players.size >= this.capacity()) {
      return { ok: false, code: "game_full", message: `This game is full (${this.capacity()} players). Join the queue for the next one.` };
    }

    const id = `p${this.nextPlayer++}`;
    const token = randomBytes(24).toString("base64url");
    const p: Player = {
      id,
      resumeToken: token,
      name: displayName.trim().slice(0, 32),
      team: this.initialTeam(),
      vestId: null,
      health: this.rules.maxHealth,
      ammo: this.rules.maxAmmo,
      score: 0,
      hits: 0,
      eliminations: 0,
      deaths: 0,
      shotsFired: 0,
      alive: true,
      respawnAt: null,
      reloadingUntil: null,
      lastFireAt: -Infinity,
      ready: false,
      connected: true,
      controllerReady: false,
      caps: null,
      seenIds: new Set(),
      seenOrder: [],
      pickupCooldowns: new Map(),
    };
    this.players.set(id, p);
    this.byToken.set(token, id);
    if (this.rules.autoAssignVests) {
      // Numbers 01 to 89; 90 and up are left for practice players
      const taken = new Set([...this.players.values()].map((x) => x.vestId));
      for (let n = 1; n < 90; n++) {
        const v = String(n).padStart(2, "0");
        if (!taken.has(v)) {
          p.vestId = v;
          break;
        }
      }
    }
    this.markAllDirty(); // scoreboard changed
    return { ok: true, playerId: id, resumeToken: token, resumed: false };
  }

  /** Disconnect policy: close the player's open shots without effect; block new ones. */
  disconnect(playerId: string): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = false;
    p.controllerReady = false;
    for (const s of this.shots.values()) {
      if (s.shooterId === playerId && s.outcome === null) this.close(s, "expired", false);
    }
    this.markAllDirty();
  }

  assignTeam(playerId: string, team: string): boolean {
    const p = this.players.get(playerId);
    if (!p || !this.rules.teams.includes(team)) return false;
    p.team = team;
    this.markAllDirty();
    this.flush();
    return true;
  }

  // -------------------------------------------------------------------------
  // Match lifecycle (driven by the administrator)
  // -------------------------------------------------------------------------

  start(): { notReady: string[] } {
    const now = this.clock();
    this.emitEvent({ type: "started", at: now });
    this.status = "running";
    this.startedAt = now;
    this.endsAt = now + this.rules.durationMs;
    this.shots.clear();
    for (const p of this.players.values()) {
      if (!this.rules.teams.includes(p.team)) p.team = this.pickTeam();
      Object.assign(p, {
        health: this.rules.maxHealth,
        ammo: this.rules.maxAmmo,
        score: 0,
        hits: 0,
        eliminations: 0,
        deaths: 0,
        shotsFired: 0,
        alive: true,
        respawnAt: null,
        reloadingUntil: null,
        lastFireAt: -Infinity,
      });
      this.send(p.id, { type: "game_event", event: "started", at: now });
    }
    this.markAllDirty();
    this.flush();
    return { notReady: [...this.players.values()].filter((p) => !p.ready).map((p) => p.name) };
  }

  end(): void {
    if (this.status === "ended") return;
    const now = this.clock();
    this.status = "ended";
    this.emitEvent({ type: "ended", at: now });
    for (const s of this.shots.values()) if (s.outcome === null) this.close(s, "expired", false);
    for (const p of this.players.values()) this.send(p.id, { type: "game_event", event: "ended", at: now });
    this.markAllDirty();
    this.flush();
  }

  // -------------------------------------------------------------------------
  // Client messages
  // -------------------------------------------------------------------------

  handle(playerId: string, msg: Exclude<ClientMessage, { type: "join" }>): void {
    const p = this.players.get(playerId);
    if (!p) return;

    // Duplicate suppression: a replayed message (e.g. after reconnect) is ignored.
    if (msg.type !== "heartbeat") {
      if (p.seenIds.has(msg.id)) return;
      p.seenIds.add(msg.id);
      p.seenOrder.push(msg.id);
      if (p.seenOrder.length > SEEN_IDS_LIMIT) p.seenIds.delete(p.seenOrder.shift()!);
    }

    switch (msg.type) {
      case "controller_status":
        this.onControllerStatus(p, msg.connected, msg.capabilities, msg.id);
        break;
      case "register_vest":
        this.onRegisterVest(p, msg.vestId, msg.id);
        break;
      case "ready":
        this.onReady(p, msg.ready, msg.id);
        break;
      case "choose_team":
        this.onChooseTeam(p, msg.team, msg.id);
        break;
      case "fire":
        this.onFire(p, msg.shotId, false);
        break;
      case "target_detected":
        this.onTargetDetected(p, msg.shotId, msg.code);
        break;
      case "shot_ended": {
        const s = this.shots.get(this.key(p.id, msg.shotId));
        if (s && s.endedAt === null) s.endedAt = this.clock();
        break;
      }
      case "action":
        if (msg.action === "reload") this.onReload(p);
        break;
      case "command_result":
        // Recorded for diagnostics; the admin UI could surface these.
        break;
      case "heartbeat":
        this.send(p.id, { type: "heartbeat", serverTime: this.clock() });
        break;
    }
    this.flush();
  }

  /** Ask a player's phone to apply a controller setting. */
  sendCommand(playerId: string, command: string, params?: Record<string, unknown>): string | null {
    if (!this.players.has(playerId)) return null;
    const commandId = randomBytes(8).toString("hex");
    this.send(playerId, { type: "controller_command", commandId, command, params });
    return commandId;
  }

  private onControllerStatus(p: Player, connected: boolean, caps: ControllerCapabilities, ref: string) {
    p.caps = caps;
    const refusal = this.controllerRefusal(caps);
    if (connected && refusal) {
      p.controllerReady = false;
      this.error(p.id, "controller_required", refusal, ref);
    } else {
      p.controllerReady = connected;
    }
    if (!p.controllerReady) p.ready = false;
    this.markAllDirty();
  }

  private controllerRefusal(caps: ControllerCapabilities): string | null {
    if (!caps.triggerPress && !this.rules.allowDecodeOnlyControllers)
      return "This game needs a controller that reports trigger presses";
    if (caps.source === "camera" && !this.rules.allowCameraControllers)
      return "Camera aiming is not allowed in this game";
    if (caps.source === "simulator" && !this.rules.allowSimulatorControllers)
      return "The on-screen simulator is not allowed in this game";
    return null;
  }

  /** Remove a player and free their vest (e.g. to reassign it). */
  removePlayer(playerId: string): boolean {
    const p = this.players.get(playerId);
    if (!p) return false;
    this.send(playerId, { type: "error", code: "removed", message: "The referee removed you from this game" });
    for (const [key, s] of this.shots) if (s.shooterId === playerId) this.shots.delete(key);
    this.players.delete(playerId);
    this.byToken.delete(p.resumeToken);
    this.markAllDirty();
    this.flush();
    return true;
  }

  /** Change rules before the match starts. */
  updateRules(patch: Partial<GameRules>): boolean {
    if (this.status !== "lobby") return false;
    Object.assign(this.rules, patch);
    for (const p of this.players.values()) {
      p.health = this.rules.maxHealth;
      p.ammo = this.rules.maxAmmo;
      if (p.caps && this.controllerRefusal(p.caps)) {
        p.controllerReady = false;
        p.ready = false;
      }
      else if (this.rules.teamAssignment === "vest") {
        const t = p.vestId ? this.rules.vestTeams[p.vestId] : undefined;
        p.team = t && this.rules.teams.includes(t) ? t : "none";
      } else if (!this.rules.teams.includes(p.team)) {
        p.team = this.rules.teamAssignment === "balance" ? this.pickTeam() : "none";
      }
      if (p.team === "none") p.ready = false;
    }
    this.markAllDirty();
    this.flush();
    return true;
  }

  /** Show a player under a new name, e.g. their author name once linked to the programme. */
  renamePlayer(playerId: string, name: string): void {
    const p = this.players.get(playerId);
    if (!p || !name.trim()) return;
    p.name = name.trim().slice(0, 40);
    this.markAllDirty();
    this.flush();
  }

  playerIds(): string[] {
    return [...this.players.keys()];
  }

  private onRegisterVest(p: Player, rawVestId: string, ref: string) {
    const vestId = rawVestId.trim().toUpperCase();
    if (vestId === p.vestId) return this.markDirty(p.id);
    if (this.status === "running" && p.vestId) {
      this.error(p.id, "vest_locked", "You can't change vest during a game", ref);
      return;
    }
    for (const other of this.players.values()) {
      if (other.id !== p.id && other.vestId === vestId) {
        this.error(p.id, "vest_taken", `Vest ${vestId} is already being worn by ${other.name}`, ref);
        return;
      }
    }
    if (this.rules.teamAssignment === "vest") {
      const team = this.rules.vestTeams[vestId];
      if (!team || !this.rules.teams.includes(team)) {
        this.error(p.id, "vest_not_listed", `Vest ${vestId} isn't on this game's team list. Ask the referee.`, ref);
        return;
      }
      if (p.team !== team && this.teamCount(team, p.id) >= this.rules.maxTeamSize) {
        this.error(p.id, "vest_team_full", `The ${team} team is full. Take a vest from the other team.`, ref);
        return;
      }
      p.team = team;
    }
    p.vestId = vestId;
    this.markAllDirty(); // team and scoreboard may have changed
  }

  private onChooseTeam(p: Player, team: string, ref: string) {
    if (this.rules.teamAssignment !== "choose") {
      this.error(p.id, "team_choice_off", "The referee assigns teams in this game", ref);
      return;
    }
    if (this.status === "running" && p.team !== "none") {
      this.error(p.id, "team_locked", "Teams are fixed once the game starts", ref);
      return;
    }
    if (!this.rules.teams.includes(team)) {
      this.error(p.id, "unknown_team", `There is no ${team} team in this game`, ref);
      return;
    }
    if (p.team !== team && this.teamCount(team, p.id) >= this.rules.maxTeamSize) {
      this.error(p.id, "team_full", `The ${team} team is full`, ref);
      return;
    }
    p.team = team;
    this.markAllDirty();
  }

  /** Team before the player has registered a vest or chosen. */
  private initialTeam(): string {
    return this.rules.teamAssignment === "balance" ? this.pickTeam() : "none";
  }

  private onReady(p: Player, ready: boolean, ref: string) {
    if (ready && (!p.vestId || !p.controllerReady)) {
      this.error(p.id, "not_ready", "Scan your vest and connect a controller first", ref);
      return;
    }
    if (ready && !this.rules.teams.includes(p.team)) {
      this.error(p.id, "no_team", "Choose a team first", ref);
      return;
    }
    p.ready = ready;
    this.markAllDirty();
  }

  private rejectReason(p: Player, now: number): RejectReason | null {
    if (this.status !== "running") return "not_running";
    if (!p.controllerReady) return "not_ready";
    if (!p.alive) return "eliminated";
    if (p.reloadingUntil !== null) return "reloading";
    if (p.ammo <= 0) return "no_ammo";
    if (now - p.lastFireAt < this.rules.fireCooldownMs) return "cooldown";
    return null;
  }

  private onFire(p: Player, shotId: string, implicit: boolean): Shot | null {
    const now = this.clock();
    const key = this.key(p.id, shotId);
    const existing = this.shots.get(key);
    if (existing) return existing; // same shot ID sent twice: idempotent

    const reason = this.rejectReason(p, now);
    if (reason) {
      // A rejected shot consumes no ammunition. Remember it (already closed)
      // so a decode that was sent before the rejection arrived is ignored.
      this.shots.set(key, {
        key, shotId, shooterId: p.id, firedAt: now, deadline: now, endedAt: now,
        implicit, outcome: "expired", resolvedAt: now,
      });
      this.send(p.id, { type: "shot_rejected", shotId, reason });
      return null;
    }
    p.ammo -= 1;
    p.shotsFired += 1;
    p.lastFireAt = now;
    if (p.ammo === 0) this.emitEvent({ type: "ammo_empty", at: now, playerId: p.id });
    const shot: Shot = {
      key,
      shotId,
      shooterId: p.id,
      firedAt: now,
      deadline: now + this.rules.shotWindowMs,
      endedAt: null,
      implicit,
      outcome: null,
      resolvedAt: null,
    };
    this.shots.set(key, shot);
    this.send(p.id, { type: "shot_accepted", shotId, ammo: p.ammo, implicit });
    this.markDirty(p.id);
    return shot;
  }

  private onTargetDetected(p: Player, shotId: string, code: string) {
    const now = this.clock();
    let shot = this.shots.get(this.key(p.id, shotId));

    if (!shot) {
      // Decode-only controllers cannot report a trigger, so the decode itself
      // is the shot. This is explicit (flagged "implicit"), not invented.
      const decodeOnly = p.caps !== null && !p.caps.triggerPress;
      if (!decodeOnly || !this.rules.allowDecodeOnlyControllers) {
        this.error(p.id, "unknown_shot", "Target reported for a shot that was never fired", shotId);
        return;
      }
      shot = this.onFire(p, shotId, true) ?? undefined;
      if (!shot) return;
    }

    if (shot.outcome !== null) return; // a shot resolves only once
    if (now > shot.deadline) {
      this.close(shot, "expired", true);
      return;
    }
    this.resolveTarget(p, shot, code, now);
  }

  private resolveTarget(shooter: Player, shot: Shot, code: string, now: number) {
    const target = parseTargetCode(code);

    if (target.kind === "arena") {
      const def = this.rules.arenaTargets[target.targetId];
      if (!def) return this.close(shot, "unknown_target", true);
      const readyAt = shooter.pickupCooldowns.get(target.targetId) ?? 0;
      if (now < readyAt) return this.close(shot, "miss", true);
      shooter.pickupCooldowns.set(target.targetId, now + def.cooldownMs);
      shooter.ammo += 1; // scanning a pickup does not cost a round
      if (def.effect === "ammo") shooter.ammo = Math.min(this.rules.maxAmmo, shooter.ammo + def.amount);
      if (def.effect === "health" && shooter.alive)
        shooter.health = Math.min(this.rules.maxHealth, shooter.health + def.amount);
      this.markDirty(shooter.id);
      this.emitEvent({ type: "pickup", at: now, playerId: shooter.id, effect: def.effect });
      return this.close(shot, "pickup", true);
    }

    if (target.kind !== "vest") return this.close(shot, "unknown_target", true);

    const victim = [...this.players.values()].find((x) => x.vestId === target.vestId);
    if (!victim) return this.close(shot, "unknown_target", true);
    if (victim.id === shooter.id) return this.close(shot, "self", true);
    if (!victim.alive) return this.close(shot, "target_down", true, victim.id);
    if (!victim.connected && this.rules.disconnectPolicy === "ignore")
      return this.close(shot, "target_down", true, victim.id);
    if (victim.team === shooter.team && !this.rules.friendlyFire)
      return this.close(shot, "friendly", true, victim.id);

    const damage = this.rules.damage[target.zone];
    victim.health = Math.max(0, victim.health - damage);
    shooter.hits += 1;
    shooter.score += this.rules.pointsPerHit;
    let eliminated = false;
    if (victim.health === 0) {
      eliminated = true;
      victim.alive = false;
      victim.deaths += 1;
      victim.respawnAt = now + this.rules.respawnMs;
      victim.reloadingUntil = null;
      shooter.eliminations += 1;
      shooter.score += this.rules.pointsPerElimination;
    }
    this.close(shot, eliminated ? "eliminated" : "hit", true, victim.id, target.zone, damage);
    this.emitEvent({ type: "hit", at: now, shooterId: shooter.id, targetId: victim.id, zone: target.zone, damage, eliminated });
    this.send(victim.id, {
      type: "damage_received",
      fromPlayerId: shooter.id,
      fromName: shooter.name,
      zone: target.zone,
      damage,
      health: victim.health,
      eliminated,
    });
    this.markAllDirty(); // scoreboard changed
  }

  private onReload(p: Player) {
    if (this.status !== "running" || !p.alive || p.reloadingUntil !== null) return;
    if (p.ammo >= this.rules.maxAmmo) return;
    p.reloadingUntil = this.clock() + this.rules.reloadMs;
    this.markDirty(p.id);
  }

  // -------------------------------------------------------------------------
  // Time
  // -------------------------------------------------------------------------

  tick(): void {
    const now = this.clock();

    for (const [key, s] of this.shots) {
      if (s.outcome === null) {
        const releasedLongEnough = s.endedAt !== null && now - s.endedAt >= RELEASE_GRACE_MS;
        // Decode-only shots resolve immediately, so only trigger shots reach here.
        if (now > s.deadline || releasedLongEnough) this.close(s, "miss", true);
      } else if (s.resolvedAt !== null && now - s.resolvedAt > SHOT_RETENTION_MS) {
        this.shots.delete(key);
      }
    }

    for (const p of this.players.values()) {
      if (p.reloadingUntil !== null && now >= p.reloadingUntil) {
        p.reloadingUntil = null;
        p.ammo = this.rules.maxAmmo;
        this.markDirty(p.id);
      }
      if (!p.alive && p.respawnAt !== null && now >= p.respawnAt && this.status === "running") {
        p.alive = true;
        p.respawnAt = null;
        p.health = this.rules.maxHealth;
        p.ammo = this.rules.maxAmmo;
        this.send(p.id, { type: "respawned", health: p.health });
        this.markAllDirty();
      }
    }

    if (this.status === "running" && this.endsAt !== null && now >= this.endsAt) this.end();
    this.flush();
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  playerState(id: string): PlayerState | null {
    const p = this.players.get(id);
    if (!p) return null;
    return {
      playerId: p.id,
      displayName: p.name,
      team: p.team,
      vestId: p.vestId,
      health: p.health,
      maxHealth: this.rules.maxHealth,
      ammo: p.ammo,
      maxAmmo: this.rules.maxAmmo,
      score: p.score,
      hits: p.hits,
      eliminations: p.eliminations,
      deaths: p.deaths,
      shotsFired: p.shotsFired,
      alive: p.alive,
      respawnAt: p.respawnAt,
      reloadingUntil: p.reloadingUntil,
      ready: p.ready,
      connected: p.connected,
      controllerReady: p.controllerReady,
      controller: p.caps ? { source: p.caps.source, decodeOnly: !p.caps.triggerPress } : null,
    };
  }

  snapshot(): GameSnapshot {
    const teams: Record<string, number> = {};
    for (const t of this.rules.teams) teams[t] = 0;
    const scoreboard = [...this.players.values()]
      .map((p) => {
        if (p.team in teams) teams[p.team] = teams[p.team]! + p.score;
        return {
          playerId: p.id,
          displayName: p.name,
          team: p.team,
          vestId: p.vestId,
          ready: p.ready,
          score: p.score,
          eliminations: p.eliminations,
          deaths: p.deaths,
          alive: p.alive,
          connected: p.connected,
        };
      })
      .sort((a, b) => b.score - a.score);
    return {
      sessionCode: this.code,
      status: this.status,
      mode: this.rules.mode,
      startedAt: this.startedAt,
      endsAt: this.endsAt,
      serverTime: this.clock(),
      teams,
      scoreboard,
    };
  }

  /** Send a fresh full state to one player, e.g. after a reconnect. */
  sendState(playerId: string): void {
    this.markDirty(playerId);
    this.flush();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private close(s: Shot, outcome: ShotOutcome, notify: boolean, targetPlayerId?: string, zone?: Zone, damage?: number) {
    s.outcome = outcome;
    s.resolvedAt = this.clock();
    if (notify) this.emitEvent({ type: "shot", at: s.resolvedAt, shooterId: s.shooterId, outcome, targetId: targetPlayerId });
    if (notify) {
      this.send(s.shooterId, { type: "shot_result", shotId: s.shotId, outcome, targetPlayerId, zone, damage });
    }
  }

  private emitEvent(e: GameEvent) {
    try {
      this.onEvent?.(e);
    } catch (err) {
      console.warn("game event observer failed", err);
    }
  }


  /** Players a game can hold: two teams of the team size. */
  capacity(): number {
    return this.rules.teams.length * this.rules.maxTeamSize;
  }

  private teamCount(team: string, except?: string) {
    let n = 0;
    for (const p of this.players.values()) if (p.team === team && p.id !== except) n++;
    return n;
  }

  private pickTeam(): string {
    const counts = new Map(this.rules.teams.map((t) => [t, 0]));
    for (const p of this.players.values()) if (counts.has(p.team)) counts.set(p.team, counts.get(p.team)! + 1);
    return [...counts.entries()].sort((a, b) => a[1] - b[1])[0]![0];
  }

  private key(playerId: string, shotId: string) {
    return `${playerId}:${shotId}`;
  }

  private error(playerId: string, code: string, message: string, ref?: string) {
    this.send(playerId, { type: "error", code, message, ref });
  }

  private send(playerId: string, body: ServerMessageBody) {
    this.sink(playerId, body);
  }

  private markDirty(id: string) {
    this.dirty.add(id);
  }

  private markAllDirty() {
    for (const id of this.players.keys()) this.dirty.add(id);
  }

  /** State updates are coalesced: one per affected player per handled message or tick. */
  private flush() {
    if (this.dirty.size === 0) return;
    // Phones get the game without the per-player scoreboard (they show team
    // scores, the clock and their own stats); the big screen asks separately.
    const { scoreboard: _rows, ...game } = this.snapshot();
    for (const id of this.dirty) {
      const self = this.playerState(id);
      const p = this.players.get(id);
      if (self && p?.connected) this.send(id, { type: "state", self, game });
    }
    this.dirty.clear();
  }
}
