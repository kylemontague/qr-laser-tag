import React, { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import type { ProceedingsClient } from "@qrlt/gateway";
import type { AuthorCandidate, CandidateEntry, CandidateSearchResult, ClaimDraft, ProfileSummary, VerificationChallenge } from "@qrlt/protocol";
import { runtime, type AppState, type FoundPaper } from "../runtime";
import { Button, Field, colours, s } from "./ui";
import { AuthorLinks } from "./AuthorLinks";
import { addDraftEntry, claimToSave, draftFromProfile, profileEntryKey, removeDraftEntry, toggleDraftPaper } from "./profileDraft";

const EMPTY_RESULTS: CandidateSearchResult = { candidates: [], institutions: [], total: 0, nextCursor: null };
const detail = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";

function Check({ checked, disabled, label, onPress }: { checked: boolean; disabled?: boolean; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked, disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={{ flexDirection: "row", gap: 12, paddingVertical: 10, minHeight: 48, alignItems: "center" }}>
    <Text style={[s.body, { color: checked ? colours.accent : colours.text, fontSize: 22 }]}>{checked ? "☑" : "☐"}</Text>
    <Text style={[s.body, { flex: 1 }]}>{label}</Text>
  </Pressable>;
}

/** Save explicit paper choices before asking staff to verify the claim. */
export function ProfileScreen({ state, onClose }: { state: AppState; onClose: () => void }) {
  const [api, setApi] = useState<ProceedingsClient | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(state.profile);
  const [draft, setDraft] = useState<ClaimDraft>(() => draftFromProfile(state.profile));
  const [entries, setEntries] = useState<Record<string, CandidateEntry>>({});
  const [query, setQuery] = useState("");
  const [byTitle, setByTitle] = useState(false);
  const [institution, setInstitution] = useState("");
  const [institutionQuery, setInstitutionQuery] = useState("");
  const [results, setResults] = useState<CandidateSearchResult>(EMPTY_RESULTS);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [entryLoading, setEntryLoading] = useState(false);
  const [entryAttempt, setEntryAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [firstTime, setFirstTime] = useState(state.profile?.firstTime ?? false);
  const [topic, setTopic] = useState(state.profile?.topic ?? "");
  const [calling, setCalling] = useState(state.profile?.custom.calling?.text ?? "");
  const [last, setLast] = useState(state.profile?.custom.last?.text ?? "");
  const [champion, setChampion] = useState<{ id: number; title: string } | null>(state.profile?.champion ?? null);
  const [paperQuery, setPaperQuery] = useState("");
  const [papers, setPapers] = useState<FoundPaper[]>([]);
  const [challenge, setChallenge] = useState<VerificationChallenge | null>(null);
  const [now, setNow] = useState(Date.now());
  const mounted = useRef(false);
  const dirtyRef = useRef(false);
  const searchEpoch = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const locked = busy || !!challenge;
  const stale = !!profile?.claim && profile.claim.revision !== draft.expectedRevision;

  const edit = (action: () => void) => {
    if (locked) return;
    dirtyRef.current = true;
    setDirty(true); setError(""); setNotice(""); action();
  };
  const loadPreferences = (value: ProfileSummary) => {
    setFirstTime(value.firstTime); setTopic(value.topic ?? ""); setCalling(value.custom.calling?.text ?? "");
    setLast(value.custom.last?.text ?? ""); setChampion(value.champion);
  };
  const accept = (value: ProfileSummary, replaceDraft: boolean) => {
    setProfile(value); runtime.acceptProfile(value);
    if (replaceDraft) { setDraft(draftFromProfile(value)); loadPreferences(value); dirtyRef.current = false; setDirty(false); }
  };

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    void runtime.proceedingsClient().then(async (client) => {
      if (cancelled) return;
      if (!client) { setError("Open this profile on your own phone in a conference game. Booth phones cannot edit author claims."); return; }
      setApi(client);
      const value = await client.profile();
      if (!cancelled) accept(value, !dirtyRef.current);
    }).catch((value) => { if (!cancelled) setError(detail(value)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; mounted.current = false; };
  }, []);

  useEffect(() => {
    if (state.profile) setProfile(state.profile);
  }, [state.profile]);

  // Load complete paper lists. Search cards contain only bounded previews.
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    const missing = draft.entries.filter((entry) => !entries[profileEntryKey(entry)]);
    if (!missing.length) { setEntryLoading(false); return; }
    setEntryLoading(true);
    void Promise.all(missing.map((entry) => api.entry(entry.editionKey, entry.personId)))
      .then((values) => { if (!cancelled) setEntries((current) => ({ ...current, ...Object.fromEntries(values.map((value) => [profileEntryKey(value), value])) })); })
      .catch((value) => { if (!cancelled) setError(`An entry could not be loaded. Your selections are kept. ${detail(value)}`); })
      .finally(() => { if (!cancelled) setEntryLoading(false); });
    return () => { cancelled = true; };
  }, [api, draft.entries, entries, entryAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    searchEpoch.current++;
    if (!api || query.trim().length < 2) { setResults(EMPTY_RESULTS); setSearching(false); return () => controller.abort(); }
    setSearching(true);
    setResults((current) => ({ ...current, candidates: [], total: 0, nextCursor: null }));
    const timer = setTimeout(() => {
      void api.search(query, institution, byTitle, undefined, controller.signal)
        .then((value) => { if (!controller.signal.aborted) setResults(value); })
        .catch((value) => { if (!controller.signal.aborted) setError(detail(value)); })
        .finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, query, institution, byTitle]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      if (paperQuery.trim().length < 2) { setPapers([]); return; }
      void runtime.searchPapers(paperQuery).then((value) => { if (!cancelled) setPapers(value); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [paperQuery]);

  useEffect(() => {
    if (!challenge || !api) return;
    let active = true, polling = false;
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const value = await api.profile();
        if (!active) return;
        accept(value, false);
        if (value.claim?.revision !== challenge.claimRevision || value.claim.state !== "claimed") {
          setChallenge(null);
          setNotice(value.claim?.state === "verified" ? "Your claim is verified. Your selected papers can appear on the scoreboard." : "The claim changed. Check its saved status before you continue.");
        }
      } catch { if (active) setNotice("Waiting for the server. Keep this screen open to receive the verification result."); }
      finally { polling = false; }
    };
    const timer = setInterval(() => void poll(), 2500);
    return () => {
      active = false; clearInterval(timer); clearInterval(clock);
      void api.cancelChallenge(challenge.code).catch(() => undefined);
    };
  }, [api, challenge]);

  useEffect(() => {
    if (challenge && now >= challenge.expiresAt) {
      setChallenge(null); setNotice("That verification code expired. Request a new code when you are ready.");
    }
  }, [challenge, now]);

  const chooseCandidate = async (candidate: AuthorCandidate) => {
    if (!api || locked) return;
    setBusy(true); setError("");
    try {
      const full = await Promise.all(candidate.entries.map((entry) => api.entry(entry.editionKey, entry.personId)));
      if (!mounted.current) return;
      let next = draftRef.current;
      for (const entry of full) next = addDraftEntry(next, entry);
      setEntries((current) => ({ ...current, ...Object.fromEntries(full.map((entry) => [profileEntryKey(entry), entry])) }));
      dirtyRef.current = true; setDirty(true); setDraft(next);
      setNotice("Choose each paper that is yours below. No papers were selected for you.");
    } catch (value) { if (mounted.current) setError(detail(value)); }
    finally { if (mounted.current) setBusy(false); }
  };
  const save = async () => {
    if (!api || locked) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const value = await api.save(claimToSave(draftRef.current), {
        topic: topic.trim() || null, customCalling: calling, customLast: last, firstTime, championId: champion?.id ?? null,
      });
      if (!mounted.current) return;
      accept(value, true);
      setNotice(value.claim?.state === "claimed" ? "Saved. Verify your selected papers at the booth before they appear publicly." : "Your profile was saved.");
    } catch (value) { if (mounted.current) setError(`${detail(value)} Your draft is kept.`); }
    finally { if (mounted.current) setBusy(false); }
  };
  const reload = async () => {
    if (!api || locked) return;
    setBusy(true); setError("");
    try { const value = await api.profile(); if (mounted.current) { accept(value, true); setNotice("The saved profile was loaded. Your old draft was discarded."); } }
    catch (value) { if (mounted.current) setError(detail(value)); }
    finally { if (mounted.current) setBusy(false); }
  };
  const startVerification = async () => {
    if (!api || locked || dirty || stale) return;
    setBusy(true); setError("");
    try { const value = await api.challenge(); if (mounted.current) { setNow(Date.now()); setChallenge(value); } else { void api.cancelChallenge(value.code).catch(() => undefined); } }
    catch (value) { if (mounted.current) setError(detail(value)); }
    finally { if (mounted.current) setBusy(false); }
  };
  const cancelVerification = async () => {
    if (!api || !challenge || busy) return;
    setBusy(true);
    try { await api.cancelChallenge(challenge.code); }
    catch { /* The code still expires if the network is unavailable. */ }
    finally { if (mounted.current) { setChallenge(null); setBusy(false); } }
  };
  const more = async () => {
    if (!api || !results.nextCursor || searching) return;
    setSearching(true);
    const epoch = searchEpoch.current;
    try {
      const value = await api.search(query, institution, byTitle, results.nextCursor);
      if (mounted.current && searchEpoch.current === epoch) setResults((current) => ({ ...value, candidates: [...current.candidates, ...value.candidates.filter((candidate) => !current.candidates.some((old) => old.id === candidate.id))] }));
    } catch (value) { if (mounted.current) setError(detail(value)); }
    finally { if (mounted.current && searchEpoch.current === epoch) setSearching(false); }
  };
  const status = profile?.claim?.state ?? "none";
  const labels = { none: "No authorship claim", claimed: "Waiting for verification", verified: "Verified", rejected: "Claim rejected" };
  const missingEntry = draft.entries.some((entry) => !entries[profileEntryKey(entry)]);
  const selectedCount = draft.entries.reduce((count, entry) => count + entry.contentIds.length, 0);
  const visibleInstitutions = results.institutions.filter((entry) => entry.name.toLocaleLowerCase().includes(institutionQuery.toLocaleLowerCase())).slice(0, 20);
  const sortedEntries = [...draft.entries].sort((a, b) => (entries[profileEntryKey(b)]?.year ?? 0) - (entries[profileEntryKey(a)]?.year ?? 0));

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colours.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView contentContainerStyle={[s.screen, { flex: undefined, flexGrow: 1 }]} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>Link your papers</Text>
      <Text style={s.body}>Find your author entry, then choose each paper that is yours. Staff verify the selection before the scoreboard shows it.</Text>
      <View style={s.card} accessibilityLiveRegion="polite">
        <Text style={s.h2}>{labels[status]}</Text>
        <Text style={s.body}>{selectedCount} {selectedCount === 1 ? "paper selected" : "papers selected"}{dirty ? " · unsaved changes" : ""}</Text>
        {profile?.claim?.needsSelection ? <Text style={s.body}>Confirm your paper choices. An earlier author link did not verify individual papers.</Text> : null}
        {profile?.claim?.rejectionReason ? <Text style={s.error}>{profile.claim.rejectionReason}</Text> : null}
        {profile?.claim?.conflict ? <Text style={s.error}>Staff need to review an entry claimed by more than one identity.</Text> : null}
        {profile?.claim?.unresolved.map((item) => <Text key={item} style={s.error}>{item}</Text>)}
      </View>
      {loading ? <Text style={s.muted}>Loading your saved profile…</Text> : null}
      {error ? <Text style={s.error} accessibilityLiveRegion="assertive">{error}</Text> : null}
      {notice ? <Text style={s.body} accessibilityLiveRegion="polite">{notice}</Text> : null}
      {stale ? <View style={s.card}><Text style={s.error}>The saved claim changed on another screen. Your draft is kept. Reload the saved profile before you make a new claim.</Text>
        <Button title="Discard draft and reload saved profile" kind="plain" disabled={locked} onPress={() => void reload()} /></View> : null}

      {challenge ? <View style={[s.card, { alignItems: "center", gap: 14 }]}>
        <Text style={s.h2}>Verify at the booth</Text>
        <Text style={s.body}>Show this code to a staff member. They read your conference badge and check your selected papers.</Text>
        <View style={{ backgroundColor: "white", padding: 16 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <QRCode value={`${api!.origin}/verify#${challenge.code.replace(/[\s-]/g, "")}`} size={200} />
        </View>
        <Text selectable style={[s.h1, { textAlign: "center" }]} accessibilityLabel={`Verification code ${challenge.code.split("").join(" ")}`}>{challenge.code}</Text>
        <Text style={s.muted}>Expires in {Math.max(0, Math.ceil((challenge.expiresAt - now) / 1000))} seconds. Works once.</Text>
        <Text style={s.muted}>Verification records the claim, staff member, method and time. It does not give research consent.</Text>
        <Button title="Cancel this verification code" kind="plain" disabled={busy} onPress={() => void cancelVerification()} />
      </View> : null}

      <Field accessibilityLabel={byTitle ? "Find your entries by paper title" : "Your name as an author"} label={byTitle ? "Find your entries by paper title" : "Your name as an author"} value={query} onChangeText={setQuery} editable={!locked} placeholder={byTitle ? "Two or more letters from a title" : "Two or more letters from your name"} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Switch value={byTitle} onValueChange={setByTitle} disabled={locked} accessibilityLabel="Find author entries by paper title instead of name" />
        <Text style={[s.body, { flex: 1 }]}>Search by paper title instead</Text>
      </View>
      {results.institutions.length || institution ? <View style={{ gap: 8 }}>
        <Text style={s.h2}>Filter by institution</Text>
        {results.institutions.length > 10 ? <Field label="Find an institution" accessibilityLabel="Find an institution" value={institutionQuery} onChangeText={setInstitutionQuery} editable={!locked} /> : null}
        <Button title={institution ? "Clear institution filter" : "All institutions"} kind="plain" disabled={locked} onPress={() => setInstitution("")} />
        {institution ? <Text style={s.body}>Selected: {institution}</Text> : null}
        {visibleInstitutions.map((entry) => <Button key={entry.name} title={`${entry.name} (${entry.count})`} kind="plain" disabled={locked} onPress={() => setInstitution(entry.name)} />)}
      </View> : null}
      {searching ? <Text style={s.muted}>Searching…</Text> : null}
      {!searching && query.trim().length >= 2 && !results.candidates.length ? <Text style={s.muted}>No matches. Try another name, a paper title or a different institution.</Text> : null}
      {results.candidates.map((candidate) => <View key={candidate.id} style={s.card}>
        <Text style={s.h2}>{candidate.name}</Text>
        <Text style={s.muted}>{[...new Set(candidate.entries.map((entry) => `${entry.venue} ${entry.year ?? ""}`.trim()))].join(" · ")}</Text>
        {candidate.entries.map((entry) => <View key={profileEntryKey(entry)} style={{ gap: 4 }}>
          <Text style={s.body}>{entry.institution ?? "Institution not supplied"}</Text>
          {entry.papers.slice(0, 3).map((paper) => <Text key={paper.id} style={s.muted} numberOfLines={2}>{paper.title}</Text>)}
        </View>)}
        {candidate.evidence.length ? <Text style={s.muted}>{candidate.evidence.join(" · ")}</Text> : null}
        <Button title={`Choose papers for ${candidate.name}`} kind="plain" disabled={!api || locked} onPress={() => void chooseCandidate(candidate)} />
      </View>)}
      {results.nextCursor ? <Button title="More author results" kind="plain" disabled={searching || locked} onPress={() => void more()} /> : null}

      {sortedEntries.length ? <Text style={s.h2}>Choose your papers</Text> : null}
      {sortedEntries.map((selection) => {
        const key = profileEntryKey(selection), entry = entries[key];
        return <View key={key} style={s.card}>
          <Text style={s.h2}>{entry ? `${entry.venue} ${entry.year ?? ""} · ${entry.name}` : selection.editionKey}</Text>
          {entry ? <Text style={s.muted}>{entry.institution ?? "Institution not supplied"}</Text> : <Text style={s.muted}>Loading the paper list…</Text>}
          {entry?.papers.map((paper) => <View key={paper.id}><Check checked={selection.contentIds.includes(paper.id)} disabled={locked} label={paper.title}
            onPress={() => edit(() => { try { setDraft(toggleDraftPaper(draftRef.current, key, paper.id)); } catch (value) { setError(detail(value)); } })} />
            <Text style={s.muted}>{paper.coauthors.join(", ")}</Text></View>)}
          {entry?.papers.length === 0 ? <Text style={s.muted}>No available papers were found for this entry.</Text> : null}
          <Button title="Remove this author entry" kind="plain" disabled={locked} onPress={() => edit(() => setDraft((current) => removeDraftEntry(current, key)))} />
          <Text style={s.muted}>Programme source: {entry ? `${entry.venue} ${entry.year ?? ""}` : selection.editionKey}.</Text>
          {entry?.licence ? <Text style={s.muted}>{entry.licence}</Text> : null}
        </View>;
      })}
      {missingEntry ? <Button title={entryLoading ? "Loading paper lists…" : "Retry missing paper lists"} kind="plain" disabled={locked || entryLoading} onPress={() => { setError(""); setEntryAttempt((value) => value + 1); }} /> : null}
      {sortedEntries.length ? <View style={s.card}><Text style={s.h2}>Are any of your SIGCHI papers missing?</Text>
        <Text style={s.body}>Search another name or a paper title above. Add an entry only when it is yours.</Text></View> : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Switch value={firstTime} onValueChange={(value) => edit(() => setFirstTime(value))} disabled={locked} accessibilityLabel="This is my first time at this conference" />
        <Text style={[s.body, { flex: 1 }]}>This is my first time at this conference</Text>
      </View>
      <Text style={s.h2}>Recommend a paper (optional)</Text>
      <Text style={s.muted}>You can play without an authorship claim. Recommend someone else’s work instead.</Text>
      {champion ? <View style={s.card}><Text style={s.body}>Recommending “{champion.title}”</Text><Button title="Remove recommendation" kind="plain" disabled={locked} onPress={() => edit(() => setChampion(null))} /></View> : null}
      <Field label="Search recommendations by title" accessibilityLabel="Search recommendations by title" value={paperQuery} onChangeText={setPaperQuery} editable={!locked} />
      {papers.map((paper) => <View key={paper.id} style={s.card}><Text style={s.body}>{paper.title}</Text><Text style={s.muted}>{paper.authors.join(", ")}</Text>
        <Button title="Recommend this paper" kind="plain" disabled={locked} onPress={() => edit(() => setChampion({ id: paper.id, title: paper.title }))} /></View>)}
      <Field label="Your topic, in a few words" accessibilityLabel="Your topic, in a few words" value={topic} onChangeText={(value) => edit(() => setTopic(value))} editable={!locked} maxLength={40} placeholder={profile?.suggestedTopic ?? "e.g. conversational agents"} />
      <Field label="Your own calling card (optional)" accessibilityLabel="Your own calling card (optional)" value={calling} onChangeText={(value) => edit(() => setCalling(value))} editable={!locked} maxLength={90} />
      <Field label="Your own last words (optional)" accessibilityLabel="Your own last words (optional)" value={last} onChangeText={(value) => edit(() => setLast(value))} editable={!locked} maxLength={90} />
      <Text style={s.muted}>Custom lines need a separate staff approval and badge check. They do not verify papers.</Text>
      <Button title={busy ? "Please wait…" : "Save profile and paper choices"} disabled={!api || loading || locked || stale || missingEntry} onPress={() => void save()} />
      {status === "claimed" && !profile?.claim?.needsSelection ? <Button title="Verify at the booth" disabled={!api || locked || dirty || stale} onPress={() => void startVerification()} /> : null}
      {api ? <AuthorLinks api={api} profile={profile} disabled={busy || dirty || !!challenge || stale}
        onProfile={(value) => accept(value, !dirtyRef.current)} /> : null}
      {dirty ? <Text style={s.muted}>Save your changes before you request verification.</Text> : null}
      <Button title={dirty ? "Leave without saving draft" : "Done"} kind="plain" disabled={busy} onPress={onClose} />
    </ScrollView>
  </KeyboardAvoidingView>;
}
