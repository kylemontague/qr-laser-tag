import { parseJoinUrl } from "@qrlt/protocol";

/**
 * Every QR code and link the app understands:
 *   /join/<game>     a game's join code
 *   /queue/<event>   the booth queue on the scoreboard
 *   /card/<code>     a player card (for a booth phone) or a recovery code
 */
export type AppLink =
  | { kind: "join"; serverUrl: string; code: string }
  | { kind: "queue"; origin: string; eventId: string }
  | { kind: "card"; origin: string; code: string };

export function parseAppLink(text: string): AppLink | null {
  const join = parseJoinUrl(text);
  if (join) return { kind: "join", serverUrl: join.serverUrl, code: join.code };
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const [first, second] = u.pathname.split("/").filter(Boolean);
  if (!second) return null;
  if (first === "queue" && /^EV[0-9A-F]{4}$/i.test(second)) return { kind: "queue", origin: u.origin, eventId: second.toUpperCase() };
  if (first === "card") return { kind: "card", origin: u.origin, code: decodeURIComponent(second) };
  return null;
}

export const wsUrlFor = (origin: string) => `${origin.replace(/^http/, "ws")}/ws`;
export const originFor = (wsUrl: string) => wsUrl.replace(/^ws(s?):\/\//, "http$1://").replace(/\/ws$/, "");
