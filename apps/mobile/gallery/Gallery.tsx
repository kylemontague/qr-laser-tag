import React, { useEffect, useState } from "react";
import { Pressable, SafeAreaView, ScrollView, Text } from "react-native";
import type { GameSnapshot, PlayerState } from "@qrlt/protocol";
import type { AppState } from "../src/runtime";
import { runtime } from "../src/runtime";
import { JoinScreen } from "../src/screens/JoinScreen";
import { ControllerScreen } from "../src/screens/ControllerScreen";
import { InspectorScreen } from "../src/screens/InspectorScreen";
import { GameScreen, PocketMode } from "../src/screens/GameScreen";
import { TriggerSetupScreen } from "../src/screens/TriggerSetupScreen";
import { DiagnosticsScreen } from "../src/screens/DiagnosticsScreen";
import { ProfileScreen } from "../src/screens/ProfileScreen";
import { colours, s } from "../src/screens/ui";
import { useAppFonts } from "../src/fonts";

/**
 * Design preview: every app screen with sample data, one per URL hash
 * (e.g. #game-running). Run with `npm run gallery -w @qrlt/mobile`.
 * Bluetooth is stubbed and nothing connects to a server.
 */

const now = Date.now();
const self = (p: Partial<PlayerState> = {}): PlayerState => ({
  playerId: "p2", displayName: "Sam", team: "red", vestId: "05", health: 100, maxHealth: 100, ammo: 12, maxAmmo: 12,
  score: 0, hits: 0, eliminations: 0, deaths: 0, shotsFired: 0, alive: true, respawnAt: null, reloadingUntil: null,
  ready: false, connected: true, controllerReady: true, controller: { source: "scanner", decodeOnly: true }, ...p,
});
const game = (g: Partial<GameSnapshot> = {}): GameSnapshot => ({
  sessionCode: "3D1F57", status: "lobby", mode: "team_deathmatch", startedAt: null, endsAt: null, serverTime: now,
  teams: { red: 0, blue: 0 }, scoreboard: [], ...g,
});
const base: AppState = {
  link: "online", serverUrl: "wss://lasertag.example.org/ws", sessionCode: "3D1F57", displayName: "Sam",
  rules: { teamAssignment: "vest", teams: ["red", "blue"], mode: "team_deathmatch" }, scanningVest: false, vestMessage: null, restored: true,
  controller: { name: "Netum NT-1228BL", connected: true, decodeOnly: true }, self: self(), game: game(), banner: null, bannerTone: "info",
  lastError: null, backgroundMode: "android-service", backgroundEnabled: true, backgroundActive: true,
  triggerVerified: false, canVerifyTrigger: true, battery: 55,
  event: null, profile: null,
};
const conf = { id: "EV1A2B", name: "CHI 2027", hasProgramme: true };
const linked = {
  displayName: "Sam Example", personId: 1, institution: "Example University", topic: "slow technology", suggestedTopic: "Designing for Slowness",
  works: [{ title: "Designing for Slow Play: Tangible Timers in Shared Spaces", type: "Paper", award: null, link: "https://doi.org/10.1145/0000000", talk: { when: "tomorrow at 10:30", room: "Room 301", status: "upcoming" as const } }],
  verified: false, custom: { calling: { text: "Slow down. You're out.", status: "pending" as const }, last: null },
  archive: [{ programmeId: "A1", personId: 11, source: "CHI 2025", name: "Sam Example", institution: "Example University" }],
  firstTime: false, champion: null,
};
const running = game({ status: "running", startedAt: now - 120_000, endsAt: now + 452_000, teams: { red: 120, blue: 170 } });
const noop = () => {};

const SCREENS: Record<string, { title: string; render: () => React.ReactNode }> = {
  "join-name": { title: "First time: your name", render: () => <WithName name=""><JoinScreen /></WithName> },
  join: { title: "Join a game", render: () => <WithName name="Sam"><JoinScreen /></WithName> },
  "join-scan": { title: "Scanning the join code", render: () => <WithName name="Sam"><JoinScreen startScanning /></WithName> },
  "join-error": { title: "Join: game not found", render: () => <WithName name="Sam"><JoinScreen error="Game not found. Check the code with the referee." /></WithName> },
  "lobby-start": {
    title: "Lobby: just joined",
    render: () => <GameScreen state={{ ...base, controller: null, battery: null, canVerifyTrigger: false, self: self({ vestId: null, team: "none", controllerReady: false, controller: null }) }} onChangeController={noop} />,
  },
  "lobby-vest": {
    title: "Lobby: scan your vest",
    render: () => <GameScreen state={{ ...base, self: self({ vestId: null, team: "none" }) }} onChangeController={noop} />,
  },
  "lobby-vest-error": {
    title: "Lobby: vest not on the list",
    render: () => <GameScreen state={{ ...base, scanningVest: true, vestMessage: "Vest 14 isn't on this game's team list. Ask the referee.", self: self({ vestId: null, team: "none" }) }} onChangeController={noop} />,
  },
  "lobby-event": {
    title: "Lobby at a conference: link your papers",
    render: () => <GameScreen state={{ ...base, event: conf, self: self({ team: "red" }) }} onChangeController={noop} />,
  },
  "lobby-event-linked": {
    title: "Lobby: papers linked",
    render: () => <GameScreen state={{ ...base, event: conf, profile: linked, self: self({ displayName: "Sam Example" }) }} onChangeController={noop} />,
  },
  "profile-search": {
    title: "Find yourself in the programme",
    render: () => <ProfileScreen state={{ ...base, event: conf, profile: linked }} onClose={noop} />,
  },
  "lobby-choose": {
    title: "Lobby: players choose teams",
    render: () => <GameScreen state={{ ...base, rules: { ...base.rules!, teamAssignment: "choose" }, triggerVerified: true, self: self({ team: "none" }) }} onChangeController={noop} />,
  },
  controller: { title: "Connect controller", render: () => <ControllerScreen /> },
  inspector: { title: "BLE inspector", render: () => <InspectorScreen deviceId="AA:01" name="NT-1228BL" onClose={noop} /> },
  "game-lobby": { title: "Lobby: vest scanned, hits only", render: () => <GameScreen state={base} onChangeController={noop} /> },
  "game-lobby-ready": {
    title: "Lobby: all set and ready",
    render: () => (
      <GameScreen
        state={{ ...base, triggerVerified: true, controller: { ...base.controller!, decodeOnly: false }, self: self({ ready: true, controller: { source: "scanner", decodeOnly: false } }) }}
        onChangeController={noop}
      />
    ),
  },
  "game-running": {
    title: "In play, just scored a hit",
    render: () => (
      <GameScreen
        state={{ ...base, triggerVerified: true, controller: { ...base.controller!, decodeOnly: false }, game: running, banner: "Hit", bannerTone: "good", self: self({ ready: true, health: 66, ammo: 7, score: 70, hits: 5, eliminations: 1 }) }}
        onChangeController={noop}
      />
    ),
  },
  "game-damage": {
    title: "In play, taking damage",
    render: () => (
      <GameScreen state={{ ...base, game: running, banner: "Hit by Alex, back", bannerTone: "bad", self: self({ ready: true, health: 32, ammo: 0, score: 40 }) }} onChangeController={noop} />
    ),
  },
  "game-eliminated": {
    title: "Eliminated, waiting to respawn",
    render: () => (
      <GameScreen state={{ ...base, game: running, banner: "Eliminated by Alex", bannerTone: "bad", self: self({ ready: true, alive: false, health: 0, respawnAt: now + 7_000, score: 40, deaths: 1 }) }} onChangeController={noop} />
    ),
  },
  "game-offline": {
    title: "Connection lost",
    render: () => <GameScreen state={{ ...base, link: "reconnecting", game: running, banner: "Offline: shot not sent", bannerTone: "bad", self: self({ ready: true, health: 75, ammo: 9 }) }} onChangeController={noop} />,
  },
  "game-simulator": {
    title: "Testing with the on-screen simulator",
    render: () => <SimulatorGame />,
  },
  "trigger-intro": { title: "Count missed shots: start", render: () => <TriggerSetupScreen onClose={noop} preview={{ step: "intro" }} /> },
  "trigger-enable": { title: "Count missed shots: scan setup code", render: () => <TriggerSetupScreen onClose={noop} preview={{ step: "enable" }} /> },
  "trigger-verify": {
    title: "Count missed shots: checking pulls",
    render: () => <TriggerSetupScreen onClose={noop} preview={{ step: "verify", verify: { phase: "pulls", pullsSeen: 3, pullsNeeded: 5, message: "3 of 5 pulls" } }} />,
  },
  "trigger-failed": {
    title: "Count missed shots: check failed",
    render: () => (
      <TriggerSetupScreen onClose={noop} preview={{ step: "verify", verify: { phase: "failed", pullsSeen: 2, pullsNeeded: 5, message: "Only 2 of 5 pulls were reported. Was the setup code scanned?" } }} />
    ),
  },
  "trigger-done": { title: "Count missed shots: done", render: () => <TriggerSetupScreen onClose={noop} preview={{ step: "done" }} /> },
  diagnostics: { title: "Screen-off play and diagnostics", render: () => <DiagnosticsScreen state={base} onClose={noop} /> },
  pocket: { title: "Pocket mode", render: () => <PocketMode state={base} onExit={noop} /> },
};

/** The join screen reads the remembered name from the runtime. */
function WithName({ name, children }: { name: string; children: React.ReactNode }) {
  (runtime as unknown as { state: AppState }).state = { ...runtime.getState(), displayName: name, restored: true };
  return <>{children}</>;
}

function SimulatorGame() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void runtime.useSimulator().then(() => setReady(true));
  }, []);
  if (!ready) return null;
  return (
    <GameScreen
      state={{ ...base, controller: { name: "Simulator", connected: true, decodeOnly: false }, canVerifyTrigger: false, battery: null, backgroundActive: false, game: running, self: self({ ready: true, ammo: 10, score: 10 }) }}
      onChangeController={noop}
    />
  );
}

export default function Gallery() {
  const [id, setId] = useState(() => (typeof location !== "undefined" ? location.hash.slice(1) : ""));
  useEffect(() => {
    const on = () => setId(location.hash.slice(1));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const screen = SCREENS[id];
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colours.bg }}>
      {screen ? (
        // key: each preview gets a fresh screen, not one reused from the last hash
        <React.Fragment key={id}>{screen.render()}</React.Fragment>
      ) : (
        <ScrollView contentContainerStyle={s.screen}>
          <Text style={s.h1}>App screens</Text>
          {Object.entries(SCREENS).map(([key, v]) => (
            <Pressable key={key} onPress={() => (location.hash = key)} style={s.card}>
              <Text style={s.body}>{v.title}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

export const GALLERY_SCREENS = Object.fromEntries(Object.entries(SCREENS).map(([k, v]) => [k, v.title]));
