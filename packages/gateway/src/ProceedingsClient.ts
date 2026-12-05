import { CandidateEntry, CandidateSearchResult, PaperSelection, ProfileSummary, VerificationChallenge, type ClaimDraft, type ProfilePreferences } from "@qrlt/protocol";
import type { KeyValueStore } from "./GameClient";

export interface AuthorIdentityView {
  id: string; version: number; createdAt: number;
  entries: Array<PaperSelection & { linkedAt: number; method: "player" | "staff" | "importedId" | "orcid" }>;
  consent: { agreed: boolean; textVersion: string; at: number; withdrawnAt: number | null };
}
export interface AuthorResearch { enabled: boolean; text: string | null; textVersion: string | null }
export interface AuthorSession { identity: AuthorIdentityView; research: AuthorResearch; profile?: ProfileSummary }

let probeSequence = 0;
const NO_RESEARCH: AuthorResearch = { enabled: false, text: null, textVersion: null };
const object = (value: unknown): value is Record<string, any> => !!value && typeof value === "object" && !Array.isArray(value);

function identityView(value: unknown): AuthorIdentityView {
  if (!object(value) || !/^AU-[A-F0-9]{24}$/.test(value.id) || !Number.isSafeInteger(value.version) || value.version < 0 ||
      !Number.isSafeInteger(value.createdAt) || value.createdAt < 0 || !Array.isArray(value.entries) || value.entries.length > 40 || !object(value.consent) ||
      typeof value.consent.agreed !== "boolean" || typeof value.consent.textVersion !== "string" || value.consent.textVersion.length > 40 ||
      !Number.isSafeInteger(value.consent.at) || !(value.consent.withdrawnAt === null || Number.isSafeInteger(value.consent.withdrawnAt))) {
    throw new Error("The server returned an invalid author identity.");
  }
  return {
    id: value.id, version: value.version, createdAt: value.createdAt,
    entries: value.entries.map((entry: any) => {
      const selection = PaperSelection.parse(entry);
      if (!Number.isSafeInteger(entry.linkedAt) || entry.linkedAt < 0 || !["player", "staff", "importedId", "orcid"].includes(entry.method)) {
        throw new Error("The server returned an invalid author link.");
      }
      return { ...selection, linkedAt: entry.linkedAt, method: entry.method };
    }),
    consent: { agreed: value.consent.agreed, textVersion: value.consent.textVersion, at: value.consent.at, withdrawnAt: value.consent.withdrawnAt },
  };
}

/** Private profile requests send only credentials for this server and event. */
export class ProceedingsClient {
  readonly origin: string;
  private authorKey: string;
  private memoryCredential: string | null = null;
  private restored: Promise<AuthorSession | null> | null = null;
  private lastResearch = NO_RESEARCH;

  constructor(origin: string, readonly eventId: string, private token: string, private store?: KeyValueStore) {
    const address = new URL(origin);
    if (!["http:", "https:"].includes(address.protocol) || address.username || address.password) throw new Error("Invalid profile server address.");
    this.origin = address.origin;
    // ASCII hex keeps this key valid in native SecureStore too.
    this.authorKey = `qrlt.author.${[...this.origin].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}`;
  }

  private async fetchRequest(path: string, method: string, body?: unknown, signal?: AbortSignal, authorCredential?: string) {
    const response = await fetch(`${this.origin}/api/events/${encodeURIComponent(this.eventId)}/${path}`, {
      method, signal, redirect: "error", headers: { "content-type": "application/json", "x-profile-token": this.token,
        ...(authorCredential ? { "x-author-token": authorCredential } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail ?? data.error ?? "The request failed.");
    return data;
  }

  async request(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<any> {
    return this.fetchRequest(path, method, body, signal);
  }
  async profile() { return ProfileSummary.parse((await this.request("profile")).profile); }
  async save(claim: ClaimDraft, preferences: ProfilePreferences) {
    await this.restoreAuthor();
    const profile = ProfileSummary.parse((await this.request("profile", "POST", { claim, preferences })).profile);
    if (await this.hasAuthorCredential()) return (await this.linkAuthor()).profile ?? profile;
    return profile;
  }
  async search(q: string, institution = "", title = false, cursor?: string, signal?: AbortSignal) {
    return CandidateSearchResult.parse(await this.request(`people?format=candidates&q=${encodeURIComponent(q)}&institution=${encodeURIComponent(institution)}&by=${title ? "title" : "name"}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, "GET", undefined, signal));
  }
  async entry(editionKey: string, personId: number): Promise<CandidateEntry> {
    return CandidateEntry.parse((await this.request(`people/entry?editionKey=${encodeURIComponent(editionKey)}&personId=${personId}`)).entry);
  }
  async challenge() { return VerificationChallenge.parse(await this.request("profile/verification", "POST", {})); }
  async cancelChallenge(code?: string) { await this.request("profile/verification", "DELETE", { code }); }

  async hasAuthorCredential(): Promise<boolean> { return !!await this.authorCredential(); }

  /** Restore only an identity this device already owns. Do not create one here. */
  restoreAuthor(): Promise<AuthorSession | null> {
    if (!this.restored) this.restored = this.hasAuthorCredential().then((owned) => owned ? this.linkAuthor() : null)
      .catch((error) => { this.restored = null; throw error; });
    return this.restored;
  }

  async author(): Promise<AuthorSession> { return this.authorSession(await this.ownerRequest("", "GET")); }

  /** The player explicitly asks to remember links on this server. */
  async linkAuthor(): Promise<AuthorSession> {
    await this.probeStorage();
    const data = await this.ownerRequest("", "POST", {});
    const session = this.authorSession(data);
    if (data.credential !== undefined) await this.rememberCredential(data.credential);
    return session;
  }

  async setResearchConsent(expectedVersion: number, agreed: boolean, textVersion: string): Promise<AuthorIdentityView> {
    return identityView((await this.ownerRequest("consent", "POST", { expectedVersion, agreed, textVersion })).identity);
  }

  async removeAuthorEntry(expectedVersion: number, editionKey: string, personId: number): Promise<AuthorSession> {
    const data = await this.ownerRequest("entries", "DELETE", { expectedVersion, editionKey, personId });
    const session = this.authorSession(data);
    return session.profile ? session : { ...session, profile: await this.profile() };
  }

  async issueAuthorTransfer(): Promise<{ code: string; expiresAt: number }> {
    const data = await this.ownerRequest("transfer", "POST", {});
    if (typeof data.code !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(data.code) || !Number.isFinite(data.expiresAt)) throw new Error("The server returned an invalid transfer code.");
    return { code: data.code, expiresAt: data.expiresAt };
  }

  async redeemAuthorTransfer(code: string): Promise<AuthorSession> {
    await this.probeStorage();
    const data = await this.ownerRequest("transfer-redeem", "POST", { code: code.trim() });
    const session = this.authorSession(data);
    await this.rememberCredential(data.credential);
    this.restored = null;
    const fresh = await this.author();
    return { ...fresh, profile: session.profile };
  }

  private async ownerRequest(suffix: "" | "consent" | "entries" | "transfer" | "transfer-redeem", method: string, body?: unknown) {
    return this.fetchRequest(`profile/author${suffix ? `/${suffix}` : ""}`, method, body, undefined, await this.authorCredential() ?? undefined);
  }

  private async authorCredential(): Promise<string | null> {
    if (this.memoryCredential) return this.memoryCredential;
    return await this.store?.get(this.authorKey) ?? null;
  }

  private async probeStorage() {
    if (!this.store) throw new Error("This device cannot keep an author ownership credential. You can still play and verify papers.");
    const probeKey = `${this.authorKey}.probe.${++probeSequence}`;
    const probe = `storage-check-${Date.now()}`;
    await this.store.set(probeKey, probe);
    const read = await this.store.get(probeKey);
    await this.store.set(probeKey, null);
    if (read !== probe) throw new Error("Author ownership could not be saved on this device. Enable local storage before remembering links.");
  }

  private async rememberCredential(value: unknown) {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{32,100}$/.test(value)) throw new Error("The server returned an invalid ownership credential.");
    this.memoryCredential = value;
    if (!this.store) throw new Error("Author ownership cannot be saved on this device.");
    await this.store.set(this.authorKey, value);
    if (await this.store.get(this.authorKey) !== value) throw new Error("Author ownership could not be saved. Keep this screen open and transfer it to another device.");
  }

  private authorSession(data: any): AuthorSession {
    const identity = identityView(data.identity);
    if (object(data.research) && typeof data.research.enabled === "boolean" && (data.research.text === null || typeof data.research.text === "string") &&
        (data.research.textVersion === null || typeof data.research.textVersion === "string")) this.lastResearch = {
      enabled: data.research.enabled && !!data.research.text && !!data.research.textVersion, text: data.research.text, textVersion: data.research.textVersion,
    };
    return { identity, research: this.lastResearch, ...(data.profile ? { profile: ProfileSummary.parse(data.profile) } : {}) };
  }
}
