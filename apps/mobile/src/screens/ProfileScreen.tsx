import React, { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { runtime, AppState, FoundAuthor } from "../runtime";
import { Button, Field, colours, fonts, s } from "./ui";

/**
 * Proceedings mode: link yourself to your papers in the conference
 * programme, so the scoreboard shows your work when you hit or are hit.
 */
export function ProfileScreen({ state, onClose }: { state: AppState; onClose: () => void }) {
  const p = state.profile;
  const [query, setQuery] = useState(p?.personId != null ? p.displayName : "");
  const [found, setFound] = useState<FoundAuthor[]>([]);
  const [chosen, setChosen] = useState<FoundAuthor | null>(null);
  const [topic, setTopic] = useState(p?.topic ?? "");
  const [calling, setCalling] = useState(p?.custom.calling?.text ?? "");
  const [last, setLast] = useState(p?.custom.last?.text ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    clearTimeout(timer.current);
    if (query.trim().length < 2) return setFound([]);
    timer.current = setTimeout(() => void runtime.searchAuthors(query).then(setFound), 250);
    return () => clearTimeout(timer.current);
  }, [query]);

  const pickedId = chosen?.personId ?? p?.personId ?? null;
  const pickedName = chosen?.name ?? (p?.personId != null ? p.displayName : null);

  const save = async (personId: number | null) => {
    await runtime.saveProfile({ personId, topic: topic.trim() || null, customCalling: calling, customLast: last });
    onClose();
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colours.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={s.screen} keyboardShouldPersistTaps="handled">
        <Text style={s.h1}>Your work on the scoreboard</Text>
        <Text style={s.body}>
          When you hit someone, or get hit, the scoreboard shows your papers and talks at {state.event?.name}. Find yourself in the programme.
        </Text>
        <Field label="Your name as an author" value={query} onChangeText={setQuery} autoComplete="name" placeholder="Start typing your name" />
        <View style={{ gap: 8 }}>
          {found.map((f) => (
            <Pressable
              key={f.personId}
              onPress={() => setChosen(f)}
              accessibilityRole="button"
              accessibilityState={{ selected: f.personId === pickedId }}
              style={[s.card, { borderWidth: 2, borderColor: f.personId === pickedId ? colours.accent : "transparent", gap: 2 }]}
            >
              <Text style={[s.h2, { fontSize: 19 }]}>{f.name}</Text>
              {f.institution ? <Text style={s.muted}>{f.institution}</Text> : null}
              <Text style={s.muted} numberOfLines={2}>
                {f.works[0]}
                {f.workCount > 1 ? ` and ${f.workCount - 1} more` : ""}
              </Text>
            </Pressable>
          ))}
        </View>
        {pickedId != null ? (
          <View style={[s.card, { borderLeftWidth: 4, borderLeftColor: colours.ok }]}>
            <Text style={s.body}>
              Linked to <Text style={{ fontFamily: fonts.bodySemi }}>{pickedName}</Text>. Your name in the game becomes your author name.
            </Text>
          </View>
        ) : null}
        <Field label="Your topic, in a few words" value={topic} onChangeText={setTopic} maxLength={40} placeholder={p?.suggestedTopic ?? "e.g. conversational agents"} />
        <Field label="Your own calling card (optional)" value={calling} onChangeText={setCalling} maxLength={90} placeholder="Shown when you hit someone" />
        <Field label="Your own last words (optional)" value={last} onChangeText={setLast} maxLength={90} placeholder="Shown when you're knocked out" />
        <Text style={s.muted}>
          Your own lines appear once the referee has approved them and checked your badge at the booth. Until then the game uses its own lines.
        </Text>
        <Button title="Save" onPress={() => save(pickedId)} />
        <Button title={pickedId != null ? "Unlink my papers" : "I'm not an author"} kind="plain" onPress={() => save(null)} />
        <Button title="Cancel" kind="plain" onPress={onClose} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
