import type { IncomingMessage, ServerResponse } from "node:http";
import QRCode from "qrcode";
import type { ClientMessage, ProfileSummary, ServerMessageBody } from "@qrlt/protocol";
import type { GameSession } from "../engine";
import { EventStore, LineStatus, Profile, ConferenceEvent } from "./events";
import { GameFeed, workLink } from "./feed";
import { ProgrammeError, searchContents, searchPeople } from "./programme";
import { identityOf } from "./identity";
import { talkStatus, whenPhrase } from "./when";
import type { LibraryLine } from "./library";

/**
 * Proceedings mode: conference events with an imported programme, the
 * organisers' message library, player profiles and the scoreboard feed.
 */

const MAX_PROGRAMME_BYTES = 60 * 1024 * 1024; // CHI 2026 is about 12 MB
const URL_TIMEOUT_MS = 30_000;
const STATUSES: LineStatus[] = ["pending", "approved", "rejected"];
const KINDS: LibraryLine["kind"][] = ["calling", "last", "schedule", "commentary", "award", "relationship", "discovery"];

export interface GameEntry {
  feed: GameFeed;
  eventId: string | null;
}

export interface ProceedingsDeps {
  events: EventStore;
  sessions: Map<string, GameSession>;
  games: Map<string, GameEntry>;
  /** `${code}:${playerId}` -> profile token */
  links: Map<string, string>;
  send: (code: string, playerId: string, body: ServerMessageBody) => void;
  now?: () => number;
}

type Reply = (status: number, body: unknown) => void;

export function createProceedings(d: ProceedingsDeps) {
  const now = d.now ?? Date.now;

  function profileOf(code: string, playerId: string): Profile | null {
    const token = d.links.get(`${code}:${playerId}`);
    return token ? (d.events.profileByToken(token)?.profile ?? null) : null;
  }

  function newFeed(session: GameSession, eventId: string | null): GameEntry {
    const ev = eventId ? d.events.get(eventId) : null;
    const feed = new GameFeed(session, d.events, ev, (pid) => profileOf(session.code, pid), now);
    const entry = { feed, eventId: ev?.id ?? null };
    d.games.set(session.code, entry);
    return entry;
  }

  function summary(ev: ConferenceEvent, p: Profile): ProfileSummary {
    const prog = ev.programme;
    const id = identityOf(ev, p, now());
    const tz = prog?.conference.timeZone ?? "UTC";
    const talkOf = (talks: { start: number; end: number; room: string | null }[]) => {
      const t = talks.find((x) => x.end > now()) ?? talks.at(-1) ?? null;
      return t ? { when: t.start > now() ? whenPhrase(t.start, now(), tz) : "", room: t.room, status: talkStatus(t.start, t.end, now()) } : null;
    };
    const current = (id?.current?.works ?? []).map((w) => ({ title: w.title, type: w.type, award: w.award, link: workLink(w.title, w.doi), talk: talkOf(w.talks), venue: null }));
    const past = (id?.archived ?? []).map((w) => ({ title: w.title, type: w.type, award: w.award, link: workLink(w.title, w.doi), talk: null, venue: [w.venue, w.year].filter(Boolean).join(" ") }));
    const champ = id?.champion ?? null;
    const champTalk = champ ? talkOf(champ.talks) : null;
    return {
      displayName: p.displayName,
      personId: p.personId,
      institution: id?.institution ?? null,
      topic: p.topic,
      suggestedTopic: id?.current?.topic ?? id?.topic ?? null,
      works: [...current, ...past].slice(0, 8),
      verified: p.verified,
      custom: { calling: p.custom.calling, last: p.custom.last },
      archive: p.archive.flatMap((l) => {
        const a = ev.archive.find((x) => x.id === l.programmeId);
        const person = ev.archived.get(l.programmeId)?.people[l.personId];
        return a && person ? [{ programmeId: l.programmeId, personId: l.personId, source: a.name, name: person.name, institution: person.institution }] : [];
      }),
      firstTime: p.firstTime,
      champion: champ ? { id: champ.id, title: champ.title, when: champTalk?.when ?? "", room: champTalk?.room ?? null } : null,
    };
  }

  function eventOfGame(code: string) {
    const id = d.games.get(code)?.eventId;
    return id ? d.events.get(id) : null;
  }

  /** Called from the WebSocket handler. Returns true if the message was a profile message. */
  function handleProfileMessage(code: string, playerId: string, msg: ClientMessage): boolean {
    if (msg.type !== "profile_set" && msg.type !== "profile_use") return false;
    const session = d.sessions.get(code);
    const ev = eventOfGame(code);
    const fail = (message: string) => d.send(code, playerId, { type: "error", code: "profile", message, ref: msg.id });
    if (!session || !ev) {
      fail("This game isn't part of a conference event.");
      return true;
    }
    let profile: Profile;
    if (msg.type === "profile_use") {
      const found = d.events.profileByToken(msg.token);
      if (!found || found.ev.id !== ev.id) {
        fail("That profile belongs to a different event.");
        return true;
      }
      profile = found.profile;
    } else {
      try {
        profile = d.events.upsertProfile(ev, msg.token ?? null, {
          personId: msg.personId,
          displayName: msg.displayName ?? session.playerState(playerId)?.displayName ?? "Player",
          topic: msg.topic ?? null,
          customCalling: msg.customCalling,
          customLast: msg.customLast,
          archive: msg.archive,
          firstTime: msg.firstTime,
          championId: msg.championId,
        });
      } catch (err) {
        fail(err instanceof Error ? err.message : "Couldn't save the profile.");
        return true;
      }
    }
    d.links.set(`${code}:${playerId}`, profile.token);
    if (profile.personId !== null || profile.archive.length) session.renamePlayer(playerId, profile.displayName);
    d.send(code, playerId, { type: "profile", token: profile.token, profile: summary(ev, profile) });
    return true;
  }

  function eventInfo(code: string) {
    const ev = eventOfGame(code);
    return ev ? { id: ev.id, name: ev.name, hasProgramme: !!ev.programme } : null;
  }

  // ------------------------------------------------------------------ public routes

  async function publicRoute(req: IncomingMessage, parts: string[], url: URL, reply: Reply, res: ServerResponse): Promise<boolean> {
    if (req.method !== "GET") return false;

    // Scoreboard feed and ceremony for a game
    if (parts[0] === "api" && parts[1] === "sessions" && parts[2] && (parts[3] === "feed" || parts[3] === "ceremony")) {
      const code = parts[2].toUpperCase();
      const g = d.games.get(code);
      if (!g) return reply(404, { error: "not_found" }), true;
      if (parts[3] === "ceremony") return reply(200, { ceremony: g.feed.ceremony }), true;
      const since = Number(url.searchParams.get("since") ?? 0) || 0;
      const ev = g.eventId ? d.events.get(g.eventId) : null;
      reply(200, { ...g.feed.since(since), event: ev ? { id: ev.id, name: ev.name } : null });
      return true;
    }

    // Author search across this year's programme and the archive, for linking a profile (programme data is public)
    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "people") {
      const ev = d.events.get(parts[2]);
      if (!ev || (!ev.programme && !ev.archive.length)) return reply(404, { error: "no_programme" }), true;
      const q = url.searchParams.get("q") ?? "";
      const sources = [
        ...(ev.programme ? [{ id: null as string | null, name: ev.programme.conference.name, prog: ev.programme }] : []),
        ...ev.archive.flatMap((a) => {
          const prog = ev.archived.get(a.id);
          return prog ? [{ id: a.id as string | null, name: a.name, prog }] : [];
        }),
      ];
      const people = sources.flatMap((src) =>
        searchPeople(src.prog, q, 8).map((p) => ({
          personId: p.id,
          programmeId: src.id,
          source: src.name,
          name: p.name,
          institution: p.institution,
          works: p.contentIds.slice(0, 3).map((id) => src.prog.contents[id]?.title).filter(Boolean),
          workCount: p.contentIds.length,
        })),
      );
      reply(200, { people: people.slice(0, 40) });
      return true;
    }

    // Paper search in this year's programme, for attendees championing a paper
    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "papers") {
      const ev = d.events.get(parts[2]);
      const prog = ev?.programme;
      if (!prog) return reply(404, { error: "no_programme" }), true;
      const tz = prog.conference.timeZone;
      reply(200, {
        papers: searchContents(prog, url.searchParams.get("q") ?? "", 10).map((c) => {
          const t = c.talks.find((x) => x.end > now()) ?? c.talks[0];
          return {
            id: c.id,
            title: c.title,
            type: c.type,
            authors: c.authorIds.slice(0, 3).map((a) => prog.people[a]?.name).filter(Boolean),
            more: Math.max(0, c.authorIds.length - 3),
            when: t && t.start > now() ? whenPhrase(t.start, now(), tz) : "",
            room: t?.room ?? null,
          };
        }),
      });
      return true;
    }

    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "public") {
      const ev = d.events.get(parts[2]);
      if (!ev) return reply(404, { error: "not_found" }), true;
      reply(200, { id: ev.id, name: ev.name, conference: ev.programme?.conference ?? null });
      return true;
    }

    // QR codes for paper links on the scoreboard (only ACM DL and DOI links)
    if (parts[0] === "qr") {
      const target = url.searchParams.get("u") ?? "";
      if (!/^https:\/\/(doi\.org|dl\.acm\.org)\//.test(target) || target.length > 400) return reply(400, { error: "bad_link" }), true;
      const svg = await QRCode.toString(target, { type: "svg", errorCorrectionLevel: "M", margin: 1 });
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" });
      res.end(svg);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ admin routes

  async function adminRoute(req: IncomingMessage, parts: string[], reply: Reply): Promise<boolean> {
    if (parts[0] !== "api" || parts[1] !== "events") return false;
    const method = req.method ?? "GET";

    if (parts.length === 2 && method === "GET") {
      reply(200, d.events.list().map(eventListing));
      return true;
    }
    if (parts.length === 2 && method === "POST") {
      const body = await readBody(req, 64_000);
      const ev = d.events.create(String(body.name ?? ""));
      reply(201, eventListing(ev));
      return true;
    }
    const ev = parts[2] ? d.events.get(parts[2]) : null;
    if (!ev) return reply(404, { error: "not_found" }), true;

    if (parts.length === 3 && method === "GET") {
      reply(200, eventDetail(ev));
      return true;
    }
    if (parts.length === 3 && method === "DELETE") {
      d.events.delete(ev.id);
      reply(200, { ok: true });
      return true;
    }

    // Programme: upload the JSON file itself
    if (parts[3] === "programme" && parts.length === 4 && method === "POST") {
      let raw: unknown;
      try {
        raw = JSON.parse(await readRaw(req, MAX_PROGRAMME_BYTES));
      } catch (err) {
        return reply(400, { error: "bad_programme", detail: err instanceof Error && err.message.includes("large") ? err.message : "That file isn't valid JSON." }), true;
      }
      return importInto(ev, raw, { kind: "file", url: null, revision: null }, reply), true;
    }
    // Programme: fetch from a feed URL (e.g. https://chidigitalexperience.org/data/chi2027/latest.json)
    if (parts[3] === "programme" && (parts[4] === "url" || parts[4] === "refresh") && method === "POST") {
      const body = parts[4] === "url" ? await readBody(req, 64_000) : {};
      const src = parts[4] === "url" ? String(body.url ?? "") : (ev.source?.url ?? "");
      if (!/^https:\/\/[^\s]+$/.test(src)) return reply(400, { error: "bad_url", detail: "Give an https:// address of a programme JSON file." }), true;
      try {
        const { raw, revision } = await fetchProgramme(src);
        return importInto(ev, raw, { kind: "url", url: src, revision }, reply), true;
      } catch (err) {
        return reply(502, { error: "fetch_failed", detail: err instanceof Error ? err.message : "Couldn't fetch that address." }), true;
      }
    }

    // Archive of past programmes: upload, fetch from an address, remove
    if (parts[3] === "archive" && parts.length === 4 && method === "POST") {
      let raw: unknown;
      try {
        raw = JSON.parse(await readRaw(req, MAX_PROGRAMME_BYTES));
      } catch (err) {
        return reply(400, { error: "bad_programme", detail: err instanceof Error && err.message.includes("large") ? err.message : "That file isn't valid JSON." }), true;
      }
      return archiveInto(ev, raw, { kind: "file", url: null, revision: null }, reply), true;
    }
    if (parts[3] === "archive" && parts[4] === "url" && method === "POST") {
      const body = await readBody(req, 64_000);
      const src = String(body.url ?? "");
      if (!/^https:\/\/[^\s]+$/.test(src)) return reply(400, { error: "bad_url", detail: "Give an https:// address of a programme JSON file." }), true;
      try {
        const { raw, revision } = await fetchProgramme(src);
        return archiveInto(ev, raw, { kind: "url", url: src, revision }, reply), true;
      } catch (err) {
        return reply(502, { error: "fetch_failed", detail: err instanceof Error ? err.message : "Couldn't fetch that address." }), true;
      }
    }
    if (parts[3] === "archive" && parts[4] && method === "DELETE") {
      return reply(200, { ok: d.events.removeArchive(ev, parts[4]) }), true;
    }

    // Library decisions
    if (parts[3] === "library" && parts[4] === "reset" && method === "POST") {
      const body = await readBody(req, 64_000);
      const kind = body.kind ? (String(body.kind) as LibraryLine["kind"]) : undefined;
      if (kind && !KINDS.includes(kind)) return reply(400, { error: "bad_kind" }), true;
      d.events.resetLines(ev, kind);
      return reply(200, { ok: true }), true;
    }
    if (parts[3] === "library" && method === "POST") {
      const body = await readBody(req, 64_000);
      const status = String(body.status) as LineStatus;
      if (!STATUSES.includes(status)) return reply(400, { error: "bad_status" }), true;
      if (parts[4] === "bulk") {
        const kind = body.kind ? (String(body.kind) as LibraryLine["kind"]) : undefined;
        if (kind && !KINDS.includes(kind)) return reply(400, { error: "bad_kind" }), true;
        d.events.setAll(ev, status, kind);
        return reply(200, { ok: true }), true;
      }
      const ok = d.events.setLine(ev, String(body.lineId), status, body.text === undefined ? undefined : String(body.text));
      return reply(ok ? 200 : 404, { ok }), true;
    }

    // Profiles: verify at the booth, approve custom lines, remove
    if (parts[3] === "profiles" && parts[4]) {
      if (method === "DELETE") return reply(200, { ok: d.events.deleteProfile(ev, parts[4]) }), true;
      if (method === "POST") {
        const body = await readBody(req, 64_000);
        const st = (v: unknown) => (STATUSES.includes(v as LineStatus) ? (v as LineStatus) : undefined);
        const p = d.events.reviewProfile(ev, parts[4], {
          verified: typeof body.verified === "boolean" ? body.verified : undefined,
          calling: st(body.calling),
          last: st(body.last),
        });
        return reply(p ? 200 : 404, p ? { ok: true } : { error: "not_found" }), true;
      }
    }
    reply(404, { error: "not_found" });
    return true;
  }

  function importInto(ev: ConferenceEvent, raw: unknown, source: { kind: "file" | "url"; url: string | null; revision: number | null }, reply: Reply) {
    try {
      const prog = d.events.importProgramme(ev, raw, source);
      reply(200, { ok: true, conference: prog.conference, counts: prog.counts });
    } catch (err) {
      if (err instanceof ProgrammeError) reply(400, { error: "bad_programme", detail: err.message });
      else throw err;
    }
  }

  function archiveInto(ev: ConferenceEvent, raw: unknown, source: { kind: "file" | "url"; url: string | null; revision: number | null }, reply: Reply) {
    try {
      const entry = d.events.addArchive(ev, raw, source);
      reply(200, { ok: true, entry });
    } catch (err) {
      if (err instanceof ProgrammeError) reply(400, { error: "bad_programme", detail: err.message });
      else throw err;
    }
  }

  function eventListing(ev: ConferenceEvent) {
    return {
      id: ev.id,
      name: ev.name,
      createdAt: ev.createdAt,
      conference: ev.programme ? { name: ev.programme.conference.name, counts: ev.programme.counts } : null,
      games: [...d.games.entries()].filter(([, g]) => g.eventId === ev.id).map(([code]) => code),
    };
  }

  function eventDetail(ev: ConferenceEvent) {
    const lib = d.events.library(ev);
    return {
      ...eventListing(ev),
      source: ev.source,
      conference: ev.programme ? { ...ev.programme.conference, counts: ev.programme.counts } : null,
      archive: ev.archive,
      library: lib.map((l) => ({ id: l.id, kind: l.kind, text: l.text, original: l.original, status: l.status, when: l.when ?? null, note: l.note ?? null, award: l.award ?? null })),
      profiles: Object.values(ev.profiles)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((p) => ({
          id: p.id,
          displayName: p.displayName,
          personId: p.personId,
          institution: p.personId !== null ? (ev.programme?.people[p.personId]?.institution ?? null) : null,
          topic: p.topic,
          verified: p.verified,
          custom: p.custom,
          pastEntries: p.archive.length,
          firstTime: p.firstTime,
          champion: p.championId !== null ? (ev.programme?.contents[p.championId]?.title ?? null) : null,
        })),
    };
  }

  return { newFeed, handleProfileMessage, eventInfo, publicRoute, adminRoute, profileOf };
}

// --------------------------------------------------------------------- helpers

async function readRaw(req: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error(`The file is too large (limit ${Math.round(limit / 1024 / 1024)} MB).`);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readBody(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  try {
    const raw = await readRaw(req, limit);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Fetch a programme feed; for CHI Digital Experience feeds also read its revision. */
async function fetchProgramme(url: string): Promise<{ raw: unknown; revision: number | null }> {
  const get = async (u: string) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), URL_TIMEOUT_MS);
    try {
      const r = await fetch(u, { signal: ctrl.signal, headers: { accept: "application/json" }, cache: "no-store" });
      if (!r.ok) throw new Error(`The server answered ${r.status}.`);
      const len = Number(r.headers.get("content-length") ?? 0);
      if (len > MAX_PROGRAMME_BYTES) throw new Error("The file is too large.");
      const text = await r.text();
      if (text.length > MAX_PROGRAMME_BYTES) throw new Error("The file is too large.");
      return JSON.parse(text) as unknown;
    } finally {
      clearTimeout(t);
    }
  };
  let revision: number | null = null;
  let target = url;
  if (/\/latest\.json(\?.*)?$/.test(url)) {
    try {
      const v = (await get(url.replace(/latest\.json(\?.*)?$/, `version.json?t=${Date.now()}`))) as { revision?: number; revision_url?: string };
      if (typeof v.revision === "number") revision = v.revision;
      if (typeof v.revision_url === "string" && /^https:\/\//.test(v.revision_url)) target = v.revision_url;
    } catch {
      /* no version.json: just fetch the file */
    }
  }
  return { raw: await get(target), revision };
}
