import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import type { Cue, LocalCue } from "@qrlt/gateway";

/**
 * Audio and haptics. Players are created once and rewound on each play so
 * latency stays low. Sounds mix with other audio rather than interrupting it.
 */
const SOUNDS = {
  fire: require("../assets/sounds/fire.wav"),
  hit: require("../assets/sounds/hit.wav"),
  elimination: require("../assets/sounds/elimination.wav"),
  empty: require("../assets/sounds/empty.wav"),
  rejected: require("../assets/sounds/empty.wav"),
  damage: require("../assets/sounds/damage.wav"),
  eliminated: require("../assets/sounds/eliminated.wav"),
  respawn: require("../assets/sounds/respawn.wav"),
  game_start: require("../assets/sounds/respawn.wav"),
  game_end: require("../assets/sounds/eliminated.wav"),
  pickup: require("../assets/sounds/respawn.wav"),
} as const;

type SoundName = keyof typeof SOUNDS;
const players = new Map<SoundName, AudioPlayer>();

export async function initFeedback() {
  await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: "mixWithOthers" });
  for (const [name, src] of Object.entries(SOUNDS) as [SoundName, number][]) {
    players.set(name, createAudioPlayer(src));
  }
}

function play(name: SoundName) {
  const p = players.get(name);
  if (!p) return;
  p.seekTo(0);
  p.play();
}

export function playLocal(c: LocalCue) {
  if (c === "fire") {
    play("fire");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }
}

export function playCue(c: Cue) {
  switch (c) {
    case "hit":
      play("hit");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      break;
    case "elimination":
      play("elimination");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      break;
    case "damage":
      play("damage");
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      break;
    case "eliminated":
      play("eliminated");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      break;
    case "empty":
    case "rejected":
      play("empty");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      break;
    case "miss":
    case "reloaded":
      break;
    default:
      play(c);
  }
}
