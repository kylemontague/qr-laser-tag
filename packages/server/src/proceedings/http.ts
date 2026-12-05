import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import QRCode from "qrcode";
import type { ClientMessage, ProfileSummary, ServerMessageBody } from "@qrlt/protocol";
import type { GameSession } from "../engine";
import { EventStore, LineStatus, Profile, ConferenceEvent, type EventSource } from "./events";
import { GameFeed, workLink } from "./feed";
import { ProgrammeError, searchContents, searchPeople, normaliseProgrammeWithReport, canonicalEditionKey } from "./programme";
import { identityOf, publicIdentityOf } from "./identity";
import { projectGameRecord } from "./history-projection";
import { talkStatus, whenPhrase } from "./when";
import type { LibraryLine } from "./library";
import { WebSocket } from "ws";
import { QueueClientMessage, type QueueServerMessage, type GameRules } from "@qrlt/protocol";
import { Booth, BoothConfig, DEFAULT_BOOTH, type Entry } from "./booth";
import { PlayerCards, formatCode, makeCode, normaliseCode } from "./cards";
import { TryArena, isDemoEvent } from "./try";
import { FONTS, PRESETS, appTheme, checkTheme, cleanTheme, themeCss, type ThemeSettings } from "./themes";
import { RefreshScheduler, RefreshSettings, emptyRefreshState, calculateRefreshPlan, isRefreshQuiet, type RefreshEvent } from "./refresh";
import { programmeLoader, type ProgrammeLoader } from "./programme-loader";
import { PROGRAMME_FEEDS, knownProgrammeFeed } from "./feeds";
import { vestCode, ClaimDraft, VerificationDecision, ProfilePreferences } from "@qrlt/protocol";
import { claimView, emptyClaim, ClaimError } from "./claims";
import { searchCandidates, candidateEntryFor, CandidateSearchError, type CandidateSource } from "./search";
import { VerificationChallenges, VerificationError } from "./verification";
import { VerifierAuth, VerifierAuthError } from "./verifier-auth";

/**
 * Proceedings mode: conference events with an imported programme, the
 * organisers' message library, player profiles and the scoreboard feed.
 */

const MAX_PROGRAMME_BYTES = 60 * 1024 * 1024; // CHI 2026 is about 12 MB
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
  /** Create a game in an event (used by the booth rotation). */
  createSession: (rules: Partial<GameRules>, eventId: string | null) => GameSession;
  /** The address players use (e.g. https://lasqr.sigchi.app); QR codes always point here. */
  publicUrl?: string | null;
  /** The /try practice arena for judges and visitors (default on). */
  tryDemo?: boolean;
  /** The client's address, for rate limits (honours a trusted proxy only). */
  clientAddress?: (req: IncomingMessage) => string;
  now?: () => number;
  programmeLoader?: Pick<ProgrammeLoader, "load">;
  verifierTokens?: Record<string, string>;
  sharedVerifierToken?: string;
  researchExportEnabled?: boolean;
  researchConsentText?: string;
  researchConsentTextVersion?: string;
}

type Reply = (status: number, body: unknown) => void;

export function createProceedings(d: ProceedingsDeps) {
  const now = d.now ?? Date.now;
  const loader = d.programmeLoader ?? programmeLoader;
  const licenceCache = new WeakMap<ConferenceEvent, { stamp: string; notices: Array<{ edition: string; text: string }> }>();
  const challenges = new VerificationChallenges(now);
  const loans = new Map<string, { eventId: string; profileId: string; gameCode: string | null; expiresAt: number }>();
  const delegated = new Map<string, string>();
  function loan(ev: ConferenceEvent, p: Profile, gameCode: string | null) {
    for (const [token, value] of loans) if (value.expiresAt <= now()) loans.delete(token);
    if (loans.size >= 10000) throw new ClaimError("loan_capacity", "The loaner service is busy.", 503);
    const token = `loan_${randomBytes(24).toString("base64url")}`;
    loans.set(token, { eventId: ev.id, profileId: p.id, gameCode, expiresAt: now() + 4 * 60 * 60_000 });
    return token;
  }
  const verifier = new VerifierAuth({ staff: d.verifierTokens, sharedToken: d.sharedVerifierToken }, now);

  const refreshEvent = (ev: ConferenceEvent): RefreshEvent => ({ eventId: ev.id, programme: ev.programme,
    settings: RefreshSettings.parse(ev.refreshSettings ?? {}), snapshotRef: ev.source?.sourceSnapshotRef ?? null,
    generation: ev.programmeVersion?.generation ?? 0, sourceUrl: ev.source?.kind === "url" ? ev.source.url : null });
  const refreshes = new RefreshScheduler({ now,
    listEvents: () => d.events.list().map(refreshEvent),
    getEvent: (id) => { const ev = d.events.get(id); return ev ? refreshEvent(ev) : null; },
    readState: (id) => d.events.get(id)?.refreshState ?? emptyRefreshState(),
    saveState: (id, state) => { const ev = d.events.get(id); if (ev) d.events.setRefreshState(ev, state); },
    safe: (id) => { const ev = d.events.get(id); return !!ev && programmeSafe(ev); },
    load: async (event) => { const ev = d.events.get(event.eventId); if (!ev || !event.sourceUrl) throw new Error("The programme source is unavailable."); return loadProgramme(ev, event.sourceUrl, true); },
    publish: async (id, result, generation, guard) => {
      const ev = d.events.get(id);
      if (!ev || ev.programmeVersion?.generation !== generation || !guard()) throw new Error("The programme changed.");
      if (result.status === "loaded") {
        checkFeed(ev, result.raw, result.source.url);
        if (!guard()) throw new Error("A game or player call started.");
        d.events.importProgramme(ev, result.raw, sourceOf(result.source.url, result.source));
      } else if (ev.source) { ev.source = { ...ev.source, ...sourceOf(result.source.url, result.source) }; d.events.saveMetadata(ev); }
      return { counts: ev.programme?.counts };
    },
  });

  function profileOf(code: string, playerId: string): Profile | null {
    const token = d.links.get(`${code}:${playerId}`);
    return token ? (d.events.profileByToken(token)?.profile ?? null) : null;
  }

  function newFeed(session: GameSession, eventId: string | null): GameEntry {
    const ev = eventId ? d.events.get(eventId) : null;
    const feed = new GameFeed(session, d.events, ev, (pid) => profileOf(session.code, pid), now);
    if (ev) feed.onRecord = (record) => d.events.addGameRecord(ev, record);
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
      verified: p.claim?.state === "verified",
      claim: claimView(p.claim ?? emptyClaim()),
      authorIdentityId: p.authorIdentityId,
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
    if (delegated.has(`${code}:${playerId}`)) {
      d.send(code, playerId, { type: "error", code: "loaner_read_only", message: "Use your own phone to change your profile." });
      return true;
    }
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
        // Without a token, update the profile already attached to this player
        const token = msg.token ?? d.links.get(`${code}:${playerId}`) ?? null;
        profile = d.events.upsertProfile(ev, token, {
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

  /**
   * After a player joins a game in an event: link the profile this device
   * already has for the event, or make one, so the game reaches their history.
   */
  function attachOnJoin(code: string, playerId: string, displayName: string, tokens: string[]) {
    const ev = eventOfGame(code);
    const session = d.sessions.get(code);
    if (!ev || !session) return;
    const key = `${code}:${playerId}`;
    const existing = d.links.get(key) ? d.events.profileByToken(d.links.get(key)!) : null;
    const grantToken = tokens.find((token) => {
      const value = loans.get(token);
      return value && value.eventId === ev.id && value.expiresAt > now() && (!value.gameCode || value.gameCode === code);
    });
    const grant = grantToken ? loans.get(grantToken)! : null;
    if (tokens.some((token) => token.startsWith("loan_")) && !grant) return;
    let profile;
    try {
      profile = grant ? ev.profiles[grant.profileId] : existing?.profile ?? d.events.profileForEvent(ev, tokens, displayName);
      if (!profile) return;
      if (grant && grantToken) { grant.gameCode = code; delegated.set(key, grantToken); }
    } catch {
      return; // the event's profile ceiling: play on without a profile
    }
    d.links.set(key, profile.token);
    if (profile.personId !== null || profile.archive.length) session.renamePlayer(playerId, profile.displayName);
    d.send(code, playerId, { type: "profile", token: delegated.get(key) ?? profile.token, profile: summary(ev, profile) });
  }

  function eventInfo(code: string) {
    const ev = eventOfGame(code);
    return ev ? { id: ev.id, name: ev.name, hasProgramme: !!ev.programme, demo: isDemoEvent(ev), theme: appTheme(d.events.theme(ev)) } : null;
  }

  // ------------------------------------------------------------------ public routes

  async function publicRoute(req: IncomingMessage, parts: string[], url: URL, reply: Reply, res: ServerResponse): Promise<boolean> {
    if (parts[0] === "api" && parts[1] === "verify") return verificationRoute(req, parts, reply);
    if (parts[0] === "verification-qr" && parts[1] && req.method === "GET") {
      const { normaliseCode } = await import("./cards");
      const code = normaliseCode(parts[1].replace(/\.png$/, ""));
      if (!/^[0-9A-Z]{6}$/.test(code)) return reply(400, { error: "bad_code" }), true;
      const png = await QRCode.toBuffer(`${originOf(req)}/verify#${code}`, { width: 400, margin: 2 });
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }); res.end(png); return true;
    }
    if (parts[0] === "api" && parts[1] === "events" && parts[3] === "profile") return profileRoute(req, parts, reply);
    if (req.method === "POST" && parts[0] === "api" && (parts[1] === "cards" || (parts[1] === "events" && parts[3] === "cards"))) {
      return cardRoute(req, parts, reply);
    }
    if (req.method !== "GET") return false;

    // Scoreboard feed and ceremony for a game
    if (parts[0] === "api" && parts[1] === "sessions" && parts[2] && (parts[3] === "feed" || parts[3] === "ceremony")) {
      const code = parts[2].toUpperCase();
      const g = d.games.get(code);
      if (!g) return reply(404, { error: "not_found" }), true;
      if (parts[3] === "ceremony") return reply(200, { ceremony: g.feed.ceremony, licences: g.eventId ? programmeLicences(d.events.get(g.eventId)!) : [] }), true;
      const since = Number(url.searchParams.get("since") ?? 0) || 0;
      const ev = g.eventId ? d.events.get(g.eventId) : null;
      reply(200, { ...g.feed.since(since), licences: ev ? programmeLicences(ev) : [], event: ev ? { id: ev.id, name: ev.name } : null });
      return true;
    }

    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "people" && (url.searchParams.get("format") === "candidates" || parts[4] === "entry")) {
      const ev = d.events.get(parts[2]);
      if (!ev) return reply(404, { error: "not_found" }), true;
      const sources = programmeSources(ev);
      if (parts[4] === "entry") {
        const editionKey = url.searchParams.get("editionKey") ?? "";
        if (!/^[a-z0-9][a-z0-9-]{0,63}:\d{4}$/.test(editionKey)) return reply(400, { error: "bad_edition" }), true;
        let source = sources.find((s) => canonicalEditionKey(s.programme.conference) === editionKey);
        if (!source) {
          const snapshot = d.events.programmes.list(editionKey).sort((a, b) => (b.source.importedAt ?? 0) - (a.source.importedAt ?? 0))[0];
          if (snapshot) source = { programme: snapshot.programme, sourceSnapshotRef: snapshot.sourceSnapshotRef, current: false };
        }
        const entry = source ? candidateEntryFor(source, Number(url.searchParams.get("personId")), { paperLimit: 200 }) : null;
        return reply(entry ? 200 : 404, entry ? { entry } : { error: "not_found" }), true;
      }
      try {
        return reply(200, searchCandidates(sources, (url.searchParams.get("q") ?? "").slice(0, 100), {
          institution: (url.searchParams.get("institution") ?? "").slice(0, 200), cursor: url.searchParams.get("cursor"), title: url.searchParams.get("by") === "title",
        })), true;
      } catch (error) {
        if (error instanceof CandidateSearchError) return reply(409, { error: error.code, detail: "The programme changed. Search again." }), true;
        throw error;
      }
    }
    // Author search across this year's programme and the archive, for linking a profile (programme data is public)
    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "people") {
      const ev = d.events.get(parts[2]);
      if (!ev || (!ev.programme && !ev.archive.length)) return reply(404, { error: "no_programme" }), true;
      const q = (url.searchParams.get("q") ?? "").slice(0, 100);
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
        papers: searchContents(prog, (url.searchParams.get("q") ?? "").slice(0, 100), 10).map((c) => {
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

    // A finished game's record (what was on the public scoreboard, kept)
    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "games" && parts[4]) {
      const ev = d.events.get(parts[2]);
      const rec = ev ? d.events.gameRecord(ev, parts[4]) : null;
      if (!ev || !rec) return reply(404, { error: "not_found" }), true;
      reply(200, { event: { id: ev.id, name: ev.name }, licences: programmeLicences(ev), game: projectGameRecord(ev, rec), people: peopleIn(ev, rec.players.map((p) => p.profileId)) });
      return true;
    }
    // A player's history, found by the profile token their device holds
    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "history") {
      const ev = d.events.get(parts[2]);
      const token = String(req.headers["x-profile-token"] ?? "");
      const found = token ? d.events.profileByToken(token) : null;
      if (!ev || !found || found.ev.id !== ev.id) return reply(404, { error: "no_history" }), true;
      const me = found.profile;
      const games = d.events.gamesOf(ev, me.id).map((g) => {
        const mine = g.players.find((p) => p.profileId === me.id)!;
        const teams = Object.entries(g.teamScores);
        const top = Math.max(...teams.map(([, v]) => v), 0);
        const winners = teams.filter(([, v]) => v === top).map(([t]) => t);
        return {
          code: g.code,
          endedAt: g.endedAt,
          team: mine.team,
          score: mine.score,
          teamScores: g.teamScores,
          result: teams.length < 2 ? null : winners.length > 1 ? "draw" : winners[0] === mine.team ? "won" : "lost",
          players: g.players.length,
        };
      });
      // Everyone they played with or against who has a profile: people to discover
      const met = new Map<string, { teammate: number; opponent: number }>();
      for (const g of d.events.gamesOf(ev, me.id)) {
        const myTeam = g.players.find((p) => p.profileId === me.id)!.team;
        for (const p of g.players) {
          if (!p.profileId || p.profileId === me.id) continue;
          const m = met.get(p.profileId) ?? { teammate: 0, opponent: 0 };
          if (p.team === myTeam && myTeam !== "solo") m.teammate++;
          else m.opponent++;
          met.set(p.profileId, m);
        }
      }
      const people = peopleIn(ev, [...met.keys()]).map((p) => ({ ...p, ...met.get(p.profileId)! }));
      reply(200, { event: { id: ev.id, name: ev.name, theme: appTheme(d.events.theme(ev)) }, you: { displayName: me.displayName }, licences: programmeLicences(ev), games, people });
      return true;
    }
    // The booth for the scoreboard: current and next game, who is called, how to sign up
    if (parts[0] === "api" && parts[1] === "events" && parts[2] && parts[3] === "booth" && parts[4] === "public") {
      const ev = d.events.get(parts[2]);
      if (!ev) return reply(404, { error: "not_found" }), true;
      reply(200, { eventName: ev.name, booth: boothFor(ev).publicView() });
      return true;
    }
    if (parts[0] === "queue-info" && parts[1]) {
      const ev = d.events.get(parts[1].replace(/\.svg$/, ""));
      if (!ev) return reply(404, { error: "not_found" }), true;
      const target = `${originOf(req)}/queue/${ev.id}`;
      if (!parts[1].endsWith(".svg")) return reply(200, { url: target }), true;
      const svg = await QRCode.toString(target, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-cache" });
      res.end(svg);
      return true;
    }

    // An event's theme: its stylesheet, and its logo if the organisers added one
    if (parts[0] === "theme" && parts[1]) {
      const id = parts[1].replace(/\.css$/, "");
      const ev = d.events.get(id);
      if (!ev) return reply(404, { error: "not_found" }), true;
      if (parts[1].endsWith(".css")) {
        res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache" });
        res.end(themeCss(d.events.theme(ev)));
        return true;
      }
      if (parts[2] === "logo") {
        const logo = d.events.theme(ev).logo ? d.events.logo(ev) : null;
        if (!logo) return reply(404, { error: "no_logo" }), true;
        res.writeHead(200, { "content-type": logo.type, "cache-control": "no-cache", "content-security-policy": "default-src 'none'" });
        res.end(logo.data);
        return true;
      }
    }

    // A player card or recovery code as a QR image (PNG, so the app can show it too)
    if (parts[0] === "card-qr" && parts[1]) {
      const code = normaliseCode(parts[1].replace(/\.png$/, ""));
      if (!/^[0-9A-Z]{6}$|^[0-9A-Z]{10}$/.test(code)) return reply(400, { error: "bad_code" }), true;
      const png = await QRCode.toBuffer(`${originOf(req)}/card/${formatCode(code)}`, { type: "png", errorCorrectionLevel: "M", margin: 2, width: 480 });
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
      res.end(png);
      return true;
    }

    // The practice arena: its state, the stable join link phones scan, and bib QR codes
    if ((parts[0] === "api" && parts[1] === "try") || parts[0] === "try") {
      if (d.tryDemo === false) return reply(404, { error: "no_demo" }), true;
      const arena = tryArena();
      if (parts[0] === "api") return reply(200, arena.view(originOf(req))), true;
      if (parts[1] === "join") {
        res.writeHead(302, { location: `/join/${arena.current().code}`, "cache-control": "no-store" });
        res.end();
        return true;
      }
      if (parts[1] === "join.svg" || (parts[1] === "bib" && /^\d{2}\.svg$/.test(parts[2] ?? ""))) {
        const text = parts[1] === "join.svg" ? `${originOf(req)}/try/join` : vestCode(parts[2]!.slice(0, 2), "front");
        const svg = await QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
        res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=300" });
        res.end(svg);
        return true;
      }
      return false; // /try itself is a page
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
      ev.claimPolicyVersion = 1;
      if (body.testData === true) { ev.testData = true; d.events.saveMetadata(ev); }
      // The look chosen when setting up the event (a preset; it can be changed later)
      if (typeof body.look === "string" && PRESETS.some((p) => p.id === body.look)) d.events.setTheme(ev, cleanTheme({ preset: body.look }));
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
    if (parts[3] === "disclosure" && method === "POST") {
      const body = await readBody(req, 4_000);
      if (typeof body.showClaimsBeforeVerification !== "boolean") return reply(400, { error: "bad_disclosure_setting" }), true;
      d.events.setShowClaimsBeforeVerification(ev, body.showClaimsBeforeVerification);
      return reply(200, { ok: true, showClaimsBeforeVerification: ev.showClaimsBeforeVerification }), true;
    }

    // Programme: upload the JSON file itself
    if (parts[3] === "programme" && parts.length === 4 && method === "POST") {
      let raw: unknown;
      let hash: string;
      try {
        const bytes = await readBytes(req, MAX_PROGRAMME_BYTES);
        hash = createHash("sha256").update(bytes).digest("hex");
        raw = JSON.parse(bytes.toString("utf8"));
      } catch (err) {
        return reply(400, { error: "bad_programme", detail: err instanceof Error && err.message.includes("large") ? err.message : "That file isn't valid JSON." }), true;
      }
      return importInto(ev, raw, { kind: "file", url: null, revision: null, hash }, reply), true;
    }
    // Programme: fetch from a feed URL (e.g. https://chidigitalexperience.org/data/chi2027/latest.json)
    if (parts[3] === "programme" && (parts[4] === "url" || parts[4] === "refresh") && method === "POST") {
      if (parts[4] === "refresh") {
        try { const occurrence = refreshes.request(ev.id); refreshes.tick(); return reply(202, { ok: true, status: "queued", occurrence }), true; }
        catch (error) { return reply(400, { error: "refresh_unavailable", detail: error instanceof Error ? error.message : "No source is configured." }), true; }
      }
      const body = parts[4] === "url" ? await readBody(req, 64_000) : {};
      const src = parts[4] === "url" ? String(body.url ?? "") : (ev.source?.url ?? "");
      if (!/^https:\/\/[^\s]+$/.test(src)) return reply(400, { error: "bad_url", detail: "Give an https:// address of a programme JSON file." }), true;
      try {
        if (!programmeSafe(ev)) return reply(409, { error: "programme_busy", detail: "Wait until the game and player calls finish." }), true;
        const generation = ev.programmeVersion?.generation ?? 0;
        const previousUrl = ev.source?.url;
        const result = await loadProgramme(ev, src, false);
        if (d.events.get(ev.id) !== ev || generation !== (ev.programmeVersion?.generation ?? 0) || previousUrl !== ev.source?.url) {
          return reply(409, { error: "programme_changed", detail: "The programme changed while this request was running." }), true;
        }
        if (!programmeSafe(ev)) return reply(409, { error: "programme_busy", detail: "A game or player call started during the download." }), true;
        if (result.status === "throttled") return reply(429, { error: "feed_throttled", retryAt: result.retryAt }), true;
        if (result.status === "unchanged") {
          if (ev.source) { ev.source = { ...ev.source, ...sourceOf(src, result.source) }; d.events.saveMetadata(ev); }
          return reply(200, { ok: true, status: "unchanged", source: ev.source, conference: ev.programme?.conference, counts: ev.programme?.counts }), true;
        }
        return importInto(ev, result.raw, sourceOf(src, result.source), reply), true;
      } catch (err) {
        return reply(502, { error: "fetch_failed", detail: err instanceof Error ? err.message : "Couldn't fetch that address." }), true;
      }
    }

    if (parts[3] === "programme-refresh") {
      if (method === "GET") {
        const context = refreshEvent(ev), plan = ev.programme ? calculateRefreshPlan(ev.programme, context.settings) : null;
        return reply(200, { settings: context.settings, state: ev.refreshState ?? emptyRefreshState(), plan, snapshotRef: context.snapshotRef,
          next: plan?.occurrences.filter((o) => o.dueAt >= now()).slice(0, 3) ?? [], previousAvailable: !!ev.programmeVersion?.previous }), true;
      }
      if (method === "POST" && parts[4] === "settings") {
        const body = await readBody(req, 64_000), parsed = RefreshSettings.safeParse(body);
        if (!parsed.success) return reply(400, { error: "bad_refresh_settings", detail: "Check dates, local times and quiet intervals." }), true;
        const plan = ev.programme ? calculateRefreshPlan(ev.programme, parsed.data) : null;
        if (parsed.data.enabled && (!plan?.valid || parsed.data.approvedPlanVersion !== plan.version || parsed.data.approvedSnapshotRef !== ev.source?.sourceSnapshotRef)) {
          return reply(409, { error: "approve_refresh_plan", detail: "Preview and approve the current programme plan first.", plan }), true;
        }
        d.events.setRefreshSettings(ev, parsed.data); return reply(200, { ok: true, plan }), true;
      }
      if (method === "POST" && parts[4] === "preview") {
        const body = await readBody(req, 64_000), parsed = RefreshSettings.safeParse(body);
        if (!parsed.success || !ev.programme) return reply(400, { error: "bad_refresh_settings" }), true;
        return reply(200, { plan: calculateRefreshPlan(ev.programme, parsed.data), snapshotRef: ev.source?.sourceSnapshotRef }), true;
      }
      if (method === "POST" && parts[4] === "now") {
        try { const occurrence = refreshes.request(ev.id); refreshes.tick(); return reply(202, { ok: true, occurrence }), true; }
        catch { return reply(400, { error: "refresh_unavailable", detail: "Import a current programme from a feed first." }), true; }
      }
      if (method === "POST" && parts[4] === "rollback") {
        const context = refreshEvent(ev), plan = ev.programme ? calculateRefreshPlan(ev.programme, context.settings) : null;
        if (!programmeSafe(ev) || !plan || !isRefreshQuiet(plan, now())) return reply(409, { error: "programme_busy", detail: "Wait for an approved quiet window without games or player calls." }), true;
        try { d.events.rollbackProgramme(ev); return reply(200, { ok: true }), true; }
        catch (error) { return reply(400, { error: "rollback_unavailable", detail: error instanceof Error ? error.message : "Rollback failed." }), true; }
      }
    }
    // Look and feel: presets, the event's theme, contrast checks, logo
    if (parts[3] === "theme") {
      const report = (t: ThemeSettings) => ({ theme: t, checks: checkTheme(t), presets: PRESETS.map(({ id, name, description, settings }) => ({ id, name, description, settings })), fonts: Object.fromEntries(Object.entries(FONTS).map(([k, f]) => [k, f.name])), hasLogo: !!d.events.logo(ev) });
      if (method === "GET" && parts.length === 4) return reply(200, report(d.events.theme(ev))), true;
      if (method === "POST" && (parts[4] === "check" || parts.length === 4)) {
        const body = await readBody(req, 64_000);
        const t = cleanTheme(body as Partial<ThemeSettings>);
        const failed = checkTheme(t).filter((c) => !c.pass);
        if (parts[4] === "check") return reply(200, report(t)), true;
        if (failed.length) return reply(400, { error: "contrast", detail: `${failed.length} contrast ${failed.length === 1 ? "check fails" : "checks fail"}; adjust the colours.`, ...report(t) }), true;
        d.events.setTheme(ev, t);
        return reply(200, report(d.events.theme(ev))), true;
      }
      if (parts[4] === "logo" && method === "DELETE") {
        d.events.setLogo(ev, null);
        return reply(200, report(d.events.theme(ev))), true;
      }
      if (parts[4] === "logo" && method === "POST") {
        let data: Buffer;
        try {
          data = await readBytes(req, 300_000);
        } catch {
          return reply(400, { error: "too_large", detail: "Logos can be up to 300 KB." }), true;
        }
        // Raster images only, recognised by their signature (SVG can carry scripts)
        const type = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "image/png"
          : data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff ? "image/jpeg"
          : data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP" ? "image/webp"
          : null;
        if (!type) return reply(400, { error: "bad_image", detail: "Use a PNG, JPEG or WebP image." }), true;
        d.events.setLogo(ev, { type, data });
        return reply(200, report(d.events.theme(ev))), true;
      }
    }

    // Booth: settings, the referee's view of every game and its people, actions
    if (parts[3] === "booth") {
      const booth = boothFor(ev);
      if (method === "GET" && parts.length === 4) return reply(200, booth.adminView()), true;
      if (method === "POST" && parts[4] === "config") {
        const body = await readBody(req, 64_000);
        const patch = cleanBoothPatch(body);
        if (!patch) return reply(400, { error: "bad_config", detail: "Times are in minutes (0 to 120) and teams hold 1 to 20 players." }), true;
        booth.configure(patch);
        d.events.saveBoothConfig(ev, booth.config);
        return reply(200, booth.adminView()), true;
      }
      if (method === "POST" && parts[4] === "start-now") {
        const body = await readBody(req, 64_000);
        return reply(200, { ok: booth.startNow(String(body.slotId)) }), true;
      }
      if (method === "POST" && parts[4] === "remove") {
        const body = await readBody(req, 64_000);
        return reply(200, { ok: booth.remove(String(body.entryId)) }), true;
      }
    }

    if (parts[3] === "feeds" && method === "GET") {
      return reply(200, { feeds: PROGRAMME_FEEDS.filter((f) => f.use !== "test" || ev.testData) }), true;
    }
    if (parts[3] === "archive" && parts[4] === "batch" && method === "POST") {
      const body = await readBody(req, 64_000);
      if (!Array.isArray(body.urls) || body.urls.length < 1 || body.urls.length > 20 || body.urls.some((u) => typeof u !== "string" || u.length > 2048)) {
        return reply(400, { error: "bad_batch", detail: "Provide 1 to 20 programme addresses." }), true;
      }
      const replaceExisting = body.replaceExisting === true;
      const results: unknown[] = [];
      for (const address of body.urls as string[]) {
        const url = address.trim();
        try {
          if (d.events.get(ev.id) !== ev) throw new Error("The event was deleted.");
          const feed = knownProgrammeFeed(url);
          if (feed?.edition) {
            const existing = ev.archive.find((a) => canonicalEditionKey(a) === canonicalEditionKey(feed.edition!));
            if (existing && !replaceExisting) { results.push({ url, status: "skipped", reason: "This edition is already imported.", entry: existing }); continue; }
          }
          const result = await loadProgramme(ev, url, false);
          if (result.status === "throttled") { results.push({ url, status: "failed", reason: "The feed is rate limited. Try later.", retryAt: result.retryAt }); continue; }
          if (result.status !== "loaded") { results.push({ url, status: "skipped", reason: "No programme change." }); continue; }
          archiveInto(ev, result.raw, sourceOf(url, result.source), (_status, payload) => results.push({ url, ...payload as object }), replaceExisting);
        } catch (error) {
          results.push({ url, status: error instanceof ProgrammeError ? "skipped" : "failed", reason: error instanceof Error ? error.message : "Import failed." });
        }
      }
      return reply(200, { results }), true;
    }
    // Archive of past programmes: upload, fetch from an address, remove
    if (parts[3] === "archive" && parts.length === 4 && method === "POST") {
      let raw: unknown;
      let hash: string;
      try {
        const bytes = await readBytes(req, MAX_PROGRAMME_BYTES);
        hash = createHash("sha256").update(bytes).digest("hex");
        raw = JSON.parse(bytes.toString("utf8"));
      } catch (err) {
        return reply(400, { error: "bad_programme", detail: err instanceof Error && err.message.includes("large") ? err.message : "That file isn't valid JSON." }), true;
      }
      return archiveInto(ev, raw, { kind: "file", url: null, revision: null, hash }, reply, new URL(req.url ?? "/", "http://localhost").searchParams.get("replace") === "true"), true;
    }
    if (parts[3] === "archive" && parts[4] === "url" && method === "POST") {
      const body = await readBody(req, 64_000);
      const src = String(body.url ?? "");
      if (!/^https:\/\/[^\s]+$/.test(src)) return reply(400, { error: "bad_url", detail: "Give an https:// address of a programme JSON file." }), true;
      try {
        const result = await loadProgramme(ev, src, false);
        if (result.status === "throttled") return reply(429, { error: "feed_throttled", retryAt: result.retryAt }), true;
        if (result.status !== "loaded") return reply(200, { ok: true, status: "skipped", reason: "No programme change." }), true;
        return archiveInto(ev, result.raw, sourceOf(src, result.source), reply, body.replaceExisting === true), true;
      } catch (err) {
        return reply(502, { error: "fetch_failed", detail: err instanceof Error ? err.message : "Couldn't fetch that address." }), true;
      }
    }
    if (parts[3] === "archive" && parts[4] && method === "DELETE") {
      return reply(200, { ok: d.events.removeArchive(ev, parts[4]) }), true;
    }

    if (parts[3] === "author-conflicts") {
      if (method === "GET") return reply(200, { conflicts: d.events.authors.listConflicts() }), true;
      if (method === "POST" && parts[4]) {
        const body = await readBody(req, 4_000);
        try { const conflict = d.events.resolveAuthorConflict(parts[4], String(body.winner ?? "")); return reply(200, { ok: true, conflict }), true; }
        catch (error) { if (error instanceof ClaimError) return reply(error.status, { error: error.code, detail: error.message }), true; throw error; }
      }
    }
    if (parts[3] === "author-links" && parts[4] === "export" && method === "GET") {
      if (!d.researchExportEnabled || !d.researchConsentTextVersion || !d.researchConsentText) return reply(403, { error: "research_not_enabled", detail: "The owner must approve the research process and consent text before export." }), true;
      const rows = d.events.authors.exportLinks((id, entry) => {
        const verified = d.events.list().some((event) => Object.values(event.profiles).some((profile) => profile.authorIdentityId === id && profile.claim?.state === "verified" && !profile.claim.conflict && !profile.claim.unresolved.length && profile.claim.entries.some((e) => e.editionKey === entry.editionKey && e.personId === entry.personId)));
        const snapshot = d.events.programmes.get(entry.sourceSnapshotRef);
        return { verified, importedId: snapshot?.programme.people[entry.personId]?.importedId ?? null };
      });
      return reply(200, { rows, licences: [...new Set(d.events.authors.pins().flatMap((ref) => d.events.programmes.get(ref)?.programme.licence ?? []))] }), true;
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
        const profile = ev.profiles[parts[4]];
        if (parts[5] === "author-recovery") {
          if (!profile?.authorIdentityId || !profile.personCheck || profile.claim?.state !== "verified" || typeof body.reason !== "string" || !body.reason.trim()) return reply(409, { error: "recovery_check_required", detail: "Check the badge and current claim, then provide a recovery reason." }), true;
          const transfer = d.events.authors.issueTransfer(profile.authorIdentityId);
          profile.claim.audit = [...profile.claim.audit, { at: now(), action: "author_recovery_granted", actor: "referee", revision: profile.claim.revision }].slice(-100);
          d.events.saveMetadata(ev); return reply(200, transfer), true;
        }
        if (body.claimDecision === "confirm" || body.claimDecision === "reject") {
          if (!profile || !Number.isSafeInteger(body.claimRevision)) return reply(400, { error: "bad_claim" }), true;
          try { if (body.claimDecision === "confirm") d.events.authorConflicts(ev, profile); d.events.decideClaim(ev, profile, Number(body.claimRevision), body.claimDecision, "referee", String(body.reason ?? "")); notifyProfile(ev, profile); return reply(200, { ok: true }), true; }
          catch (error) { if (error instanceof ClaimError) return reply(error.status, { error: error.code, detail: error.message }), true; throw error; }
        }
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

  function programmeLicences(ev: ConferenceEvent | null) {
    if (!ev) return [];
    const stamp = `${ev.source?.sourceSnapshotRef}|${ev.archive.map(a => a.source.sourceSnapshotRef).join("|")}|${ev.disclosureGeneration}`;
    const cached = licenceCache.get(ev); if (cached?.stamp === stamp) return cached.notices;
    const programmes = [ev.programme, ...ev.archived.values(), ...Object.values(ev.profiles).flatMap((p) => p.claim?.entries.map((e) => d.events.claimProgramme(ev, e)) ?? [])];
    const notices = [...new Map(programmes.filter((p): p is NonNullable<typeof p> => !!p).map((p) => [canonicalEditionKey(p.conference), { edition: `${p.conference.venue} ${p.conference.year ?? ""}`, text: p.licence?.slice(0, 2000) ?? "Programme data retains its source licence." }])).values()];
    licenceCache.set(ev, { stamp, notices }); return notices;
  }

  function programmeSources(ev: ConferenceEvent): CandidateSource[] {
    return [
      ...(ev.programme && ev.source?.sourceSnapshotRef ? [{ programme: ev.programme, sourceSnapshotRef: ev.source.sourceSnapshotRef, current: true }] : []),
      ...ev.archive.flatMap((a) => { const programme = ev.archived.get(a.id); return programme && a.source.sourceSnapshotRef ? [{ programme, sourceSnapshotRef: a.source.sourceSnapshotRef, current: false, archiveId: a.id }] : []; }),
    ];
  }

  function notifyProfile(ev: ConferenceEvent, p: Profile) {
    for (const [key, token] of d.links) {
      if (token !== p.token) continue;
      const split = key.indexOf(":");
      d.send(key.slice(0, split), key.slice(split + 1), { type: "profile", token: delegated.get(key) ?? p.token, profile: summary(ev, p) });
    }
  }

  async function profileRoute(req: IncomingMessage, parts: string[], reply: Reply): Promise<boolean> {
    const found = d.events.profileByToken(String(req.headers["x-profile-token"] ?? ""));
    if (!found || found.ev.id !== parts[2]) return reply(404, { error: "no_profile" }), true;
    const { ev, profile: p } = found;
    try {
      if (parts[4] === "author") {
        const authorToken = String(req.headers["x-author-token"] ?? "");
        if (req.method === "POST" && parts[5] === "transfer-redeem") {
          const body = await readBody(req, 4_000);
          const identityId = d.events.authors.transferIdentity(String(body.code ?? ""));
          // Persist the event association first. If that write fails, the one-time
          // transfer remains usable and the previous credential remains valid.
          d.events.associateAuthor(ev, p, identityId);
          const transfer = d.events.authors.redeemTransfer(String(body.code ?? ""));
          d.events.pinAuthors();
          return reply(200, { ...transfer, profile: summary(ev, p) }), true;
        }
        let identity = authorToken ? d.events.authors.authenticate(authorToken) : p.authorIdentityId ? d.events.authors.get(p.authorIdentityId) : null;
        let credential: string | undefined;
        if (req.method === "POST" && parts.length === 5) {
          if (p.authorIdentityId && identity && p.authorIdentityId !== identity.id) return reply(409, { error: "author_rebind_requires_transfer", detail: "Use an explicit ownership transfer to change the saved author identity." }), true;
          if (!identity) {
            identity = d.events.authors.migrate(`${ev.id}/${p.id}`, []);
            const created = d.events.authors.bootstrapCredential(`${ev.id}/${p.id}`); identity = created.identity; credential = created.credential;
          } else if (!authorToken) {
            const created = d.events.authors.bootstrapCredential(`${ev.id}/${p.id}`); identity = created.identity; credential = created.credential;
          }
          d.events.associateAuthor(ev, p, identity.id);
          const entries = new Map(identity.entries.map((e) => [`${e.editionKey}/${e.personId}`, e]));
          for (const entry of p.claim?.entries ?? []) entries.set(`${entry.editionKey}/${entry.personId}`, { ...entry, linkedAt: now(), method: "player" });
          identity = d.events.authors.update(identity.id, identity.version, [...entries.values()]);
          d.events.pinAuthors(); d.events.authorConflicts(ev, p);
          return reply(200, { identity, credential, profile: summary(ev, p), research: { enabled: !!d.researchConsentTextVersion && !!d.researchConsentText, text: d.researchConsentText ?? null, textVersion: d.researchConsentTextVersion ?? null } }), true;
        }
        if (!authorToken || !identity || p.authorIdentityId && p.authorIdentityId !== identity.id) return reply(401, { error: "author_unauthorised", detail: "Restore your author ownership credential first." }), true;
        if (req.method === "GET") return reply(200, { identity, research: { enabled: !!d.researchConsentTextVersion && !!d.researchConsentText, text: d.researchConsentText ?? null, textVersion: d.researchConsentTextVersion ?? null } }), true;
        if (req.method === "DELETE" && parts[5] === "entries") {
          const body = await readBody(req, 4_000);
          if (typeof body.expectedVersion !== "number" || typeof body.editionKey !== "string" || !Number.isSafeInteger(body.personId)) return reply(400, { error: "bad_entry" }), true;
          identity = d.events.withdrawAuthorEntry(identity.id, body.expectedVersion, body.editionKey, body.personId as number);
          return reply(200, { identity, profile: summary(ev, ev.profiles[p.id]!) }), true;
        }
        if (req.method === "POST" && parts[5] === "transfer") return reply(200, d.events.authors.issueTransfer(identity.id)), true;
        if (req.method === "POST" && parts[5] === "consent") {
          const body = await readBody(req, 4_000);
          if (typeof body.expectedVersion !== "number" || typeof body.agreed !== "boolean") return reply(400, { error: "bad_consent" }), true;
          if (body.agreed && (!d.researchConsentTextVersion || body.textVersion !== d.researchConsentTextVersion || !d.researchConsentText)) return reply(403, { error: "research_not_enabled", detail: "Research consent is not enabled. You can still play." }), true;
          identity = d.events.authors.consent(identity.id, body.expectedVersion, body.agreed, typeof body.textVersion === "string" ? body.textVersion.slice(0, 40) : "");
          return reply(200, { identity }), true;
        }
        return reply(404, { error: "not_found" }), true;
      }
      if (req.method === "GET" && parts.length === 4) return reply(200, { profile: summary(ev, p) }), true;
      if ((parts[4] === "claim" || parts.length === 4) && req.method === "POST") {
        const body = await readBody(req, 64_000);
        const preferences = parts.length === 4 ? ProfilePreferences.safeParse(body.preferences) : null;
        if (preferences && !preferences.success) return reply(400, { error: "bad_preferences" }), true;
        const parsed = ClaimDraft.safeParse(parts.length === 4 ? body.claim : body);
        if (!parsed.success) return reply(400, { error: "bad_claim", detail: "Choose papers and supply the current claim revision." }), true;
        d.events.updateClaim(ev, p, parsed.data, preferences?.success ? preferences.data : undefined);
        d.events.authorConflicts(ev, p);
        challenges.invalidateProfile(ev.id, p.id, p.claim!.revision);
        notifyProfile(ev, p);
        return reply(200, { profile: summary(ev, p) }), true;
      }
      if (parts[4] === "verification" && req.method === "POST") {
        if (!p.claim || p.claim.state === "none" || p.claim.needsSelection || p.claim.unresolved.length || p.claim.conflict) {
          return reply(409, { error: "claim_not_ready", detail: "Select your papers before requesting verification." }), true;
        }
        const challenge = challenges.issue({ eventId: ev.id, profileId: p.id, claimRevision: p.claim.revision });
        return reply(200, { code: formatCode(challenge.code), qr: `/verification-qr/${challenge.code}.png`, expiresAt: challenge.expiresAt, claimRevision: challenge.claimRevision }), true;
      }
      if (parts[4] === "verification" && req.method === "DELETE") {
        const body = await readBody(req, 4_000);
        challenges.invalidateProfile(ev.id, p.id, undefined, typeof body.code === "string" ? body.code : undefined);
        return reply(200, { ok: true }), true;
      }
      return reply(404, { error: "not_found" }), true;
    } catch (error) {
      if (error instanceof ClaimError || error instanceof VerificationError) return reply(error.status, { error: error.code, detail: error.message }), true;
      throw error;
    }
  }

  async function verificationRoute(req: IncomingMessage, parts: string[], reply: Reply): Promise<boolean> {
    const address = d.clientAddress?.(req) ?? req.socket.remoteAddress ?? "?";
    try {
      const principal = verifier.authenticate(req.headers.authorization, address);
      const code = parts[2] ?? "";
      if (req.method === "GET" && parts.length === 3) {
        const challenge = challenges.preview(code, address);
        const ev = d.events.get(challenge.eventId);
        const p = ev?.profiles[challenge.profileId];
        if (!ev || !p || p.claim?.revision !== challenge.claimRevision) throw new ClaimError("stale_claim", "Ask the player for a new code.", 409);
        const entries = p.claim.entries.map((entry) => {
            const programme = d.events.claimProgramme(ev, entry);
            return { editionKey: entry.editionKey, name: programme?.people[entry.personId]?.name ?? "Unavailable", institution: programme?.people[entry.personId]?.institution ?? null,
              papers: entry.contentIds.map((id) => ({ id, title: programme?.contents[id]?.title ?? "Unavailable" })) };
          });
        return reply(200, { eventName: ev.name, displayName: [...new Set(entries.map((entry) => entry.name).filter((name) => name !== "Unavailable"))].join(" · ").slice(0, 160) || p.displayName,
          playerName: p.displayName, claimRevision: challenge.claimRevision, expiresAt: challenge.expiresAt, entries }), true;
      }
      if (req.method === "POST" && parts[3] === "decision") {
        const parsed = VerificationDecision.safeParse(await readBody(req, 4_000));
        if (!parsed.success) return reply(400, { error: "bad_decision" }), true;
        const profile = challenges.consume(code, parsed.data.claimRevision, principal, (challenge) => {
          const ev = d.events.get(challenge.eventId);
          const p = ev?.profiles[challenge.profileId];
          if (!ev || !p) throw new ClaimError("no_profile", "This profile is unavailable.", 404);
          if (parsed.data.decision === "confirm") d.events.authorConflicts(ev, p);
          d.events.decideClaim(ev, p, challenge.claimRevision, parsed.data.decision, principal.id, parsed.data.reason);
          return { ev, profile: p, summary: summary(ev, p) };
        }, address);
        notifyProfile(profile.ev, profile.profile);
        return reply(200, { ok: true, state: profile.summary.claim?.state }), true;
      }
      return reply(404, { error: "not_found" }), true;
    } catch (error) {
      if (error instanceof VerifierAuthError || error instanceof VerificationError || error instanceof ClaimError) return reply(error.status, { error: error.code, detail: error.message }), true;
      throw error;
    }
  }

  function programmeSafe(ev: ConferenceEvent) {
    for (const [code, game] of d.games) if (game.eventId === ev.id && d.sessions.get(code)?.status === "running") return false;
    return !booths.get(ev.id)?.slots.some((slot) => ["calling", "closed", "playing"].includes(slot.status));
  }

  function checkFeed(ev: ConferenceEvent, raw: unknown, url: string | null) {
    const feed = url ? knownProgrammeFeed(url) : null;
    if (feed?.use === "test" && !ev.testData) throw new ProgrammeError("The sandbox is test data. Use a test event.");
    const value = normaliseProgrammeWithReport(raw, { expectedEdition: feed?.edition ?? undefined });
    if (value.report.editionMatches === false) throw new ProgrammeError("The programme does not match the selected feed edition.");
    return value;
  }

  function sourceOf(url: string, metadata: { revision: number | null; generatedAt: string | null; hash: string | null; etag: string | null }): Omit<EventSource, "importedAt"> {
    return { kind: "url", url, revision: metadata.revision, generatedAt: metadata.generatedAt, hash: metadata.hash, etag: metadata.etag };
  }

  async function loadProgramme(ev: ConferenceEvent, url: string, refresh: boolean) {
    const feed = knownProgrammeFeed(url);
    if (feed?.use === "test" && !ev.testData) throw new ProgrammeError("The sandbox is test data. Use a test event.");
    return loader.load(url, {
      known: refresh ? ev.source ?? undefined : undefined,
      expectedEdition: feed?.id,
      expectVersion: feed?.expectsVersion,
    });
  }

  function importInto(ev: ConferenceEvent, raw: unknown, source: Omit<EventSource, "importedAt">, reply: Reply) {
    try {
      checkFeed(ev, raw, source.url);
      if (!programmeSafe(ev)) return reply(409, { error: "programme_busy", detail: "Wait until games and player calls finish." });
      const prog = d.events.importProgramme(ev, raw, source);
      reply(200, { ok: true, status: "imported", conference: prog.conference, counts: prog.counts, source: ev.source });
    } catch (err) {
      if (err instanceof ProgrammeError) reply(400, { status: "skipped", error: "bad_programme", detail: err.message, reason: err.message });
      else throw err;
    }
  }

  function archiveInto(ev: ConferenceEvent, raw: unknown, source: Omit<EventSource, "importedAt">, reply: Reply, replace = false) {
    try {
      const { programme, report } = checkFeed(ev, raw, source.url);
      const edition = canonicalEditionKey(programme.conference);
      const duplicate = ev.archive.find((a) => canonicalEditionKey(a) === edition);
      if (duplicate && !replace) return reply(200, { ok: true, status: "skipped", reason: "This edition is already imported. Set replaceExisting to replace it.", entry: duplicate, report: duplicate.source.report ?? report });
      const entry = d.events.addArchive(ev, raw, source, { replace });
      reply(200, { ok: true, status: "imported", entry, report: entry.source.report });
    } catch (err) {
      if (err instanceof ProgrammeError) reply(400, { status: "skipped", error: "bad_programme", detail: err.message, reason: err.message });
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
      testData: !!ev.testData,
      showClaimsBeforeVerification: !!ev.showClaimsBeforeVerification,
      feeds: PROGRAMME_FEEDS.filter((f) => f.use !== "test" || ev.testData),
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
          personChecked: !!(p.personCheck || p.verified),
          claimState: p.claim?.state ?? "none",
          claim: claimView(p.claim ?? emptyClaim()),
          custom: p.custom,
          pastEntries: p.archive.length,
          firstTime: p.firstTime,
          champion: p.championId !== null ? (ev.programme?.contents[p.championId]?.title ?? null) : null,
        })),
    };
  }

  // ------------------------------------------------------------------ player cards and recovery codes

  const cards = new PlayerCards(now);

  /**
   * POST /api/events/:id/cards  {kind: "card" | "recovery"} with the player's profile token
   *   makes a player card (for a booth phone) or shows their recovery code.
   * POST /api/cards/:code/redeem  {purpose: "loaner" | "restore"}
   *   swaps a code for the profile it stands for.
   */
  async function cardRoute(req: IncomingMessage, parts: string[], reply: Reply): Promise<boolean> {
    const body = await readBody(req, 4_000);
    if (parts[1] === "events") {
      const ev = d.events.get(parts[2] ?? "");
      const token = String(req.headers["x-profile-token"] ?? "");
      const found = token ? d.events.profileByToken(token) : null;
      if (!ev || !found || found.ev.id !== ev.id) return reply(404, { error: "no_profile" }), true;
      const p = found.profile;
      if (body.kind === "recovery") {
        const code = d.events.recoveryCode(ev, p, () => makeCode(10));
        return reply(200, { kind: "recovery", code: formatCode(code), qr: `/card-qr/${code}.png`, expiresAt: null }), true;
      }
      // If they hold a place in a booth game that has been called, the card carries it
      const booth = booths.get(ev.id);
      const entry = booth?.entries.find((e) => e.profileToken === p.token && ["called", "checked_in"].includes(e.status));
      const gameCode = entry ? (booth!.entryView(entry).game?.code ?? null) : null;
      if (entry && entry.status === "called") booth!.checkIn(entry.token); // showing the card at the booth counts as checking in
      const card = cards.issue(ev.id, p.id, gameCode);
      return reply(200, { kind: "card", code: formatCode(card.code), qr: `/card-qr/${card.code}.png`, expiresAt: card.expiresAt, gameCode }), true;
    }
    // Redeem
    const who = d.clientAddress?.(req) ?? req.socket.remoteAddress ?? "?";
    if (!cards.allowAttempt(who)) return reply(429, { error: "too_many", detail: "Too many tries. Wait a few minutes." }), true;
    let raw = parts[2] ?? "";
    try {
      raw = decodeURIComponent(raw);
    } catch {
      /* leave it as typed */
    }
    const code = normaliseCode(raw);
    const purpose = body.purpose === "loaner" ? "loaner" : "restore";
    if (code.length === 6) {
      const card = cards.take(code);
      const ev = card ? d.events.get(card.eventId) : null;
      const p = ev && card ? ev.profiles[card.profileId] : null;
      if (!card || !ev || !p) return reply(404, { error: "bad_code", detail: "That player card has expired or was already used. Make a new one." }), true;
      return reply(200, { eventId: ev.id, eventName: ev.name, profileToken: loan(ev, p, card.gameCode), displayName: p.displayName, gameCode: card.gameCode, loaner: true }), true;
    }
    const found = code.length === 10 ? d.events.byRecovery(code) : null;
    if (!found) return reply(404, { error: "bad_code", detail: "That code wasn't recognised. Check it and try again." }), true;
    return reply(200, { eventId: found.ev.id, eventName: found.ev.name, profileToken: purpose === "loaner" ? loan(found.ev, found.profile, null) : found.profile.token, displayName: found.profile.displayName, gameCode: null, loaner: purpose === "loaner" }), true;
  }

  /** Buzz a locked phone through Expo's push service (best effort). */
  function sendPush(e: Entry, title: string, body: string) {
    if (!e.pushToken || !/^Expo(nent)?PushToken\[/.test(e.pushToken)) return;
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
    if (process.env.EXPO_ACCESS_TOKEN) headers.authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers,
      body: JSON.stringify({ to: e.pushToken, title, body, sound: "default", priority: "high", channelId: "queue" }),
    }).catch((err) => console.warn("push failed", err instanceof Error ? err.message : err));
  }

  /** Public summaries of the people behind these profiles: names, institutions, papers. */
  function peopleIn(ev: ConferenceEvent, profileIds: Array<string | null>) {
    const out = [];
    for (const pid of new Set(profileIds)) {
      const p = pid ? ev.profiles[pid] : null;
      if (!p) continue;
      const id = publicIdentityOf(ev, p, now());
      out.push({
        profileId: p.id,
        name: p.displayName,
        institution: id?.institution ?? null,
        topic: id?.topic ?? null,
        works: (id?.works ?? []).slice(0, 4).map((w) => ({ title: w.title, venue: [w.venue, w.year].filter(Boolean).join(" "), award: w.award, link: workLink(w.title, w.doi) })),
        champion: id?.champion ? { title: id.champion.title, link: workLink(id.champion.title, id.champion.doi) } : null,
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ booth and queue

  const booths = new Map<string, Booth>();
  const queueSockets = new Map<string, Set<{ ws: WebSocket; token: string | null; last: string }>>();

  function boothFor(ev: ConferenceEvent): Booth {
    let b = booths.get(ev.id);
    if (!b) {
      b = new Booth(
        { ...DEFAULT_BOOTH, ...(ev.booth ?? {}) },
        {
          now,
          createGame: (cfg) =>
            d.createSession(
              {
                durationMs: cfg.gameMinutes * 60_000,
                maxTeamSize: cfg.maxTeamSize,
                teamAssignment: "balance",
                // Booth games need the app and a scanner unless the referee allows a camera demo
                allowCameraControllers: cfg.allowCameraPlayers,
                allowSimulatorControllers: false,
              },
              ev.id,
            ),
          getGame: (code) => d.sessions.get(code) ?? null,
          profileFor: (name, token) => d.events.profileForEvent(ev, token ? [token] : [], name).token,
          changed: () => pushQueue(ev.id),
          notify: sendPush,
        },
      );
      b.timeZone = ev.programme?.conference.timeZone ?? "UTC";
      booths.set(ev.id, b);
    }
    return b;
  }

  function cleanBoothPatch(body: Record<string, unknown>): Partial<BoothConfig> | null {
    const out: Partial<BoothConfig> = {};
    const mins = ["gameMinutes", "changeoverMinutes", "callMinutes", "checkInCloseMinutes"] as const;
    for (const k of mins) {
      if (body[k] === undefined) continue;
      const v = Number(body[k]);
      if (!Number.isFinite(v) || v < 0 || v > 120) return null;
      out[k] = Math.round(v * 2) / 2;
    }
    if (body.maxTeamSize !== undefined) {
      const v = Number(body.maxTeamSize);
      if (!Number.isInteger(v) || v < 1 || v > 20) return null;
      out.maxTeamSize = v;
    }
    if (body.maxGamesAhead !== undefined) {
      const v = Number(body.maxGamesAhead);
      if (!Number.isInteger(v) || v < 1 || v > 30) return null;
      out.maxGamesAhead = v;
    }
    if (typeof body.open === "boolean") out.open = body.open;
    if (typeof body.autoStart === "boolean") out.autoStart = body.autoStart;
    if (typeof body.allowCameraPlayers === "boolean") out.allowCameraPlayers = body.allowCameraPlayers;
    if ((out.gameMinutes ?? 1) < 1) return null;
    return out;
  }

  function originOf(req: IncomingMessage) {
    if (d.publicUrl) return d.publicUrl.replace(/\/$/, "");
    const proto = String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0]!.trim();
    return `${proto}://${req.headers["x-forwarded-host"] ?? req.headers.host}`;
  }

  /** Send each phone in an event's queue its own place, when anything changed. */
  function pushQueue(eventId: string) {
    const ev = d.events.get(eventId);
    const socks = queueSockets.get(eventId);
    if (!ev || !socks) return;
    const booth = boothFor(ev);
    const pub = booth.publicView();
    for (const s of socks) {
      const entry = s.token ? booth.byToken(s.token) : null;
      const msg: QueueServerMessage = { type: "state", token: entry ? s.token : null, entry: entry ? booth.entryView(entry) : null, booth: pub, eventName: ev.name, theme: appTheme(d.events.theme(ev)) };
      // Skip unchanged states (the clock alone doesn't count; phones count down themselves)
      const key = JSON.stringify({ ...msg, booth: { ...pub, now: 0 } });
      if (key === s.last) continue;
      s.last = key;
      if (s.ws.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify(msg));
    }
  }

  /** A phone on the queue page. */
  function handleQueueSocket(ws: WebSocket) {
    let eventId: string | null = null;
    const me = { ws, token: null as string | null, last: "", profileTokens: [] as string[] };
    const fail = (message: string) => ws.send(JSON.stringify({ type: "error", message } satisfies QueueServerMessage));
    ws.on("message", (raw) => {
      let msg: QueueClientMessage;
      try {
        const r = QueueClientMessage.safeParse(JSON.parse(raw.toString()));
        if (!r.success) return fail("That message wasn't understood.");
        msg = r.data;
      } catch {
        return fail("That message wasn't understood.");
      }
      if (msg.type === "hello") {
        const ev = d.events.get(msg.eventId);
        if (!ev) return fail("That event doesn't exist.");
        eventId = ev.id;
        const booth = boothFor(ev);
        me.token = msg.token && booth.byToken(msg.token) ? msg.token : null;
        me.profileTokens = msg.profileTokens ?? [];
        if (me.token && msg.pushToken !== undefined) booth.setPushToken(me.token, msg.pushToken ?? null);
        if (!queueSockets.has(ev.id)) queueSockets.set(ev.id, new Set());
        queueSockets.get(ev.id)!.add(me);
        me.last = "";
        return pushQueue(ev.id);
      }
      const ev = eventId ? d.events.get(eventId) : null;
      if (!ev) return fail("Say hello first.");
      const booth = boothFor(ev);
      if (msg.type === "signup") {
        if (me.token && booth.byToken(me.token)) return pushQueue(ev.id);
        // Keep the profile this phone already has for the event, so all its games share one history
        const mine = me.profileTokens.find((t) => d.events.profileByToken(t)?.ev.id === ev.id) ?? null;
        const r = booth.signUp(msg.name, msg.singleRider, mine);
        if ("error" in r) return fail(r.error);
        me.token = r.token;
        if (msg.pushToken) booth.setPushToken(r.token, msg.pushToken);
        me.last = "";
        return pushQueue(ev.id);
      }
      if (!me.token) return fail("Sign up first.");
      if (msg.type === "checkin") {
        const r = booth.checkIn(me.token);
        if (!r.ok) fail(r.error);
      } else if (msg.type === "leave") booth.leave(me.token);
      else if (msg.type === "rejoin") {
        if (!booth.rejoin(me.token)) fail("You can't rejoin right now.");
      } else if (msg.type === "single_rider") booth.setSingleRider(me.token, msg.on);
      me.last = "";
      pushQueue(ev.id);
    });
    ws.on("close", () => {
      if (eventId) queueSockets.get(eventId)?.delete(me);
    });
  }

  let arena: TryArena | null = null;
  function tryArena(): TryArena {
    arena ??= new TryArena({
      events: d.events,
      sessions: d.sessions,
      createSession: d.createSession,
      link: (code, playerId, token) => d.links.set(`${code}:${playerId}`, token),
      now,
    });
    return arena;
  }

  function tickBooths() {
    for (const b of booths.values()) b.tick();
    arena?.tick();
  }

  /**
   * The theme to put into a page as it is served, worked out from its address:
   * /booth, /queue, /me and /game name the event; /display, /join and /play a
   * game in it; /try and /display/try the practice arena's event.
   */
  function pageTheme(parts: string[]): { eventId: string; mode: string; motif: boolean; logo: boolean } | null {
    let ev: ConferenceEvent | null = null;
    const [page, a] = parts;
    if ((page === "booth" || page === "queue" || page === "me" || page === "game") && a) ev = d.events.get(a);
    else if ((page === "try" && !a) || (page === "display" && a === "try")) ev = d.tryDemo === false ? null : d.events.get(tryArena().view("").eventId ?? "");
    else if ((page === "display" || page === "join" || page === "play") && a) {
      const id = d.games.get(a.toUpperCase())?.eventId;
      ev = id ? d.events.get(id) : null;
    }
    if (!ev) return null;
    const t = d.events.theme(ev);
    return { eventId: ev.id, mode: t.mode, motif: t.motif, logo: t.logo && !!d.events.logo(ev) };
  }

  return { newFeed, handleProfileMessage, eventInfo, publicRoute, adminRoute, profileOf, attachOnJoin, handleQueueSocket, tickBooths, tickRefreshes: () => refreshes.tick(), waitForRefreshes: () => refreshes.whenIdle(), boothFor, pageTheme };
}

// --------------------------------------------------------------------- helpers

async function readRaw(req: IncomingMessage, limit: number): Promise<string> {
  return (await readBytes(req, limit)).toString("utf8");
}

async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error(`The file is too large (limit ${Math.round(limit / 1024 / 1024)} MB).`);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readBody(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  try {
    const raw = await readRaw(req, limit);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
