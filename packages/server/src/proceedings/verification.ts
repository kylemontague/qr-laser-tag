import { makeCode, normaliseCode } from "./cards";
import { RateLimiter } from "../security";
import { isVerifierPrincipal, type VerifierPrincipal } from "./verifier-auth";

export interface VerificationChallengeRecord {
  code: string;
  eventId: string;
  profileId: string;
  claimRevision: number;
  expiresAt: number;
}
export type VerificationChallengeInput = Pick<VerificationChallengeRecord, "eventId" | "profileId" | "claimRevision">;

export class VerificationError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export interface VerificationChallengeOptions {
  maxChallenges?: number;
  issuePerProfile?: number;
  generateCode?: () => string;
}

const TTL_MS = 10 * 60_000;
const MAX_ADDRESSES = 10_000;
const CODE = /^[0-9A-HJKMNP-TV-Z]{6}$/;

/** Verification challenges cannot restore a profile or start a loaner session. */
export class VerificationChallenges {
  private records = new Map<string, Readonly<VerificationChallengeRecord>>();
  private byProfile = new Map<string, string>();
  private issuance = new Map<string, { since: number; count: number }>();
  private addresses = new Map<string, number>();
  private lookups: RateLimiter;
  private busyCodes = new Set<string>();
  private busyProfiles = new Set<string>();
  private maxChallenges: number;
  private issuePerProfile: number;
  private generateCode: () => string;

  constructor(private now: () => number = Date.now, options: VerificationChallengeOptions = {}) {
    this.maxChallenges = options.maxChallenges ?? 10_000;
    this.issuePerProfile = options.issuePerProfile ?? 5;
    this.generateCode = options.generateCode ?? (() => makeCode(6));
    if (!Number.isSafeInteger(this.maxChallenges) || this.maxChallenges < 1 || this.maxChallenges > 100_000 ||
        !Number.isSafeInteger(this.issuePerProfile) || this.issuePerProfile < 1 || this.issuePerProfile > 100) {
      throw new Error("Invalid verification challenge limits");
    }
    this.lookups = new RateLimiter(30, TTL_MS, now);
  }

  issue(input: VerificationChallengeInput): Readonly<VerificationChallengeRecord> {
    this.validateInput(input);
    const t = this.now();
    this.sweep(t);
    const key = this.profileKey(input.eventId, input.profileId);
    if (this.busyProfiles.has(key)) throw new VerificationError("decision_in_progress", "A verification decision is in progress.", 409);
    const allowance = this.issuance.get(key);
    if (allowance && t - allowance.since <= TTL_MS && allowance.count >= this.issuePerProfile) {
      throw new VerificationError("too_many_codes", "Too many verification codes. Wait 10 minutes.", 429);
    }
    const previous = this.byProfile.get(key);
    if (!previous && this.records.size >= this.maxChallenges || !allowance && this.issuance.size >= this.maxChallenges) {
      throw new VerificationError("verification_busy", "Verification is busy. Try again later.", 503);
    }
    let code: string | null = null;
    for (let attempt = 0; attempt < 100; attempt++) {
      const candidate = this.generateCode();
      if (!CODE.test(candidate)) throw new Error("Verification code generator returned an invalid code");
      if (!this.records.has(candidate)) { code = candidate; break; }
    }
    if (!code) throw new VerificationError("verification_busy", "Verification is busy. Try again later.", 503);
    if (previous) this.records.delete(previous);
    const record = Object.freeze({ ...input, code, expiresAt: t + TTL_MS });
    this.records.set(code, record);
    this.byProfile.set(key, code);
    if (allowance && t - allowance.since <= TTL_MS) allowance.count++;
    else this.issuance.set(key, { since: t, count: 1 });
    return record;
  }

  /** Preview does not consume the code. The route must authenticate staff first. */
  preview(code: string, address: string): Readonly<VerificationChallengeRecord> {
    this.allowLookup(address);
    return this.find(code);
  }

  /** The callback must commit synchronously. A failed decision leaves the code valid. */
  consume<T>(code: string, expectedRevision: number, principal: VerifierPrincipal, apply: (challenge: Readonly<VerificationChallengeRecord>) => T, address?: string): T {
    if (!isVerifierPrincipal(principal) || !principal.scopes.includes("verify:decide")) {
      throw new VerificationError("unauthorised", "A verifier credential is required.", 401);
    }
    if (address !== undefined) this.allowLookup(address);
    const challenge = this.find(code);
    if (!Number.isSafeInteger(expectedRevision) || challenge.claimRevision !== expectedRevision) {
      throw new VerificationError("stale_claim", "The player changed this claim. Ask for a new code.", 409);
    }
    const key = this.profileKey(challenge.eventId, challenge.profileId);
    if (this.busyCodes.has(challenge.code) || this.busyProfiles.has(key)) throw new VerificationError("decision_in_progress", "A verification decision is in progress.", 409);
    this.busyCodes.add(challenge.code);
    this.busyProfiles.add(key);
    try {
      const result = apply(challenge);
      if (result && typeof (result as { then?: unknown }).then === "function") {
        throw new Error("Verification decisions must commit synchronously");
      }
      this.records.delete(challenge.code);
      this.byProfile.delete(key);
      return result;
    } finally {
      this.busyCodes.delete(challenge.code);
      this.busyProfiles.delete(key);
    }
  }

  /** Keep only a challenge that still covers this exact claim revision. */
  invalidateProfile(eventId: string, profileId: string, exceptRevision?: number, expectedCode?: string): number {
    const key = this.profileKey(eventId, profileId);
    const code = this.byProfile.get(key);
    const record = code ? this.records.get(code) : null;
    if (!record || record.claimRevision === exceptRevision || expectedCode !== undefined && record.code !== normaliseCode(expectedCode)) return 0;
    if (this.busyProfiles.has(key)) throw new VerificationError("decision_in_progress", "A verification decision is in progress.", 409);
    this.records.delete(code!);
    this.byProfile.delete(key);
    return 1;
  }

  private find(input: string): Readonly<VerificationChallengeRecord> {
    this.sweep(this.now());
    const code = typeof input === "string" && input.length <= 40 ? normaliseCode(input) : "";
    const record = CODE.test(code) ? this.records.get(code) : null;
    if (!record) throw new VerificationError("bad_code", "That verification code expired or was already used.", 404);
    return record;
  }

  private allowLookup(address: string) {
    const who = address.slice(0, 200);
    const t = this.now();
    this.sweep(t);
    if (!this.addresses.has(who) && this.addresses.size >= MAX_ADDRESSES || !this.lookups.allow(who)) {
      throw new VerificationError("too_many_attempts", "Too many code attempts. Wait 10 minutes.", 429);
    }
    this.addresses.set(who, t);
  }

  private validateInput(input: VerificationChallengeInput) {
    this.profileKey(input.eventId, input.profileId);
    if (!Number.isSafeInteger(input.claimRevision) || input.claimRevision < 0) throw new VerificationError("bad_revision", "Invalid claim revision.");
  }

  private profileKey(eventId: string, profileId: string) {
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(eventId) || !/^[A-Za-z0-9:_-]{1,128}$/.test(profileId)) {
      throw new VerificationError("bad_profile", "Invalid verification profile.");
    }
    return `${eventId}\0${profileId}`;
  }

  private sweep(t: number) {
    for (const [code, record] of this.records) {
      if (record.expiresAt <= t && !this.busyCodes.has(code)) {
        this.records.delete(code);
        this.byProfile.delete(this.profileKey(record.eventId, record.profileId));
      }
    }
    for (const [key, item] of this.issuance) if (t - item.since > TTL_MS) this.issuance.delete(key);
    for (const [key, seen] of this.addresses) if (t - seen > TTL_MS) this.addresses.delete(key);
  }
}
