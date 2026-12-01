/**
 * "in 20 minutes", "today at 15:30", "tomorrow at 10:30", "on Thursday at
 * 09:00", in the conference's own time zone, plus which schedule-aware
 * lines apply.
 */

export type TalkStatus = "upcoming" | "soon" | "during" | "past";

const SOON_MS = 2 * 60 * 60 * 1000;

function parts(ms: number, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { date: `${o.year}-${o.month}-${o.day}`, day: o.day!, month: o.month!, weekday: o.weekday!, time: `${o.hour}:${o.minute}` };
}

/** Whole local days from `now` to `then`, in the given time zone. */
function dayDiff(now: number, then: number, timeZone: string): number {
  const toUtcMidnight = (ms: number) => {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
    return Date.parse(`${p}T00:00:00Z`);
  };
  return Math.round((toUtcMidnight(then) - toUtcMidnight(now)) / 86_400_000);
}

export function talkStatus(start: number, end: number, now: number): TalkStatus {
  if (now >= end) return "past";
  if (now >= start) return "during";
  return start - now <= SOON_MS ? "soon" : "upcoming";
}

export function whenPhrase(start: number, now: number, timeZone: string): string {
  const ms = start - now;
  if (ms > 0 && ms <= SOON_MS) {
    const mins = Math.max(5, Math.round(ms / 60_000 / 5) * 5);
    if (mins < 60) return `in ${mins} minutes`;
    const h = Math.floor(mins / 60), m = mins % 60;
    return m ? `in ${h} hour${h > 1 ? "s" : ""} ${m} minutes` : `in ${h} hour${h > 1 ? "s" : ""}`;
  }
  const t = parts(start, timeZone);
  const days = dayDiff(now, start, timeZone);
  if (days === 0) return `today at ${t.time}`;
  if (days === 1) return `tomorrow at ${t.time}`;
  if (days > 1 && days < 7) return `on ${t.weekday} at ${t.time}`;
  return `on ${t.day} ${t.month} at ${t.time}`;
}
