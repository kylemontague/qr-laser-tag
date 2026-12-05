import { ProceedingsClient, type AuthorSession } from "@qrlt/gateway";
import type { CandidateEntry, CandidateSearchResult, PaperSelection, ProfilePreferences, ProfileSummary, VerificationChallenge } from "@qrlt/protocol";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const entryKey = (entry: {editionKey: string; personId: number}) => `${entry.editionKey}/${entry.personId}`;

/** Draft paper choices remain local until the player saves. */
export function mountProfileEditor(host: HTMLElement, api: ProceedingsClient, initial: ProfileSummary | null, onSaved: (profile: ProfileSummary) => void, onClose: () => void) {
  let alive = true, revision = initial?.claim?.revision ?? 0, profile = initial;
  let query = "", institution = "", byTitle = false, note = "", busy = false, dirty = false, ownerRestoring = true;
  let author: AuthorSession | null = null;
  let transfer: { code: string; expiresAt: number } | null = null;
  let restoreCode = "", researchChecked = false;
  let result: CandidateSearchResult = { candidates: [], institutions: [], total: 0, nextCursor: null };
  let championQuery = "";
  let championResults: Array<{ id: number; title: string; type: string }> = [];
  const entries = new Map<string, CandidateEntry>();
  const selected = new Map<string, PaperSelection>((initial?.claim?.entries ?? []).map((e) => [entryKey(e), {...e, contentIds: [...e.contentIds]}]));
  let challenge: VerificationChallenge | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined, sequence = 0;
  let abort: AbortController | null = null;
  const preferences: ProfilePreferences = { topic: initial?.topic ?? null, customCalling: initial?.custom.calling?.text ?? "", customLast: initial?.custom.last?.text ?? "", firstTime: initial?.firstTime ?? false, championId: initial?.champion?.id ?? null };
  const stateLabel = () => ({none: "No authorship claim", claimed: "Waiting for verification", verified: "Verified at the booth", rejected: "Claim rejected"}[profile?.claim?.state ?? "none"]);
  async function action(run: () => Promise<void>) {
    if (busy) return;
    busy = true; note = ""; render();
    try { await run(); } catch (error) { note = error instanceof Error ? error.message : "The request failed."; }
    finally { busy = false; if (alive) render(); }
  }
  async function add(entry: CandidateEntry) {
    await action(async () => { const full = await api.entry(entry.editionKey, entry.personId); if (alive) entries.set(entryKey(full), full); });
  }
  async function search(append = false) {
    const request = ++sequence;
    abort?.abort(); abort = new AbortController();
    try {
      const data = await api.search(query, institution, byTitle, append ? result.nextCursor ?? undefined : undefined, abort.signal);
      if (!alive || request !== sequence) return;
      result = append ? {...data, candidates: [...result.candidates, ...data.candidates]} : data;
      render();
      const input = host.querySelector<HTMLInputElement>('#authorQuery'); input?.focus(); input?.setSelectionRange(query.length, query.length);
    } catch (error) { if (alive && request === sequence && !abort.signal.aborted) { note = String(error); render(); } }
  }
  function render() {
    if (!alive) return;
    const expired = challenge && challenge.expiresAt <= Date.now();
    const locked = busy || !!challenge || ownerRestoring;
    const transferActive = transfer && transfer.expiresAt > Date.now();
    host.innerHTML = `<h2>Link your papers</h2><p>Your papers appear after a staff member checks your claim. Playing does not require a claim.</p>
      <p role="status"><strong>${esc(stateLabel())}</strong>${profile?.claim?.rejectionReason ? ` — ${esc(profile.claim.rejectionReason)}` : ""}</p>
      <section class="facts"><h3>Your saved author links</h3>
      <p>${author ? `Identity <strong>${esc(author.identity.id)}</strong>. This ID is a reference, not a sign-in code.` : ownerRestoring ? 'Checking this device’s saved links…' : 'You can remember your curated links for later events on this server. This is separate from playing and research consent.'}</p>
      ${author ? `<ul>${author.identity.entries.map((entry,i)=>`<li>${esc(entry.editionKey)} · ${entry.contentIds.length} saved paper choices <button type="button" data-saved-author="${i}" ${locked?'disabled':''}>View papers</button> <button type="button" data-forget-author="${i}" ${locked||dirty?'disabled':''}>Forget this entry everywhere</button></li>`).join('')}</ul>
      <button id="authorTransfer" type="button" ${locked||dirty?'disabled':''}>Transfer author links to another device</button>
      ${author.identity.consent.agreed ? `<p>You agreed to research information ${esc(author.identity.consent.textVersion)}. Playing does not require this agreement.</p><button id="withdrawResearch" type="button" ${locked?'disabled':''}>Withdraw research agreement</button>` : author.research.enabled && author.research.text && author.research.textVersion ? `<p>${esc(author.research.text)}</p><label><input id="researchConsent" type="checkbox" ${researchChecked?'checked':''} ${locked?'disabled':''}> I agree to this separate research use.</label><button id="agreeResearch" type="button" ${locked||!researchChecked?'disabled':''}>Save research agreement</button>` : '<p class="soft">Research use is not enabled. You can still play and keep your links.</p>'}` : `<button id="rememberAuthor" type="button" ${locked||dirty||!profile?.claim?.entries.length?'disabled':''}>Remember my author links</button>`}
      ${transferActive ? `<p><strong>Keep this transfer code private.</strong> It moves ownership to another device and expires at ${esc(new Date(transfer!.expiresAt).toLocaleTimeString())}.</p><code class="code">${esc(transfer!.code)}</code><button id="hideAuthorTransfer" type="button">Hide transfer code</button>` : ''}
      <details><summary>Restore links from another device</summary><p>Request a transfer code on the device that already owns your links. The public identity ID and event recovery code do not grant author ownership.</p><label>Private transfer code <input id="authorRestoreCode" value="${esc(restoreCode)}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="100" ${locked||dirty?'disabled':''}></label><button id="restoreAuthor" type="button" ${locked||dirty?'disabled':''}>Restore author links</button></details></section>
      <label>Your name as an author <input id="authorQuery" value="${esc(query)}" autocomplete="name" maxlength="100"></label>
      <label>Institution <select id="institution"><option value="">All institutions</option>${result.institutions.map((x)=>`<option value="${esc(x.name)}" ${institution===x.name?'selected':''}>${esc(x.name)} (${x.count})</option>`).join('')}</select></label>
      <p>Are any of your SIGCHI papers missing? Search other name forms or a paper title.</p>
      <label><input id="byTitle" type="checkbox" ${byTitle?'checked':''}> Search by paper title</label>
      <div>${result.candidates.map((candidate,i)=>`<section class="facts"><h3>${esc(candidate.name)}</h3>${candidate.entries.map((entry,j)=>`<button type="button" data-entry="${i},${j}" ${busy?'disabled':''}>${esc(entry.venue)} ${entry.year ?? ''} — ${esc(entry.institution ?? 'Institution not listed')} · ${esc(entry.papers[0]?.title ?? 'View papers')}</button>`).join('')}</section>`).join('')}</div>
      ${result.nextCursor?'<button id="moreAuthors" type="button">More results</button>':''}
      ${[...entries].map(([key,entry])=>`<fieldset><legend>${esc(entry.name)} · ${esc(entry.venue)} ${entry.year??''}</legend><p>${esc(entry.institution)}</p>${entry.papers.map(paper=>`<label class="check"><input type="checkbox" data-paper="${esc(key)}" value="${paper.id}" ${selected.get(key)?.contentIds.includes(paper.id)?'checked':''} ${locked?'disabled':''}> ${esc(paper.title)} <span class="soft">${esc(paper.coauthors.join(', '))}</span></label>`).join('')}<button type="button" data-remove="${esc(key)}">Remove this entry</button></fieldset>`).join('')}
      <form id="profilePreferences"><label><input name="firstTime" type="checkbox" ${preferences.firstTime?'checked':''}> This is my first time at this conference</label>
      <label>Your topic <input name="topic" maxlength="40" value="${esc(preferences.topic)}"></label>
      ${api.eventId ? `<label>Recommend a paper <input id="championQuery" value="${esc(championQuery)}" maxlength="100" placeholder="Search this year’s programme"></label><button id="searchChampion" type="button" ${locked?'disabled':''}>Search papers</button><label>Selected paper <select id="championPaper" ${locked?'disabled':''}><option value="">No recommendation</option>${profile?.champion && !championResults.some(p=>p.id===profile!.champion!.id) ? `<option value="${profile.champion.id}" selected>${esc(profile.champion.title)}</option>` : ''}${championResults.map(p=>`<option value="${p.id}" ${preferences.championId===p.id?'selected':''}>${esc(p.title)} · ${esc(p.type)}</option>`).join('')}</select></label>` : ''}
      <label>Your calling card <input name="customCalling" maxlength="90" value="${esc(preferences.customCalling)}"></label>
      <label>Your last words <input name="customLast" maxlength="90" value="${esc(preferences.customLast)}"></label>
      <p>Staff record your claim, the checking method, time and staff identity. Custom messages need separate approval. Research consent is separate from playing.</p>
      ${note?`<p role="alert">${esc(note)}</p>`:''}<button ${locked?'disabled':''} type="submit">Save your choices</button></form>
      <button id="verifyClaim" type="button" ${locked||dirty||!profile?.claim?.entries.length?'disabled':''}>Verify at the booth</button>
      ${challenge?`<section><h3>${expired?'Code expired. Request a new one.':'Show this code to a helper'}</h3>${expired?'':`<img src="${esc(api.origin+challenge.qr)}" alt="Verification QR code" width="240" height="240">`}<p class="code">${esc(challenge.code)}</p><p>Expires ${esc(new Date(challenge.expiresAt).toLocaleTimeString())}. Save new choices before requesting a new code.</p><button id="cancelVerification" type="button">Hide and cancel code</button></section>`:''}
      <p class="soft">Programme data retains its source licence (CC BY-NC-SA 4.0 for CHI feeds).</p><button id="closeProfile" type="button">Close</button>`;
    host.querySelector<HTMLInputElement>('#authorQuery')!.oninput = (event) => { query = (event.target as HTMLInputElement).value; clearTimeout(timer); if(query.trim().length>=2) timer=setTimeout(()=>void search(),250); };
    host.querySelector<HTMLSelectElement>('#institution')!.onchange=(e)=>{institution=(e.target as HTMLSelectElement).value;void search();};
    host.querySelector<HTMLInputElement>('#byTitle')!.onchange=(e)=>{byTitle=(e.target as HTMLInputElement).checked;void search();};
    host.querySelector<HTMLButtonElement>('#moreAuthors')?.addEventListener('click',()=>void search(true));
    host.querySelectorAll<HTMLButtonElement>('[data-entry]').forEach(button=>button.onclick=()=>{const [i,j]=button.dataset.entry!.split(',').map(Number);void add(result.candidates[i!]!.entries[j!]!);});
    host.querySelectorAll<HTMLInputElement>('[data-paper]').forEach(input=>input.onchange=()=>{const key=input.dataset.paper!, entry=entries.get(key)!;const ids=new Set(selected.get(key)?.contentIds??[]);input.checked?ids.add(Number(input.value)):ids.delete(Number(input.value));selected.set(key,{editionKey:entry.editionKey,personId:entry.personId,sourceSnapshotRef:entry.sourceSnapshotRef,contentIds:[...ids]});dirty=true;render();});
    host.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(button=>button.onclick=()=>{selected.delete(button.dataset.remove!);entries.delete(button.dataset.remove!);dirty=true;render();});
    const form=host.querySelector<HTMLFormElement>('#profilePreferences')!;
    host.querySelector<HTMLInputElement>('#championQuery')?.addEventListener('input',event=>{championQuery=(event.target as HTMLInputElement).value;});
    host.querySelector<HTMLButtonElement>('#searchChampion')?.addEventListener('click',()=>void action(async()=>{const response=await fetch(`${api.origin}/api/events/${encodeURIComponent(api.eventId)}/papers?q=${encodeURIComponent(championQuery.trim())}`);const data=await response.json();if(!response.ok)throw new Error(data.detail??'Paper search failed.');championResults=Array.isArray(data.papers)?data.papers:[];}));
    host.querySelector<HTMLSelectElement>('#championPaper')?.addEventListener('change',event=>{const value=(event.target as HTMLSelectElement).value;preferences.championId=value?Number(value):null;dirty=true;});
    form.oninput=()=>{dirty=true;host.querySelectorAll<HTMLButtonElement>('#rememberAuthor,#restoreAuthor,#authorTransfer,#verifyClaim,[data-forget-author]').forEach(button=>button.disabled=true);const f=new FormData(form);preferences.topic=String(f.get('topic')??'').trim()||null;preferences.customCalling=String(f.get('customCalling')??'');preferences.customLast=String(f.get('customLast')??'');preferences.firstTime=f.has('firstTime');};
    form.onsubmit=e=>{e.preventDefault();if(challenge||ownerRestoring)return;void action(async()=>{profile=await api.save({expectedRevision:revision,entries:[...selected.values()]},preferences);revision=profile.claim?.revision??revision;challenge=null;dirty=false;onSaved(profile);note='Choices saved.';if(await api.hasAuthorCredential())author=await api.author();});};
    host.querySelector<HTMLButtonElement>('#verifyClaim')!.onclick=()=>void action(async()=>{challenge=await api.challenge();});
    host.querySelector<HTMLButtonElement>('#cancelVerification')?.addEventListener('click',()=>void action(async()=>{await api.cancelChallenge(challenge?.code);challenge=null;}));
    const adopt = (session: AuthorSession, replaceDraft = false) => {
      author = session; researchChecked = false;
      if (session.profile) {
        profile = session.profile; onSaved(profile);
        if (replaceDraft || !dirty) {
          revision = profile.claim?.revision ?? revision;
          selected.clear();
          for (const entry of profile.claim?.entries ?? []) selected.set(entryKey(entry), { ...entry, contentIds: [...entry.contentIds] });
          if (replaceDraft) dirty = false;
        }
      }
    };
    host.querySelector<HTMLButtonElement>('#rememberAuthor')?.addEventListener('click',()=>void action(async()=>{adopt(await api.linkAuthor());note='Author links remembered on this device.';}));
    host.querySelectorAll<HTMLButtonElement>('[data-saved-author]').forEach(button=>button.onclick=()=>{const saved=author!.identity.entries[Number(button.dataset.savedAuthor)];if(saved)void action(async()=>{const full=await api.entry(saved.editionKey,saved.personId);if(alive)entries.set(entryKey(full),full);});});
    host.querySelectorAll<HTMLButtonElement>('[data-forget-author]').forEach(button=>button.onclick=()=>{const saved=author!.identity.entries[Number(button.dataset.forgetAuthor)];if(!saved||dirty)return;if(!window.confirm('Forget this author entry everywhere? It will be removed from linked event claims. Affected claims will need verification again.'))return;void action(async()=>{const session=await api.removeAuthorEntry(author!.identity.version,saved.editionKey,saved.personId);entries.delete(entryKey(saved));selected.delete(entryKey(saved));adopt(session,true);note='The entry was forgotten. Check your remaining claim before verification.';});});
    host.querySelector<HTMLButtonElement>('#authorTransfer')?.addEventListener('click',()=>void action(async()=>{transfer=await api.issueAuthorTransfer();}));
    host.querySelector<HTMLButtonElement>('#hideAuthorTransfer')?.addEventListener('click',()=>{transfer=null;render();});
    host.querySelector<HTMLInputElement>('#authorRestoreCode')?.addEventListener('input',(event)=>{restoreCode=(event.target as HTMLInputElement).value;});
    host.querySelector<HTMLButtonElement>('#restoreAuthor')?.addEventListener('click',()=>void action(async()=>{if(dirty)throw new Error('Save or close your draft before restoring author links.');adopt(await api.redeemAuthorTransfer(restoreCode),true);restoreCode='';transfer=null;note='Author links restored. Select papers explicitly for this event.';}));
    host.querySelector<HTMLInputElement>('#researchConsent')?.addEventListener('change',(event)=>{researchChecked=(event.target as HTMLInputElement).checked;render();});
    host.querySelector<HTMLButtonElement>('#agreeResearch')?.addEventListener('click',()=>void action(async()=>{if(!author||!researchChecked||!author.research.textVersion)return;author={...author,identity:await api.setResearchConsent(author.identity.version,true,author.research.textVersion)};researchChecked=false;note='Research agreement saved. You can withdraw it here.';}));
    host.querySelector<HTMLButtonElement>('#withdrawResearch')?.addEventListener('click',()=>void action(async()=>{if(!author)return;author={...author,identity:await api.setResearchConsent(author.identity.version,false,author.identity.consent.textVersion)};researchChecked=false;note='Research agreement withdrawn. Your next export will exclude these links.';}));
    host.querySelector<HTMLButtonElement>('#closeProfile')!.onclick=onClose;
  }
  const polling=setInterval(()=>{if(!challenge||!alive)return;void api.profile().then(fresh=>{if(!alive)return;profile=fresh;onSaved(fresh);if(fresh.claim?.state==='verified'||fresh.claim?.state==='rejected')challenge=null;render();}).catch(()=>{});},3000);
  for (const entry of initial?.claim?.entries??[]) void api.entry(entry.editionKey,entry.personId).then(full=>{if(alive){entries.set(entryKey(full),full);render();}}).catch(()=>{});
  render();
  void api.restoreAuthor().then(session=>{
    if(!alive)return;
    if(session){author=session;if(session.profile){profile=session.profile;onSaved(profile);if(!dirty)revision=profile.claim?.revision??revision;}}
  }).catch(error=>{if(alive)note=error instanceof Error?error.message:'Saved author links could not be restored.';})
    .finally(()=>{ownerRestoring=false;if(alive)render();});
  const transferClock=setInterval(()=>{if(alive&&transfer&&transfer.expiresAt<=Date.now()){transfer=null;render();}},1000);
  return ()=>{if(challenge)void api.cancelChallenge(challenge.code).catch(()=>{});clearInterval(transferClock);alive=false;abort?.abort();clearTimeout(timer);clearInterval(polling);};
}
