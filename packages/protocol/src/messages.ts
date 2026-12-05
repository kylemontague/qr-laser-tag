import { ClaimView } from "./proceedings";
import { z } from "zod";

/**
 * Game protocol v1: phone <-> server.
 *
 * Transport-independent JSON messages. Every message has:
 *   v    protocol version
 *   id   unique message id (used for duplicate suppression)
 *   type discriminator
 *
 * Player identity is never sent by the client; the server derives it from
 * the authenticated connection. Client timestamps are diagnostic only.
 */

import { PROTOCOL_VERSION } from "./version";
import { EventTheme } from "./theme";

const base = { v: z.literal(PROTOCOL_VERSION), id: z.string().min(1).max(64) };
const shotId = z.string().min(1).max(64);

// ---------------------------------------------------------------------------
// Capabilities (negotiated, never assumed)
// ---------------------------------------------------------------------------

export const ControllerCapabilities = z.object({
  /** Controller reports trigger presses independently of successful reads. */
  triggerPress: z.boolean(),
  /** Controller reports trigger release. */
  triggerRelease: z.boolean(),
  /** Controller reports "scan cycle ended without a decode". */
  scanFailed: z.boolean(),
  /** Device commands the controller accepts, e.g. "sound", "scanMode", "beep". */
  commands: z.array(z.string()).max(32),
  /** "scanner" for physical hardware, "camera" for the phone camera fallback. */
  source: z.enum(["scanner", "camera", "simulator"]),
});
export type ControllerCapabilities = z.infer<typeof ControllerCapabilities>;

// ---------------------------------------------------------------------------
// Client -> server
// ---------------------------------------------------------------------------

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("join"),
    sessionCode: z.string().min(4).max(12),
    displayName: z.string().min(1).max(32),
    /** Present when resuming after a disconnect. */
    resumeToken: z.string().max(128).optional(),
    /**
     * Profile tokens this device holds (one per conference event). The server
     * uses the one for this game's event, or makes a new profile, so every
     * player's games go into their history.
     */
    profileTokens: z.array(z.string().max(64)).max(10).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("controller_status"),
    connected: z.boolean(),
    capabilities: ControllerCapabilities,
    battery: z.number().min(0).max(100).optional(),
  }),
  z.object({ ...base, type: z.literal("register_vest"), vestId: z.string().min(1).max(8) }),
  z.object({ ...base, type: z.literal("ready"), ready: z.boolean() }),
  /**
   * Proceedings mode: create or update this player's profile for the game's
   * conference event (link an author, topic, custom lines). `token` updates
   * an existing profile held by the device.
   */
  z.object({
    ...base,
    type: z.literal("profile_set"),
    token: z.string().max(64).nullable().optional(),
    personId: z.number().int().nullable(),
    displayName: z.string().max(40).optional(),
    topic: z.string().max(40).nullable().optional(),
    customCalling: z.string().max(90).nullable().optional(),
    customLast: z.string().max(90).nullable().optional(),
    /** Entries in the event's archive of past programmes that the player confirms are theirs. */
    archive: z.array(z.object({ programmeId: z.string().max(16), personId: z.number().int() })).max(20).optional(),
    /** Self-declared: first time at this conference. */
    firstTime: z.boolean().optional(),
    /** A contribution in this year's programme the player recommends. */
    championId: z.number().int().nullable().optional(),
  }),
  /** Reattach a profile the device created in an earlier game of the same event. */
  z.object({ ...base, type: z.literal("profile_use"), token: z.string().min(1).max(64) }),
  /** Only when the referee lets players choose their team, before the start. */
  z.object({ ...base, type: z.literal("choose_team"), team: z.string().min(1).max(16) }),
  z.object({ ...base, type: z.literal("fire"), shotId, clientTime: z.number().optional() }),
  z.object({
    ...base,
    type: z.literal("target_detected"),
    shotId,
    code: z.string().min(1).max(64),
    clientTime: z.number().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("shot_ended"),
    shotId,
    reason: z.enum(["released", "timeout", "scan_failed", "scan_complete"]),
  }),
  z.object({ ...base, type: z.literal("action"), action: z.enum(["reload"]) }),
  z.object({
    ...base,
    type: z.literal("command_result"),
    commandId: z.string().max(64),
    status: z.enum(["confirmed", "unverified", "unsupported", "failed"]),
    detail: z.string().max(200).optional(),
  }),
  z.object({ ...base, type: z.literal("heartbeat") }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;
export type ClientMessageType = ClientMessage["type"];

// ---------------------------------------------------------------------------
// Server -> client
// ---------------------------------------------------------------------------

export const RejectReason = z.enum([
  "not_running",
  "not_ready",
  "eliminated",
  "no_ammo",
  "reloading",
  "cooldown",
  "controller_required",
]);
export type RejectReason = z.infer<typeof RejectReason>;

export const ShotOutcome = z.enum([
  "hit",
  "eliminated", // hit that eliminated the target
  "miss",
  "friendly", // team-mate; no damage
  "self",
  "target_down", // target already eliminated / respawning
  "unknown_target",
  "pickup",
  "expired", // decode arrived after the shot window closed
]);
export type ShotOutcome = z.infer<typeof ShotOutcome>;

export const PlayerState = z.object({
  playerId: z.string(),
  displayName: z.string(),
  team: z.string(),
  vestId: z.string().nullable(),
  health: z.number(),
  maxHealth: z.number(),
  ammo: z.number(),
  maxAmmo: z.number(),
  score: z.number(),
  hits: z.number(),
  eliminations: z.number(),
  deaths: z.number(),
  shotsFired: z.number(),
  alive: z.boolean(),
  respawnAt: z.number().nullable(),
  reloadingUntil: z.number().nullable(),
  ready: z.boolean(),
  connected: z.boolean(),
  controllerReady: z.boolean(),
  controller: z.object({ source: z.enum(["scanner", "camera", "simulator"]), decodeOnly: z.boolean() }).nullable(),
});
export type PlayerState = z.infer<typeof PlayerState>;

export const GameStatus = z.enum(["lobby", "running", "ended"]);

export const ScoreboardEntry = PlayerState.pick({
  playerId: true,
  displayName: true,
  team: true,
  vestId: true,
  ready: true,
  score: true,
  eliminations: true,
  deaths: true,
  alive: true,
  connected: true,
});
export type ScoreboardEntry = z.infer<typeof ScoreboardEntry>;

export const GameSnapshot = z.object({
  sessionCode: z.string(),
  status: GameStatus,
  mode: z.string(),
  startedAt: z.number().nullable(),
  endsAt: z.number().nullable(),
  serverTime: z.number(),
  teams: z.record(z.string(), z.number()), // team -> score
  /**
   * Every player's row. Only in snapshots for the big-screen scoreboard
   * (/api/sessions/:code/snapshot); left out of the state messages phones
   * receive, which never show it, to keep them small.
   */
  scoreboard: z.array(ScoreboardEntry).optional(),
});
export type GameSnapshot = z.infer<typeof GameSnapshot>;

export const ProfileWork = z.object({
  title: z.string(),
  type: z.string(),
  award: z.string().nullable(),
  link: z.string(),
  talk: z.object({ when: z.string(), room: z.string().nullable(), status: z.enum(["upcoming", "soon", "during", "past"]) }).nullable(),
  /** For past papers, e.g. "CSCW 2025". */
  venue: z.string().nullable().optional(),
});
export type ProfileWork = z.infer<typeof ProfileWork>;

const CustomLineState = z.object({ text: z.string(), status: z.enum(["pending", "approved", "rejected"]) }).nullable();

export const ProfileSummary = z.object({
  claim: ClaimView.optional(),
  authorIdentityId: z.string().optional(),
  displayName: z.string(),
  personId: z.number().nullable(),
  institution: z.string().nullable(),
  topic: z.string().nullable(),
  suggestedTopic: z.string().nullable(),
  works: z.array(ProfileWork),
  verified: z.boolean(),
  custom: z.object({ calling: CustomLineState, last: CustomLineState }),
  archive: z.array(z.object({ programmeId: z.string(), personId: z.number(), source: z.string(), name: z.string(), institution: z.string().nullable() })),
  firstTime: z.boolean(),
  champion: z.object({ id: z.number(), title: z.string(), when: z.string(), room: z.string().nullable() }).nullable(),
});
export type ProfileSummary = z.infer<typeof ProfileSummary>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("welcome"),
    playerId: z.string(),
    resumeToken: z.string(),
    resumed: z.boolean(),
    rules: z.record(z.string(), z.unknown()),
    /** The conference event this game belongs to, when proceedings mode is on. */
    event: z.object({ id: z.string(), name: z.string(), hasProgramme: z.boolean(), demo: z.boolean().optional(), theme: EventTheme.optional() }).nullable().optional(),
  }),
  z.object({ ...base, type: z.literal("profile"), token: z.string(), profile: ProfileSummary }),
  z.object({
    ...base,
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
    ref: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal("shot_accepted"), shotId, ammo: z.number(), implicit: z.boolean() }),
  z.object({ ...base, type: z.literal("shot_rejected"), shotId, reason: RejectReason }),
  z.object({
    ...base,
    type: z.literal("shot_result"),
    shotId,
    outcome: ShotOutcome,
    targetPlayerId: z.string().optional(),
    zone: z.enum(["front", "back"]).optional(),
    damage: z.number().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("damage_received"),
    fromPlayerId: z.string(),
    fromName: z.string(),
    zone: z.enum(["front", "back"]),
    damage: z.number(),
    health: z.number(),
    eliminated: z.boolean(),
  }),
  z.object({ ...base, type: z.literal("respawned"), health: z.number() }),
  z.object({ ...base, type: z.literal("state"), self: PlayerState, game: GameSnapshot }),
  z.object({
    ...base,
    type: z.literal("controller_command"),
    commandId: z.string(),
    command: z.string(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({ ...base, type: z.literal("game_event"), event: z.enum(["started", "ended"]), at: z.number() }),
  z.object({ ...base, type: z.literal("heartbeat"), serverTime: z.number() }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
export type ServerMessageType = ServerMessage["type"];

/** Distributive Omit so each union member keeps its own fields. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ServerMessageBody = DistributiveOmit<ServerMessage, "v" | "id">;
export type ClientMessageBody = DistributiveOmit<ClientMessage, "v" | "id">;

export type ParseResult<T> = { ok: true; msg: T } | { ok: false; error: string };

export function parseClientMessage(data: unknown): ParseResult<ClientMessage> {
  return parseWith(ClientMessage, data);
}

export function parseServerMessage(data: unknown): ParseResult<ServerMessage> {
  return parseWith(ServerMessage, data);
}

function parseWith<T>(schema: z.ZodType<T>, data: unknown): ParseResult<T> {
  let value = data;
  if (typeof data === "string") {
    try {
      value = JSON.parse(data);
    } catch {
      return { ok: false, error: "invalid_json" };
    }
  }
  const r = schema.safeParse(value);
  return r.success ? { ok: true, msg: r.data } : { ok: false, error: r.error.issues[0]?.message ?? "invalid" };
}
