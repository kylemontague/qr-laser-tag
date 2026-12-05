import React, { useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import type { AuthorSession, ProceedingsClient } from "@qrlt/gateway";
import type { CandidateEntry, ProfileSummary } from "@qrlt/protocol";
import { Button, Field, colours, s } from "./ui";

const message = (value: unknown) => value instanceof Error ? value.message : "Author links could not be updated.";

/** Author ownership remains separate from game recovery and research consent. */
export function AuthorLinks({ api, onProfile, onSelectEntry, profile, disabled = false }: {
  api: ProceedingsClient;
  onProfile: (profile: ProfileSummary) => void;
  onSelectEntry?: (entry: CandidateEntry) => void;
  profile?: ProfileSummary | null;
  disabled?: boolean;
}) {
  const [author, setAuthor] = useState<AuthorSession | null>(null);
  const [busy, setBusy] = useState(true);
  const [note, setNote] = useState("");
  const [restoreCode, setRestoreCode] = useState("");
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const [transfer, setTransfer] = useState<{ code: string; expiresAt: number } | null>(null);
  const alive = useRef(false);
  const callback = useRef(onProfile); callback.current = onProfile;
  const locked = busy || disabled;

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    setBusy(true); setNote("");
    void api.restoreAuthor().then((session) => {
      if (cancelled || !session) return;
      setAuthor(session);
      if (session.profile) callback.current(session.profile);
    }).catch((error) => { if (!cancelled) setNote(message(error)); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; alive.current = false; };
  }, [api]);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    void api.hasAuthorCredential().then(async (owned) => {
      if (!owned || cancelled) return;
      const session = await api.author();
      if (!cancelled) setAuthor(session);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [api, profile]);

  useEffect(() => {
    if (!transfer) return;
    const timer = setTimeout(() => { setTransfer(null); setNote("The private transfer code expired."); }, Math.max(0, transfer.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [transfer]);

  const adopt = (session: AuthorSession) => {
    if (!alive.current) return;
    setAuthor(session); setChecked(false);
    if (session.profile) callback.current(session.profile);
  };

  const action = async (run: () => Promise<void>) => {
    if (locked) return;
    setBusy(true); setNote("");
    try { await run(); }
    catch (error) {
      if (alive.current) setNote(message(error));
      // A different device may have changed the ownership version.
      try { if (await api.hasAuthorCredential()) { const fresh = await api.author(); if (alive.current) setAuthor(fresh); } }
      catch { /* The manual transfer form remains available. */ }
    } finally { if (alive.current) setBusy(false); }
  };

  const remember = () => void action(async () => {
    const current = await api.profile();
    if (!current.claim?.entries.length) throw new Error("Select and save your papers before remembering author links.");
    adopt(await api.linkAuthor());
    if (alive.current) setNote("Your author links are remembered on this device for this server.");
  });

  const forget = (editionKey: string, personId: number) => {
    if (locked || !author) return;
    Alert.alert("Forget this entry everywhere?", "This removes the entry from linked event claims. Affected claims will need verification again.", [
      { text: "Cancel", style: "cancel" },
      { text: "Forget entry", style: "destructive", onPress: () => void action(async () => {
        adopt(await api.removeAuthorEntry(author.identity.version, editionKey, personId));
        if (alive.current) setNote("The entry was forgotten. Check your remaining claim before verification.");
      }) },
    ]);
  };

  return <View style={[s.card, { gap: 12 }]}>
    <Text style={s.h2}>Your saved author links</Text>
    {author ? <>
      <Text style={s.body}>Identity {author.identity.id}</Text>
      <Text style={s.muted}>This ID is a reference. It does not grant ownership. New events still need explicit paper choices and verification.</Text>
      {author.identity.entries.map((entry) => <View key={`${entry.editionKey}/${entry.personId}`} style={{ gap: 8 }}>
        <Text style={s.body}>{entry.editionKey} · {entry.contentIds.length} saved paper choices</Text>
        {onSelectEntry ? <Button title="View papers" kind="plain" disabled={locked} onPress={() => void action(async () => {
          const full = await api.entry(entry.editionKey, entry.personId);
          if (alive.current) onSelectEntry(full);
        })} /> : null}
        <Button title="Forget this entry everywhere" kind="danger" disabled={locked} onPress={() => forget(entry.editionKey, entry.personId)} />
      </View>)}
      <Button title="Transfer links to another device" kind="plain" disabled={locked} onPress={() => void action(async () => {
        const result = await api.issueAuthorTransfer();
        if (alive.current) setTransfer(result);
      })} />
      {author.identity.consent.agreed ? <>
        <Text style={s.body}>You agreed to research information {author.identity.consent.textVersion}. Playing does not require this agreement.</Text>
        <Button title="Withdraw research agreement" kind="plain" disabled={locked} onPress={() => void action(async () => {
          const identity = await api.setResearchConsent(author.identity.version, false, author.identity.consent.textVersion);
          if (alive.current) { setAuthor({ ...author, identity }); setChecked(false); setNote("Research agreement withdrawn. The next export excludes your links."); }
        })} />
      </> : author.research.enabled && author.research.text && author.research.textVersion ? <>
        <Text style={s.body}>{author.research.text}</Text>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled: locked }} disabled={locked}
          onPress={() => setChecked(!checked)} style={{ flexDirection: "row", gap: 12, paddingVertical: 12 }}>
          <Text style={[s.body, { color: colours.accent }]}>{checked ? "☑" : "☐"}</Text>
          <Text style={[s.body, { flex: 1 }]}>I agree to this separate research use.</Text>
        </Pressable>
        <Button title="Save research agreement" kind="plain" disabled={locked || !checked} onPress={() => void action(async () => {
          if (!checked || !author.research.textVersion) return;
          const identity = await api.setResearchConsent(author.identity.version, true, author.research.textVersion);
          if (alive.current) { setAuthor({ ...author, identity }); setChecked(false); setNote("Research agreement saved. You can withdraw it here."); }
        })} />
      </> : <Text style={s.muted}>Research use is not enabled. You can still play and keep your links.</Text>}
    </> : <>
      <Text style={s.body}>Remember your curated author entries for later events on this server. This is separate from playing and research consent.</Text>
      <Button title={busy ? "Checking saved links…" : "Remember my author links"} kind="plain" disabled={locked || !!profile && !profile.claim?.entries.length} onPress={remember} />
    </>}
    {transfer ? <View style={{ gap: 8 }}>
      <Text style={s.body}>Keep this transfer code private. It moves author ownership and expires at {new Date(transfer.expiresAt).toLocaleTimeString()}.</Text>
      <Text selectable style={s.body}>{transfer.code}</Text>
      <Button title="Hide transfer code" kind="plain" onPress={() => setTransfer(null)} />
    </View> : null}
    <Button title={restoreOpen ? "Hide restore form" : "Restore links from another device"} kind="plain" disabled={locked} onPress={() => setRestoreOpen(!restoreOpen)} />
    {restoreOpen ? <View style={{ gap: 10 }}>
      <Text style={s.muted}>Get a private transfer code from the device that already owns your links. An identity ID or game recovery code cannot restore author ownership.</Text>
      <Field label="Private author transfer code" value={restoreCode} onChangeText={setRestoreCode} editable={!locked} autoCapitalize="none" autoCorrect={false} maxLength={100} />
      <Button title="Restore author links" disabled={locked || !restoreCode.trim()} onPress={() => void action(async () => {
        adopt(await api.redeemAuthorTransfer(restoreCode));
        if (alive.current) { setRestoreCode(""); setTransfer(null); setRestoreOpen(false); setNote("Author links restored. Choose papers explicitly for this event."); }
      })} />
    </View> : null}
    {note ? <Text accessibilityLiveRegion="polite" style={s.body}>{note}</Text> : null}
  </View>;
}
