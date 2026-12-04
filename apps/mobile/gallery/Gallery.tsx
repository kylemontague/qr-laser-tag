import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import { AppFrame } from "../src/screens/AppFrame";
import type { EventTheme, GameSnapshot, PlayerState } from "@qrlt/protocol";
import type { AppState } from "../src/runtime";
import { runtime } from "../src/runtime";
import { JoinScreen } from "../src/screens/JoinScreen";
import { ControllerScreen } from "../src/screens/ControllerScreen";
import { InspectorScreen } from "../src/screens/InspectorScreen";
import { GameScreen, PocketMode } from "../src/screens/GameScreen";
import { TriggerSetupScreen } from "../src/screens/TriggerSetupScreen";
import { DiagnosticsScreen } from "../src/screens/DiagnosticsScreen";
import { ProfileScreen } from "../src/screens/ProfileScreen";
import { QueueScreen } from "../src/screens/QueueScreen";
import { HistoryScreen } from "../src/screens/HistoryScreen";
import { LoanerScreen } from "../src/screens/LoanerScreen";
import { applyTheme, colours, s } from "../src/screens/ui";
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
  controllerPaired: true,
  link: "online", serverUrl: "wss://lasertag.example.org/ws", sessionCode: "3D1F57", displayName: "Sam",
  rules: { teamAssignment: "vest", teams: ["red", "blue"], mode: "team_deathmatch" }, scanningVest: false, vestMessage: null, restored: true,
  controller: { name: "Netum NT-1228BL", connected: true, decodeOnly: true }, self: self(), game: game(), banner: null, bannerTone: "info",
  lastError: null, backgroundMode: "android-service", backgroundEnabled: true, backgroundActive: true,
  triggerVerified: false, canVerifyTrigger: true, battery: 55,
  event: null, profile: null,
  view: "home" as const, queue: null, loaner: false, guest: null, lastEvent: null, history: null, notice: null,
};
const conf = { id: "EV1A2B", name: "CHI 2027 interactive demo", hasProgramme: true };

/**
 * The CHI 2027 look exactly as the server sends it (appTheme in
 * packages/server/src/proceedings/themes.ts). Add @chi2027 to a preview's
 * address to see it themed, or @chi2027-light for the light version.
 */
const CHI2027_THEME: EventTheme = {"mode":"auto","font":"rubik","motif":true,"light":{"paper":"#ffffff","surface":"#fff4d9","ink":"#1b2a4a","accent":"#f4b32b","red":"#c8323a","blue":"#245f94","inkSoft":"#5f6a80","rule":"#d6d9de","accentInk":"#1b2a4a","redInk":"#ffffff","blueInk":"#ffffff","ok":"#1f7f4c","okInk":"#ffffff","focus":"#1b2a4a"},"dark":{"paper":"#1b2a4a","surface":"#294270","ink":"#ffffff","accent":"#f4b32b","red":"#f79495","blue":"#6fb0ec","inkSoft":"#afb4c0","rule":"#49556e","accentInk":"#1b2a4a","redInk":"#1b2a4a","blueInk":"#1b2a4a","ok":"#4cc283","okInk":"#0d1a12","focus":"#f4b32b"}};
const linked = {
  displayName: "Sam Example", personId: 1, institution: "Example University", topic: "slow technology", suggestedTopic: "Designing for Slowness",
  works: [{ title: "Designing for Slow Play: Tangible Timers in Shared Spaces", type: "Paper", award: null, link: "https://doi.org/10.1145/0000000", talk: { when: "tomorrow at 10:30", room: "Room 301", status: "upcoming" as const } }],
  verified: false, custom: { calling: { text: "Slow down. You're out.", status: "pending" as const }, last: null },
  archive: [{ programmeId: "A1", personId: 11, source: "CHI 2025", name: "Sam Example", institution: "Example University" }],
  firstTime: false, champion: null,
};
const T = Date.now();
const boothView = {
  open: true, now: T, capacity: 6, config: {}, current: { n: 4, code: "8C8165" },
  next: { n: 5, code: null, status: "open", plannedStart: T + 9 * 60_000, checkInClosesAt: T + 7 * 60_000, called: [], checkedIn: [], spaces: 2 },
  waiting: 9, nextFreeStart: T + 17 * 60_000,
};
const queueState = (entry: object | null) => ({
  origin: "https://lasqr.sigchi.app", eventId: "EV1A2B", eventName: "CHI 2027 interactive demo",
  entry, booth: boothView, offset: 0, connected: true, error: null,
}) as never;
const slot = (status: string, extra = {}) => ({ n: 6, status, plannedStart: T + 14 * 60_000, callAt: T + 8 * 60_000, checkInClosesAt: T + 12 * 60_000, code: null, gamesAhead: 2, ...extra });
const history = {
  origin: "https://lasqr.sigchi.app", eventId: "EV1A2B", eventName: "CHI 2027 interactive demo", you: "Sam Example", cached: false, loading: false,
  games: [
    { code: "918F4B", endedAt: T - 40 * 60_000, team: "red", score: 70, result: "won", teamScores: { red: 120, blue: 60 }, players: 6 },
    { code: "E809A1", endedAt: T - 3 * 3600_000, team: "blue", score: 20, result: "lost", teamScores: { red: 90, blue: 40 }, players: 6 },
  ],
  people: [
    { profileId: "a", name: "Priya Placeholder", institution: "Lakeside University", topic: "Research Practices", teammate: 0, opponent: 2, champion: null,
      works: [{ title: "Reviewer Two Is Watching: A Field Study of Peer Review Anxiety", venue: "DEMO 2027", award: null, link: "https://doi.org/10.1145/0000000.1001" }] },
    { profileId: "b", name: "Robin", institution: null, topic: null, teammate: 1, opponent: 0, works: [],
      champion: { title: "Designing for Slow Play: Tangible Timers in Shared Spaces", link: "https://doi.org/10.1145/0000000.1000" } },
  ],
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
  "queue-signup": {
    title: "Booth queue: sign up",
    render: () => <QueueScreen state={{ ...base, view: "queue", queue: queueState(null) }} />,
  },
  "queue-waiting": {
    title: "Booth queue: booked, waiting",
    render: () => <QueueScreen state={{ ...base, view: "queue", queue: queueState({ name: "Sam", status: "waiting", singleRider: true, profileToken: "x", game: slot("open") }) }} />,
  },
  "queue-called": {
    title: "Booth queue: it's your turn",
    render: () => <QueueScreen state={{ ...base, view: "queue", queue: queueState({ name: "Sam", status: "called", singleRider: false, profileToken: "x", game: slot("calling", { code: "5A1B2C", plannedStart: T + 5 * 60_000, checkInClosesAt: T + 3 * 60_000, gamesAhead: 1 }) }) }} />,
  },
  "history": {
    title: "Your games",
    render: () => <HistoryScreen state={{ ...base, view: "history", history }} />,
  },
  "loaner-next": {
    title: "Booth phone: waiting for a player card",
    render: () => <LoanerScreen state={{ ...base, loaner: true }} />,
  },
  "loaner-ready": {
    title: "Booth phone: player card scanned",
    render: () => <LoanerScreen state={{ ...base, loaner: true, guest: { eventId: "EV1A2B", profileToken: "x", displayName: "Priya Placeholder" } }} />,
  },
  "lobby-choose": {
    title: "Lobby: players choose teams",
    render: () => <GameScreen state={{ ...base, rules: { ...base.rules!, teamAssignment: "choose" }, triggerVerified: true, self: self({ team: "none" }) }} onChangeController={noop} />,
  },
  controller: { title: "Connect controller", render: () => <ControllerScreen /> },
  "controller-target": { title: "Controller: phone pairing target", render: () => <ControllerScreen preview="target" /> },
  "controller-miss": { title: "Controller: practice miss", render: () => <ControllerScreen preview="miss" /> },
  "controller-ready": { title: "Controller: ready to play", render: () => <ControllerScreen preview="complete" /> },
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
  const [key, look] = id.split("@");
  const themed = look === "chi2027" || look === "chi2027-light";
  const screen = SCREENS[key ?? ""];
  const fontsReady = useAppFonts();
  // A themed preview is in the CHI 2027 event: its game, queue and history carry the look
  base.event = themed ? { ...conf, theme: CHI2027_THEME } : null;
  applyTheme(themed ? CHI2027_THEME : null, look === "chi2027-light" ? "light" : "dark");
  if (!fontsReady) return null;
  return (
    <AppFrame>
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
    </AppFrame>
  );
}

export const GALLERY_SCREENS = Object.fromEntries(Object.entries(SCREENS).map(([k, v]) => [k, v.title]));
