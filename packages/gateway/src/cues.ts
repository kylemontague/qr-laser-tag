import type { ServerMessage } from "@qrlt/protocol";

/** Feedback the phone (and scanner, where supported) should play for a server message. */
export type Cue =
  | "hit"
  | "elimination"
  | "miss"
  | "empty"
  | "rejected"
  | "damage"
  | "eliminated"
  | "respawn"
  | "reloaded"
  | "game_start"
  | "game_end"
  | "pickup";

export function cueFor(m: ServerMessage): Cue | null {
  switch (m.type) {
    case "shot_rejected":
      return m.reason === "no_ammo" ? "empty" : m.reason === "cooldown" ? null : "rejected";
    case "shot_result":
      if (m.outcome === "hit") return "hit";
      if (m.outcome === "eliminated") return "elimination";
      if (m.outcome === "pickup") return "pickup";
      if (m.outcome === "miss" || m.outcome === "unknown_target") return "miss";
      return null;
    case "damage_received":
      return m.eliminated ? "eliminated" : "damage";
    case "respawned":
      return "respawn";
    case "game_event":
      return m.event === "started" ? "game_start" : "game_end";
    default:
      return null;
  }
}
