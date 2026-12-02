import React, { useState } from "react";
import { Image, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { runtime, AppState } from "../runtime";
import { Button, colours, fonts, s } from "./ui";

/**
 * Your games, kept on the phone: each game with its result, the people you
 * played with or against and their papers, and the recovery code that brings
 * all of this to another phone.
 */
const day = (ms: number) => new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const AWARDS: Record<string, string> = { BEST_PAPER: "Best Paper", HONORABLE_MENTION: "Honourable Mention" };

export function HistoryScreen({ state }: { state: AppState }) {
  const h = state.history!;
  const [code, setCode] = useState<{ code: string; qr: string } | null>(null);
  const wins = h.games.filter((g) => g.result === "won").length;
  const open = (url: string) => void Linking.openURL(url);

  return (
    <ScrollView contentContainerStyle={[s.screen, { gap: 14 }]}>
      <Text style={s.muted}>{h.eventName}</Text>
      <Text style={s.h1}>{h.you ? `${h.you}'s games` : "Your games"}</Text>
      {h.loading ? <Text style={s.muted}>{h.cached ? "Showing saved games while updating…" : "Loading…"}</Text> : null}
      {!h.loading && h.cached ? <Text style={s.muted}>Couldn't reach the server, so these are the games saved on this phone.</Text> : null}
      {h.games.length ? <Text style={s.body}>{h.games.length} {h.games.length === 1 ? "game" : "games"}, {wins} won.</Text> : null}

      {h.games.map((g) => (
        <Pressable
          key={g.code}
          onPress={() => open(`${h.origin}/game/${h.eventId}/${g.code}`)}
          accessibilityRole="link"
          style={[s.card, { gap: 4 }]}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <Text style={[s.h2, { fontSize: 19 }]}>{day(g.endedAt)}</Text>
            {g.result ? <Result result={g.result} /> : null}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: g.team === "red" ? colours.red : colours.blue }} />
            <Text style={s.body}>{cap(g.team)} team</Text>
          </View>
          <Text style={s.muted}>
            {Object.entries(g.teamScores).map(([t, v]) => `${cap(t)} ${v}`).join(" to ")}, you scored {g.score}. Tap for every hit.
          </Text>
        </Pressable>
      ))}
      {!h.loading && !h.games.length ? <Text style={s.body}>No games yet on this phone.</Text> : null}

      {h.people.length ? <Text style={s.h2}>People you played</Text> : null}
      {h.people.map((p) => (
        <View key={p.profileId} style={[s.card, { gap: 4 }]}>
          <Text style={[s.h2, { fontSize: 19 }]}>{p.name}</Text>
          {p.institution ? <Text style={s.muted}>{p.institution}</Text> : null}
          <Text style={s.muted}>
            {cap([p.teammate ? `team-mate ${p.teammate === 1 ? "once" : `${p.teammate} times`}` : "", p.opponent ? `opponent ${p.opponent === 1 ? "once" : `${p.opponent} times`}` : ""].filter(Boolean).join(", "))}
          </Text>
          {p.works.map((w) => (
            <Text key={w.link} style={[s.body, { textDecorationLine: "underline" }]} onPress={() => open(w.link)} accessibilityRole="link">
              {w.award ? `${AWARDS[w.award] ?? w.award}: ` : ""}
              {w.title}
              {w.venue ? ` (${w.venue})` : ""}
            </Text>
          ))}
          {!p.works.length && p.champion ? (
            <Text style={[s.body, { textDecorationLine: "underline" }]} onPress={() => open(p.champion!.link)} accessibilityRole="link">
              Recommends {p.champion.title}
            </Text>
          ) : null}
        </View>
      ))}

      <View style={[s.card, { gap: 10 }]}>
        <Text style={s.h2}>Keep your games</Text>
        {code ? (
          <View style={{ alignItems: "center", gap: 8 }}>
            <Image source={{ uri: code.qr }} style={{ width: 200, height: 200, backgroundColor: "#fff", borderRadius: 8 }} accessibilityLabel="Recovery code QR" />
            <Text style={{ fontFamily: fonts.heading, fontSize: 30, color: colours.text, letterSpacing: 2 }}>{code.code}</Text>
            <Text style={s.body}>
              Take a screenshot or write it down. Anyone with this code can see your games, so keep it to yourself. On a new phone, scan it with the app or enter it on the Your games web page.
            </Text>
          </View>
        ) : (
          <>
            <Text style={s.body}>Your games are tied to this phone. A recovery code brings them to another phone.</Text>
            <Button title="Show my recovery code" kind="plain" onPress={() => void runtime.requestCode(h.origin, h.eventId, "recovery").then(setCode)} />
          </>
        )}
      </View>

      <Button title="Back" kind="plain" onPress={() => runtime.setView("home")} />
    </ScrollView>
  );
}

/** Won, lost or drawn, as a labelled badge (not colour alone). */
function Result({ result }: { result: string }) {
  const won = result === "won";
  const label = won ? "Won" : result === "lost" ? "Lost" : "Draw";
  return (
    <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, backgroundColor: won ? colours.accent : "transparent", borderWidth: won ? 0 : 1.5, borderColor: colours.muted }}>
      <Text style={[s.label, { color: won ? colours.accentInk : colours.text, fontSize: 13 }]}>{label}</Text>
    </View>
  );
}
