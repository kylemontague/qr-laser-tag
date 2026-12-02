"use strict";
/*
 * Referee console, proceedings mode: conference events with an imported
 * programme, the message library review, and players' profiles.
 * Uses the console's globals: $, esc, api, toast, token, renderMain, select.
 */

let events = [];
let selectedEvent = /^#EV[0-9A-F]{4}$/i.test(location.hash) ? location.hash.slice(1).toUpperCase() : null;
let eventDetail = null;
let libKind = "calling";
let editingLine = null;
let showImport = false;
let showArchiveImport = false;
// Look and feel: the saved theme, the referee's unsaved changes, and their contrast checks
let themeView = null;
let themeDraft = null;
let themeChecks = [];
let themeTimer = null;
let pendingEventForGame = null;
let boothView = null;

const KIND_LABELS = {
  calling: ["Calling cards", "The shooter's taunt on every hit."],
  last: ["Last words", "The hit player's line when they're out."],
  schedule: ["Schedule-aware", "Last words that promote the player's own talk."],
  commentary: ["Commentary", "Automatic lines from game statistics."],
  award: ["Awards", "Lines for the closing ceremony."],
  relationship: ["Relationships", "How the two players are connected: co-authors, same institution, topic or home venue."],
  discovery: ["Discovery", "Under a hit card: another paper by the hit player, from a past programme."],
};
const AWARD_NAMES = { BEST_PAPER: "Best Paper", HONORABLE_MENTION: "Honourable Mention" };

function renderEventsList() {
  const el = $("#events");
  if (!el) return;
  el.innerHTML = events.length
    ? events.map((e) => `<li><button data-event="${esc(e.id)}" aria-current="${e.id === selectedEvent}">${esc(e.name)}<small>${e.conference ? `${e.conference.counts.people} authors` : "no programme"}</small></button></li>`).join("")
    : `<li class="soft">No events yet.</li>`;
  el.querySelectorAll("button").forEach((b) => (b.onclick = () => selectEvent(b.dataset.event)));
}

async function refreshEvents() {
  try {
    events = await api("GET", "/api/events");
    renderEventsList();
  } catch {}
}

async function refreshEventDetail() {
  if (!selectedEvent) return;
  try {
    [eventDetail, boothView] = await Promise.all([api("GET", `/api/events/${selectedEvent}`), api("GET", `/api/events/${selectedEvent}/booth`)]);
    if (!themeView || themeView.eventId !== selectedEvent) {
      themeView = { ...(await api("GET", `/api/events/${selectedEvent}/theme`)), eventId: selectedEvent };
      themeDraft = structuredClone(themeView.theme);
      themeChecks = themeView.checks;
    }
    if (!editingLine && !document.activeElement?.closest("#importForms, #archiveForms, #boothForm, #themeForm")) renderMain();
  } catch (e) {
    if (e.message === "not_found") {
      selectedEvent = null;
      eventDetail = null;
      location.hash = "";
      renderMain();
    }
  }
}

function selectEvent(id) {
  selectedEvent = id;
  newEventForm = false;
  selected = null;
  detail = null;
  eventDetail = null;
  editingLine = null;
  showImport = false;
  location.hash = id;
  renderGames();
  renderEventsList();
  renderMain();
  refreshEventDetail();
}

function confDates(c) {
  if (!c.start || !c.end) return "";
  const f = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: c.timeZone });
  return `${f.format(new Date(c.start))} to ${f.format(new Date(c.end))}`;
}

function when(ms) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
}

/** Slots in braces, highlighted so reviewers see what gets filled in. */
function slotted(text) {
  return esc(text).replace(/\{(\w+)\}/g, '<mark class="slot">{$1}</mark>');
}

function renderNewEvent(main) {
  main.innerHTML = `
    <section>
      <h2>New event</h2>
      <p class="soft">An event holds a conference programme, the scoreboard messages you approve, and players' profiles. Games are created inside it.</p>
      <form class="rules" id="eventForm">
        <label class="wide">Event name <input name="name" required maxlength="80" placeholder="CHI 2027 interactive demo"></label>
        <fieldset class="wide look-choice"><legend>Look</legend>
          <p class="soft">The scoreboard, players' pages and the app wear this look in the event's games. You can change it later in Look and feel.</p>
          <label class="check"><input type="radio" name="look" value="chi2027" checked> <span><strong>CHI 2027 Pittsburgh</strong>: bridge yellow, Pittsburgh navy and coral</span></label>
          <label class="check"><input type="radio" name="look" value="default"> <span><strong>QR Laser Tag</strong>: hi-vis yellow on slate</span></label>
        </fieldset>
        <div class="wide"><button class="primary">Create event</button></div>
      </form>
    </section>`;
  $("#eventForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const f = new FormData(e.target);
      const ev = await api("POST", "/api/events", { name: f.get("name"), look: f.get("look") });
      await refreshEvents();
      selectEvent(ev.id);
    } catch (err) { toast(err.message); }
  };
}

function importForms(hasProgramme) {
  return `
    <div id="importForms" class="import-forms">
      <form id="fileImport" class="rules">
        <label class="wide">Programme file (SIGCHI JSON export)
          <input type="file" name="file" accept=".json,application/json" required></label>
        <div class="wide"><button class="primary">${hasProgramme ? "Replace with this file" : "Import file"}</button></div>
      </form>
      <form id="urlImport" class="rules">
        <label class="wide">Or a programme feed address
          <input name="url" type="url" required placeholder="https://chidigitalexperience.org/data/chi2027/latest.json"></label>
        <div class="wide"><button>${hasProgramme ? "Replace from this address" : "Import from address"}</button></div>
      </form>
    </div>`;
}

function renderEvent(main) {
  if (!eventDetail) { main.innerHTML = `<p class="soft">Loading event…</p>`; return; }
  const ev = eventDetail;
  const c = ev.conference;
  const lib = ev.library;
  const counts = Object.fromEntries(Object.keys(KIND_LABELS).map((k) => {
    const lines = lib.filter((l) => l.kind === k);
    return [k, { total: lines.length, approved: lines.filter((l) => l.status === "approved").length }];
  }));
  const lines = lib.filter((l) => l.kind === libKind);
  const pendingCustom = ev.profiles.filter((p) => ["calling", "last"].some((s) => p.custom[s]?.status === "pending")).length;

  main.innerHTML = `
    <div class="armband">
      <div style="display:grid;gap:0.5rem">
        <span class="code event-name">${esc(ev.name)}</span>
        <span class="state">${c ? `${esc(c.name)}, ${esc(c.location ?? "")}` : "No programme yet"}</span>
      </div>
      <div class="actions">
        <button class="primary" id="gameForEvent">Create a game for this event</button>
        <button id="deleteEvent">Delete event</button>
      </div>
    </div>
    ${ev.games.length ? `<div class="links">${ev.games.map((g) => `<a href="#${esc(g)}">Game ${esc(g)}</a>`).join("")}</div>` : ""}

    ${boothSection(ev)}

    ${themeSection(ev)}

    <section>
      <h2>Programme</h2>
      ${c ? `
        <div class="facts">
          <p><strong>${esc(c.fullName)}</strong></p>
          <p class="soft">${esc(confDates(c))}, ${esc(c.timeZone)} time</p>
          <p>${c.counts.people.toLocaleString("en-GB")} authors, ${c.counts.contents.toLocaleString("en-GB")} contributions, ${c.counts.institutions.toLocaleString("en-GB")} institutions, ${c.counts.talks.toLocaleString("en-GB")} scheduled presentations.</p>
          <p class="soft">${ev.source?.kind === "url" ? `From <a href="${esc(ev.source.url)}" target="_blank" rel="noopener">${esc(ev.source.url)}</a>${ev.source.revision !== null ? `, revision ${ev.source.revision}` : ""}` : "From an uploaded file"}, imported ${esc(when(ev.source.importedAt))}.</p>
          <div class="actions">
            ${ev.source?.kind === "url" ? `<button id="refreshProgramme">Refresh from the address</button>` : ""}
            <button id="toggleImport">${showImport ? "Cancel" : "Replace programme"}</button>
          </div>
        </div>
        ${showImport ? importForms(true) : ""}`
      : `<p class="soft">Import the conference programme to link players to their papers, talks and institutions. CHI 2027 publishes a live feed from April 2027; earlier SIGCHI exports work the same way.</p>${importForms(false)}`}
    </section>

    <section>
      <div class="row"><h2>Past proceedings</h2><span class="soft">For looking up players who aren't authors this year.</span></div>
      ${ev.archive.length ? `<ul class="archive">${ev.archive.map((a) => `
        <li><div><strong>${esc(a.name)}</strong>
          <span class="soft">${a.counts.people.toLocaleString("en-GB")} authors, ${a.counts.contents.toLocaleString("en-GB")} contributions, ${a.source.kind === "url" ? "from an address" : "uploaded"} ${esc(when(a.source.importedAt))}</span></div>
          <button class="danger" data-remove-archive="${esc(a.id)}">Remove</button></li>`).join("")}</ul>`
        : `<p class="soft">None yet. Add earlier programmes, such as CHI 2023 to 2026 or other SIGCHI conferences, so players can link papers from other venues and years. Players confirm which entries are theirs.</p>`}
      ${showArchiveImport || !ev.archive.length ? `
        <div class="import-forms" id="archiveForms">
          <form id="archiveFile" class="rules">
            <label class="wide">Past programme file (SIGCHI JSON export) <input type="file" name="file" accept=".json,application/json" required></label>
            <div class="wide"><button class="primary">Add to past proceedings</button></div>
          </form>
          <form id="archiveUrl" class="rules">
            <label class="wide">Or its address <input name="url" type="url" required placeholder="https://chidigitalexperience.org/data/chi2025/latest.json"></label>
            <div class="wide"><button>Add from address</button></div>
          </form>
        </div>` : `<button id="addArchive">Add another programme</button>`}
    </section>

    <section>
      <div class="row"><h2>Scoreboard messages</h2><span class="soft">Only approved lines are ever shown.</span></div>
      <div class="tabs" role="tablist">
        ${Object.entries(KIND_LABELS).map(([k, [label]]) => `<button role="tab" aria-selected="${k === libKind}" data-kind="${k}">${label} <span class="count">${counts[k].approved}/${counts[k].total}</span></button>`).join("")}
      </div>
      <div class="row"><p class="soft">${KIND_LABELS[libKind][1]}</p>
        <div class="actions"><button data-bulk="approved">Approve all in this tab</button><button data-reset>Reset to reviewed decisions</button></div></div>
      <ul class="lines">
        ${lines.map((l) => `
          <li class="line status-${l.status}" data-line="${l.id}">
            <div class="line-text">
              ${editingLine === l.id
                ? `<form class="line-edit"><input name="text" value="${esc(l.text)}" maxlength="160" aria-label="Edit line ${esc(l.id)}"><button class="primary">Save and approve</button><button type="button" data-cancel>Cancel</button></form>`
                : `<p>${slotted(l.text)}</p>`}
              <p class="soft line-meta">${esc(l.id)}${l.note ? `, ${esc(l.note)}` : ""}${l.when ? `, when the talk is ${esc(l.when)}` : ""}${l.award ? `, ${esc(l.award)}` : ""}${l.text !== l.original ? ", edited" : ""}</p>
            </div>
            <div class="line-actions" role="group" aria-label="Decision for ${esc(l.id)}">
              <button data-set="approved" aria-pressed="${l.status === "approved"}">Approve</button>
              <button data-set="rejected" aria-pressed="${l.status === "rejected"}">Reject</button>
              <button data-edit>Edit</button>
            </div>
          </li>`).join("")}
      </ul>
    </section>

    <section>
      <div class="row"><h2>Players' profiles</h2>${pendingCustom ? `<span class="state">${pendingCustom} with lines to check</span>` : ""}</div>
      ${ev.profiles.length ? `<div class="scroll-x"><table class="profiles">
        <thead><tr><th>Player</th><th>Institution</th><th>Topic</th><th>Linked</th><th>Checked at booth</th><th>Their calling card</th><th>Their last words</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
        <tbody>${ev.profiles.map((p) => `
          <tr data-profile="${esc(p.id)}">
            <td>${esc(p.displayName)}${p.personId === null ? ` <span class="soft">(not an author)</span>` : ""}</td>
            <td>${esc(p.institution ?? "")}</td>
            <td>${esc(p.topic ?? "")}</td>
            <td>${[p.personId !== null ? "This year" : "", p.pastEntries ? `${p.pastEntries} past` : "", p.firstTime ? "First CHI" : "", p.champion ? `Recommends “${esc(p.champion)}”` : ""].filter(Boolean).join(", ") || `<span class="soft">Nothing</span>`}</td>
            <td><label class="check"><input type="checkbox" data-verify ${p.verified ? "checked" : ""}> ${p.verified ? "Yes" : "No"}</label></td>
            ${["calling", "last"].map((slot) => `<td class="custom">${p.custom[slot] ? `
              <p>${esc(p.custom[slot].text)}</p>
              <div class="line-actions"><button data-custom="${slot}:approved" aria-pressed="${p.custom[slot].status === "approved"}">Approve</button><button data-custom="${slot}:rejected" aria-pressed="${p.custom[slot].status === "rejected"}">Reject</button></div>` : `<span class="soft">None</span>`}</td>`).join("")}
            <td><button class="danger" data-remove-profile>Remove</button></td>
          </tr>`).join("")}</tbody></table></div>
        <p class="soft">Players' own lines appear only once approved and after you've checked their badge at the booth.</p>`
      : `<div class="empty">No profiles yet. Players link themselves to their papers from the lobby of a game in this event.</div>`}
    </section>`;

  // Event actions
  $("#gameForEvent").onclick = () => { pendingEventForGame = ev.id; selectedEvent = null; newEventForm = false; eventDetail = null; location.hash = ""; renderEventsList(); renderMain(); };
  $("#deleteEvent").onclick = async () => {
    if (!confirm(`Delete ${ev.name}? Its programme, approvals and profiles are removed. Games already running carry on without messages.`)) return;
    try { await api("DELETE", `/api/events/${ev.id}`); selectedEvent = null; eventDetail = null; location.hash = ""; await refreshEvents(); renderMain(); } catch (e) { toast(e.message); }
  };

  // Programme import
  const toggle = $("#toggleImport");
  if (toggle) toggle.onclick = () => { showImport = !showImport; renderMain(); };
  const refresh = $("#refreshProgramme");
  if (refresh) refresh.onclick = async () => {
    refresh.disabled = true;
    try { const r = await api("POST", `/api/events/${ev.id}/programme/refresh`, {}); toast(`Programme refreshed: ${r.counts.contents} contributions.`); refreshEventDetail(); } catch (e) { toast(e.message); refresh.disabled = false; }
  };
  const fileForm = $("#fileImport");
  if (fileForm) fileForm.onsubmit = async (e) => {
    e.preventDefault();
    const file = e.target.file.files[0];
    if (!file) return;
    const btn = fileForm.querySelector("button");
    btn.disabled = true; btn.textContent = "Importing…";
    try {
      const r = await fetch(`/api/events/${ev.id}/programme`, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: file });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.detail || data.error || "Import failed");
      toast(`Imported ${data.conference.name}: ${data.counts.people} authors, ${data.counts.contents} contributions.`);
      showImport = false;
      await refreshEvents();
      refreshEventDetail();
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = "Import file"; }
  };
  const urlForm = $("#urlImport");
  if (urlForm) urlForm.onsubmit = async (e) => {
    e.preventDefault();
    const btn = urlForm.querySelector("button");
    btn.disabled = true; btn.textContent = "Fetching…";
    try {
      const data = await api("POST", `/api/events/${ev.id}/programme/url`, { url: e.target.url.value.trim() });
      toast(`Imported ${data.conference.name}: ${data.counts.people} authors, ${data.counts.contents} contributions.`);
      showImport = false;
      await refreshEvents();
      refreshEventDetail();
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = "Import from address"; }
  };

  wireTheme(ev);

  // Booth
  const boothForm = $("#boothForm");
  if (boothForm) boothForm.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(boothForm);
    const body = { open: f.get("open") === "on", autoStart: f.get("autoStart") === "on", allowCameraPlayers: f.get("allowCameraPlayers") === "on" };
    for (const k of ["gameMinutes", "changeoverMinutes", "callMinutes", "checkInCloseMinutes", "maxTeamSize", "maxGamesAhead"]) body[k] = Number(f.get(k));
    try { boothView = await api("POST", `/api/events/${ev.id}/booth/config`, body); toast("Booth settings saved. Upcoming games are re-planned."); document.activeElement?.blur(); renderMain(); } catch (err) { toast(err.message); }
  };
  main.querySelectorAll("[data-start-slot]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Start this game now? Anyone not checked in loses their place.")) return;
    try { await api("POST", `/api/events/${ev.id}/booth/start-now`, { slotId: b.dataset.startSlot }); refreshEventDetail(); } catch (e) { toast(e.message); }
  }));
  main.querySelectorAll("[data-remove-entry]").forEach((b) => (b.onclick = async () => {
    if (!confirm(`Remove ${b.dataset.name} from the queue?`)) return;
    try { await api("POST", `/api/events/${ev.id}/booth/remove`, { entryId: b.dataset.removeEntry }); refreshEventDetail(); } catch (e) { toast(e.message); }
  }));

  // Past proceedings
  const addArchive = $("#addArchive");
  if (addArchive) addArchive.onclick = () => { showArchiveImport = true; renderMain(); };
  main.querySelectorAll("[data-remove-archive]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Remove this programme from past proceedings? Players' links to it are removed too.")) return;
    try { await api("DELETE", `/api/events/${ev.id}/archive/${b.dataset.removeArchive}`); refreshEventDetail(); } catch (e) { toast(e.message); }
  }));
  const archiveFile = $("#archiveFile");
  if (archiveFile) archiveFile.onsubmit = async (e) => {
    e.preventDefault();
    const file = e.target.file.files[0];
    if (!file) return;
    const btn = archiveFile.querySelector("button");
    btn.disabled = true; btn.textContent = "Adding…";
    try {
      const r = await fetch(`/api/events/${ev.id}/archive`, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: file });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.detail || data.error || "Import failed");
      toast(`Added ${data.entry.name}: ${data.entry.counts.people} authors.`);
      showArchiveImport = false;
      refreshEventDetail();
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = "Add to past proceedings"; }
  };
  const archiveUrl = $("#archiveUrl");
  if (archiveUrl) archiveUrl.onsubmit = async (e) => {
    e.preventDefault();
    const btn = archiveUrl.querySelector("button");
    btn.disabled = true; btn.textContent = "Fetching…";
    try {
      const data = await api("POST", `/api/events/${ev.id}/archive/url`, { url: e.target.url.value.trim() });
      toast(`Added ${data.entry.name}: ${data.entry.counts.people} authors.`);
      showArchiveImport = false;
      refreshEventDetail();
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = "Add from address"; }
  };

  // Library
  main.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { libKind = b.dataset.kind; editingLine = null; renderMain(); }));
  const reset = main.querySelector("[data-reset]");
  if (reset) reset.onclick = async () => {
    if (!confirm(`Return ${KIND_LABELS[libKind][0].toLowerCase()} to the reviewed decisions? Changes made for this event are lost.`)) return;
    try { await api("POST", `/api/events/${ev.id}/library/reset`, { kind: libKind }); refreshEventDetail(); } catch (e) { toast(e.message); }
  };
  main.querySelectorAll("[data-bulk]").forEach((b) => (b.onclick = async () => {
    const status = b.dataset.bulk;
    if (status === "approved" && !confirm(`Approve all ${lines.length} ${KIND_LABELS[libKind][0].toLowerCase()}? They'll be shown to everyone watching.`)) return;
    try { await api("POST", `/api/events/${ev.id}/library/bulk`, { status, kind: libKind }); refreshEventDetail(); } catch (e) { toast(e.message); }
  }));
  main.querySelectorAll(".line").forEach((li) => {
    const id = li.dataset.line;
    li.querySelectorAll("[data-set]").forEach((b) => (b.onclick = async () => {
      const line = lib.find((l) => l.id === id);
      try { await api("POST", `/api/events/${ev.id}/library`, { lineId: id, status: b.dataset.set, text: line.text }); refreshEventDetail(); } catch (e) { toast(e.message); }
    }));
    const edit = li.querySelector("[data-edit]");
    if (edit) edit.onclick = () => { editingLine = id; renderMain(); li.ownerDocument.querySelector(`[data-line="${id}"] input`)?.focus(); };
    const form = li.querySelector(".line-edit");
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        try { await api("POST", `/api/events/${ev.id}/library`, { lineId: id, status: "approved", text: form.text.value }); editingLine = null; refreshEventDetail(); } catch (err) { toast(err.message); }
      };
      form.querySelector("[data-cancel]").onclick = () => { editingLine = null; renderMain(); };
    }
  });

  // Profiles
  main.querySelectorAll("[data-profile]").forEach((row) => {
    const pid = row.dataset.profile;
    const post = async (body) => { try { await api("POST", `/api/events/${ev.id}/profiles/${pid}`, body); refreshEventDetail(); } catch (e) { toast(e.message); } };
    row.querySelector("[data-verify]").onchange = (e) => post({ verified: e.target.checked });
    row.querySelectorAll("[data-custom]").forEach((b) => (b.onclick = () => { const [slot, status] = b.dataset.custom.split(":"); post({ [slot]: status }); }));
    row.querySelector("[data-remove-profile]").onclick = async () => {
      if (!confirm("Remove this profile and its lines?")) return;
      try { await api("DELETE", `/api/events/${ev.id}/profiles/${pid}`); refreshEventDetail(); } catch (e) { toast(e.message); }
    };
  });
}

const ENTRY_WORDS = { waiting: "Booked", called: "Called", checked_in: "Checked in", playing: "Playing", released: "Missed check-in", done: "Played", left: "Left" };
const SLOT_WORDS = { open: "Booking", calling: "Calling players", closed: "Check-in closed", playing: "Playing now", done: "Finished" };

/** Booth: the rotation of short games and its queue, with settings to tune at the venue. */
function boothSection(ev) {
  const b = boothView;
  if (!b) return "";
  const c = b.config;
  const hm = (ms) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
  const num = (name, label, value, min, max, step = 0.5) => `<label>${label}<input name="${name}" type="number" min="${min}" max="${max}" step="${step}" value="${value}" required></label>`;
  return `
    <section>
      <div class="row"><h2>Booth</h2>
        <div class="links"><a href="/booth/${esc(ev.id)}" target="_blank" rel="noopener">Booth scoreboard</a><a href="/queue/${esc(ev.id)}" target="_blank" rel="noopener">Queue page</a></div></div>
      <p class="soft">Short games back to back. People queue from the scoreboard, are buzzed when called and check in on their phones. Change these at the venue as you learn what works; upcoming games are re-planned at once.</p>
      <form id="boothForm" class="rules">
        ${num("gameMinutes", "Game length (minutes)", c.gameMinutes, 1, 60)}
        ${num("changeoverMinutes", "Changeover between games (minutes)", c.changeoverMinutes, 0, 60)}
        ${num("callMinutes", "Call players this long before (minutes)", c.callMinutes, 0, 60)}
        ${num("checkInCloseMinutes", "Check-in closes this long before (minutes)", c.checkInCloseMinutes, 0, 60)}
        ${num("maxTeamSize", "Players per team", c.maxTeamSize, 1, 20, 1)}
        ${num("maxGamesAhead", "Book up to this many games ahead", c.maxGamesAhead, 1, 30, 1)}
        <div class="wide" style="display:flex;flex-wrap:wrap;gap:1.5rem;align-items:center">
          <label class="check"><input type="checkbox" name="open" ${c.open ? "checked" : ""}> Queue open for sign-ups</label>
          <label class="check"><input type="checkbox" name="autoStart" ${c.autoStart ? "checked" : ""}> Start games automatically</label>
          <label class="check"><input type="checkbox" name="allowCameraPlayers" ${c.allowCameraPlayers ? "checked" : ""}> Allow phone-camera players (for a try-it demo; real games need the app)</label>
          <span class="soft">${c.maxTeamSize} v ${c.maxTeamSize}, ${b.capacity} players a game</span>
        </div>
        <div class="wide"><button class="primary">Save booth settings</button></div>
      </form>
      ${b.slots.length ? `<ol class="slots">${b.slots.map((s) => `
        <li class="slot slot-${esc(s.status)}">
          <div class="slot-head"><strong>Game ${s.n}</strong>
            <span>${s.status === "done" ? "" : `${hm(s.plannedStart)}, check-in closes ${hm(s.checkInClosesAt)}`}</span>
            <span class="soft">${esc(SLOT_WORDS[s.status] ?? s.status)}${s.code ? `, <a href="#${esc(s.code)}">${esc(s.code)}</a>` : ""}</span>
            ${["open", "calling", "closed"].includes(s.status) ? `<button data-start-slot="${esc(s.id)}">Start now</button>` : ""}</div>
          <ul class="people">${s.people.map((p) => `<li class="st-${esc(p.status)}">${esc(p.name)} <span class="soft">${esc(ENTRY_WORDS[p.status] ?? p.status)}${p.singleRider ? ", fills gaps" : ""}</span>${["waiting", "called", "checked_in"].includes(p.status) ? ` <button class="x" data-remove-entry="${esc(p.id)}" data-name="${esc(p.name)}" aria-label="Remove ${esc(p.name)}">×</button>` : ""}</li>`).join("") || `<li class="soft">Nobody booked yet</li>`}</ul>
        </li>`).join("")}</ol>` : `<p class="soft">No games booked yet. The first sign-up creates one.</p>`}
      ${b.unassigned.length ? `<p class="soft">Waiting for a free game: ${b.unassigned.map((p) => esc(p.name)).join(", ")}</p>` : ""}
    </section>`;
}

// ------------------------------------------------------------------ look and feel

const COLOUR_FIELDS = [["paper", "Background"], ["surface", "Panels"], ["ink", "Text"], ["accent", "Accent"], ["red", "Red team"], ["blue", "Blue team"]];

function themeSection(ev) {
  if (!themeView || !themeDraft) return "";
  const t = themeDraft;
  const failed = themeChecks.filter((c) => !c.pass);
  const dirty = JSON.stringify(t) !== JSON.stringify(themeView.theme);
  const swatches = (p) => ["paper", "surface", "accent", "red", "blue"].map((k) => `<span class="swatch" style="background:${esc(p.settings.dark[k])}"></span>`).join("");
  return `
    <section>
      <div class="row"><h2>Look and feel</h2>
        <div class="links"><a href="/booth/${esc(ev.id)}" target="_blank" rel="noopener">Preview the booth scoreboard</a></div></div>
      <p class="soft">The scoreboard and players' pages for this event use these colours and type. Every theme must pass the WCAG AA contrast checks below before it can be saved.</p>
      <form id="themeForm" class="theme-form">
        <fieldset class="presets"><legend>Start from</legend>
          ${themeView.presets.map((p) => `<label class="preset ${t.preset === p.id ? "on" : ""}"><input type="radio" name="preset" value="${esc(p.id)}" ${t.preset === p.id ? "checked" : ""}>
            <span class="swatches">${swatches(p)}</span><strong>${esc(p.name)}</strong><span class="soft">${esc(p.description)}</span></label>`).join("")}
        </fieldset>
        <div class="rules">
          <label>Light or dark<select name="mode">
            <option value="auto" ${t.mode === "auto" ? "selected" : ""}>Follow each screen's setting</option>
            <option value="light" ${t.mode === "light" ? "selected" : ""}>Always light</option>
            <option value="dark" ${t.mode === "dark" ? "selected" : ""}>Always dark</option></select></label>
          <label>Typeface<select name="font">${Object.entries(themeView.fonts).map(([k, n]) => `<option value="${esc(k)}" ${t.font === k ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
          <label class="check"><input type="checkbox" name="motif" ${t.motif ? "checked" : ""}> Bridge across the scoreboard</label>
        </div>
        <table class="colours"><thead><tr><th>Colour</th><th>Light</th><th>Dark</th></tr></thead><tbody>
          ${COLOUR_FIELDS.map(([k, label]) => `<tr><th scope="row">${label}</th>
            <td><input type="color" name="light.${k}" value="${esc(t.light[k])}" aria-label="${label}, light"> <code>${esc(t.light[k])}</code></td>
            <td><input type="color" name="dark.${k}" value="${esc(t.dark[k])}" aria-label="${label}, dark"> <code>${esc(t.dark[k])}</code></td></tr>`).join("")}
        </tbody></table>
        <div class="logo-row">
          ${themeView.hasLogo ? `<img src="/theme/${esc(ev.id)}/logo?v=${Date.now()}" alt="This event's logo" class="logo-preview">
            <label class="check"><input type="checkbox" name="logo" ${t.logo ? "checked" : ""}> Show the logo</label>
            <button type="button" data-remove-logo>Remove logo</button>` : `<span class="soft">No logo.</span>`}
          <label>Add a logo (PNG, JPEG or WebP, up to 300 KB)<input type="file" name="logoFile" accept="image/png,image/jpeg,image/webp"></label>
          <p class="soft">Only use a logo you have permission to use, such as one supplied by the conference.</p>
        </div>
        <details class="checks ${failed.length ? "failing" : "passing"}" aria-live="polite" ${failed.length ? "open" : ""}>
          <summary><strong>${failed.length ? `${failed.length} contrast ${failed.length === 1 ? "check fails" : "checks fail"}` : `All ${themeChecks.length} contrast checks pass`}</strong> (WCAG 2.2 AA)</summary>
          <ul>${themeChecks.map((c) => `<li class="${c.pass ? "pass" : "fail"}">${c.pass ? "Passes" : "Fails"}: ${esc(c.what)}, ${esc(c.mode)} (${c.ratio}${c.what.startsWith("Red and blue") ? "°" : ":1"}, needs ${c.needed}${c.what.startsWith("Red and blue") ? "°" : ":1"})</li>`).join("")}</ul>
        </details>
        <div class="actions">
          <button class="primary" ${failed.length || !dirty ? "disabled" : ""}>Save look</button>
          ${dirty ? `<button type="button" data-revert>Undo changes</button>` : ""}
        </div>
      </form>
    </section>`;
}

function wireTheme(ev) {
  const form = $("#themeForm");
  if (!form) return;
  const recheck = () => {
    clearTimeout(themeTimer);
    themeTimer = setTimeout(async () => {
      try {
        const r = await api("POST", `/api/events/${ev.id}/theme/check`, themeDraft);
        themeChecks = r.checks;
        themeDraft = r.theme;
        const focused = document.activeElement?.name;
        renderMain();
        if (focused) $("#themeForm")?.querySelector(`[name="${focused}"]`)?.focus();
      } catch (e) { toast(e.message); }
    }, 250);
  };
  form.querySelectorAll('input[name="preset"]').forEach((r) => (r.onchange = () => {
    const p = themeView.presets.find((x) => x.id === r.value);
    themeDraft = { ...structuredClone(p.settings), logo: themeDraft.logo };
    recheck();
  }));
  form.querySelectorAll('select, input[type="checkbox"]').forEach((el) => (el.onchange = () => {
    themeDraft[el.name] = el.type === "checkbox" ? el.checked : el.value;
    recheck();
  }));
  form.querySelectorAll('input[type="color"]').forEach((el) => (el.oninput = () => {
    const [mode, key] = el.name.split(".");
    themeDraft[mode][key] = el.value;
    el.nextElementSibling.textContent = el.value;
    recheck();
  }));
  const file = form.querySelector('input[name="logoFile"]');
  file.onchange = async () => {
    const f = file.files[0];
    if (!f) return;
    try {
      const r = await fetch(`/api/events/${ev.id}/theme/logo`, { method: "POST", headers: { authorization: "Bearer " + token }, body: f });
      const data = await r.json();
      if (!r.ok) throw new Error(data.detail || "Couldn't add the logo");
      themeView = { ...data, eventId: ev.id };
      themeDraft.logo = true;
      toast("Logo added.");
      renderMain();
    } catch (e) { toast(e.message); }
  };
  const remove = form.querySelector("[data-remove-logo]");
  if (remove) remove.onclick = async () => {
    try { themeView = { ...(await api("DELETE", `/api/events/${ev.id}/theme/logo`)), eventId: ev.id }; themeDraft.logo = false; renderMain(); } catch (e) { toast(e.message); }
  };
  const revert = form.querySelector("[data-revert]");
  if (revert) revert.onclick = () => { themeDraft = structuredClone(themeView.theme); themeChecks = themeView.checks; renderMain(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      themeView = { ...(await api("POST", `/api/events/${ev.id}/theme`, themeDraft)), eventId: ev.id };
      themeDraft = structuredClone(themeView.theme);
      themeChecks = themeView.checks;
      toast("Look saved. Pages for this event use it from their next load.");
      renderMain();
    } catch (e) { toast(e.message); }
  };
}

/** Options for the new-game form's event picker. */
function eventOptions() {
  return [`<option value="">None (no programme or messages)</option>`]
    .concat(events.map((e) => `<option value="${esc(e.id)}" ${e.id === pendingEventForGame ? "selected" : ""}>${esc(e.name)}${e.conference ? "" : " (no programme yet)"}</option>`))
    .join("");
}
