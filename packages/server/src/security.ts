import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Security helpers kept in one place: the referee token, which client
 * address to trust, rate limits, and the headers every response carries.
 */

const PLACEHOLDER_TOKENS = new Set(["change-me", "changeme", "password", "admin", "secret", "token", "referee"]);

/**
 * The referee token from the environment. An unset or empty token gets a
 * random one (printed at startup); the template's placeholder and other
 * well-known values are refused, so a deployment can't run with them.
 */
export function adminTokenFrom(value: string | undefined): { token: string; generated: boolean; weak: boolean } {
  const v = (value ?? "").trim();
  if (!v) return { token: randomBytes(18).toString("base64url"), generated: true, weak: false };
  if (PLACEHOLDER_TOKENS.has(v.toLowerCase())) {
    throw new Error(`ADMIN_TOKEN is still a placeholder ("${v}"). Set a long random value, for example from: openssl rand -hex 24`);
  }
  return { token: v, generated: false, weak: v.length < 12 };
}

/**
 * The client's address. Behind our reverse proxy (TRUST_PROXY=1), Caddy
 * replaces X-Forwarded-For with the address it saw, so the last entry is
 * reliable; otherwise the header could be forged, so we use the socket.
 */
export function clientAddress(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1]!;
  }
  return req.socket.remoteAddress ?? "unknown";
}

/** Counts events per key in a fixed window; `allow` says whether one more is permitted. */
export class RateLimiter {
  private counts = new Map<string, { n: number; since: number }>();
  constructor(
    private max: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  /** Records an attempt; false once the key has used up its allowance for this window. */
  allow(key: string): boolean {
    const t = this.now();
    const c = this.counts.get(key);
    if (!c || t - c.since > this.windowMs) {
      if (this.counts.size > 10_000) this.sweep(t);
      this.counts.set(key, { n: 1, since: t });
      return true;
    }
    c.n++;
    return c.n <= this.max;
  }

  /** Whether the key is currently over its allowance (without recording an attempt). */
  blocked(key: string): boolean {
    const c = this.counts.get(key);
    return !!c && this.now() - c.since <= this.windowMs && c.n >= this.max;
  }

  private sweep(t: number) {
    for (const [k, c] of this.counts) if (t - c.since > this.windowMs) this.counts.delete(k);
  }
}

/** Headers for every response. */
export function baseHeaders(res: ServerResponse) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=(), payment=(), usb=()");
}

const scriptHashes = new Map<string, string[]>();

/**
 * Content Security Policy for one of our HTML pages. Scripts may only come
 * from this server or be one of the page's own inline scripts (allowed by
 * their SHA-256 hash), so injected markup can't run code.
 */
export function contentSecurityPolicy(file: string, html: string, host: string | undefined): string {
  let hashes = scriptHashes.get(file);
  if (!hashes) {
    hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1]!).digest("base64")}'`);
    scriptHashes.set(file, hashes);
  }
  const ws = host && /^[\w.:\-[\]]+$/.test(host) ? ` ws://${host} wss://${host}` : "";
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self'${ws}`,
    "media-src 'self' blob:",
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

/**
 * Whether an address is private, local or otherwise not on the public
 * internet (loopback, private ranges, link-local including cloud metadata
 * at 169.254.169.254, carrier-grade NAT, multicast, and their IPv6 forms).
 */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  const m = v4.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6);
}

/**
 * Fetch from the public internet only: https, every address the name
 * resolves to is public, and each redirect is checked the same way.
 */
export async function fetchPublic(
  url: string,
  init: RequestInit & { lookup?: (host: string) => Promise<string[]> } = {},
  redirects = 3,
): Promise<Response> {
  const { lookup = defaultLookup, ...rest } = init;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("That isn't a valid address.");
  }
  if (u.protocol !== "https:") throw new Error("Only https:// addresses can be fetched.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addresses = /^[\d.]+$|:/.test(host) ? [host] : await lookup(host);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error("That address is on a private or local network, so it can't be fetched.");
  const r = await fetch(u, { ...rest, redirect: "manual" });
  if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
    if (redirects <= 0) throw new Error("Too many redirects.");
    return fetchPublic(new URL(r.headers.get("location")!, u).toString(), init, redirects - 1);
  }
  return r;
}

async function defaultLookup(host: string): Promise<string[]> {
  const { lookup } = await import("node:dns/promises");
  return (await lookup(host, { all: true })).map((a) => a.address);
}
