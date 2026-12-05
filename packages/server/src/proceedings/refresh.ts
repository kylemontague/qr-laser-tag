import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Programme } from "./programme";
import type { ProgrammeLoadResult } from "./programme-loader";

const MINUTE = 60_000;
const RETRY_MS = 2 * MINUTE;
const DEADLINE_MS = 30 * MINUTE;
const MAX_HISTORY = 100;

const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}, "Use a real calendar date.");
export const RefreshInterval = z.object({ start: z.number().finite(), end: z.number().finite() })
  .refine((value) => value.end > value.start, "The interval must end after it starts.");
export type RefreshInterval = z.infer<typeof RefreshInterval>;
export const RefreshSettings = z.object({
  enabled: z.boolean().default(false),
  mode: z.enum(["manual", "schedule"]).default("manual"),
  days: z.array(DateOnly).max(32).default([]),
  times: z.array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)).max(24).default([]),
  leadMinutes: z.number().int().min(0).max(120).default(15),
  sessionTypes: z.array(z.string().trim().min(1).max(80)).max(40).default(["Poster", "Interactivity and Creativity"]),
  quietIntervals: z.array(RefreshInterval).max(256).optional(),
  manualBoothIntervals: z.array(RefreshInterval).max(256).default([]),
  approvedPlanVersion: z.string().max(100).nullable().default(null),
  approvedSnapshotRef: z.string().max(100).nullable().default(null),
}).strict();
export type RefreshSettings = z.infer<typeof RefreshSettings>;

export interface PlannedRefresh {
  id: string;
  dueAt: number;
  trigger: "scheduled";
  reason: "set-time" | "early" | "before-booth";
}
export interface RefreshPlan {
  version: string;
  timeZone: string;
  occurrences: PlannedRefresh[];
  boothIntervals: RefreshInterval[];
  quietIntervals: RefreshInterval[];
  warnings: string[];
  valid: boolean;
}

const Trigger = z.enum(["scheduled", "manual", "catch-up"]);
export const RefreshOccurrence = z.object({
  id: z.string().max(180), dueAt: z.number().finite(), deadline: z.number().finite(), nextAttemptAt: z.number().finite(),
  trigger: Trigger, status: z.enum(["pending", "running", "deferred", "done", "failed", "skipped"]),
  expectedGeneration: z.number().int().nonnegative().nullable().optional(),
  expectedSnapshotRef: z.string().nullable().optional(), expectedPlanVersion: z.string().nullable().optional(),
  expectedSourceUrl: z.string().nullable().optional(),
  attempts: z.number().int().nonnegative(), lastReason: z.string().nullable().default(null),
  finishedAt: z.number().nullable().default(null),
});
export type RefreshOccurrence = z.infer<typeof RefreshOccurrence>;
export const RefreshLog = z.object({
  at: z.number(), occurrenceId: z.string(), trigger: Trigger,
  result: z.enum(["loaded", "unchanged", "deferred", "failed", "skipped", "throttled"]),
  reason: z.string(), revision: z.number().nullable().default(null), hash: z.string().nullable().default(null),
  counts: z.object({ people: z.number(), contents: z.number(), institutions: z.number(), talks: z.number() }).nullable().default(null),
});
export type RefreshLog = z.infer<typeof RefreshLog>;
export const RefreshState = z.object({
  planVersion: z.string().nullable().default(null), lastScheduledAt: z.number().nullable().default(null),
  pausedReason: z.string().nullable().default(null),
  occurrences: z.array(RefreshOccurrence).max(MAX_HISTORY).default([]), logs: z.array(RefreshLog).max(MAX_HISTORY).default([]),
});
export type RefreshState = z.infer<typeof RefreshState>;
export const emptyRefreshState = (): RefreshState => RefreshState.parse({});

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string) {
  let value = formatters.get(zone);
  if (!value) {
    value = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    if (formatters.size >= 64) formatters.delete(formatters.keys().next().value!);
    formatters.set(zone, value);
  }
  return value;
}
function localParts(instant: number, zone: string) {
  const values: Record<string, string> = {};
  for (const part of formatter(zone).formatToParts(new Date(instant))) values[part.type] = part.value;
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}` };
}
function nextDate(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 24 * 60 * MINUTE).toISOString().slice(0, 10);
}

/** Return the first instant when a local minute repeats. Skip missing local minutes. */
export function conferenceLocalMinute(date: string, time: string, zone: string): number | null {
  const target = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(target)) return null;
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const instant = target + hours * 60 * MINUTE;
    const local = localParts(instant, zone);
    offsets.add(Date.parse(`${local.date}T${local.time}:00Z`) - instant);
  }
  const candidates = [...offsets].map((offset) => target - offset).filter((instant) => {
    const local = localParts(instant, zone);
    return local.date === date && local.time === time;
  });
  return candidates.length ? Math.min(...candidates) : null;
}

export function mergeRefreshIntervals(intervals: RefreshInterval[]): RefreshInterval[] {
  const result: RefreshInterval[] = [];
  for (const value of intervals.filter((x) => Number.isFinite(x.start) && Number.isFinite(x.end) && x.end > x.start)
    .map((x) => ({ ...x })).sort((a, b) => a.start - b.start || a.end - b.end)) {
    const previous = result[result.length - 1];
    if (previous && value.start <= previous.end) previous.end = Math.max(previous.end, value.end);
    else result.push(value);
  }
  return result;
}
function subtractIntervals(ranges: RefreshInterval[], blocked: RefreshInterval[]): RefreshInterval[] {
  const result: RefreshInterval[] = [];
  for (const range of mergeRefreshIntervals(ranges)) {
    let start = range.start;
    for (const block of blocked) {
      if (block.end <= start || block.start >= range.end) continue;
      if (block.start > start) result.push({ start, end: Math.min(block.start, range.end) });
      start = Math.max(start, block.end);
      if (start >= range.end) break;
    }
    if (start < range.end) result.push({ start, end: range.end });
  }
  return result;
}
export function isRefreshQuiet(plan: RefreshPlan, at: number): boolean {
  return plan.valid && plan.quietIntervals.some((interval) => interval.start <= at && at < interval.end);
}
function quietMinuteAtOrBefore(at: number, quiet: RefreshInterval[]): number | null {
  let chosen: number | null = null;
  for (const range of quiet) {
    const candidate = Math.min(Math.floor(at / MINUTE) * MINUTE, Math.floor((range.end - 1) / MINUTE) * MINUTE);
    if (candidate >= range.start && (chosen === null || candidate > chosen)) chosen = candidate;
  }
  return chosen;
}

/** Compute a proposal. Approval and live game safety remain separate checks. */
export function calculateRefreshPlan(programme: Programme, input: RefreshSettings | unknown): RefreshPlan {
  const settings = RefreshSettings.parse(input);
  const zone = programme.conference.timeZone;
  const warnings: string[] = [];
  let valid = true;
  try { formatter(zone); }
  catch { valid = false; warnings.push("The conference time zone is invalid. No refresh times were scheduled."); }
  const types = new Set(settings.sessionTypes.map((x) => x.toLocaleLowerCase("en-GB")));
  const schedule = programme.schedule ?? [];
  const slotIntervals = (programme.timeSlots ?? [])
    .filter((slot) => ["BREAK", "LUNCH"].includes(slot.type.toUpperCase()) && slot.start !== null && slot.end !== null)
    .map((slot) => ({ start: slot.start!, end: slot.end! }));
  const boothIntervals = mergeRefreshIntervals([
    ...slotIntervals,
    ...schedule.filter((entry) => types.has(entry.type.toLocaleLowerCase("en-GB"))).map(({ start, end }) => ({ start, end })),
    ...settings.manualBoothIntervals,
  ]);
  const days = [...new Set(settings.days)].sort();
  const horizons: RefreshInterval[] = [];
  if (valid) for (const date of days) {
    const start = conferenceLocalMinute(date, "00:00", zone);
    const end = conferenceLocalMinute(nextDate(date), "00:00", zone);
    if (start === null || end === null) { warnings.push(`The local date ${date} has no usable calendar boundary.`); continue; }
    // Include the early check for a first session shortly after midnight.
    horizons.push({ start: start - 120 * MINUTE, end });
  }
  const hasSchedule = programme.timeSlots !== undefined || programme.schedule !== undefined;
  if (!hasSchedule && !settings.quietIntervals?.length) {
    warnings.push("Re-import programme schedule metadata or set explicit quiet intervals before refreshing.");
  }
  const quietIntervals = valid ? subtractIntervals(
    settings.quietIntervals?.length ? settings.quietIntervals : hasSchedule ? horizons : [], boothIntervals,
  ) : [];
  const drafts: Array<Omit<PlannedRefresh, "id">> = [];
  const add = (target: number, reason: PlannedRefresh["reason"]) => {
    const dueAt = quietMinuteAtOrBefore(target, quietIntervals);
    if (dueAt === null) { warnings.push(`No quiet minute exists for the ${reason} refresh at ${new Date(target).toISOString()}.`); return; }
    drafts.push({ dueAt, reason, trigger: "scheduled" });
  };
  if (valid) for (const date of days) {
    if (settings.mode === "manual") {
      for (const time of [...new Set(settings.times)].sort()) {
        const at = conferenceLocalMinute(date, time, zone);
        if (at === null) warnings.push(`The local time ${date} ${time} does not exist. It was skipped.`);
        else if (!isIn(quietIntervals, at)) warnings.push(`The set time ${date} ${time} is outside a quiet interval. It was skipped.`);
        else drafts.push({ dueAt: at, reason: "set-time", trigger: "scheduled" });
      }
    } else {
      const daySessions = schedule.filter((entry) => localParts(entry.start, zone).date === date);
      const slotSessions = (programme.timeSlots ?? []).filter((slot) => slot.type.toUpperCase() === "SESSION" && slot.start !== null && localParts(slot.start, zone).date === date);
      const starts = [...daySessions.map((entry) => entry.start), ...slotSessions.map((entry) => entry.start!)];
      if (starts.length) add(Math.min(...starts) - 60 * MINUTE, "early");
      else warnings.push(`No first session was found for ${date}. No early refresh was scheduled.`);
      for (const interval of boothIntervals) {
        if (localParts(interval.start, zone).date === date) add(interval.start - settings.leadMinutes * MINUTE, "before-booth");
      }
    }
  }
  const merged: Array<Omit<PlannedRefresh, "id">> = [];
  for (const occurrence of drafts.sort((a, b) => a.dueAt - b.dueAt || a.reason.localeCompare(b.reason))) {
    const previous = merged[merged.length - 1];
    if (!previous || occurrence.dueAt - previous.dueAt >= 30 * MINUTE) merged.push(occurrence);
  }
  const version = `RP-${createHash("sha256").update(JSON.stringify({ zone, days, mode: settings.mode, times: settings.times,
    lead: settings.leadMinutes, types: [...types].sort(), boothIntervals, quietIntervals, occurrences: merged })).digest("hex")}`;
  return {
    version, timeZone: zone, valid, boothIntervals, quietIntervals, warnings: warnings.slice(0, 100),
    occurrences: merged.map((entry) => ({ ...entry, id: `${version}:${entry.dueAt}` })),
  };
}
function isIn(intervals: RefreshInterval[], at: number) {
  return intervals.some((interval) => interval.start <= at && at < interval.end);
}

export interface RefreshEvent {
  eventId: string;
  programme: Programme | null;
  settings: RefreshSettings;
  snapshotRef: string | null;
  generation: number;
  sourceUrl: string | null;
}
export interface RefreshSchedulerOptions {
  now?: () => number;
  listEvents: () => Iterable<RefreshEvent>;
  getEvent: (eventId: string) => RefreshEvent | null;
  readState: (eventId: string) => RefreshState;
  saveState: (eventId: string, state: RefreshState) => void;
  safe: (eventId: string, at: number) => boolean;
  load: (event: RefreshEvent) => Promise<ProgrammeLoadResult>;
  /** The publisher must run guard again at the authoritative commit. */
  publish: (eventId: string, result: Exclude<ProgrammeLoadResult, { status: "throttled" }>, expectedGeneration: number, guard: () => boolean) => Promise<void | { counts?: Programme["counts"] }>;
  maxConcurrent?: number;
  onError?: (eventId: string) => void;
}

/** Advance small persistent states from the server ticker. Network work runs outside it. */
export class RefreshScheduler {
  private readonly now: () => number;
  private readonly maxConcurrent: number;
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly plans = new Map<string, { key: string; value: RefreshPlan }>();
  private readonly staged = new Map<string, Exclude<ProgrammeLoadResult, { status: "throttled" }>>();
  constructor(private options: RefreshSchedulerOptions) {
    this.now = options.now ?? Date.now;
    this.maxConcurrent = Math.max(1, Math.min(8, options.maxConcurrent ?? 2));
  }

  plan(event: RefreshEvent): RefreshPlan | null {
    if (!event.programme) return null;
    const key = `${event.snapshotRef}:${event.generation}:${JSON.stringify(event.settings)}`;
    const cached = this.plans.get(event.eventId);
    if (cached?.key === key) return cached.value;
    const value = calculateRefreshPlan(event.programme, event.settings);
    this.plans.set(event.eventId, { key, value });
    return value;
  }

  request(eventId: string): RefreshOccurrence {
    const event = this.options.getEvent(eventId);
    if (!event?.programme || !event.sourceUrl) throw new Error("This event has no current programme feed.");
    const state = cloneState(this.options.readState(eventId));
    const existing = state.occurrences.find((entry) => active(entry) && entry.trigger === "manual");
    if (existing) return { ...existing };
    const now = this.now();
    const occurrence = freshOccurrence(`manual:${now}:${randomUUID()}`, now, "manual");
    this.bind(occurrence, event, this.plan(event));
    state.occurrences.push(occurrence);
    this.save(eventId, state);
    return { ...occurrence };
  }

  tick(): void {
    const live = new Set<string>();
    for (const event of this.options.listEvents()) {
      live.add(event.eventId);
      try { this.advance(event); }
      catch { this.options.onError?.(event.eventId); }
    }
    for (const eventId of this.plans.keys()) if (!live.has(eventId)) this.plans.delete(eventId);
    for (const [key] of this.staged) if (!live.has(key.split("\n")[0]!)) this.staged.delete(key);
  }

  async whenIdle(): Promise<void> { await Promise.all([...this.inFlight.values()]); }

  private advance(event: RefreshEvent) {
    if (this.inFlight.has(event.eventId)) return;
    const plan = this.plan(event);
    if (!plan) return;
    const state = cloneState(this.options.readState(event.eventId));
    const now = this.now();
    let changed = false;
    if (event.settings.enabled) {
      const approved = plan.valid && event.settings.approvedPlanVersion === plan.version && event.settings.approvedSnapshotRef === event.snapshotRef;
      if (!approved) {
        const reason = "Approve the current programme refresh proposal before scheduled refresh can run.";
        if (state.pausedReason !== reason) { state.pausedReason = reason; changed = true; }
      } else {
        if (state.pausedReason !== null) { state.pausedReason = null; changed = true; }
        if (state.planVersion !== plan.version) {
          state.planVersion = plan.version;
          state.lastScheduledAt = null;
          changed = true;
        }
        const due = plan.occurrences.filter((entry) => entry.dueAt <= now && (state.lastScheduledAt === null || entry.dueAt > state.lastScheduledAt));
        const latest = due[due.length - 1];
        if (latest) {
          state.lastScheduledAt = latest.dueAt;
          if (due.length > 1) this.log(state, freshOccurrence(latest.id, latest.dueAt, "catch-up"), "skipped", `${due.length - 1} older missed occurrences were skipped.`);
          if (!state.occurrences.some((entry) => entry.id === latest.id)) {
            const occurrence = freshOccurrence(latest.id, latest.dueAt, now > latest.dueAt ? "catch-up" : "scheduled");
            this.bind(occurrence, event, plan);
            if (now >= occurrence.deadline) this.finish(state, occurrence, "skipped", "The refresh deadline passed.");
            state.occurrences.push(occurrence);
          }
          changed = true;
        }
      }
    }
    // A running record after restart has no live worker. It can retry within its deadline.
    for (const occurrence of state.occurrences) {
      if (occurrence.status === "running") { occurrence.status = "pending"; changed = true; }
      if (active(occurrence) && now >= occurrence.deadline) {
        this.finish(state, occurrence, "skipped", "The refresh deadline passed.");
        this.staged.delete(`${event.eventId}\n${occurrence.id}`);
        changed = true;
      }
    }
    const next = state.occurrences.filter((entry) => active(entry) && entry.nextAttemptAt <= now)
      .sort((a, b) => a.dueAt - b.dueAt)[0];
    if (!next || this.inFlight.size >= this.maxConcurrent) { if (changed) this.save(event.eventId, state); return; }
    if (!event.sourceUrl) {
      this.finish(state, next, "failed", "This event has no current programme feed.");
      this.save(event.eventId, state);
      return;
    }
    if ((next.expectedGeneration !== undefined && next.expectedGeneration !== null && next.expectedGeneration !== event.generation) ||
        (next.expectedSnapshotRef !== undefined && next.expectedSnapshotRef !== event.snapshotRef) ||
        (next.expectedPlanVersion !== undefined && next.expectedPlanVersion !== plan.version) ||
        (next.expectedSourceUrl !== undefined && next.expectedSourceUrl !== event.sourceUrl)) {
      this.finish(state, next, "skipped", "The event programme or refresh settings changed before this attempt.");
      this.staged.delete(`${event.eventId}\n${next.id}`);
      this.save(event.eventId, state);
      return;
    }
    const automatic = next.trigger !== "manual";
    const approved = !automatic || (event.settings.enabled && event.settings.approvedPlanVersion === plan.version && event.settings.approvedSnapshotRef === event.snapshotRef);
    if (!approved || !isRefreshQuiet(plan, now) || !this.options.safe(event.eventId, now)) {
      this.defer(state, next, !approved ? "The refresh proposal needs approval." : "The booth is open or a game is active.");
      this.save(event.eventId, state);
      return;
    }
    this.bind(next, event, plan);
    next.status = "running";
    next.attempts++;
    this.save(event.eventId, state);
    const captured = { ...event, settings: RefreshSettings.parse(event.settings) };
    const task = Promise.resolve().then(() => this.run(captured, plan, next.id))
      .catch(() => { this.options.onError?.(event.eventId); })
      .finally(() => { this.inFlight.delete(event.eventId); });
    this.inFlight.set(event.eventId, task);
  }

  private async run(event: RefreshEvent, plan: RefreshPlan, occurrenceId: string) {
    const key = `${event.eventId}\n${occurrenceId}`;
    let completedLoad: Exclude<ProgrammeLoadResult, { status: "throttled" }> | null = null;
    try {
      const initial = this.options.readState(event.eventId).occurrences.find((entry) => entry.id === occurrenceId);
      if (!initial) return;
      const result = this.staged.get(key) ?? await this.options.load(event);
      if (!this.options.getEvent(event.eventId)) { this.staged.delete(key); return; }
      const state = cloneState(this.options.readState(event.eventId));
      const occurrence = state.occurrences.find((entry) => entry.id === occurrenceId);
      if (!occurrence || !active(occurrence)) return;
      if (this.now() >= occurrence.deadline) {
        this.finish(state, occurrence, "skipped", "The refresh deadline passed during the download.");
        this.staged.delete(key);
        this.save(event.eventId, state);
        return;
      }
      const current = this.options.getEvent(event.eventId)!;
      const currentPlan = this.plan(current);
      if (current.generation !== event.generation || current.snapshotRef !== event.snapshotRef || current.sourceUrl !== event.sourceUrl || currentPlan?.version !== plan.version) {
        this.finish(state, occurrence, "skipped", "The event programme or refresh settings changed during the download.");
        this.staged.delete(key);
        this.save(event.eventId, state);
        return;
      }
      if (result.status === "throttled") {
        this.defer(state, occurrence, "The feed is cooling down.", Math.max(this.now() + RETRY_MS, result.retryAt));
        this.log(state, occurrence, "throttled", "The feed is cooling down.");
        this.save(event.eventId, state);
        return;
      }
      completedLoad = result;
      const guard = () => {
        const fresh = this.options.getEvent(event.eventId);
        if (!fresh || fresh.generation !== event.generation || fresh.snapshotRef !== event.snapshotRef || fresh.sourceUrl !== event.sourceUrl || this.now() >= occurrence.deadline) return false;
        const freshPlan = this.plan(fresh);
        const approved = occurrence.trigger === "manual" || (fresh.settings.enabled && fresh.settings.approvedPlanVersion === freshPlan?.version && fresh.settings.approvedSnapshotRef === fresh.snapshotRef);
        return approved && freshPlan?.version === plan.version && isRefreshQuiet(freshPlan, this.now()) && this.options.safe(event.eventId, this.now());
      };
      if (!guard()) {
        this.rememberStaged(key, result);
        this.defer(state, occurrence, "The booth opened or a game started during the download.");
        this.save(event.eventId, state);
        return;
      }
      const published = await this.options.publish(event.eventId, result, event.generation, guard);
      this.staged.delete(key);
      if (!this.options.getEvent(event.eventId)) return;
      const completed = cloneState(this.options.readState(event.eventId));
      const entry = completed.occurrences.find((item) => item.id === occurrenceId);
      if (!entry) return;
      this.finish(completed, entry, "done", result.status === "unchanged" ? "The programme did not change." : "The programme was refreshed.", result, published?.counts ?? this.options.getEvent(event.eventId)?.programme?.counts ?? event.programme?.counts);
      this.save(event.eventId, completed);
    } catch {
      this.staged.delete(key);
      const current = this.options.getEvent(event.eventId);
      if (!current) return;
      const state = cloneState(this.options.readState(event.eventId));
      const occurrence = state.occurrences.find((entry) => entry.id === occurrenceId);
      if (!occurrence) return;
      if (!current.programme || current.generation !== event.generation || current.snapshotRef !== event.snapshotRef || current.sourceUrl !== event.sourceUrl || this.plan(current)?.version !== plan.version) {
        this.finish(state, occurrence, "skipped", "The event programme changed before publication.");
      } else if (this.now() >= occurrence.deadline) {
        this.finish(state, occurrence, "skipped", "The refresh deadline passed before publication.");
      } else if (completedLoad && (!isRefreshQuiet(this.plan(current)!, this.now()) || !this.options.safe(event.eventId, this.now()))) {
        this.rememberStaged(key, completedLoad);
        this.defer(state, occurrence, "The booth opened or a game started before publication.");
      } else {
        // Upstream errors can contain request details. Record a fixed summary.
        this.finish(state, occurrence, "failed", "The refresh failed. The current programme was kept.");
      }
      this.save(event.eventId, state);
    }
  }

  private bind(occurrence: RefreshOccurrence, event: RefreshEvent, plan: RefreshPlan | null) {
    occurrence.expectedGeneration ??= event.generation;
    if (occurrence.expectedSnapshotRef === undefined) occurrence.expectedSnapshotRef = event.snapshotRef;
    occurrence.expectedPlanVersion ??= plan?.version ?? null;
    if (occurrence.expectedSourceUrl === undefined) occurrence.expectedSourceUrl = event.sourceUrl;
  }

  private rememberStaged(key: string, result: Exclude<ProgrammeLoadResult, { status: "throttled" }>) {
    this.staged.delete(key);
    const bytes = () => [...this.staged.values()].reduce((sum, value) => sum + (value.status === "loaded" ? value.bytes.length : 0), 0);
    const size = result.status === "loaded" ? result.bytes.length : 0;
    if (size > 64 * 1024 * 1024) return;
    while (this.staged.size >= 8 || bytes() + size > 64 * 1024 * 1024) this.staged.delete(this.staged.keys().next().value!);
    this.staged.set(key, result);
  }
  private defer(state: RefreshState, occurrence: RefreshOccurrence, reason: string, nextAt = this.now() + RETRY_MS) {
    occurrence.status = "deferred";
    occurrence.nextAttemptAt = Math.min(occurrence.deadline, nextAt);
    occurrence.lastReason = reason;
    this.log(state, occurrence, "deferred", reason);
  }
  private finish(state: RefreshState, occurrence: RefreshOccurrence, status: "done" | "failed" | "skipped", reason: string,
    result?: Exclude<ProgrammeLoadResult, { status: "throttled" }>, counts?: Programme["counts"]) {
    occurrence.status = status;
    occurrence.finishedAt = this.now();
    occurrence.lastReason = reason;
    this.log(state, occurrence, status === "done" ? result?.status === "unchanged" ? "unchanged" : "loaded" : status, reason, result, counts);
  }
  private log(state: RefreshState, occurrence: RefreshOccurrence, result: RefreshLog["result"], reason: string,
    source?: Exclude<ProgrammeLoadResult, { status: "throttled" }>, counts?: Programme["counts"]) {
    state.logs.push({ at: this.now(), occurrenceId: occurrence.id, trigger: occurrence.trigger, result, reason,
      revision: source?.source.revision ?? null, hash: source?.source.hash ?? null, counts: counts ?? null });
    state.logs = state.logs.slice(-MAX_HISTORY);
  }
  private save(eventId: string, state: RefreshState) {
    const activeEntries = state.occurrences.filter(active);
    const terminal = state.occurrences.filter((entry) => !active(entry)).slice(-Math.max(0, MAX_HISTORY - activeEntries.length));
    state.occurrences = [...terminal, ...activeEntries].slice(-MAX_HISTORY);
    state.logs = state.logs.slice(-MAX_HISTORY);
    this.options.saveState(eventId, state);
  }
}
function freshOccurrence(id: string, dueAt: number, trigger: RefreshOccurrence["trigger"]): RefreshOccurrence {
  return { id, dueAt, deadline: dueAt + DEADLINE_MS, nextAttemptAt: dueAt, trigger, status: "pending", attempts: 0, lastReason: null, finishedAt: null };
}
function cloneState(state: RefreshState): RefreshState { return structuredClone(state); }
function active(occurrence: RefreshOccurrence) { return ["pending", "running", "deferred"].includes(occurrence.status); }
