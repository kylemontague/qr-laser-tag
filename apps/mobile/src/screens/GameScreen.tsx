import React, { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useKeepAwake } from "expo-keep-awake";
import type { AppState } from "../runtime";
import { runtime } from "../runtime";
import { Bridge, Button, Field, colours, fonts, s } from "./ui";
import { DiagnosticsScreen } from "./DiagnosticsScreen";
import { TriggerSetupScreen } from "./TriggerSetupScreen";
import { QrScanScreen } from "./QrScanScreen";
import { ProfileScreen } from "./ProfileScreen";
import { originFor } from "../links";

/** Leave the game, then go somewhere else in the app. */
async function leaveThen(next: () => void | Promise<void>) {
  await runtime.leave();
  await next();
}

function useNow(ms = 250) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function mmss(ms: number) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

export function GameScreen({ state, onChangeController }: { state: AppState; onChangeController: () => void }) {
  const now = useNow();
  const [pocket, setPocket] = useState(false);
  const [diag, setDiag] = useState(false);
  const [triggerSetup, setTriggerSetup] = useState(false);
  const [cameraVest, setCameraVest] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const { self, game, controller, link } = state;
  const sim = runtime.simulator;

  if (pocket) return <PocketMode state={state} onExit={() => setPocket(false)} />;
  if (diag) return <DiagnosticsScreen state={state} onClose={() => setDiag(false)} />;
  if (triggerSetup) return <TriggerSetupScreen onClose={() => setTriggerSetup(false)} />;
  if (profileOpen) return <ProfileScreen state={state} onClose={() => setProfileOpen(false)} />;
  if (cameraVest)
    return (
      <QrScanScreen
        title="Scan your vest"
        hint="Point the camera at the code on your own vest, front or back."
        onCancel={() => setCameraVest(false)}
        onCode={(text) => {
          if (runtime.registerVestCode(text)) {
            setCameraVest(false);
            return true;
          }
          return "That isn't a vest code. Scan the code on your own vest.";
        }}
      />
    );

  const inLobby = !!self && (game?.status === "lobby" || !self.vestId);

  const teamColour = self?.team === "red" ? colours.red : self?.team === "blue" ? colours.blue : colours.accent;
  // Server time offset keeps the countdown honest even if the phone clock is wrong.
  const offset = game ? game.serverTime - now : 0;
  const remaining = game?.endsAt ? game.endsAt - (now + offset) : null;

  return (
    <ScrollView style={{ backgroundColor: colours.bg }} contentContainerStyle={[s.screen, { flexGrow: 1 }]}>
      {state.backgroundActive ? null : <StayAwake />}
      {state.event ? <Text style={[s.muted, { fontSize: 13, marginBottom: -12 }]}>{state.event.name}</Text> : null}
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ width: 14, height: 14, borderRadius: 3, backgroundColor: teamColour }} />
          <Text style={s.h2}>{self?.displayName ?? "…"}</Text>
          {self && self.team !== "solo" && self.team !== "none" ? <Text style={s.muted}>{cap(self.team)} team</Text> : null}
        </View>
        <Text style={[s.label, { color: link === "online" ? colours.ok : colours.danger }]}>
          {link === "online" ? "Connected" : link === "reconnecting" ? "Reconnecting" : cap(link)}
        </Text>
      </View>

      <View style={[s.card, self && !self.alive ? { borderWidth: 2, borderColor: colours.danger } : null]}>
        <Text style={s.label}>
          {self && !self.alive && self.respawnAt
            ? "You're out. Back in"
            : game?.status === "running" ? "Time left" : game?.status === "ended" ? "Game over" : "Waiting for the referee to start"}
        </Text>
        <Bridge />
        <Text style={[s.h1, { fontSize: 64, lineHeight: 64, fontVariant: ["tabular-nums"], color: self && !self.alive ? colours.danger : colours.text }]}>
          {self && !self.alive && self.respawnAt
            ? mmss(self.respawnAt - (now + offset))
            : remaining !== null && game?.status === "running" ? mmss(remaining) : "--:--"}
        </Text>
      </View>

      {self && !inLobby ? (
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Stat label="Health" value={self.alive ? `${self.health}` : "Out"} colour={!self.alive || self.health <= 30 ? colours.danger : colours.text} />
          <Stat label="Ammo" value={self.reloadingUntil ? "Reloading" : `${self.ammo}/${self.maxAmmo}`} colour={self.ammo === 0 ? colours.danger : undefined} />
          <Stat label="Score" value={`${self.score}`} />
        </View>
      ) : null}

      {state.banner ? (
        <View
          accessibilityLiveRegion="polite"
          style={{
            borderRadius: 6,
            padding: 12,
            backgroundColor: state.bannerTone === "good" ? colours.accent : state.bannerTone === "bad" ? colours.danger : colours.card,
          }}
        >
          <Text style={[s.h2, { textAlign: "center", color: state.bannerTone === "info" ? colours.text : colours.accentInk }]}>{state.banner}</Text>
        </View>
      ) : null}
      {state.lastError ? <Text style={s.error}>{state.lastError}</Text> : null}

      {inLobby ? (
        <LobbyChecklist
          state={state}
          onConnect={onChangeController}
          onCountMisses={() => setTriggerSetup(true)}
          onCameraVest={() => setCameraVest(true)}
          onProfile={() => setProfileOpen(true)}
        />
      ) : null}

      {!inLobby ? (
      <Pressable onPress={onChangeController} style={s.card}>
        <Text style={s.label}>Controller</Text>
        <Text style={s.body}>
          {controller ? `${controller.name}, ${controller.connected ? "connected" : "disconnected"}` : "None yet. Tap to connect one."}
        </Text>
        {state.battery !== null ? <Text style={s.muted}>Battery {state.battery}%</Text> : null}
        {state.triggerVerified ? <Text style={s.muted}>Trigger pulls count, including misses.</Text> : null}
        {controller?.decodeOnly ? <Text style={s.muted}>Hits only: missed shots are not counted.</Text> : null}
      </Pressable>
      ) : null}

      {game?.status === "running" ? <Button title="Reload" kind="plain" onPress={() => runtime.reload()} /> : null}

      {sim ? <SimulatorPanel /> : null}

      <Button
        title={state.backgroundActive ? "Screen-off play: on" : "Screen-off play and diagnostics"}
        kind="plain"
        onPress={() => setDiag(true)}
      />

      {state.guest && state.game?.status === "ended" ? <LoanEnded name={state.guest.displayName} /> : null}

      {state.event ? (
        <View style={{ flexDirection: "row", gap: 12 }}>
          {state.guest ? null : (
            <>
              <Button title="Your games" kind="plain" style={{ flex: 1 }} onPress={() => void leaveThen(() => runtime.openHistory(originFor(state.serverUrl), state.event!.id))} />
              <Button title="Queue again" kind="plain" style={{ flex: 1 }} onPress={() => void leaveThen(() => runtime.openQueue(originFor(state.serverUrl), state.event!.id))} />
            </>
          )}
        </View>
      ) : null}

      <View style={{ flexDirection: "row", gap: 12, marginTop: "auto" }}>
        <Button title="Pocket mode" kind="plain" style={{ flex: 1 }} onPress={() => setPocket(true)} />
        <Button title="Leave" kind="danger" style={{ flex: 1 }} onPress={() => runtime.leave()} />
      </View>
    </ScrollView>
  );
}

/**
 * Before the game: connect a controller, scan your vest (which sets your
 * vest number and, if the referee uses the vest list, your team), choose a
 * team if allowed, then say you're ready.
 */
function LobbyChecklist({
  state,
  onConnect,
  onCountMisses,
  onCameraVest,
  onProfile,
}: {
  state: AppState;
  onConnect: () => void;
  onCountMisses: () => void;
  onCameraVest: () => void;
  onProfile: () => void;
}) {
  const { self, controller, rules, game } = state;
  if (!self) return null;
  const teamMode = true; // always two teams
  const choose = teamMode && rules?.teamAssignment === "choose";
  const hasTeam = !teamMode || (rules?.teams ?? []).includes(self.team);
  const vestDone = !!self.vestId && !state.scanningVest;
  const lobby = game?.status === "lobby";
  const ctrlDone = !!controller?.connected;

  return (
    <View style={[s.card, { gap: 16 }]}>
      <Step done={ctrlDone} title={ctrlDone ? `${controller!.name} connected` : "Connect your scanner"}>
        {ctrlDone ? (
          <>
            <Text style={s.muted}>
              {state.triggerVerified ? "Every trigger pull counts, including misses." : controller!.decodeOnly ? "Counts hits only for now." : "Ready to shoot."}
              {state.battery !== null ? ` Battery ${state.battery}%.` : ""}
            </Text>
            {state.canVerifyTrigger && !state.triggerVerified && lobby ? (
              <Button title="Count missed shots" kind="plain" onPress={onCountMisses} />
            ) : null}
          </>
        ) : (
          <Button title="Connect" onPress={onConnect} />
        )}
      </Step>

      <Step
        done={vestDone}
        title={
          vestDone
            ? `Vest ${self.vestId}${teamMode && hasTeam ? `, ${cap(self.team)} team` : ""}`
            : "Scan your vest"
        }
      >
        {vestDone ? (
          lobby ? (
            <Text style={[s.label, { textDecorationLine: "underline" }]} onPress={() => runtime.scanDifferentVest()} accessibilityRole="button">
              Scan a different vest
            </Text>
          ) : null
        ) : (
          <>
            <Text style={s.muted}>
              {ctrlDone ? "Scan the code on your vest with your scanner, or use the phone camera." : "Use the phone camera, or connect your scanner first."}
            </Text>
            <Button title="Use the phone camera" kind="plain" onPress={onCameraVest} />
          </>
        )}
        {state.vestMessage ? <Text style={s.error}>{state.vestMessage}</Text> : null}
      </Step>

      {choose ? (
        <Step done={hasTeam} title={hasTeam ? `${cap(self.team)} team` : "Choose your team"}>
          {lobby ? (
            <View style={{ flexDirection: "row", gap: 10 }}>
              {(rules?.teams ?? []).map((t) => (
                <Button key={t} title={cap(t)} kind={t === self.team ? "primary" : "plain"} style={{ flex: 1 }} onPress={() => runtime.chooseTeam(t)} />
              ))}
            </View>
          ) : null}
        </Step>
      ) : null}

      {state.event?.hasProgramme ? (
        <Step
          done={!!state.profile}
          title={
            state.profile
              ? state.profile.works.length
                ? `Your work: ${state.profile.works.length} paper${state.profile.works.length > 1 ? "s" : ""}${state.profile.institution ? `, ${state.profile.institution}` : ""}`
                : state.profile.champion
                  ? "Recommending a paper"
                  : "Playing without linked papers"
              : "Put your papers on the scoreboard"
          }
        >
          {state.profile?.works[0] ? (
            <Text style={s.muted} numberOfLines={2}>{state.profile.works[0].title}</Text>
          ) : state.profile?.champion ? (
            <Text style={s.muted} numberOfLines={2}>{state.profile.champion.title}</Text>
          ) : null}
          {!state.profile ? <Text style={s.muted}>Optional. Shown to everyone watching when you hit or are hit.</Text> : null}
          <Button title={state.profile ? "Edit your work" : "Link your papers"} kind="plain" onPress={onProfile} />
        </Step>
      ) : null}

      {lobby ? (
        <Step done={self.ready} title={self.ready ? "Ready" : "Ready when you're kitted up"}>
          <Button
            title={self.ready ? "I'm not ready" : "I'm ready"}
            kind={self.ready ? "plain" : "primary"}
            disabled={!self.ready && (!vestDone || !hasTeam || !ctrlDone)}
            onPress={() => runtime.setReady(!self.ready)}
          />
        </Step>
      ) : null}
    </View>
  );
}

function Step({ done, title, children }: { done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View
        accessibilityLabel={done ? "Done" : "To do"}
        style={{
          width: 24, height: 24, borderRadius: 12, marginTop: 1, borderWidth: 2,
          borderColor: done ? colours.ok : colours.muted, backgroundColor: done ? colours.ok : "transparent",
          alignItems: "center", justifyContent: "center",
        }}
      >
        {done ? <Text style={{ color: colours.bg, fontFamily: fonts.display, fontSize: 15, lineHeight: 17 }}>✓</Text> : null}
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <Text style={[s.h2, { fontSize: 20, color: done ? colours.muted : colours.text, textTransform: "none" }]}>{title}</Text>
        {children}
      </View>
    </View>
  );
}

/** Without screen-off support, the screen must stay on for the game to work. */
function StayAwake() {
  useKeepAwake();
  return null;
}

function Stat({ label, value, colour }: { label: string; value: string; colour?: string }) {
  const numeric = /^[\d/]+$/.test(value);
  return (
    <View style={[s.card, { flex: 1, gap: 2 }]}>
      <Text style={s.label}>{label}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[numeric ? s.big : s.h2, { color: colour ?? colours.text }]}>
        {value}
      </Text>
    </View>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Hold-to-fire trigger plus a code box, for testing without hardware. */
function SimulatorPanel() {
  const sim = runtime.simulator!;
  const [code, setCode] = useState("QLT:V:99:F");
  return (
    <View style={s.card}>
      <Text style={s.label}>Simulator</Text>
      <Field label="Code the next shot will decode" value={code} onChangeText={setCode} autoCapitalize="characters" />
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Pressable
          onPressIn={() => sim.pressTrigger()}
          onPressOut={() => sim.releaseTrigger()}
          style={({ pressed }) => [s.btn, { flex: 1, backgroundColor: pressed ? colours.danger : colours.line }]}
        >
          <Text style={[s.btnText, { color: colours.text }]}>Trigger (miss)</Text>
        </Pressable>
        <Pressable
          onPressIn={() => {
            sim.pressTrigger();
            setTimeout(() => sim.scan(code), 80);
          }}
          onPressOut={() => sim.releaseTrigger()}
          style={({ pressed }) => [s.btn, { flex: 1, backgroundColor: pressed ? colours.accent : colours.line }]}
        >
          <Text style={[s.btnText, { color: colours.text }]}>Trigger + scan</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Black, near-empty screen that keeps the app in the foreground while the
 * phone is in a pocket. OLED pixels that are black draw almost no power.
 * Double-tap to exit, so accidental touches do nothing.
 */
export function PocketMode({ state, onExit }: { state: AppState; onExit: () => void }) {
  useKeepAwake();
  const [lastTap, setLastTap] = useState(0);
  return (
    <Pressable
      style={{ flex: 1, backgroundColor: "#000", justifyContent: "flex-end", padding: 24 }}
      onPress={() => {
        const t = Date.now();
        if (t - lastTap < 400) onExit();
        setLastTap(t);
      }}
    >
      <Text style={{ color: "#222", textAlign: "center" }}>
        {state.link === "online" && state.controller?.connected ? "●" : "○"} double-tap to exit
      </Text>
    </Pressable>
  );
}

/** On a booth phone after the game: hand back, and the phone forgets the player (automatically after 90 s). */
function LoanEnded({ name }: { name: string }) {
  useEffect(() => {
    const t = setTimeout(() => void runtime.finishLoan(), 90_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <View style={[s.card, { gap: 10, borderWidth: 2, borderColor: colours.accent }]}>
      <Text style={s.h2}>Thanks, {name}</Text>
      <Text style={s.body}>Hand this phone back at the booth. Your game is in your history on your own phone.</Text>
      <Button title="Next player" onPress={() => void runtime.finishLoan()} />
    </View>
  );
}
