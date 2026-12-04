import type { Cue, LocalCue } from "@qrlt/gateway";

export type PhoneSound = "fire" | "empty" | "damage" | "eliminated" | "respawn" | "game_start" | "game_end" | "pickup";

/** One immediate shot sound on the shooter; confirmed damage on the target. */
export function phoneSoundFor(cue: Cue | LocalCue): PhoneSound | null {
  switch (cue) {
    case "scan":
    case "hit":
    case "elimination":
    case "miss":
    case "reloaded": return null;
    case "rejected": return "empty";
    default: return cue;
  }
}
