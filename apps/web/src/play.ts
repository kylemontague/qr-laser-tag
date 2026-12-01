import { GameClient, KeyValueStore, ShotTracker, cueFor, Cue } from "@qrlt/gateway";
import { appJoinLink, parseTargetCode, type GameSnapshot, type PlayerState, type ProfileSummary, type ServerMessage } from "@qrlt/protocol";
import { ReadingStartVerifier, type Controller } from "@qrlt/controller";
import { CameraController } from "./CameraController";
import { KitScannerController } from "./KitScannerController";

/**
 * Camera fallback: play in the browser with no app and no scanner.
 * Uses the same GameClient and ShotTracker as the mobile app.
 */

const app = document.getElementById("app")!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const newId = (): string =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

const sessionStore: KeyValueStore = {
  async get(k) {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  async set(k, v) {
    try {
      if (v === null) sessionStorage.removeItem(k);
      else sessionStorage.setItem(k, v);
    } catch {
      /* private mode: resume just won't survive a reload */
    }
  },
};

// ------------------------------------------------------------------ remembered name
const NAME_KEY = "qrlt.name";
const savedName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};
const saveName = (n: string) => {
  try {
    localStorage.setItem(NAME_KEY, n);
  } catch {
    /* private browsing: ask again next time */
  }
};

// ------------------------------------------------------------------ sound
let audio: AudioContext | null = null;
function beep(freqs: number[], dur = 0.08, type: OscillatorType = "square", gain = 0.12) {
  audio ??= new AudioContext();
  let t = audio.currentTime;
  for (const f of freqs) {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + dur);
    t += dur * 0.9;
  }
}
const vibrate = (p: number | number[]) => navigator.vibrate?.(p);

function playCue(c: Cue) {
  switch (c) {
    case "hit": beep([880, 1320]); vibrate(40); break;
    case "elimination": beep([660, 880, 1320], 0.09); vibrate([40, 40, 80]); break;
    case "damage": beep([140, 100], 0.15, "sawtooth", 0.2); vibrate(200); flash(); break;
    case "eliminated": beep([600, 450, 300, 150], 0.15, "sawtooth", 0.2); vibrate([300, 100, 300]); flash(); break;
    case "empty": case "rejected": beep([300], 0.05); break;
    case "respawn": case "game_start": case "pickup": beep([400, 800, 1200], 0.08, "sine"); break;
    case "game_end": beep([800, 600, 400], 0.15, "sine"); break;
    default: break;
  }
}

// ------------------------------------------------------------------ state
let self: PlayerState | null = null;
let game: GameSnapshot | null = null;
let banner = "";
let bannerTimer: ReturnType<typeof setTimeout> | undefined;
let clockOffset = 0;
let client: GameClient | null = null;
let camera: CameraController | null = null;
let controller: Controller | null = null;
let scanner: KitScannerController | null = null;
let setupActive = false;
let setupListener: ((e: Parameters<Parameters<Controller["on"]>[0]>[0]) => void) | null = null;
let wakeLock: { release(): Promise<void> } | null = null;

function setBanner(text: string) {
  banner = text;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    banner = "";
    renderHud();
  }, 1800);
  renderHud();
}

function flash() {
  const f = document.getElementById("flash");
  if (!f) return;
  f.classList.add("on");
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove("on")));
}

// ------------------------------------------------------------------ join
function renderJoin(error = "", editName = false) {
  const codeFromPath = (location.pathname.split("/").filter(Boolean)[1] ?? "").toUpperCase();
  const fromJoinLink = location.pathname.startsWith("/join/") && codeFromPath;
  const name = savedName();
  const secure = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
  app.innerHTML = `
    <form class="join" id="join">
      <h1>${fromJoinLink ? `Game ${esc(codeFromPath)}` : "Try QR Laser Tag"}</h1>
      ${fromJoinLink ? `<a class="button primary app-first" href="${esc(appJoinLink(location.href))}">Open in the QR Laser Tag app</a>` : ""}
      <p class="note">Real games are played with the app and a barcode scanner, with your phone locked in a pocket. In the browser you can try it by aiming your phone's camera, with the screen on.</p>
      ${fromJoinLink ? `<input type="hidden" name="code" value="${esc(codeFromPath)}">`
        : `<label>Game code <input name="code" required minlength="4" maxlength="12" autocapitalize="characters" value="${esc(codeFromPath)}"></label>`}
      ${name && !editName
        ? `<p class="playing-as">Playing as <strong>${esc(name)}</strong> <button type="button" class="link" id="changeName">Change</button><input type="hidden" name="name" value="${esc(name)}"></p>`
        : `<label>Your name <input name="name" required maxlength="32" autocomplete="nickname" value="${esc(name)}"></label>`}
      <p class="note">Walk, don't run, while you're looking at your screen. Aim at chests and backs, never faces.</p>
      ${secure ? "" : `<p class="error">The camera only works over a secure connection. Ask the referee for the https:// link.</p>`}
      ${error ? `<p class="error">${esc(error)}</p>` : ""}
      <button class="${fromJoinLink ? "" : "primary"}" ${secure ? "" : "disabled"}>Try it with my phone's camera</button>
    </form>`;
  const change = document.getElementById("changeName");
  if (change) change.onclick = () => renderJoin(error, true);
  (document.getElementById("join") as HTMLFormElement).onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const mode = "camera"; // scanners are for the app, which keeps working with the screen locked
    const playerName = String(f.get("name")).trim();
    saveName(playerName);
    void startGame(String(f.get("code")).trim(), playerName, mode);
  };
}

// ------------------------------------------------------------------ game
async function startGame(code: string, name: string, mode: "camera" | "scanner") {
  audio ??= new AudioContext(); // must be created from a user gesture on iOS
  if (mode === "scanner") {
    // The device chooser needs the click's user activation, so connect first.
    scanner = new KitScannerController();
    try {
      await scanner.connect();
    } catch (e) {
      scanner = null;
      renderJoin(`Scanner not connected: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    controller = scanner;
  }
  app.innerHTML = `
    <div class="game mode-${mode}" id="game">
      ${mode === "camera" ? `<video id="video" playsinline muted></video>
      <div class="reticle" id="reticle"></div>` : `<div class="scanner-panel" id="scannerPanel"></div>`}
      <div class="flash" id="flash"></div>
      <div class="hud" id="hud"></div>
      <div class="banner" id="banner" aria-live="polite"></div>
      <div id="overlay"></div>
      <div class="lobby-card" id="lobbyCard" hidden></div>
      <div class="controls">
        <button class="ghost" id="reload">Reload</button>
        <button class="ghost" id="leave">Leave</button>
        ${mode === "camera" ? `<button class="fire" id="fire" aria-pressed="false">Fire</button>` : ""}
      </div>
    </div>`;

  if (mode === "camera") {
    const video = document.getElementById("video") as HTMLVideoElement;
    camera = new CameraController(video);
    try {
      await camera.connect();
    } catch (e) {
      renderJoin(`Camera unavailable: ${e instanceof Error ? e.message : String(e)}. Allow camera access and try again.`);
      return;
    }
    controller = camera;
    fitReticle(video);
    window.addEventListener("resize", () => fitReticle(video));
  }
  const ctrl = controller!;

  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  client = new GameClient({ url, newId, store: sessionStore });
  const tracker = new ShotTracker({
    send: (b) => {
      if (!client?.send(b)) setBanner("Offline");
    },
    cue: (c) => {
      if (c === "fire") beep([1800, 600, 300], 0.04);
    },
    newId,
  });
  const reportController = () =>
    client?.send({
      type: "controller_status",
      connected: ctrl.isConnected(),
      capabilities: { ...ctrl.capabilities, commands: [...ctrl.capabilities.commands] },
    });
  tracker.setCapabilities(ctrl.capabilities);
  ctrl.on((e) => {
    if (e.type === "status") {
      tracker.setCapabilities(ctrl.capabilities);
      reportController();
      renderHud();
    }
    if (setupActive) setupListener?.(e);
    else if (registeringVest()) registerFrom(e);
    else tracker.handle(e);
  });

  client.onStatus((s, detail) => {
    if (s === "online") {
      reportController();
      // After a reconnect the server still knows our vest; re-send it if we had one.
      if (self?.vestId) client!.send({ type: "register_vest", vestId: self.vestId });
    } else tracker.reset();
    if (s === "failed") {
      void ctrl.disconnect();
      renderJoin(detail ?? "Could not join that game.");
    }
    renderHud();
  });
  client.onMessage((m) => {
    if (m.type === "welcome") {
      eventInfo = m.event ?? null;
      rules = m.rules as Rules;
      if (typeof m.rules.shotWindowMs === "number") tracker.setWindow(m.rules.shotWindowMs);
    }
    // A confirmed hit is the only time the scanner beeps on the game's behalf
    if (scanner && m.type === "shot_result" && (m.outcome === "hit" || m.outcome === "eliminated")) void scanner.send({ name: "beep", pattern: "hit" });
    onServer(m);
  });
  await client.join(code, name, Object.values(profileTokens()));

  // Keep the screen on while playing
  try {
    wakeLock = await (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen") ?? null;
  } catch {
    wakeLock = null;
  }

  document.getElementById("reload")!.onclick = () => client?.send({ type: "action", action: "reload" });
  document.getElementById("leave")!.onclick = async () => {
    await client?.leave();
    await ctrl.disconnect();
    await wakeLock?.release().catch(() => undefined);
    renderJoin();
  };
  setInterval(renderHud, 250);
  if (mode === "scanner") return;

  const fire = document.getElementById("fire")!;
  const reticle = document.getElementById("reticle")!;
  const down = (e: Event) => {
    e.preventDefault();
    fire.setAttribute("aria-pressed", "true");
    reticle.classList.add("aiming");
    camera?.pressTrigger();
  };
  const up = (e: Event) => {
    e.preventDefault();
    if (fire.getAttribute("aria-pressed") !== "true") return;
    fire.setAttribute("aria-pressed", "false");
    reticle.classList.remove("aiming");
    camera?.releaseTrigger();
  };
  fire.addEventListener("pointerdown", down);
  fire.addEventListener("pointerup", up);
  fire.addEventListener("pointercancel", up);
  fire.addEventListener("pointerleave", up);
  // Volume keys can't be captured in browsers, but a hardware keyboard or clicker can fire
  // Space fires too (a keyboard or clicker), but never while typing in a form
  const typing = (e: KeyboardEvent) => setupActive || (e.target instanceof HTMLElement && !!e.target.closest("input, textarea, select, [contenteditable]"));
  window.addEventListener("keydown", (e) => { if (e.code === "Space" && !e.repeat && !typing(e)) down(e); });
  window.addEventListener("keyup", (e) => { if (e.code === "Space" && !typing(e)) up(e); });
}

// ------------------------------------------------------------------ proceedings: link your papers
let eventInfo: { id: string; name: string; hasProgramme: boolean; demo?: boolean } | null = null;
let profile: ProfileSummary | null = null;
let profileOpen = false;
/** Profile tokens by event, shared with the queue and history pages. */
const profileTokens = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem("qrlt.profiles") ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
};
const profileToken = (id: string) => profileTokens()[id] ?? null;
const saveProfileToken = (id: string, token: string | null) => {
  try {
    const all = profileTokens();
    if (token) all[id] = token;
    else delete all[id];
    localStorage.setItem("qrlt.profiles", JSON.stringify(all));
  } catch {
    /* private browsing: kept for this visit only */
  }
};

interface FoundPerson {
  personId: number;
  /** null for this year's programme, else an archive id */
  programmeId: string | null;
  source: string;
  name: string;
  institution: string | null;
  works: string[];
  workCount: number;
}

interface FoundPaper {
  id: number;
  title: string;
  authors: string[];
  more: number;
  when: string;
  room: string | null;
}

/** The form's state while it's open, so searches can re-render it. */
interface Draft {
  current: { personId: number; name: string } | null;
  past: Map<string, { personId: number; name: string; source: string }>;
  firstTime: boolean;
  champion: { id: number; title: string } | null;
  found: FoundPerson[];
  papers: FoundPaper[];
  query: string;
  paperQuery: string;
}
let draft: Draft | null = null;

function openProfile() {
  const p = profile;
  draft = {
    current: p && p.personId !== null ? { personId: p.personId, name: p.displayName } : null,
    past: new Map((p?.archive ?? []).map((a) => [a.programmeId, { personId: a.personId, name: a.name, source: a.source }])),
    firstTime: p?.firstTime ?? false,
    champion: p?.champion ? { id: p.champion.id, title: p.champion.title } : null,
    found: [],
    papers: [],
    query: "",
    paperQuery: "",
  };
  profileOpen = true;
  setupActive = true; // scans during the form never become shots or vest registrations
  renderProfile();
}

function closeProfile() {
  profileOpen = false;
  setupActive = false;
  draft = null;
  document.getElementById("profileSheet")?.remove();
  renderLobby();
}

function renderProfile(note = "") {
  if (!eventInfo || !draft) return;
  const d = draft;
  let el = document.getElementById("profileSheet");
  if (!el) {
    el = document.createElement("div");
    el.id = "profileSheet";
    el.className = "setup";
    document.getElementById("game")?.append(el);
  }
  const keep = { topic: "", calling: "", last: "" };
  const prev = el.querySelector<HTMLFormElement>("#profileForm");
  if (prev) {
    const f = new FormData(prev);
    keep.topic = String(f.get("topic") ?? "");
    keep.calling = String(f.get("calling") ?? "");
    keep.last = String(f.get("last") ?? "");
  } else {
    keep.topic = profile?.topic ?? "";
    keep.calling = profile?.custom.calling?.text ?? "";
    keep.last = profile?.custom.last?.text ?? "";
  }
  const isPicked = (f: FoundPerson) =>
    f.programmeId === null ? d.current?.personId === f.personId : d.past.get(f.programmeId)?.personId === f.personId;
  const linked = [
    ...(d.current ? [`${esc(d.current.name)} (this year)`] : []),
    ...[...d.past.values()].map((x) => `${esc(x.name)} (${esc(x.source)})`),
  ];
  const groups = new Map<string, FoundPerson[]>();
  for (const f of d.found) groups.set(f.source, [...(groups.get(f.source) ?? []), f]);

  el.innerHTML = `
    <h2>Your work on the scoreboard</h2>
    <p>When you hit someone, or get hit, the scoreboard shows your papers, including ones from past conferences. Find yourself, then tick each entry that's you.</p>
    <form id="findMe" class="find">
      <label>Your name as an author <input name="q" autocomplete="name" placeholder="Start typing your name" value="${esc(d.query)}"></label>
    </form>
    ${[...groups.entries()].map(([source, people]) => `
      <h3 class="group">${esc(source)}</h3>
      <ul class="found">${people.map((f) => `<li><button type="button" data-pick="${esc(f.programmeId ?? "")}:${f.personId}" aria-pressed="${isPicked(f)}">
        <strong>${esc(f.name)}</strong>${f.institution ? `<span class="soft">${esc(f.institution)}</span>` : ""}
        <span class="soft">${esc(f.works[0] ?? "")}${f.workCount > 1 ? ` and ${f.workCount - 1} more` : ""}</span></button></li>`).join("")}</ul>`).join("")}
    ${linked.length ? `<p class="note">Linked: ${linked.join(", ")}. These papers may appear on the scoreboard.</p>` : ""}

    <label class="check"><input type="checkbox" id="firstTime" ${d.firstTime ? "checked" : ""}> This is my first time at this conference</label>

    <h3 class="group">Recommend a paper (optional)</h3>
    <p class="soft">Not presenting this year? Pick a paper from the programme to champion. The scoreboard will promote it when you play.</p>
    ${d.champion ? `<p class="note">Recommending “${esc(d.champion.title)}” <button type="button" class="link" id="dropChampion">Remove</button></p>` : ""}
    <form id="findPaper" class="find"><label>Search paper titles <input name="pq" value="${esc(d.paperQuery)}" placeholder="A word or two from the title"></label></form>
    <ul class="found">${d.papers.map((p) => `<li><button type="button" data-paper="${p.id}" aria-pressed="${d.champion?.id === p.id}">
      <strong>${esc(p.title)}</strong><span class="soft">${esc(p.authors.join(", "))}${p.more ? ` and ${p.more} more` : ""}</span>
      ${p.when ? `<span class="soft">${esc(p.when)}${p.room ? `, ${esc(p.room)}` : ""}</span>` : ""}</button></li>`).join("")}</ul>

    <form id="profileForm" class="profile-form">
      <label>Your topic, in a few words <input name="topic" maxlength="40" value="${esc(keep.topic)}" placeholder="${esc(profile?.suggestedTopic ?? "e.g. conversational agents")}"></label>
      <label>Your own calling card (optional) <input name="calling" maxlength="90" value="${esc(keep.calling)}" placeholder="Shown when you hit someone"></label>
      <label>Your own last words (optional) <input name="last" maxlength="90" value="${esc(keep.last)}" placeholder="Shown when you're knocked out"></label>
      <p class="soft">Your own lines appear once the referee has approved them and checked your badge at the booth. Until then the game uses its own lines.</p>
      ${note ? `<p class="error">${esc(note)}</p>` : ""}
      <div class="lobby-actions">
        <button type="button" id="closeProfile">Cancel</button>
        <button class="primary">Save</button>
      </div>
    </form>`;

  const search = (selector: string, path: string, apply: (data: unknown, q: string) => void) => {
    const input = el!.querySelector<HTMLInputElement>(`${selector} input`)!;
    (el!.querySelector(selector) as HTMLFormElement).onsubmit = (e) => e.preventDefault();
    let timer: ReturnType<typeof setTimeout> | undefined;
    input.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = input.value;
        if (q.trim().length < 2) return;
        try {
          const r = await fetch(`/api/events/${encodeURIComponent(eventInfo!.id)}/${path}?q=${encodeURIComponent(q)}`);
          apply(await r.json(), q);
          const pos = input.selectionStart;
          renderProfile();
          const again = document.querySelector<HTMLInputElement>(`${selector} input`);
          if (again) { again.focus(); again.setSelectionRange(pos, pos); }
        } catch {
          /* offline: keep what's there */
        }
      }, 250);
    };
  };
  search("#findMe", "people", (data, q) => { d.found = (data as { people?: FoundPerson[] }).people ?? []; d.query = q; });
  search("#findPaper", "papers", (data, q) => { d.papers = (data as { papers?: FoundPaper[] }).papers ?? []; d.paperQuery = q; });

  el.querySelectorAll<HTMLButtonElement>("[data-pick]").forEach((b) => {
    b.onclick = () => {
      const [prog, pid] = b.dataset.pick!.split(":");
      const f = d.found.find((x) => (x.programmeId ?? "") === prog && x.personId === Number(pid))!;
      if (f.programmeId === null) d.current = isPicked(f) ? null : { personId: f.personId, name: f.name };
      else if (isPicked(f)) d.past.delete(f.programmeId);
      else d.past.set(f.programmeId, { personId: f.personId, name: f.name, source: f.source });
      renderProfile();
    };
  });
  el.querySelectorAll<HTMLButtonElement>("[data-paper]").forEach((b) => {
    b.onclick = () => {
      const p = d.papers.find((x) => x.id === Number(b.dataset.paper))!;
      d.champion = d.champion?.id === p.id ? null : { id: p.id, title: p.title };
      renderProfile();
    };
  });
  const drop = el.querySelector<HTMLButtonElement>("#dropChampion");
  if (drop) drop.onclick = () => { d.champion = null; renderProfile(); };
  el.querySelector<HTMLInputElement>("#firstTime")!.onchange = (e) => { d.firstTime = (e.target as HTMLInputElement).checked; };
  el.querySelector<HTMLButtonElement>("#closeProfile")!.onclick = closeProfile;
  (el.querySelector("#profileForm") as HTMLFormElement).onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    client?.send({
      type: "profile_set",
      token: profileToken(eventInfo!.id),
      personId: d.current?.personId ?? null,
      displayName: self?.displayName,
      topic: String(f.get("topic") ?? "").trim() || null,
      customCalling: String(f.get("calling") ?? ""),
      customLast: String(f.get("last") ?? ""),
      archive: [...d.past.entries()].map(([programmeId, x]) => ({ programmeId, personId: x.personId })),
      firstTime: d.firstTime,
      championId: d.champion?.id ?? null,
    });
    closeProfile();
  };
}

// ------------------------------------------------------------------ lobby: vest, team, ready
type Rules = { teamAssignment?: string; teams?: string[]; mode?: string };
let rules: Rules = {};
let wantNewVest = false;
let vestMessage = "";

/** Until a vest is registered (or while changing it in the lobby), scans register the vest. */
function registeringVest() {
  if (!self) return false;
  if (!self.vestId) return true;
  return wantNewVest && game?.status === "lobby";
}

function registerFrom(e: Parameters<Parameters<Controller["on"]>[0]>[0]) {
  if (e.type !== "target_detected") return;
  const t = parseTargetCode(e.code);
  if (t.kind !== "vest") {
    vestMessage = "That isn't a vest code. Scan the code on your own vest.";
    beep([300], 0.08);
  } else {
    vestMessage = "";
    wantNewVest = false;
    client?.send({ type: "register_vest", vestId: t.vestId });
    beep([660, 990], 0.07, "sine");
  }
  renderLobby();
}

function renderLobby() {
  const card = document.getElementById("lobbyCard");
  if (!card) return;
  const show = !!self && (game?.status === "lobby" || !self.vestId);
  card.hidden = !show || !!setupStep || profileOpen;
  if (card.hidden || !self) return;
  const choose = rules.teamAssignment === "choose";
  const hasTeam = self.team !== "none";
  const ctrlOk = !!controller?.isConnected();
  // Text wrapped in one span so the list item's two-column grid keeps it together
  const step = (done: boolean, text: string) => `<li class="${done ? "done" : ""}"><span>${text}</span></li>`;
  const scanHow = scanner ? "Use your scanner on the code on your vest." : "Point the circle at the code on your vest and press Fire.";
  const html = `
    <ol class="steps">
      ${step(ctrlOk, ctrlOk ? `${scanner ? "Scanner" : "Camera"} connected` : `Connect your ${scanner ? "scanner" : "camera"}`)}
      ${step(!!self.vestId && !wantNewVest, self.vestId && !wantNewVest
        ? `Vest ${esc(self.vestId)}${hasTeam && self.team !== "solo" ? `, <span class="team team-${esc(self.team)}">${esc(self.team)} team</span>` : ""}`
        : `Scan your vest<br><small class="soft">${scanHow}</small>`)}
      ${choose ? step(hasTeam, hasTeam ? `On the <span class="team team-${esc(self.team)}">${esc(self.team)}</span> team` : "Choose your team") : ""}
      ${eventInfo?.hasProgramme ? step(!!profile, profile
        ? `Your work: ${profile.works.length ? `${profile.works.length} paper${profile.works.length > 1 ? "s" : ""}${profile.institution ? `, ${esc(profile.institution)}` : ""}` : profile.champion ? "recommending a paper" : "not linked"}${profile.works[0] ? `<br><small class="soft">${esc(profile.works[0].title)}</small>` : profile.champion ? `<br><small class="soft">${esc(profile.champion.title)}</small>` : ""}`
        : `Put your papers on the scoreboard (optional)`) : ""}
      ${game?.status === "lobby" ? step(self.ready, self.ready ? "Ready" : "Tap ready when you're kitted up") : ""}
    </ol>
    ${vestMessage ? `<p class="error">${esc(vestMessage)}</p>` : ""}
    ${choose && game?.status === "lobby" ? `<div class="team-pick">${(rules.teams ?? []).map((t) =>
      `<button type="button" class="${t === self!.team ? "primary" : ""}" data-team="${esc(t)}"><span class="team team-${esc(t)}">${esc(t)}</span></button>`).join("")}</div>` : ""}
    <div class="lobby-actions">
      ${self.vestId && !wantNewVest && game?.status === "lobby" ? `<button type="button" id="newVest">Scan a different vest</button>` : ""}
      ${scanner && !scanner.capabilities.triggerPress && ctrlOk && game?.status === "lobby" ? `<button type="button" id="openSetup">Count missed shots</button>` : ""}
      ${eventInfo?.hasProgramme && !profileOpen ? `<button type="button" id="openProfile">${profile ? "Edit your work" : "Link your papers"}</button>` : ""}
      ${game?.status === "lobby" ? `<button type="button" class="${self.ready ? "" : "primary"}" id="ready" ${self.vestId && (hasTeam || !choose) ? "" : "disabled"}>${self.ready ? "Not ready" : "I'm ready"}</button>` : ""}
    </div>`;
  if (card.dataset.html === html) return;
  card.dataset.html = html;
  card.innerHTML = html;
  card.querySelectorAll<HTMLButtonElement>("[data-team]").forEach((b) => (b.onclick = () => client?.send({ type: "choose_team", team: b.dataset.team! })));
  const nv = document.getElementById("newVest");
  if (nv) nv.onclick = () => { wantNewVest = true; renderLobby(); };
  const rd = document.getElementById("ready");
  if (rd) rd.onclick = () => client?.send({ type: "ready", ready: !self!.ready });
  const op = document.getElementById("openProfile");
  if (op) op.onclick = openProfile;
  const os = document.getElementById("openSetup");
  if (os) os.onclick = openSetup;
}

// ------------------------------------------------------------------ scanner trigger setup
type SetupStep = "intro" | "enable" | "verify" | "done" | "failed";
let setupStep: SetupStep | null = null;
let setupMessage = "";
let verifier: ReadingStartVerifier | null = null;

function openSetup() {
  setupActive = true;
  setupStep = "intro";
  renderSetup();
}

function closeSetup() {
  verifier?.cancel();
  verifier = null;
  setupActive = false;
  setupStep = null;
  renderSetup();
  renderLobby();
}

function renderSetup() {
  let el = document.getElementById("setup");
  if (!setupStep) return el?.remove();
  if (!el) {
    el = document.createElement("div");
    el.id = "setup";
    el.className = "setup";
    document.getElementById("game")?.append(el);
  }
  const body: Record<SetupStep, string> = {
    intro: `<p>Your scanner can report each trigger pull, even when it reads nothing, so missed shots count.</p>
      <button class="primary" data-act="held">Switch scanner to manual trigger</button>`,
    enable: `<p>Scan this code with your scanner to turn on trigger reporting.</p>
      <img src="/assets/trigger-enable.png" alt="Setup code that enables trigger reporting">
      <button class="primary" data-act="verify">I've scanned it</button>`,
    verify: `<p>${esc(setupMessage)}</p>`,
    failed: `<p class="error">${esc(setupMessage)}</p>
      <button class="primary" data-act="verify">Try again</button>
      <button data-act="enable">Show the setup code again</button>`,
    done: `<p>Missed shots will count. Each trigger pull is a shot; a miss is confirmed when the shot window ends.</p>`,
  };
  el.innerHTML = `<h2>Count missed shots</h2>${body[setupStep]}
    <button data-act="close">${setupStep === "done" ? "Back to the game" : "Not now, count hits only"}</button>`;
  el.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((b) => {
    b.onclick = async () => {
      const act = b.dataset.act;
      if (act === "close") return closeSetup();
      if (act === "enable") { setupStep = "enable"; return renderSetup(); }
      if (act === "held") {
        try {
          await scanner?.enterManualMode();
          setupStep = "enable";
        } catch (e) {
          setupStep = "failed";
          setupMessage = `Couldn't send the setting: ${e instanceof Error ? e.message : String(e)}`;
        }
        return renderSetup();
      }
      if (act === "verify") {
        verifier?.cancel();
        verifier = new ReadingStartVerifier({
          onChange: (st) => {
            setupMessage = st.phase === "pulls" && st.pullsSeen ? `${st.pullsSeen} of ${st.pullsNeeded} pulls` : st.message;
            if (st.phase === "passed") {
              scanner?.setReadingStartIsTrigger(true);
              setupStep = "done";
            } else if (st.phase === "failed") setupStep = "failed";
            else setupStep = "verify";
            renderSetup();
          },
        });
        setupListener = (e) => verifier?.handle(e);
        verifier.start();
      }
    };
  });
}

/** Match the drawn circle to the region the decoder actually reads. */
function fitReticle(video: HTMLVideoElement) {
  const apply = () => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh || !camera) return;
    const scale = Math.max(innerWidth / vw, innerHeight / vh); // object-fit: cover
    const side = Math.min(vw, vh) * camera.aimFraction * scale;
    const r = document.getElementById("reticle");
    if (r) r.style.width = r.style.height = `${Math.round(side)}px`;
  };
  if (video.videoWidth) apply();
  else video.addEventListener("loadedmetadata", apply, { once: true });
}

function onServer(m: ServerMessage) {
  const cue = cueFor(m);
  if (cue) playCue(cue);
  switch (m.type) {
    case "state":
      self = m.self;
      game = m.game;
      clockOffset = m.game.serverTime - Date.now();
      break;
    case "shot_result":
      if (m.outcome === "hit") setBanner("Hit");
      else if (m.outcome === "eliminated") setBanner("Elimination");
      else if (m.outcome === "friendly") setBanner("Team-mate");
      else if (m.outcome === "pickup") setBanner("Pickup");
      break;
    case "shot_rejected":
      if (m.reason === "no_ammo") setBanner("Empty, reload");
      else if (m.reason === "reloading") setBanner("Reloading");
      break;
    case "damage_received":
      setBanner(m.eliminated ? `Eliminated by ${m.fromName}` : `Hit by ${m.fromName}`);
      break;
    case "profile":
      profile = m.profile;
      if (eventInfo) saveProfileToken(eventInfo.id, m.token);
      renderLobby();
      break;
    case "error":
      if (m.code === "profile" && eventInfo) saveProfileToken(eventInfo.id, null); // a stale token
      if (m.code === "controller_required" && !scanner) {
        // Camera aiming is off for this game (booth games): it needs the app
        app.innerHTML = `<div class="join"><h1>This game needs the app</h1>
          <p>Booth games are played with the QR Laser Tag app and a scanner, so your phone can stay locked in a pocket.</p>
          <a class="button primary" href="${esc(appJoinLink(location.href))}">Open in the app</a>
          <p class="soft">Ask at the booth if you don't have it, or borrow a booth phone with your player card.</p></div>`;
        void client?.leave();
        return;
      }
      setBanner(m.message);
      break;
  }
  renderHud();
}

function mmss(ms: number) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

function renderHud() {
  const hud = document.getElementById("hud");
  if (!hud) return;
  const now = Date.now() + clockOffset;
  const link = client?.status ?? "idle";
  const pct = self ? Math.round((self.health / self.maxHealth) * 100) : 100;
  const timer = game?.status === "running" && game.endsAt ? mmss(game.endsAt - now) : game?.status === "ended" ? "Finished" : "Waiting";
  hud.innerHTML = `
    <div class="hud-row">
      <span class="team team-${esc(self?.team)}">${esc(self?.displayName ?? "Joining")}</span>
      <span>${link === "online" ? "" : esc(link === "reconnecting" ? "Reconnecting" : link)}</span>
      <span class="big">${timer}</span>
    </div>
    <div class="health ${pct <= 30 ? "low" : ""}"><span style="width:${pct}%"></span></div>
    <div class="hud-row">
      <span>Ammo <span class="big">${self ? (self.reloadingUntil ? "…" : `${self.ammo}`) : "-"}</span></span>
      <span>Score <span class="big">${self?.score ?? 0}</span></span>
    </div>`;
  document.getElementById("banner")!.textContent = banner;
  renderLobby();
  const panel = document.getElementById("scannerPanel");
  if (panel && scanner) {
    const verified = scanner.capabilities.triggerPress;
    const inPlay = game?.status === "running" && !!self?.vestId;
    const html = inPlay || game?.status === "ended"
      ? `<p class="big-status">${scanner.isConnected() ? (game?.status === "ended" ? "Game over" : "Pull the trigger to shoot") : "Scanner disconnected"}</p>
         <p>${verified ? "Missed shots count." : "Hits only: missed shots aren't counted."}</p>`
      : "";
    if (panel.dataset.html !== html) {
      panel.dataset.html = html;
      panel.innerHTML = html;
    }
  }
  const overlay = document.getElementById("overlay")!;
  const over = game?.status === "ended" && eventInfo && game.sessionCode
    ? `<div class="over"><p class="big-status">Game over</p>
        <p>You scored <strong>${self?.score ?? 0}</strong>. The scoreboard is showing the awards.</p>
        <div class="lobby-actions">
          <a class="button primary" href="/game/${esc(eventInfo.id)}/${esc(game.sessionCode)}">See this game</a>
          <a class="button" href="/me/${esc(eventInfo.id)}">Your games</a>
          ${eventInfo.demo ? `<a class="button" href="/try/join">Play again</a>` : `<a class="button" href="/queue/${esc(eventInfo.id)}">Queue again</a>`}
        </div></div>`
    : "";
  const html = over || (self && !self.alive
    ? `<div class="out">Out<br><span class="big">${self.respawnAt ? `Back in ${mmss(self.respawnAt - now)}` : ""}</span></div>`
    : "");
  // Only redraw when it changes, so the links can be tapped
  if (overlay.dataset.html !== html) {
    overlay.dataset.html = html;
    overlay.innerHTML = html;
  }
}

renderJoin();
