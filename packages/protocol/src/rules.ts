import { z } from "zod";

/**
 * Game rules. Owned by the server and sent to clients for display only.
 * All durations are in milliseconds.
 */
export interface GameRules {
  /** Always two teams playing each other: simpler to run, follow and score. */
  mode: "team_deathmatch";
  /** Exactly two team names. */
  teams: string[];
  durationMs: number;
  maxHealth: number;
  damage: { front: number; back: number };
  maxAmmo: number;
  reloadMs: number;
  /** Minimum gap between accepted fires (rate limit). */
  fireCooldownMs: number;
  /** How long after "fire" a decode can still resolve the shot. */
  shotWindowMs: number;
  respawnMs: number;
  friendlyFire: boolean;
  pointsPerHit: number;
  pointsPerElimination: number;
  /**
   * Allow controllers that cannot report trigger presses. Their shots are
   * created from decodes only, so misses cannot be counted. The server
   * records such shots as "implicit" rather than inventing trigger events.
   */
  allowDecodeOnlyControllers: boolean;
  /** Allow players who aim with the phone camera instead of a scanner. */
  allowCameraControllers: boolean;
  /** Allow the on-screen simulator (useful for testing; usually off in real games). */
  allowSimulatorControllers: boolean;
  /**
   * How players get a team:
   *  "vest":    from the vest they register, using vestTeams (kit colours)
   *  "choose":  players pick in the lobby
   *  "balance": the server evens out team sizes
   * The referee can always move a player.
   */
  teamAssignment: "vest" | "choose" | "balance";
  /**
   * Most players per team: 5 makes a 5v5 game of 10. Also sets how many
   * people the booth queue puts in a game.
   */
  maxTeamSize: number;
  /**
   * Give each player a bib number on joining, instead of scanning their own
   * bib. For the "try it" demo, where judges and visitors have no bib.
   */
  autoAssignVests: boolean;
  /** Vest number -> team, for teamAssignment "vest". */
  vestTeams: Record<string, string>;
  /** "count": hits on disconnected players still apply. "ignore": they do not. */
  disconnectPolicy: "count" | "ignore";
  /** Arena targets: targetId -> effect. */
  arenaTargets: Record<string, { effect: "ammo" | "health"; amount: number; cooldownMs: number }>;
}

export const DEFAULT_RULES: GameRules = {
  mode: "team_deathmatch",
  teams: ["red", "blue"],
  durationMs: 10 * 60_000,
  maxHealth: 100,
  damage: { front: 25, back: 34 },
  maxAmmo: 12,
  reloadMs: 3_000,
  fireCooldownMs: 300,
  // Long enough for a held-trigger scanner to find the code (the kit's default
  // attempt window); trigger-release scanners resolve misses sooner anyway.
  shotWindowMs: 3_000,
  respawnMs: 10_000,
  friendlyFire: false,
  pointsPerHit: 10,
  pointsPerElimination: 50,
  allowDecodeOnlyControllers: true,
  allowCameraControllers: true,
  allowSimulatorControllers: true,
  teamAssignment: "balance",
  maxTeamSize: 6,
  autoAssignVests: false,
  vestTeams: {},
  disconnectPolicy: "count",
  arenaTargets: {},
};


/** Validates rule changes from the admin interface. */
export const GameRulesPatch = z
  .object({
    mode: z.literal("team_deathmatch"),
    teams: z.array(z.string().regex(/^[a-z0-9_-]{1,16}$/)).length(2),
    durationMs: z.number().int().min(30_000).max(3 * 60 * 60_000),
    maxHealth: z.number().int().min(1).max(1000),
    damage: z.object({ front: z.number().int().min(0).max(1000), back: z.number().int().min(0).max(1000) }),
    maxAmmo: z.number().int().min(1).max(999),
    reloadMs: z.number().int().min(0).max(60_000),
    fireCooldownMs: z.number().int().min(0).max(10_000),
    shotWindowMs: z.number().int().min(200).max(10_000),
    respawnMs: z.number().int().min(0).max(10 * 60_000),
    friendlyFire: z.boolean(),
    pointsPerHit: z.number().int().min(0).max(10_000),
    pointsPerElimination: z.number().int().min(0).max(10_000),
    allowDecodeOnlyControllers: z.boolean(),
    allowCameraControllers: z.boolean(),
    allowSimulatorControllers: z.boolean(),
    disconnectPolicy: z.enum(["count", "ignore"]),
    teamAssignment: z.enum(["vest", "choose", "balance"]),
    maxTeamSize: z.number().int().min(1).max(50),
    autoAssignVests: z.boolean(),
    vestTeams: z.record(z.string().regex(/^[A-Z0-9]{1,8}$/), z.string().regex(/^[a-z0-9_-]{1,16}$/)),
    arenaTargets: z.record(
      z.string().regex(/^[A-Z0-9]{1,8}$/),
      z.object({
        effect: z.enum(["ammo", "health"]),
        amount: z.number().int().min(1).max(1000),
        cooldownMs: z.number().int().min(0).max(60 * 60_000),
      }),
    ),
  })
  .partial()
  .strict();

