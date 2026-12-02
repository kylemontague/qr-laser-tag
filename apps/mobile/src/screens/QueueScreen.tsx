import React, { useEffect, useState } from "react";
import { Image, ScrollView, Switch, Text, View } from "react-native";
import { runtime, AppState } from "../runtime";
import { Bridge, Button, colours, fonts, s } from "./ui";

/**
 * The booth queue in the app: sign up, see when your game starts, get buzzed
 * when it's your turn (even with the phone locked), check in and join.
 */
const hm = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));

function useNow(offset: number) {
  const [now, setNow] = useState(Date.now() + offset);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(t);
  }, [offset]);
  return now;
}

function until(ms: number, now: number) {
  const secs = Math.max(0, Math.round((ms - now) / 1000));
  if (secs < 60) return `${secs} s`;
  const m = Math.floor(secs / 60);
  return m < 10 ? `${m} min ${String(secs % 60).padStart(2, "0")} s` : `${m} min`;
}

export function QueueScreen({ state }: { state: AppState }) {
  const q = state.queue!;
  const now = useNow(q.offset);
  const [singleRider, setSingleRider] = useState(false);
  const [card, setCard] = useState<{ code: string; qr: string; expiresAt: number | null } | null>(null);
  const e = q.entry;
  const g = e?.game;
  const booth = q.booth;

  const Big = ({ children }: { children: React.ReactNode }) => <Text style={{ fontFamily: fonts.display, fontSize: 52, color: colours.text, lineHeight: 56 }}>{children}</Text>;
  const Kicker = ({ children }: { children: React.ReactNode }) => <Text style={[s.label, { color: colours.muted }]}>{children}</Text>;

  let body: React.ReactNode = <Text style={s.muted}>{q.connected ? "Loading…" : "Connecting…"}</Text>;
  if (booth && (!e || e.status === "left")) {
    body = booth.open ? (
      <View style={[s.card, { gap: 12 }]}>
        <Text style={s.h2}>Join the queue</Text>
        <Text style={s.body}>
          {booth.nextFreeStart ? `The next free game starts at about ${hm(booth.nextFreeStart)}. ` : ""}
          {booth.capacity / 2} v {booth.capacity / 2} games. Playing as {state.displayName}.
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Switch value={singleRider} onValueChange={setSingleRider} accessibilityLabel="Happy to fill a gap in any team" />
          <Text style={[s.body, { flex: 1 }]}>Happy to fill a gap in any team: you may play sooner</Text>
        </View>
        <Button title="Sign up" onPress={() => runtime.queueSignUp(singleRider)} />
      </View>
    ) : (
      <View style={s.card}>
        <Text style={s.h2}>The queue is closed for now</Text>
        <Text style={s.body}>Ask at the booth when the next games are.</Text>
      </View>
    );
  } else if (e?.status === "waiting" && g) {
    body = (
      <View style={{ gap: 12 }}>
        <View style={[s.card, { gap: 8 }]}>
          <Kicker>You're in game {g.n}</Kicker>
          <Big>{hm(g.plannedStart)}</Big>
          <Text style={s.body}>
            Starts in about {until(g.plannedStart, now)}
            {g.gamesAhead ? `, after ${g.gamesAhead} ${g.gamesAhead === 1 ? "game" : "games"}` : ""}.
          </Text>
          <Text style={s.muted}>
            We'll buzz you at about {hm(g.callAt)}, even with your phone locked. Check-in closes at {hm(g.checkInClosesAt)}.
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Switch value={e.singleRider} onValueChange={(on) => runtime.queueSingleRider(on)} accessibilityLabel="Happy to fill a gap" />
          <Text style={[s.body, { flex: 1 }]}>Happy to fill a gap: take a no-show's place in an earlier game</Text>
        </View>
      </View>
    );
  } else if (e?.status === "waiting") {
    body = (
      <View style={s.card}>
        <Kicker>You're in the queue</Kicker>
        <Text style={s.body}>All upcoming games are full. You'll get a game as soon as one opens.</Text>
      </View>
    );
  } else if (e?.status === "called" && g) {
    body = (
      <View style={[s.card, { gap: 10, borderWidth: 3, borderColor: colours.accent }]}>
        <Kicker>It's your turn</Kicker>
        <Bridge />
        <Big>Game {g.n}</Big>
        <Text style={s.body}>
          Starts at {hm(g.plannedStart)}. Check in before {hm(g.checkInClosesAt)}, {until(g.checkInClosesAt, now)} from now.
        </Text>
        <Button title="Check in and join the game" onPress={() => void runtime.joinQueuedGame()} />
        <Button title="Borrowing a booth phone? Show my player card" kind="plain" onPress={() => void runtime.requestCode(q.origin, q.eventId, "card").then(setCard)} />
      </View>
    );
  } else if ((e?.status === "checked_in" || e?.status === "playing") && g) {
    body = (
      <View style={[s.card, { gap: 10 }]}>
        <Kicker>{e.status === "playing" ? "Your game is on" : "You're checked in"}</Kicker>
        <Big>Game {g.n}</Big>
        {e.status === "checked_in" ? <Text style={s.body}>Starts at {hm(g.plannedStart)}, in {until(g.plannedStart, now)}. Pick up a scanner and a bib at the booth.</Text> : null}
        <Button title="Join the game" onPress={() => void runtime.joinQueuedGame()} />
        <Button title="Use a booth phone instead: show my player card" kind="plain" onPress={() => void runtime.requestCode(q.origin, q.eventId, "card").then(setCard)} />
      </View>
    );
  } else if (e?.status === "released") {
    body = (
      <View style={[s.card, { gap: 10 }]}>
        <Kicker>You missed check-in</Kicker>
        <Text style={s.body}>Your place went to someone else. You can rejoin the queue for a later game.</Text>
        <Button title="Rejoin the queue" onPress={() => runtime.queueRejoin()} />
      </View>
    );
  } else if (e?.status === "done") {
    body = (
      <View style={[s.card, { gap: 10 }]}>
        <Kicker>Thanks for playing</Kicker>
        <Text style={s.body}>See the game again, the scores and the people you played with.</Text>
        <Button title="Your games" onPress={() => void runtime.openHistory(q.origin, q.eventId)} />
        <Button title="Queue again" kind="plain" onPress={() => runtime.queueRejoin()} />
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={[s.screen, { gap: 14 }]}>
      <Text style={s.muted}>{q.eventName}</Text>
      <Text style={s.h1}>Booth queue</Text>
      {q.error ? <Text style={s.error}>{q.error}</Text> : null}
      {body}
      {card ? (
        <View style={[s.card, { alignItems: "center", gap: 10, borderWidth: 2, borderStyle: "dashed", borderColor: colours.accent }]}>
          <Kicker>Your player card</Kicker>
          <Image source={{ uri: card.qr }} style={{ width: 220, height: 220, backgroundColor: "#fff", borderRadius: 8 }} accessibilityLabel="Player card QR code" />
          <Text style={{ fontFamily: fonts.heading, fontSize: 34, color: colours.text, letterSpacing: 2 }}>{card.code}</Text>
          <Text style={[s.body, { textAlign: "center" }]}>
            Show this to the referee. A booth phone scans it and plays this game as you, so your papers and history come with you. It works once
            {card.expiresAt ? `, for ${until(card.expiresAt, now)}` : ""}.
          </Text>
        </View>
      ) : null}
      {booth?.current ? <Text style={s.muted}>Game {booth.current.n} is being played now.</Text> : null}
      <View style={{ marginTop: "auto", gap: 10 }}>
        {e && ["waiting", "called", "checked_in"].includes(e.status) ? <Button title="Leave the queue" kind="plain" onPress={() => runtime.queueLeave()} /> : null}
        <Button title="Back" kind="plain" onPress={() => runtime.setView("home")} />
      </View>
    </ScrollView>
  );
}
