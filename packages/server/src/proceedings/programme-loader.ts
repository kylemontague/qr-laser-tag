import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { fetchPublic, isPrivateAddress } from "../security";

export const PROGRAMME_LIMIT_BYTES = 60 * 1024 * 1024;
export const PROGRAMME_TIMEOUT_MS = 30_000;
export const VERSION_POLL_MS = 30_000;

export interface ProgrammeKnownSource {
  revision?: number | null;
  hash?: string | null;
  etag?: string | null;
}

export interface LoadedProgrammeSource {
  kind: "url";
  url: string;
  revision: number | null;
  generatedAt: string | null;
  edition: string | null;
  hash: string | null;
  etag: string | null;
  revisionUrl: string | null;
  checkedAt: number;
}

export interface ProgrammeLoadOptions {
  known?: ProgrammeKnownSource;
  expectedEdition?: string;
  /** Known publisher feeds must not silently become versionless. */
  expectVersion?: boolean;
  signal?: AbortSignal;
}

export type ProgrammeLoadResult =
  | { status: "loaded"; raw: unknown; bytes: Uint8Array; source: LoadedProgrammeSource; fromCache: boolean }
  | { status: "unchanged"; reason: "revision" | "hash" | "not-modified"; source: LoadedProgrammeSource; fromCache: boolean }
  | { status: "throttled"; retryAt: number };

export class ProgrammeLoadError extends Error {
  constructor(
    readonly code: "bad_url" | "bad_version" | "bad_json" | "too_large" | "timeout" | "fetch_failed" | "revision_regression",
    message: string,
    readonly retryAt?: number,
  ) { super(message); }
}

interface FeedVersion {
  edition: string;
  revision: number;
  generatedAt: string;
  revisionUrl: string;
}
interface VersionEntry {
  startedAt: number;
  promise: Promise<FeedVersion | null>;
}
interface BodyEntry {
  bytes: Uint8Array;
  hash: string;
  etag: string | null;
  checkedAt: number;
}
interface BodyReply {
  entry: BodyEntry | null;
  notModified: boolean;
  fromCache: boolean;
  etag: string | null;
}

export interface ProgrammeLoaderOptions {
  fetch?: typeof fetchPublic;
  now?: () => number;
  timeoutMs?: number;
  maxProgrammeBytes?: number;
  maxVersionBytes?: number;
  maxCacheBytes?: number;
}

/** Remove only our cache-busting parameters from the shared feed key. */
export function canonicalFeedUrl(input: string): string {
  const url = safeUrl(input);
  url.hash = "";
  url.searchParams.delete("t");
  url.searchParams.delete("_qrlt_ts");
  url.searchParams.sort();
  return url.toString();
}

function safeUrl(input: string): URL {
  let url: URL;
  try { url = new URL(input); }
  catch { throw new ProgrammeLoadError("bad_url", "Give a valid HTTPS programme address."); }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new ProgrammeLoadError("bad_url", "Programme addresses must use HTTPS without credentials.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isPrivateAddress(host)) {
    throw new ProgrammeLoadError("bad_url", "Programme addresses must not use a private or local network.");
  }
  return url;
}

/** Share one instance across events and all import/refresh routes. */
export class ProgrammeLoader {
  private readonly fetcher: typeof fetchPublic;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly maxVersionBytes: number;
  private readonly maxCacheBytes: number;
  private readonly versions = new Map<string, VersionEntry>();
  private readonly bodies = new Map<string, BodyEntry>();
  private readonly bodyFlights = new Map<string, Promise<BodyReply>>();
  private cachedBytes = 0;

  constructor(options: ProgrammeLoaderOptions = {}) {
    this.fetcher = options.fetch ?? fetchPublic;
    this.now = options.now ?? Date.now;
    this.timeoutMs = Math.min(PROGRAMME_TIMEOUT_MS, Math.max(1, options.timeoutMs ?? PROGRAMME_TIMEOUT_MS));
    this.maxBytes = Math.min(PROGRAMME_LIMIT_BYTES, Math.max(1, options.maxProgrammeBytes ?? PROGRAMME_LIMIT_BYTES));
    this.maxVersionBytes = Math.min(256 * 1024, Math.max(1, options.maxVersionBytes ?? 64 * 1024));
    this.maxCacheBytes = Math.max(0, Math.min(128 * 1024 * 1024, options.maxCacheBytes ?? 64 * 1024 * 1024));
  }

  async load(input: string, options: ProgrammeLoadOptions = {}): Promise<ProgrammeLoadResult> {
    const url = canonicalFeedUrl(input);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new ProgrammeLoadError("timeout", "Programme download timed out.")), this.timeoutMs);
    const abort = () => controller.abort(options.signal?.reason);
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener("abort", abort, { once: true });
    try {
      return await abortable(this.loadWithin(url, options, this.now() + this.timeoutMs, controller.signal), controller.signal);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
    }
  }

  private async loadWithin(url: string, options: ProgrammeLoadOptions, deadline: number, signal: AbortSignal): Promise<ProgrammeLoadResult> {
    signal.throwIfAborted();
    const latest = new URL(url).pathname.endsWith("/latest.json");
    const versionReply = latest ? this.version(url, deadline) : null;
    if (versionReply === "busy") return { status: "throttled", retryAt: this.now() + VERSION_POLL_MS };
    const version = versionReply ? await versionReply.entry.promise : null;
    signal.throwIfAborted();
    const cachedVersion = versionReply ? versionReply.fromCache : false;
    if (!version && options.expectVersion) {
      throw new ProgrammeLoadError("bad_version", "This feed did not provide version metadata.");
    }
    if (version && options.expectedEdition && version.edition !== options.expectedEdition.toLowerCase()) {
      throw new ProgrammeLoadError("bad_version", "The feed edition does not match the selected programme.");
    }
    if (version && options.known?.revision != null && version.revision < options.known.revision) {
      throw new ProgrammeLoadError("revision_regression", "The feed revision moved backwards. Ask a referee to review it.");
    }
    const source: LoadedProgrammeSource = {
      kind: "url", url, revision: version?.revision ?? null, generatedAt: version?.generatedAt ?? null,
      edition: version?.edition ?? null, hash: options.known?.hash ?? null, etag: options.known?.etag ?? null,
      revisionUrl: version?.revisionUrl ?? null, checkedAt: this.now(),
    };
    if (version && options.known?.revision === version.revision) {
      return { status: "unchanged", reason: "revision", source, fromCache: cachedVersion };
    }
    const body = await this.body(version?.revisionUrl ?? url, !!version, options.known?.etag ?? null, deadline);
    signal.throwIfAborted();
    source.checkedAt = body.entry?.checkedAt ?? this.now();
    source.etag = body.etag;
    if (body.notModified) {
      if (!options.known?.hash) throw new ProgrammeLoadError("fetch_failed", "The feed returned no programme for a first import.");
      return { status: "unchanged", reason: "not-modified", source, fromCache: body.fromCache };
    }
    const entry = body.entry!;
    source.hash = entry.hash;
    if (options.known?.hash === entry.hash) {
      return { status: "unchanged", reason: "hash", source, fromCache: body.fromCache };
    }
    return { status: "loaded", raw: parseJson(entry.bytes), bytes: entry.bytes.slice(), source, fromCache: body.fromCache };
  }

  private version(url: string, deadline: number): { entry: VersionEntry; fromCache: boolean } | "busy" {
    const now = this.now();
    const cached = this.versions.get(url);
    if (cached && now - cached.startedAt < VERSION_POLL_MS) return { entry: cached, fromCache: true };
    // Keep live cooldowns even if a large batch fills the cache.
    if (!cached && this.versions.size >= 128) {
      for (const [key, value] of this.versions) {
        if (now - value.startedAt >= VERSION_POLL_MS) this.versions.delete(key);
      }
      if (this.versions.size >= 128) return "busy";
    }
    const versionUrl = new URL(url);
    versionUrl.pathname = versionUrl.pathname.replace(/latest\.json$/, "version.json");
    versionUrl.searchParams.set("t", String(now));
    const promise = this.fetchVersion(versionUrl.toString(), deadline);
    // A failed poll also uses the publisher's cooldown.
    promise.catch(() => undefined);
    const entry = { startedAt: now, promise };
    this.versions.set(url, entry);
    return { entry, fromCache: false };
  }

  private async fetchVersion(url: string, deadline: number): Promise<FeedVersion | null> {
    return this.request(url, this.maxVersionBytes, null, deadline, async (response, signal) => {
      if (response.status === 404 || response.status === 410) return null;
      if (!response.ok) throw new ProgrammeLoadError("fetch_failed", `Version metadata answered ${response.status}.`);
      const raw = parseJson(await readBytes(response, this.maxVersionBytes, signal));
      if (!raw || typeof raw !== "object") throw new ProgrammeLoadError("bad_version", "Version metadata is invalid.");
      const data = raw as Record<string, unknown>;
      if (typeof data.edition !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(data.edition) ||
          !Number.isSafeInteger(data.revision) || (data.revision as number) < 0 ||
          typeof data.generated_at !== "string" || !Number.isFinite(Date.parse(data.generated_at)) ||
          typeof data.revision_url !== "string" || typeof data.latest_url !== "string") {
        throw new ProgrammeLoadError("bad_version", "Version metadata is missing a valid edition, revision, generation time or address.");
      }
      const revisionUrl = safeUrl(data.revision_url).toString();
      safeUrl(data.latest_url);
      return { edition: data.edition.toLowerCase(), revision: data.revision as number, generatedAt: data.generated_at, revisionUrl };
    });
  }

  private async body(url: string, immutable: boolean, etag: string | null, deadline: number): Promise<BodyReply> {
    safeUrl(url);
    const cached = this.bodies.get(url);
    if (cached && (immutable || this.now() - cached.checkedAt < VERSION_POLL_MS)) {
      this.bodies.delete(url);
      this.bodies.set(url, cached);
      return { entry: cached, notModified: false, fromCache: true, etag: cached.etag };
    }
    const flightKey = `${url}\n${immutable ? "immutable" : etag ?? ""}`;
    const running = this.bodyFlights.get(flightKey);
    if (running) return running.then((reply) => ({ ...reply, fromCache: true }));
    const operation = this.request(url, this.maxBytes, immutable ? null : etag, deadline, async (response, signal): Promise<BodyReply> => {
      const receivedEtag = response.headers.get("etag") ?? (response.status === 304 ? etag : null);
      if (response.status === 304 && !immutable) return { entry: null, notModified: true, fromCache: false, etag: receivedEtag };
      if (!response.ok) throw new ProgrammeLoadError("fetch_failed", `Programme download answered ${response.status}.`);
      const bytes = await readBytes(response, this.maxBytes, signal);
      // Validate JSON before retaining the bytes in the shared cache.
      parseJson(bytes);
      const entry = { bytes, hash: createHash("sha256").update(bytes).digest("hex"), etag: receivedEtag, checkedAt: this.now() };
      this.remember(url, entry);
      return { entry, notModified: false, fromCache: false, etag: receivedEtag };
    });
    this.bodyFlights.set(flightKey, operation);
    try { return await operation; }
    finally { if (this.bodyFlights.get(flightKey) === operation) this.bodyFlights.delete(flightKey); }
  }

  private remember(url: string, entry: BodyEntry) {
    const previous = this.bodies.get(url);
    if (previous) { this.cachedBytes -= previous.bytes.length; this.bodies.delete(url); }
    if (entry.bytes.length > this.maxCacheBytes) return;
    while (this.cachedBytes + entry.bytes.length > this.maxCacheBytes && this.bodies.size) {
      const key = this.bodies.keys().next().value!;
      this.cachedBytes -= this.bodies.get(key)!.bytes.length;
      this.bodies.delete(key);
    }
    this.bodies.set(url, entry);
    this.cachedBytes += entry.bytes.length;
  }

  private async request<T>(url: string, maxBytes: number, etag: string | null, deadline: number, consume: (response: Response, signal: AbortSignal) => Promise<T>): Promise<T> {
    const remaining = deadline - this.now();
    if (remaining <= 0) throw new ProgrammeLoadError("timeout", "Programme download timed out.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new ProgrammeLoadError("timeout", "Programme download timed out.")), remaining);
    try {
      const headers: Record<string, string> = { accept: "application/json" };
      if (etag) headers["if-none-match"] = etag;
      const work = this.fetcher(url, { signal: controller.signal, headers, maxBytes }).then((response) => {
        controller.signal.throwIfAborted();
        return consume(response, controller.signal);
      });
      return await abortable(work, controller.signal);
    } catch (error) {
      if (error instanceof ProgrammeLoadError) throw error;
      // Upstream errors can contain addresses. Do not expose them to the console.
      throw new ProgrammeLoadError("fetch_failed", "The programme source could not be read.");
    } finally { clearTimeout(timer); }
  }
}

function parseJson(bytes: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown; }
  catch { throw new ProgrammeLoadError("bad_json", "The source did not contain valid UTF-8 JSON."); }
}

async function readBytes(response: Response, limit: number, signal: AbortSignal): Promise<Uint8Array> {
  signal.throwIfAborted();
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new ProgrammeLoadError("too_large", "The programme file is too large.");
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const abort = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new ProgrammeLoadError("too_large", "The programme file is too large.");
      }
      chunks.push(next.value);
    }
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(signal.reason ?? new ProgrammeLoadError("timeout", "Programme download was cancelled."));
    if (signal.aborted) { work.catch(() => undefined); aborted(); return; }
    signal.addEventListener("abort", aborted, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  });
}

export const programmeLoader = new ProgrammeLoader();
