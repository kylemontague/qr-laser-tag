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
const archiveResults = new Map();
const selectedFeedUrls = new Map();
let archiveImportBusy = null;
let refreshView = null;
let authorConflictView = null;
const refreshDrafts = new Map();
const refreshProposals = new Map();
const refreshDirty = new Set();
const authorNotices = new Map();
let refreshActionBusy = null;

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
  const eventId = selectedEvent;
  if (!eventId) return;
  try {
    const [nextEvent, nextBooth, nextRefresh, nextConflicts] = await Promise.all([
      api("GET", `/api/events/${eventId}`), api("GET", `/api/events/${eventId}/booth`),
      api("GET", `/api/events/${eventId}/programme-refresh`).catch((error) => ({ error: error.message })),
      api("GET", `/api/events/${eventId}/author-conflicts`).catch((error) => ({ error: error.message, conflicts: [] })),
    ]);
    if (selectedEvent !== eventId) return;
    eventDetail = nextEvent;
    boothView = nextBooth;
    refreshView = { ...nextRefresh, eventId };
    authorConflictView = { ...nextConflicts, eventId };
    if (!themeView || themeView.eventId !== eventId) {
      themeView = { ...(await api("GET", `/api/events/${eventId}/theme`)), eventId };
      themeDraft = structuredClone(themeView.theme);
      themeChecks = themeView.checks;
    }
    const editing = document.activeElement?.closest("#importForms, #archiveForms, #boothForm, #themeForm, #refreshForm, #authorControls");
    if (!editingLine && archiveImportBusy !== eventId && refreshActionBusy !== eventId && !refreshDirty.has(eventId) && !editing) renderMain();
    else {
      const runtime = $("#refreshRuntime");
      if (runtime) runtime.innerHTML = refreshRuntime(eventDetail);
    }
  } catch (error) {
    if (error.message === "not_found" && selectedEvent === eventId) {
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
  showArchiveImport = false;
  refreshView = null;
  authorConflictView = null;
  location.hash = id;
  renderGames();
  renderEventsList();
  renderMain();
  refreshEventDetail();
}

function confDates(c) {
  if (!c.start || !c.end || !Number.isFinite(new Date(c.start).getTime()) || !Number.isFinite(new Date(c.end).getTime())) return "Dates unavailable";
  try {
    const f = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: c.timeZone });
    return `${f.format(new Date(c.start))} to ${f.format(new Date(c.end))}`;
  } catch { return "Dates unavailable"; }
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
        <label class="check wide"><input type="checkbox" name="testData"> Test event: allow synthetic programme feeds</label>
        <div class="wide"><button class="primary">Create event</button></div>
      </form>
    </section>`;
  $("#eventForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const f = new FormData(e.target);
      const ev = await api("POST", "/api/events", { name: f.get("name"), look: f.get("look"), testData: f.get("testData") === "on" });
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

function sourceReport(source) {
  if (!source) return "";
  const report = source.report;
  const warnings = report?.warnings ?? [];
  return `<details><summary>Import verification report</summary>
    <div class="facts" style="margin-top:0.5rem;overflow-wrap:anywhere">
      ${report ? `<p><strong>${esc(report.conference.name)}</strong> · ${esc(report.conference.year ?? "Unknown year")}</p>
        <p>${esc(confDates(report.conference))} · ${esc(report.conference.timeZone)} time</p>
        <p>${esc(report.counts.people)} authors · ${esc(report.counts.contents)} contributions · ${esc(report.counts.institutions)} institutions · ${esc(report.counts.talks)} presentations · ${esc(report.counts.orcid)} ORCID iDs</p>` : `<p>Detailed metadata is unavailable for this legacy import. Re-import the original file to populate it.</p>`}
      <p>Revision: ${esc(source.revision ?? "Not supplied")} · Generated: ${esc(source.generatedAt ?? "Not supplied")}</p>
      <p>SHA-256: <code>${esc(source.hash ?? "Unknown original-file hash")}</code></p>
      ${warnings.length ? `<ul>${warnings.map((warning) => `<li>${esc(warning.message)} (${esc(warning.count)})${warning.samples?.length ? ` · IDs ${warning.samples.map(esc).join(", ")}` : ""}</li>`).join("")}</ul>` : `<p>No import warnings recorded.</p>`}
    </div></details>`;
}

function archiveResultList(eventId) {
  const results = archiveResults.get(eventId) ?? [];
  return results.length ? `<section aria-labelledby="archiveResultsTitle" aria-live="polite">
    <h3 id="archiveResultsTitle">Import results</h3><ol>${results.map((result) => `<li style="margin-bottom:0.8rem;overflow-wrap:anywhere">
      <strong>${esc(result.label ?? result.url ?? result.entry?.name ?? "Programme")}: ${esc(result.status ?? "failed")}</strong>
      ${result.reason ? `<p>${esc(result.reason)}</p>` : ""}${sourceReport(result.entry?.source ?? result.source)}
    </li>`).join("")}</ol></section>` : "";
}

function knownFeedForms(ev) {
  const feeds = ev.feeds ?? [];
  const past = feeds.filter((feed) => feed.use === "past");
  if (!selectedFeedUrls.has(ev.id)) selectedFeedUrls.set(ev.id, new Set(past.filter((feed) => feed.selectedByDefault).map((feed) => feed.url)));
  const selectedUrls = selectedFeedUrls.get(ev.id);
  const options = (list) => list.map((feed) => `<label class="check"><input type="checkbox" name="feed" value="${esc(feed.url)}" ${selectedUrls.has(feed.url) ? "checked" : ""}> ${esc(feed.label)}</label>`).join("");
  return `<form id="knownFeeds" class="rules">
    <fieldset class="wide" style="display:grid;gap:0.5rem"><legend>Known past programmes</legend>${options(past)}</fieldset>
    ${ev.testData ? `<fieldset class="wide" style="display:grid;gap:0.5rem"><legend>Test data — Test only</legend>${options(feeds.filter((feed) => feed.use === "test"))}<p class="soft">Synthetic data must stay in test events.</p></fieldset>` : ""}
    <label class="check wide"><input type="checkbox" name="replaceExisting"> Replace matching editions already imported</label>
    <div class="wide"><button class="primary" ${archiveImportBusy === ev.id ? "disabled" : ""}>Add selected programmes</button></div>
  </form>`;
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
        <span class="state">${c ? `${esc(c.name)}, ${esc(c.location ?? "")}` : "No programme yet"}${ev.testData ? " · Test event" : ""}</span>
      </div>
      <div class="actions">
        <button class="primary" id="gameForEvent">Create a game for this event</button>
        <button id="deleteEvent">Delete event</button>
      </div>
    </div>
    ${ev.games.length ? `<div class="links">${ev.games.map((g) => `<a href="#${esc(g)}">Game ${esc(g)}</a>`).join("")}</div>` : ""}

    <p><a class="button" href="/verify" target="_blank" rel="noopener">Verify players</a> <span class="soft">Uses a separate limited staff credential.</span></p>

    <section class="rules">
      <label class="check"><input id="showPendingClaims" type="checkbox" ${ev.showClaimsBeforeVerification ? "checked" : ""}> Show selected paper claims on public screens before booth verification</label>
      <p class="soft">Off by default. Pending claims stay private until the player chooses to show them.</p>
    </section>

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
        ${sourceReport(ev.source)}
        ${showImport ? importForms(true) : ""}`
      : `<p class="soft">Import the conference programme to link players to their papers, talks and institutions. CHI 2027 publishes a live feed from April 2027; earlier SIGCHI exports work the same way.</p>${importForms(false)}`}
    </section>

    ${refreshSection(ev)}

    <section>
      <div class="row"><h2>Past proceedings</h2><span class="soft">For looking up players who aren't authors this year.</span></div>
      ${ev.archive.length ? `<ul class="archive">${ev.archive.map((a) => `
        <li><div><strong>${esc(a.name)}</strong>
          <span class="soft">${a.counts.people.toLocaleString("en-GB")} authors, ${a.counts.contents.toLocaleString("en-GB")} contributions, ${a.source.kind === "url" ? "from an address" : "uploaded"} ${esc(when(a.source.importedAt))}</span></div>
          <button class="danger" data-remove-archive="${esc(a.id)}">Remove</button></li><li>${sourceReport(a.source)}</li>`).join("")}</ul>`
        : `<p class="soft">None yet. Add earlier programmes, such as CHI 2023 to 2026 or other SIGCHI conferences, so players can link papers from other venues and years. Players confirm which entries are theirs.</p>`}
      ${knownFeedForms(ev)}
      ${archiveResultList(ev.id)}
      ${showArchiveImport || !ev.archive.length ? `
        <div class="import-forms" id="archiveForms">
          <form id="archiveFile" class="rules">
            <label class="wide">Past programme files (SIGCHI JSON exports) <input type="file" name="file" accept=".json,application/json" multiple required></label>
            <label class="check wide"><input type="checkbox" name="replaceExisting"> Replace matching editions already imported</label>
            <p class="soft wide" id="archiveDrop" tabindex="0">Drop JSON files here, or use the file picker above. Each file is limited to 60 MiB. Up to 20 files run one at a time.</p>
            <div class="wide"><button class="primary">Add to past proceedings</button></div>
          </form>
          <form id="archiveUrl" class="rules">
            <label class="wide">Or programme addresses, one per line <textarea name="url" required rows="3" placeholder="https://chidigitalexperience.org/data/chi2025/latest.json"></textarea></label>
            <label class="check wide"><input type="checkbox" name="replaceExisting"> Replace matching editions already imported</label>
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
        <thead><tr><th>Player</th><th>Institution</th><th>Topic</th><th>Linked</th><th>Badge check for custom lines</th><th>Authorship</th><th>Their calling card</th><th>Their last words</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
        <tbody>${ev.profiles.map((p) => `
          <tr data-profile="${esc(p.id)}">
            <td>${esc(p.displayName)}${p.personId === null ? ` <span class="soft">(not an author)</span>` : ""}</td>
            <td>${esc(p.institution ?? "")}</td>
            <td>${esc(p.topic ?? "")}</td>
            <td>${[p.personId !== null ? "This year" : "", p.pastEntries ? `${p.pastEntries} past` : "", p.firstTime ? "First CHI" : "", p.champion ? `Recommends “${esc(p.champion)}”` : ""].filter(Boolean).join(", ") || `<span class="soft">Nothing</span>`}</td>
            <td><label class="check"><input type="checkbox" data-verify ${p.personChecked ? "checked" : ""}> ${p.personChecked ? "Yes" : "No"}</label></td><td>${esc(p.claimState ?? "none")}</td>
            ${["calling", "last"].map((slot) => `<td class="custom">${p.custom[slot] ? `
              <p>${esc(p.custom[slot].text)}</p>
              <div class="line-actions"><button data-custom="${slot}:approved" aria-pressed="${p.custom[slot].status === "approved"}">Approve</button><button data-custom="${slot}:rejected" aria-pressed="${p.custom[slot].status === "rejected"}">Reject</button></div>` : `<span class="soft">None</span>`}</td>`).join("")}
            <td><button class="danger" data-remove-profile>Remove</button></td>
          </tr>`).join("")}</tbody></table></div>
        <p class="soft">Custom lines need approval and a badge check. Authorship uses the separate Verify players flow.</p>`
      : `<div class="empty">No profiles yet. Players link themselves to their papers from the lobby of a game in this event.</div>`}
    </section>
    ${authorSection(ev)}`;

  // Event actions
  $("#gameForEvent").onclick = () => { pendingEventForGame = ev.id; selectedEvent = null; newEventForm = false; eventDetail = null; location.hash = ""; renderEventsList(); renderMain(); };
  $("#deleteEvent").onclick = async () => {
    if (!confirm(`Delete ${ev.name}? Its programme, approvals and profiles are removed. Games already running carry on without messages.`)) return;
    try { await api("DELETE", `/api/events/${ev.id}`); selectedEvent = null; eventDetail = null; location.hash = ""; await refreshEvents(); renderMain(); } catch (e) { toast(e.message); }
  };
  $("#showPendingClaims").onchange = async (event) => {
    const input = event.currentTarget;
    input.disabled = true;
    try { await api("POST", `/api/events/${ev.id}/disclosure`, { showClaimsBeforeVerification: input.checked }); refreshEventDetail(); }
    catch (error) { input.checked = !input.checked; toast(error.message); input.disabled = false; }
  };

  // Programme import
  const toggle = $("#toggleImport");
  if (toggle) toggle.onclick = () => { showImport = !showImport; renderMain(); };
  const refresh = $("#refreshProgramme");
  if (refresh) refresh.onclick = async () => {
    refresh.disabled = true;
    try { await api("POST", `/api/events/${ev.id}/programme/refresh`, {}); toast("Refresh queued. Check Programme refresh for its result or deferred reason."); refreshEventDetail(); } catch (e) { toast(e.message); refresh.disabled = false; }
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
  wireRefresh(ev);
  wireAuthorControls(ev);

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
  const showResults = async (results) => {
    archiveResults.set(ev.id, results);
    archiveImportBusy = null;
    if (selectedEvent !== ev.id) return;
    document.activeElement?.blur();
    await refreshEvents();
    await refreshEventDetail();
    renderMain();
  };
  const runUrls = async (urls, replaceExisting = false) => {
    if (archiveImportBusy) return;
    if (!urls.length || urls.length > 20) return toast("Select or enter 1 to 20 programme addresses.");
    archiveImportBusy = ev.id;
    archiveResults.set(ev.id, urls.map((url) => ({ url, status: "waiting" })));
    renderMain();
    try {
      const data = await api("POST", `/api/events/${ev.id}/archive/batch`, { urls, replaceExisting });
      await showResults(data.results ?? []);
    } catch (error) {
      await showResults(urls.map((url) => ({ url, status: "failed", reason: error.message })));
    }
  };
  const knownForm = $("#knownFeeds");
  if (knownForm) {
    knownForm.onchange = () => selectedFeedUrls.set(ev.id, new Set([...knownForm.querySelectorAll('input[name="feed"]:checked')].map((input) => input.value)));
    knownForm.onsubmit = (event) => { event.preventDefault(); const replace = knownForm.elements.replaceExisting.checked; if (replace && !confirm("Replace every matching edition in this batch? Existing saved author links will need review.")) return; void runUrls([...selectedFeedUrls.get(ev.id)], replace); };
  }
  const runFiles = async (files, replaceExisting = false) => {
    if (archiveImportBusy) return;
    if (!files.length || files.length > 20) return toast("Choose 1 to 20 JSON files.");
    archiveImportBusy = ev.id;
    const results = [];
    archiveResults.set(ev.id, files.map((file) => ({ label: file.name, status: "waiting" })));
    renderMain();
    for (const file of files) {
      try {
        if (file.size > 60 * 1024 * 1024) throw new Error("The file exceeds 60 MiB.");
        const response = await fetch(`/api/events/${ev.id}/archive${replaceExisting ? "?replace=true" : ""}`, {
          method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: file,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail ?? data.error ?? "Import failed");
        results.push({ label: file.name, status: data.status ?? "imported", ...data });
      } catch (error) { results.push({ label: file.name, status: "failed", reason: error.message }); }
      archiveResults.set(ev.id, [...results, ...files.slice(results.length).map((next) => ({ label: next.name, status: "waiting" }))]);
      if (selectedEvent === ev.id) renderMain();
    }
    await showResults(results);
  };
  const archiveFile = $("#archiveFile");
  if (archiveFile) archiveFile.onsubmit = (event) => {
    event.preventDefault();
    const replace = event.target.elements.replaceExisting.checked; if (replace && !confirm("Replace matching editions in these files? Existing saved author links will need review.")) return;
    void runFiles([...event.target.file.files], replace);
  };
  const drop = $("#archiveDrop");
  if (drop) {
    drop.ondragover = (event) => { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"; };
    drop.ondrop = (event) => { event.preventDefault(); void runFiles([...(event.dataTransfer?.files ?? [])]); };
    drop.onkeydown = (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); archiveFile.querySelector('input[type="file"]').click(); } };
  }
  const archiveUrl = $("#archiveUrl");
  if (archiveUrl) archiveUrl.onsubmit = (event) => {
    event.preventDefault();
    const replace = event.target.elements.replaceExisting.checked; if (replace && !confirm("Replace matching editions from these addresses? Existing saved author links will need review.")) return;
    void runUrls(event.target.url.value.split(/\r?\n/).map((url) => url.trim()).filter(Boolean), replace);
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

function conferenceInstant(ms, zone) {
  try { return new Intl.DateTimeFormat("en-GB", { timeZone: zone ?? "UTC", dateStyle: "medium", timeStyle: "short" }).format(new Date(ms)); }
  catch { return "Invalid time"; }
}

function conferenceDate(ms, zone) {
  try {
    const values = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch { return null; }
}

function programmeDays(ev) {
  const start = conferenceDate(ev.conference?.start, ev.conference?.timeZone);
  const end = conferenceDate(ev.conference?.end, ev.conference?.timeZone);
  if (!start || !end) return [];
  const days = [];
  for (let at = Date.parse(`${start}T00:00:00Z`); Number.isFinite(at) && days.length < 32; at += 86_400_000) {
    const date = new Date(at).toISOString().slice(0, 10);
    if (date > end) break;
    days.push(date);
  }
  return days;
}

function refreshDraft(ev) {
  if (refreshDrafts.has(ev.id)) return refreshDrafts.get(ev.id);
  const settings = refreshView?.eventId === ev.id ? refreshView.settings ?? {} : {};
  const intervals = (values) => (values ?? []).map((value) => `${new Date(value.start).toISOString()} | ${new Date(value.end).toISOString()}`).join("\n");
  const days = settings.days ?? [];
  const draft = {
    mode: settings.mode ?? "manual", days: [...days], dateOptions: [...new Set([...programmeDays(ev), ...days])].sort(),
    times: settings.times?.length ? settings.times.join("\n") : "07:30\n11:45\n15:30",
    leadMinutes: String(settings.leadMinutes ?? 15), sessionTypes: [...(settings.sessionTypes ?? ["Poster", "Interactivity and Creativity"])],
    otherTypes: "", quietIntervals: intervals(settings.quietIntervals), manualBoothIntervals: intervals(settings.manualBoothIntervals),
  };
  refreshDrafts.set(ev.id, draft);
  return draft;
}

function refreshRuntime(ev) {
  const view = refreshView?.eventId === ev.id ? refreshView : null;
  if (!view || view.error) return `<p class="soft">${esc(view?.error ?? "Loading refresh status…")}</p>`;
  const state = view.state ?? {};
  const active = (state.occurrences ?? []).filter((entry) => ["pending", "running", "deferred"].includes(entry.status));
  const logs = [...(state.logs ?? [])].reverse().slice(0, 20);
  return `<p><strong>Scheduled refresh: ${view.settings?.enabled ? "enabled" : "off"}</strong></p>
    ${state.pausedReason ? `<p class="error">${esc(state.pausedReason)}</p>` : ""}
    <h3>Next three proposed times</h3>
    ${(view.next ?? []).length ? `<ul>${view.next.map((entry) => `<li>${esc(conferenceInstant(entry.dueAt, ev.conference?.timeZone))} · ${esc(entry.reason)}</li>`).join("")}</ul>` : `<p class="soft">No future times in the saved plan.</p>`}
    ${active.length ? `<h3>Queued refreshes</h3><ul>${active.slice(0, 10).map((entry) => `<li><strong>${esc(entry.status)}</strong> · ${esc(entry.trigger)} · next attempt ${esc(conferenceInstant(entry.nextAttemptAt, ev.conference?.timeZone))}${entry.lastReason ? `<p>${esc(entry.lastReason)}</p>` : ""}<p class="soft">Stops retrying at ${esc(conferenceInstant(entry.deadline, ev.conference?.timeZone))}.</p></li>`).join("")}</ul>` : ""}
    <details><summary>Refresh log (${logs.length} recent results)</summary>
      ${logs.length ? `<ol>${logs.map((entry) => `<li style="overflow-wrap:anywhere;margin-top:0.6rem"><strong>${esc(conferenceInstant(entry.at, ev.conference?.timeZone))} · ${esc(entry.result)}</strong><p>${esc(entry.trigger)} · ${esc(entry.reason)}</p><p class="soft">Revision ${esc(entry.revision ?? "unknown")}${entry.hash ? ` · SHA-256 ${esc(entry.hash)}` : ""}${entry.counts ? ` · ${esc(entry.counts.contents)} contributions` : ""}</p></li>`).join("")}</ol>` : `<p>No refresh results yet.</p>`}
    </details>`;
}

function refreshSection(ev) {
  if (!ev.conference) return `<section><h2>Programme refresh</h2><p class="soft">Import the current programme before setting refresh times.</p></section>`;
  const draft = refreshDraft(ev);
  const proposal = refreshProposals.get(ev.id);
  const hasFeed = ev.source?.kind === "url" && ev.source.url;
  const view = refreshView?.eventId === ev.id ? refreshView : null;
  const types = [...new Set(["Poster", "Interactivity and Creativity", "Event", ...draft.sessionTypes])];
  const canApprove = proposal?.plan?.valid && proposal.plan.occurrences.length > 0 && proposal.snapshotRef === view?.snapshotRef && hasFeed;
  return `<section aria-labelledby="refreshTitle"><h2 id="refreshTitle">Programme refresh</h2>
    <p>Times use <strong>${esc(ev.conference.timeZone)}</strong>, not this computer's time zone. Refresh waits for an approved quiet window and for games and player calls to finish.</p>
    ${hasFeed ? "" : `<p class="soft">The current programme came from a file. Import its feed address before enabling automatic refresh.</p>`}
    <form id="refreshForm" class="rules">
      <label>Refresh mode<select name="mode"><option value="manual" ${draft.mode === "manual" ? "selected" : ""}>Set times</option><option value="schedule" ${draft.mode === "schedule" ? "selected" : ""}>From the schedule</option></select></label>
      <label>Lead time before booth opens (minutes)<input name="leadMinutes" type="number" min="0" max="120" required value="${esc(draft.leadMinutes)}"></label>
      <fieldset class="wide" style="display:grid;gap:0.5rem"><legend>Enabled conference days</legend>
        ${draft.dateOptions.length ? draft.dateOptions.map((date) => `<label class="check"><input type="checkbox" name="day" value="${esc(date)}" ${draft.days.includes(date) ? "checked" : ""}> ${esc(date)}</label>`).join("") : `<p>No days selected. Add a date below.</p>`}
        <div class="actions"><label>Add another date<input name="extraDay" type="date"></label><button id="addRefreshDay" type="button">Add enabled date</button></div>
      </fieldset>
      <label class="wide">Set times, one per line (24-hour HH:mm)<textarea name="times" rows="3">${esc(draft.times)}</textarea></label>
      <fieldset class="wide" style="display:grid;gap:0.5rem"><legend>Session types when the booth is open</legend>
        ${types.map((type) => `<label class="check"><input name="sessionType" type="checkbox" value="${esc(type)}" ${draft.sessionTypes.includes(type) ? "checked" : ""}> ${esc(type)}</label>`).join("")}
        <p class="soft">Event is not selected by default because it can include keynotes. BREAK and LUNCH slots are included automatically.</p>
        <label>Other open session types, one per line<textarea name="otherTypes" rows="2">${esc(draft.otherTypes)}</textarea></label>
      </fieldset>
      <details class="wide"><summary>Manual quiet and booth-open intervals</summary>
        <p class="soft">Use ISO timestamps with Z or an explicit offset, such as 2027-05-10T07:00:00-04:00. Put start | end on each line. These fields never use this computer's implicit time zone.</p>
        <label>Quiet intervals<textarea name="quietIntervals" rows="3">${esc(draft.quietIntervals)}</textarea></label>
        <label>Additional booth-open intervals<textarea name="manualBoothIntervals" rows="3">${esc(draft.manualBoothIntervals)}</textarea></label>
      </details>
      <div class="actions wide"><button class="primary" ${refreshActionBusy === ev.id ? "disabled" : ""}>Preview refresh times</button><button id="saveRefreshOff" type="button">Save settings with refresh off</button><button id="discardRefreshDraft" type="button">Discard unsaved changes</button></div>
      <p class="soft wide" id="refreshDraftStatus">${refreshDirty.has(ev.id) ? "Unsaved settings. Preview them before approval." : "Refresh stays off until you explicitly approve a proposal."}</p>
    </form>
    ${proposal ? `<div class="facts" id="refreshProposal"><h3>Proposed refresh times</h3>
      ${(proposal.plan.warnings ?? []).length ? `<ul class="error">${proposal.plan.warnings.map((warning) => `<li>${esc(warning)}</li>`).join("")}</ul>` : ""}
      ${proposal.plan.occurrences.length ? `<ol>${proposal.plan.occurrences.map((entry) => `<li>${esc(conferenceInstant(entry.dueAt, proposal.plan.timeZone))} · ${esc(entry.reason)}</li>`).join("")}</ol>` : `<p>No safe refresh times were calculated. Check days, times and quiet intervals.</p>`}
      <p class="soft">${esc(proposal.plan.timeZone)} · Approval applies only to this proposal and programme version.</p>
      <button id="approveRefresh" class="primary" ${canApprove ? "" : "disabled"}>Approve proposal and enable refresh</button>
    </div>` : ""}
    <div id="refreshRuntime" class="facts">${refreshRuntime(ev)}</div>
    <div class="actions"><button id="refreshNow" ${hasFeed && refreshActionBusy !== ev.id ? "" : "disabled"}>Refresh now</button><button id="rollbackProgramme" ${view?.previousAvailable ? "" : "disabled"}>Use the previous version</button></div>
  </section>`;
}

function readRefreshDraft(form, ev) {
  const previous = refreshDraft(ev);
  const data = new FormData(form);
  const draft = {
    ...previous, mode: String(data.get("mode")), days: data.getAll("day").map(String), times: String(data.get("times") ?? ""),
    leadMinutes: String(data.get("leadMinutes") ?? "15"), sessionTypes: data.getAll("sessionType").map(String),
    otherTypes: String(data.get("otherTypes") ?? ""), quietIntervals: String(data.get("quietIntervals") ?? ""), manualBoothIntervals: String(data.get("manualBoothIntervals") ?? ""),
  };
  refreshDrafts.set(ev.id, draft);
  return draft;
}

function refreshSettingsFromDraft(draft) {
  const intervals = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const values = line.split("|").map((value) => value.trim());
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
    if (values.length !== 2 || !values.every((value) => iso.test(value))) throw new Error("Use start | end with an explicit ISO time zone on each interval line.");
    const [start, end] = values.map(Date.parse);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error("Every interval must end after it starts.");
    return { start, end };
  });
  const times = [...new Set(draft.times.split(/[\s,]+/).filter(Boolean))];
  if (times.some((time) => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new Error("Use 24-hour times such as 07:30.");
  const leadMinutes = Number(draft.leadMinutes);
  if (!Number.isInteger(leadMinutes) || leadMinutes < 0 || leadMinutes > 120) throw new Error("Lead time must be 0 to 120 minutes.");
  const quiet = intervals(draft.quietIntervals);
  return {
    enabled: false, mode: draft.mode, days: [...new Set(draft.days)], times, leadMinutes,
    sessionTypes: [...new Set([...draft.sessionTypes, ...draft.otherTypes.split(/\r?\n/).map((type) => type.trim()).filter(Boolean)])],
    ...(quiet.length ? { quietIntervals: quiet } : {}), manualBoothIntervals: intervals(draft.manualBoothIntervals),
    approvedPlanVersion: null, approvedSnapshotRef: null,
  };
}

function wireRefresh(ev) {
  const form = $("#refreshForm");
  if (!form) return;
  const dirty = () => {
    readRefreshDraft(form, ev);
    refreshDirty.add(ev.id);
    refreshProposals.delete(ev.id);
    const approval = $("#approveRefresh");
    if (approval) approval.disabled = true;
    $("#refreshDraftStatus").textContent = "Settings changed. Preview again before approval.";
  };
  form.oninput = dirty;
  form.onchange = dirty;
  $("#addRefreshDay").onclick = () => {
    const value = form.extraDay.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return toast("Choose a calendar date.");
    const draft = readRefreshDraft(form, ev);
    if (!draft.dateOptions.includes(value) && draft.dateOptions.length >= 32) return toast("A plan can contain at most 32 days.");
    draft.dateOptions = [...new Set([...draft.dateOptions, value])].sort();
    draft.days = [...new Set([...draft.days, value])];
    refreshDirty.add(ev.id); refreshProposals.delete(ev.id); renderMain();
  };
  $("#discardRefreshDraft").onclick = () => {
    refreshDrafts.delete(ev.id); refreshDirty.delete(ev.id); refreshProposals.delete(ev.id); renderMain();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (refreshActionBusy) return;
    let settings;
    try { settings = refreshSettingsFromDraft(readRefreshDraft(form, ev)); }
    catch (error) { return toast(error.message); }
    refreshActionBusy = ev.id;
    const button = form.querySelector('button:not([type="button"])');
    button.disabled = true; button.textContent = "Calculating…";
    try {
      const proposal = await api("POST", `/api/events/${ev.id}/programme-refresh/preview`, settings);
      const current = refreshSettingsFromDraft(refreshDrafts.get(ev.id));
      if (JSON.stringify(current) !== JSON.stringify(settings)) throw new Error("Settings changed. Preview them again.");
      refreshProposals.set(ev.id, { ...proposal, settings });
    } catch (error) { toast(error.message); }
    finally { refreshActionBusy = null; if (selectedEvent === ev.id) renderMain(); }
  };
  const save = async (settings) => {
    if (refreshActionBusy) return;
    refreshActionBusy = ev.id;
    try {
      await api("POST", `/api/events/${ev.id}/programme-refresh/settings`, settings);
      refreshDrafts.delete(ev.id); refreshDirty.delete(ev.id); refreshProposals.delete(ev.id);
      document.activeElement?.blur();
      await refreshEventDetail();
      toast(settings.enabled ? "Refresh proposal approved and enabled." : "Settings saved. Automatic refresh is off.");
    } catch (error) { toast(error.message); }
    finally { refreshActionBusy = null; if (selectedEvent === ev.id) renderMain(); }
  };
  $("#saveRefreshOff").onclick = () => {
    try { void save(refreshSettingsFromDraft(readRefreshDraft(form, ev))); }
    catch (error) { toast(error.message); }
  };
  const approve = $("#approveRefresh");
  if (approve) approve.onclick = () => {
    const proposal = refreshProposals.get(ev.id);
    if (!proposal || proposal.snapshotRef !== refreshView?.snapshotRef) return toast("The programme or settings changed. Preview again.");
    const current = refreshSettingsFromDraft(readRefreshDraft(form, ev));
    if (JSON.stringify(current) !== JSON.stringify(proposal.settings)) return toast("Settings changed. Preview again.");
    void save({ ...proposal.settings, enabled: true, approvedPlanVersion: proposal.plan.version, approvedSnapshotRef: proposal.snapshotRef });
  };
  const run = async (action) => {
    if (refreshActionBusy) return;
    refreshActionBusy = ev.id;
    try {
      await api("POST", `/api/events/${ev.id}/programme-refresh/${action}`, {});
      toast(action === "now" ? "Refresh queued. The server waits for a quiet window." : "The previous programme version is active.");
      await refreshEventDetail();
    } catch (error) { toast(error.message); }
    finally { refreshActionBusy = null; if (selectedEvent === ev.id) renderMain(); }
  };
  $("#refreshNow").onclick = () => { void run("now"); };
  $("#rollbackProgramme").onclick = () => {
    if (confirm("Use the previous programme version? The server checks quiet-window and game safety before changing it.")) void run("rollback");
  };
}

function authorSection(ev) {
  const view = authorConflictView?.eventId === ev.id ? authorConflictView : null;
  const conflicts = (view?.conflicts ?? []).filter((conflict) => !conflict.resolvedAt);
  const identityName = (id) => {
    const names = ev.profiles.filter((profile) => profile.authorIdentityId === id).map((profile) => profile.displayName);
    return names.length ? `${names.join(", ")} (${id})` : id;
  };
  return `<section id="authorControls" aria-labelledby="authorLinksTitle"><h2 id="authorLinksTitle">Author links and conflicts</h2>
    <p>Only referees can resolve conflicts or request the research export. Verification alone never grants research consent.</p>
    ${view?.error ? `<p class="soft">Conflict list unavailable: ${esc(view.error)}</p>` : conflicts.length ? `<ul>${conflicts.map((conflict) => `<li class="facts" style="margin-bottom:0.75rem;overflow-wrap:anywhere"><strong>Entry ${esc(conflict.entry)}</strong><p class="soft">Reported ${esc(when(conflict.at))}. Review the evidence with the players before choosing an identity.</p>
      <form data-author-conflict="${esc(conflict.id)}"><label>Identity that owns this entry<select name="winner" required><option value="">Select after reviewing evidence</option><option value="${esc(conflict.incumbent)}">Existing: ${esc(identityName(conflict.incumbent))}</option><option value="${esc(conflict.contender)}">New: ${esc(identityName(conflict.contender))}</option></select></label><button class="danger">Resolve conflict</button></form></li>`).join("")}</ul>` : `<p class="soft">No unresolved author conflicts.</p>`}
    <p class="soft">Resolving a conflict does not verify a player's papers. The winner may still need a booth check.</p>
    <div class="actions"><button id="exportAuthorLinks">Download consented author links</button></div>
    <p class="soft">Export stays disabled on the server until the research process and consent text are approved. Withdrawing consent excludes that identity from future exports.</p>
    ${authorNotices.has(ev.id) ? `<p role="status" aria-live="polite">${esc(authorNotices.get(ev.id))}</p>` : ""}
  </section>`;
}

function wireAuthorControls(ev) {
  document.querySelectorAll("[data-author-conflict]").forEach((form) => {
    form.onsubmit = async (event) => {
      event.preventDefault();
      const winner = form.winner.value;
      if (!winner) return toast("Select the identity after reviewing the evidence.");
      if (!confirm(`Assign this entry to ${winner}? This resolves the conflict but does not verify authorship.`)) return;
      const button = form.querySelector("button"); button.disabled = true;
      try {
        await api("POST", `/api/events/${ev.id}/author-conflicts/${encodeURIComponent(form.dataset.authorConflict)}`, { winner });
        authorNotices.set(ev.id, "Conflict resolved. Check the affected claims before verifying them.");
        document.activeElement?.blur(); await refreshEventDetail(); renderMain();
      } catch (error) { toast(error.message); button.disabled = false; }
    };
  });
  const exportButton = $("#exportAuthorLinks");
  if (exportButton) exportButton.onclick = async () => {
    exportButton.disabled = true;
    try {
      const data = await api("GET", `/api/events/${ev.id}/author-links/export`);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = `author-links-${ev.id}-${new Date().toISOString().slice(0, 10)}.json`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      authorNotices.set(ev.id, "Downloaded the server's consent-filtered author links and licence metadata.");
    } catch (error) {
      authorNotices.set(ev.id, `Export unavailable: ${error.message}`);
      toast(`Export unavailable: ${error.message}`);
    } finally { if (selectedEvent === ev.id) renderMain(); }
  };
}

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
