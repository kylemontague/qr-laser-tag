/**
 * Printed target codes.
 *
 * A code identifies a physical target and nothing else. It never carries
 * health, team or score: the server maps codes to meaning per session.
 *
 *   Vest:          QLT:V:<vestId>:<F|B>     e.g. QLT:V:07:F
 *   Arena target:  QLT:T:<targetId>         e.g. QLT:T:AMMO1
 *
 * Keep codes short. Fewer characters means a lower QR version (fewer,
 * larger modules), which is what makes long-range scanning work.
 * Use uppercase alphanumerics so QR "alphanumeric mode" can encode them.
 */

export type Zone = "front" | "back";

export type ParsedTarget =
  | { kind: "vest"; vestId: string; zone: Zone }
  | { kind: "arena"; targetId: string }
  | { kind: "unknown"; raw: string };

const ID = /^[A-Z0-9]{1,8}$/;

export function parseTargetCode(raw: string): ParsedTarget {
  const code = raw.trim().toUpperCase();
  const parts = code.split(":");
  if (parts[0] !== "QLT") return { kind: "unknown", raw };

  if (parts[1] === "V" && parts.length === 4) {
    const [, , vestId, side] = parts;
    if (vestId && ID.test(vestId) && (side === "F" || side === "B")) {
      return { kind: "vest", vestId, zone: side === "F" ? "front" : "back" };
    }
  }
  if (parts[1] === "T" && parts.length === 3) {
    const targetId = parts[2];
    if (targetId && ID.test(targetId)) return { kind: "arena", targetId };
  }
  return { kind: "unknown", raw };
}

export function vestCode(vestId: string, zone: Zone): string {
  return `QLT:V:${vestId.toUpperCase()}:${zone === "front" ? "F" : "B"}`;
}

export function arenaCode(targetId: string): string {
  return `QLT:T:${targetId.toUpperCase()}`;
}
