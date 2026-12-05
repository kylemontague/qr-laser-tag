import { createHash, timingSafeEqual } from "node:crypto";
import { RateLimiter } from "../security";

export interface VerifierPrincipal {
  readonly id: string;
  readonly scopes: readonly ["verify:preview", "verify:decide"];
}

export class VerifierAuthError extends Error {
  constructor(readonly code: "unauthorised" | "too_many_attempts", message: string, readonly status: 401 | 429) {
    super(message);
  }
}

const principals = new WeakSet<object>();
const WINDOW_MS = 10 * 60_000;
const MAX_ADDRESSES = 10_000;
const digest = (value: string) => createHash("sha256").update(value).digest();

/** A principal must come from a server-side credential check. */
export function isVerifierPrincipal(value: unknown): value is VerifierPrincipal {
  return !!value && typeof value === "object" && principals.has(value);
}

export interface VerifierAuthOptions {
  staff?: Record<string, string>;
  sharedToken?: string;
}

/** These credentials grant only verification scopes. */
export class VerifierAuth {
  private credentials: Array<{ principal: VerifierPrincipal; digest: Buffer }> = [];
  private failures: RateLimiter;
  private addresses = new Map<string, number>();

  constructor(options: VerifierAuthOptions = {}, private now: () => number = Date.now) {
    this.failures = new RateLimiter(20, WINDOW_MS, now);
    const configured = Object.entries(options.staff ?? {});
    if (options.sharedToken !== undefined) configured.push(["shared-verifier", options.sharedToken]);
    if (configured.length > 256) throw new Error("Too many verifier credentials");
    const seenIds = new Set<string>();
    const seenDigests = new Set<string>();
    for (const [id, token] of configured) {
      if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/.test(id) || seenIds.has(id)) throw new Error("Invalid or duplicate verifier principal");
      if (typeof token !== "string" || !token.length || token.length > 8192 || /\s/.test(token)) throw new Error("Invalid verifier credential");
      const hash = digest(token);
      const key = hash.toString("hex");
      if (seenDigests.has(key)) throw new Error("Each verifier must have a different credential");
      seenIds.add(id);
      seenDigests.add(key);
      const principal: VerifierPrincipal = Object.freeze({ id, scopes: Object.freeze(["verify:preview", "verify:decide"] as const) });
      principals.add(principal);
      this.credentials.push({ principal, digest: hash });
    }
  }

  authenticate(header: string | undefined, address: string): VerifierPrincipal {
    const who = address.slice(0, 200);
    const t = this.now();
    this.sweep(t);
    if (this.failures.blocked(who) || !this.addresses.has(who) && this.addresses.size >= MAX_ADDRESSES) {
      throw new VerifierAuthError("too_many_attempts", "Too many wrong verifier credentials. Wait 10 minutes.", 429);
    }
    const token = typeof header === "string" && header.length <= 8200 ? /^Bearer\s+([^\s]+)$/i.exec(header)?.[1] ?? "" : "";
    const candidate = digest(token);
    let matched: VerifierPrincipal | null = null;
    // Compare every fixed-length digest. Do not reveal a partial token match.
    for (const entry of this.credentials) if (timingSafeEqual(candidate, entry.digest)) matched = entry.principal;
    if (!matched) {
      this.addresses.set(who, t);
      this.failures.allow(who);
      throw new VerifierAuthError("unauthorised", "A verifier credential is required.", 401);
    }
    return matched;
  }

  private sweep(t: number) {
    for (const [key, seen] of this.addresses) if (t - seen > WINDOW_MS) this.addresses.delete(key);
  }
}
