import React, { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { runtime, AppState, FoundAuthor, FoundPaper } from "../runtime";
import { Button, Field, colours, fonts, s } from "./ui";

/**
 * Proceedings mode: link yourself to your papers, this year's and from past
 * conferences, or champion someone else's, so the scoreboard shows research
 * when you hit or are hit.
 */

function useSearch<T>(query: string, run: (q: string) => Promise<T[]>) {
  const [results, setResults] = useState<T[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(timer.current);
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    timer.current = setTimeout(() => void run(query).then(setResults), 250);
    return () => clearTimeout(timer.current);
  }, [query]);
  return results;
}

export function ProfileScreen({ state, onClose }: { state: AppState; onClose: () => void }) {
  const p = state.profile;
  const [query, setQuery] = useState("");
  const [paperQuery, setPaperQuery] = useState("");
  const found = useSearch<FoundAuthor>(query, (q) => runtime.searchAuthors(q));
  const papers = useSearch<FoundPaper>(paperQuery, (q) => runtime.searchPapers(q));
  const [current, setCurrent] = useState<{ personId: number; name: string } | null>(p && p.personId != null ? { personId: p.personId, name: p.displayName } : null);
  const [past, setPast] = useState(new Map((p?.archive ?? []).map((a) => [a.programmeId, { personId: a.personId, name: a.name, source: a.source }])));
  const [firstTime, setFirstTime] = useState(p?.firstTime ?? false);
  const [champion, setChampion] = useState<{ id: number; title: string } | null>(p?.champion ? { id: p.champion.id, title: p.champion.title } : null);
  const [topic, setTopic] = useState(p?.topic ?? "");
  const [calling, setCalling] = useState(p?.custom.calling?.text ?? "");
  const [last, setLast] = useState(p?.custom.last?.text ?? "");

  const picked = (f: FoundAuthor) => (f.programmeId === null ? current?.personId === f.personId : past.get(f.programmeId)?.personId === f.personId);
  const toggle = (f: FoundAuthor) => {
    if (f.programmeId === null) return setCurrent(picked(f) ? null : { personId: f.personId, name: f.name });
    const next = new Map(past);
    if (picked(f)) next.delete(f.programmeId);
    else next.set(f.programmeId, { personId: f.personId, name: f.name, source: f.source });
    setPast(next);
  };
  const groups = new Map<string, FoundAuthor[]>();
  for (const f of found) groups.set(f.source, [...(groups.get(f.source) ?? []), f]);
  const linked = [...(current ? [`${current.name} (this year)`] : []), ...[...past.values()].map((x) => `${x.name} (${x.source})`)];

  const save = async () => {
    await runtime.saveProfile({
      personId: current?.personId ?? null,
      topic: topic.trim() || null,
      customCalling: calling,
      customLast: last,
      archive: [...past.entries()].map(([programmeId, x]) => ({ programmeId, personId: x.personId })),
      firstTime,
      championId: champion?.id ?? null,
    });
    onClose();
  };

  const Result = ({ selected, onPress, title, lines }: { selected: boolean; onPress: () => void; title: string; lines: Array<string | null> }) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={[s.card, { borderWidth: 2, borderColor: selected ? colours.accent : "transparent", gap: 2 }]}
    >
      <Text style={[s.h2, { fontSize: 19 }]}>{title}</Text>
      {lines.filter(Boolean).map((l, i) => (
        <Text key={i} style={s.muted} numberOfLines={2}>
          {l}
        </Text>
      ))}
    </Pressable>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colours.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
        <Text style={s.h1}>Your work on the scoreboard</Text>
        <Text style={s.body}>
          When you hit someone, or get hit, the scoreboard shows your papers, including ones from past conferences. Find yourself, then tap each entry that's you.
        </Text>
        <Field label="Your name as an author" value={query} onChangeText={setQuery} autoComplete="name" placeholder="Start typing your name" />
        {[...groups.entries()].map(([source, people]) => (
          <View key={source} style={{ gap: 8 }}>
            <Text style={s.label}>{source}</Text>
            {people.map((f) => (
              <Result
                key={`${f.programmeId}:${f.personId}`}
                selected={picked(f)}
                onPress={() => toggle(f)}
                title={f.name}
                lines={[f.institution, `${f.works[0] ?? ""}${f.workCount > 1 ? ` and ${f.workCount - 1} more` : ""}`]}
              />
            ))}
          </View>
        ))}
        {linked.length ? (
          <View style={[s.card, { borderLeftWidth: 4, borderLeftColor: colours.ok }]}>
            <Text style={s.body}>
              Linked: <Text style={{ fontFamily: fonts.bodySemi }}>{linked.join(", ")}</Text>. These papers may appear on the scoreboard.
            </Text>
          </View>
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Switch value={firstTime} onValueChange={setFirstTime} accessibilityLabel="This is my first time at this conference" />
          <Text style={[s.body, { flex: 1 }]}>This is my first time at this conference</Text>
        </View>

        <Text style={s.h2}>Recommend a paper (optional)</Text>
        <Text style={s.muted}>Not presenting this year? Pick a paper from the programme to champion. The scoreboard will promote it when you play.</Text>
        {champion ? (
          <View style={[s.card, { borderLeftWidth: 4, borderLeftColor: colours.ok }]}>
            <Text style={s.body}>Recommending “{champion.title}”</Text>
            <Text style={[s.label, { textDecorationLine: "underline" }]} onPress={() => setChampion(null)} accessibilityRole="button">
              Remove
            </Text>
          </View>
        ) : null}
        <Field label="Search paper titles" value={paperQuery} onChangeText={setPaperQuery} placeholder="A word or two from the title" />
        {papers.map((p2) => (
          <Result
            key={p2.id}
            selected={champion?.id === p2.id}
            onPress={() => setChampion(champion?.id === p2.id ? null : { id: p2.id, title: p2.title })}
            title={p2.title}
            lines={[`${p2.authors.join(", ")}${p2.more ? ` and ${p2.more} more` : ""}`, p2.when ? `${p2.when}${p2.room ? `, ${p2.room}` : ""}` : null]}
          />
        ))}

        <Field label="Your topic, in a few words" value={topic} onChangeText={setTopic} maxLength={40} placeholder={p?.suggestedTopic ?? "e.g. conversational agents"} />
        <Field label="Your own calling card (optional)" value={calling} onChangeText={setCalling} maxLength={90} placeholder="Shown when you hit someone" />
        <Field label="Your own last words (optional)" value={last} onChangeText={setLast} maxLength={90} placeholder="Shown when you're knocked out" />
        <Text style={s.muted}>
          Your own lines appear once the referee has approved them and checked your badge at the booth. Until then the game uses its own lines.
        </Text>
        <Button title="Save" onPress={save} />
        <Button title="Cancel" kind="plain" onPress={onClose} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
