import { test } from "node:test";
import assert from "node:assert/strict";
import type { Programme } from "../src/proceedings/programme";
import type { ProgrammeLoadResult } from "../src/proceedings/programme-loader";
import {
  calculateRefreshPlan, conferenceLocalMinute, emptyRefreshState, isRefreshQuiet,
  RefreshScheduler, RefreshSettings, type RefreshEvent, type RefreshState,
} from "../src/proceedings/refresh";

const MIN = 60_000;
const at = (time: string, date = "2027-05-10") => Date.parse(`${date}T${time}:00Z`);
function programme(): Programme {
  return {
    conference: { name: "Test", venue: "CHI", year: 2027, fullName: "Test", location: null, timeZone: "UTC", start: at("00:00"), end: at("23:59"), url: null },
    people: {}, contents: {}, counts: { people: 2, contents: 3, institutions: 1, talks: 2 },
    timeSlots: [
      { id: 1, type: "SESSION", start: at("09:00"), end: at("10:00") },
      { id: 2, type: "BREAK", start: at("10:00"), end: at("10:30") },
      { id: 3, type: "LUNCH", start: at("12:00"), end: at("13:00") },
    ],
    schedule: [
      { id: 1, kind: "session", name: "Papers", type: "Paper", typeId: 1, timeSlotId: 1, room: null, start: at("09:00"), end: at("10:00"), importedId: null, source: null },
      { id: 2, kind: "session", name: "Posters", type: "Poster", typeId: 2, timeSlotId: null, room: null, start: at("13:00"), end: at("14:00"), importedId: null, source: null },
      { id: 3, kind: "event", name: "Keynotes", type: "Event", typeId: 3, timeSlotId: null, room: null, start: at("08:00"), end: at("18:00"), importedId: null, source: null },
    ],
  };
}
const rawSettings = () => ({ enabled: true, mode: "manual" as const, days: ["2027-05-10"], times: ["07:30", "11:45", "15:30"] });
function settingsFor(p: Programme, changes: Record<string, unknown> = {}) {
  const settings = RefreshSettings.parse({ ...rawSettings(), ...changes });
  const plan = calculateRefreshPlan(p, settings);
  settings.approvedPlanVersion = plan.version;
  settings.approvedSnapshotRef = "snapshot-one";
  return settings;
}
function loaded(): ProgrammeLoadResult {
  return { status: "loaded", raw: { schemeVersion: 7 }, bytes: new Uint8Array([1]), fromCache: false,
    source: { kind: "url", url: "https://feeds.example/latest.json", hash: "abc", revision: 2, generatedAt: null, edition: "chi2027", etag: null, revisionUrl: null, checkedAt: 0 } };
}
function harness(changes: Record<string, unknown> = {}) {
  let now = at("07:30"), safe = true, loads = 0, publications = 0;
  let state = emptyRefreshState();
  let event: RefreshEvent | null = { eventId: "EVTEST", programme: programme(), settings: settingsFor(programme(), changes), snapshotRef: "snapshot-one", generation: 1, sourceUrl: "https://feeds.example/latest.json" };
  let loadImpl = async (): Promise<ProgrammeLoadResult> => { loads++; return loaded(); };
  let publishImpl = async (_id: string, _result: Exclude<ProgrammeLoadResult, { status: "throttled" }>, generation: number, guard: () => boolean) => {
    assert.equal(generation, event?.generation);
    assert.ok(guard());
    publications++;
  };
  const options = {
    now: () => now, listEvents: () => event ? [event] : [], getEvent: () => event,
    readState: () => state, saveState: (_id: string, value: RefreshState) => { state = structuredClone(value); },
    safe: () => safe, load: () => loadImpl(), publish: (id: string, result: Exclude<ProgrammeLoadResult, { status: "throttled" }>, generation: number, guard: () => boolean) => publishImpl(id, result, generation, guard),
  };
  return {
    scheduler: new RefreshScheduler(options), options,
    get state() { return state; }, set state(value) { state = value; },
    get event(): RefreshEvent { return event!; }, set event(value: RefreshEvent | null) { event = value; },
    get loads() { return loads; }, get publications() { return publications; },
    setNow: (value: number) => { now = value; }, setSafe: (value: boolean) => { safe = value; },
    setLoad: (fn: () => Promise<ProgrammeLoadResult>) => { loadImpl = async () => { loads++; return fn(); }; },
    setPublish: (fn: typeof publishImpl) => { publishImpl = fn; },
  };
}

test("refresh settings default to disabled and validate dates and local times", () => {
  const settings = RefreshSettings.parse({});
  assert.equal(settings.enabled, false);
  assert.equal(settings.leadMinutes, 15);
  assert.deepEqual(settings.sessionTypes, ["Poster", "Interactivity and Creativity"]);
  assert.throws(() => RefreshSettings.parse({ days: ["2027-02-30"] }));
  assert.throws(() => RefreshSettings.parse({ times: ["24:00"] }));
});

test("manual refresh times use the conference zone, not the server zone", () => {
  const p = programme(); p.conference.timeZone = "America/New_York";
  const plan = calculateRefreshPlan(p, rawSettings());
  assert.equal(plan.occurrences[0]?.dueAt, Date.parse("2027-05-10T11:30:00Z"));
});

test("DST chooses the first repeated local minute and skips nonexistent minutes", () => {
  assert.equal(conferenceLocalMinute("2027-11-07", "01:30", "America/New_York"), Date.parse("2027-11-07T05:30:00Z"));
  assert.equal(conferenceLocalMinute("2027-03-14", "02:30", "America/New_York"), null);
  const p = programme(); p.conference.timeZone = "America/New_York";
  const plan = calculateRefreshPlan(p, { ...rawSettings(), days: ["2027-03-14"], times: ["02:30"] });
  assert.equal(plan.occurrences.length, 0);
  assert.ok(plan.warnings.some((warning) => warning.includes("does not exist")));
});

test("Mode B merges booth intervals and schedules 60 minutes early and 15 minutes before openings", () => {
  const plan = calculateRefreshPlan(programme(), { ...rawSettings(), mode: "schedule" });
  assert.deepEqual(plan.boothIntervals, [{ start: at("10:00"), end: at("10:30") }, { start: at("12:00"), end: at("14:00") }]);
  // Event is not an open-booth type by default, but it is the day's first session/event.
  assert.deepEqual(plan.occurrences.map((entry) => entry.dueAt), [at("07:00"), at("09:45"), at("11:45")]);
});

test("quiet intervals use half-open boundaries and set times inside booth intervals are rejected", () => {
  const plan = calculateRefreshPlan(programme(), { ...rawSettings(), times: ["10:00", "10:30"] });
  assert.equal(isRefreshQuiet(plan, at("10:00")), false);
  assert.equal(isRefreshQuiet(plan, at("10:30")), true);
  assert.deepEqual(plan.occurrences.map((entry) => entry.dueAt), [at("10:30")]);
  assert.ok(plan.warnings.some((warning) => warning.includes("outside a quiet")));
});

test("legacy schedule metadata requires explicit quiet intervals", () => {
  const p = programme(); delete p.timeSlots; delete p.schedule;
  const plan = calculateRefreshPlan(p, rawSettings());
  assert.equal(plan.occurrences.length, 0);
  const explicit = calculateRefreshPlan(p, { ...rawSettings(), quietIntervals: [{ start: at("07:00"), end: at("08:00") }] });
  assert.deepEqual(explicit.occurrences.map((entry) => entry.dueAt), [at("07:30")]);
});

test("invalid zones do not silently schedule in UTC", () => {
  const p = programme(); p.conference.timeZone = "Invalid/Zone";
  const plan = calculateRefreshPlan(p, rawSettings());
  assert.equal(plan.valid, false);
  assert.equal(plan.occurrences.length, 0);
});

test("ticker starts one async refresh and persists a successful result", async () => {
  const h = harness();
  h.scheduler.tick(); h.scheduler.tick();
  await h.scheduler.whenIdle();
  assert.equal(h.loads, 1);
  assert.equal(h.publications, 1);
  assert.equal(h.state.occurrences[0]?.status, "done");
  assert.equal(h.state.logs.at(-1)?.revision, 2);
  assert.equal(h.state.logs.at(-1)?.hash, "abc");
  h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.loads, 1);
});

test("running games defer before download and stop at the original 30-minute deadline", async () => {
  const h = harness(); h.setSafe(false);
  h.scheduler.tick();
  assert.equal(h.loads, 0);
  assert.equal(h.state.occurrences[0]?.nextAttemptAt, at("07:32"));
  h.setNow(at("08:00")); h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.loads, 0);
  assert.equal(h.state.occurrences[0]?.status, "skipped");
});

test("a ten-minute download that overlaps a game stages the result and retries without a second download", async () => {
  const h = harness();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  h.setLoad(async () => { await gate; return loaded(); });
  h.scheduler.tick();
  await Promise.resolve();
  h.setNow(at("07:40")); h.setSafe(false); release();
  await h.scheduler.whenIdle();
  assert.equal(h.publications, 0);
  assert.equal(h.state.occurrences[0]?.status, "deferred");
  h.setNow(at("07:42")); h.setSafe(true); h.scheduler.tick();
  await h.scheduler.whenIdle();
  assert.equal(h.loads, 1);
  assert.equal(h.publications, 1);
});

test("retries do not publish in a planned booth-open interval even without a running game", async () => {
  const h = harness({ times: ["09:59"] }); h.setNow(at("09:59")); h.setSafe(false);
  h.scheduler.tick();
  h.setSafe(true); h.setNow(at("10:01")); h.scheduler.tick();
  await h.scheduler.whenIdle();
  assert.equal(h.loads, 0);
  assert.equal(h.state.occurrences[0]?.status, "deferred");
  h.setNow(at("10:29")); h.scheduler.tick();
  assert.equal(h.state.occurrences[0]?.status, "skipped");
});

test("new snapshots need approval and stale generations cannot publish", async () => {
  const unapproved = harness(); unapproved.event.snapshotRef = "new-snapshot";
  unapproved.scheduler.tick(); await unapproved.scheduler.whenIdle();
  assert.equal(unapproved.loads, 0);
  assert.ok(unapproved.state.pausedReason);
  const h = harness();
  h.setLoad(async () => { h.event.generation++; return loaded(); });
  h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.publications, 0);
  assert.equal(h.state.occurrences[0]?.status, "skipped");
});

test("publisher gets a live guard and a commit-time game race defers", async () => {
  const h = harness();
  h.setPublish(async (_id, _result, _generation, guard) => {
    h.setSafe(false);
    assert.equal(guard(), false);
    throw new Error("guard changed");
  });
  h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.state.occurrences[0]?.status, "deferred");
});

test("manual refresh obeys quiet/game safety even when scheduled refresh is disabled", async () => {
  const h = harness({ enabled: false }); h.setNow(at("10:05"));
  h.scheduler.request(h.event.eventId); h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.loads, 0);
  assert.equal(h.state.occurrences[0]?.status, "deferred");
});

test("restart catches up only the latest recent occurrence and does not repeat a completed one", async () => {
  const h = harness({ times: ["06:00", "07:30"] }); h.setNow(at("07:40"));
  h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.loads, 1);
  assert.ok(h.state.logs.some((entry) => entry.reason.includes("older missed")));
  const restart = new RefreshScheduler(h.options);
  restart.tick(); await restart.whenIdle();
  assert.equal(h.loads, 1);
});

test("restart recovers an interrupted worker without a fresh deadline", async () => {
  const h = harness();
  const plan = calculateRefreshPlan(h.event.programme!, h.event.settings);
  h.state = { ...emptyRefreshState(), planVersion: plan.version, lastScheduledAt: at("07:30"), occurrences: [{
    id: plan.occurrences[0]!.id, dueAt: at("07:30"), deadline: at("08:00"), nextAttemptAt: at("07:30"), trigger: "scheduled",
    status: "running", attempts: 1, lastReason: null, finishedAt: null,
  }] };
  h.setNow(at("07:40")); h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.loads, 1);
  assert.equal(h.state.occurrences[0]?.deadline, at("08:00"));
  assert.equal(h.state.occurrences[0]?.status, "done");
});

test("a failed download records one failure instead of retrying every tick", async () => {
  const h = harness(); h.setLoad(async () => { throw new Error("sensitive details"); });
  h.scheduler.tick(); await h.scheduler.whenIdle();
  h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.loads, 1);
  assert.equal(h.state.occurrences[0]?.status, "failed");
  assert.doesNotMatch(JSON.stringify(h.state), /sensitive details/);
});

test("deleting an event during its download prevents publication", async () => {
  const h = harness(); h.setLoad(async () => { h.event = null; return loaded(); });
  h.scheduler.tick(); await h.scheduler.whenIdle();
  assert.equal(h.publications, 0);
});

test("restart skips a deferred occurrence bound to an older programme generation", async () => {
  const h = harness(); h.setSafe(false); h.scheduler.tick();
  h.event = { ...h.event, generation: 2 };
  h.setNow(at("07:32")); h.setSafe(true);
  const restarted = new RefreshScheduler(h.options);
  restarted.tick(); await restarted.whenIdle();
  assert.equal(h.loads, 0);
  assert.equal(h.state.occurrences[0]?.status, "skipped");
});

test("manual occurrence IDs do not repeat across scheduler restarts at the same timestamp", () => {
  const h = harness({ enabled: false });
  const first = h.scheduler.request(h.event.eventId);
  h.state.occurrences[0]!.status = "done";
  const restarted = new RefreshScheduler(h.options);
  const second = restarted.request(h.event.eventId);
  assert.notEqual(first.id, second.id);
});
