/**
 * Join links. The scoreboard shows one as a QR code in the lobby:
 *
 *   https://lasqr.sigchi.app/join/3D1F57
 *
 * It is an ordinary web address so any phone camera can open it (the page
 * offers the app or the browser), and it carries everything needed to join:
 * the server comes from the address, the game from the path.
 */

export interface JoinTarget {
  /** WebSocket address of the game server, e.g. wss://host/ws */
  serverUrl: string;
  /** Web origin, e.g. https://host */
  origin: string;
  code: string;
}

const CODE = /^[A-Z0-9]{4,12}$/;

export function buildJoinUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/join/${encodeURIComponent(code.toUpperCase())}`;
}

/**
 * Accepts a join link, or the app's own link form
 * qrlasertag://join?url=<encoded join link>. Returns null for anything else,
 * so a scanned vest or random QR code is never mistaken for a game.
 */
export function parseJoinUrl(text: string): JoinTarget | null {
  let raw = text.trim();
  try {
    if (raw.toLowerCase().startsWith("qrlasertag://")) {
      const inner = new URL(raw.replace(/^qrlasertag:\/\//i, "https://app/")).searchParams.get("url");
      if (!inner) return null;
      raw = inner;
    }
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const m = /^\/join\/([^/]+)\/?$/.exec(u.pathname);
    const code = m ? decodeURIComponent(m[1]!).toUpperCase() : "";
    if (!CODE.test(code)) return null;
    return {
      origin: u.origin,
      serverUrl: `${u.protocol === "https:" ? "wss" : "ws"}://${u.host}/ws`,
      code,
    };
  } catch {
    return null;
  }
}

/** Link that opens the app at a join link, for the browser join page. */
export function appJoinLink(joinUrl: string): string {
  return `qrlasertag://join?url=${encodeURIComponent(joinUrl)}`;
}
