import { PermissionsAndroid, Platform } from "react-native";
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from "expo-audio";
import { KeepAliveNative } from "../modules/qrlt-keepalive";

/**
 * Keeps the game working with the screen off.
 *
 * Android: a foreground service (type connectedDevice) with a wake lock.
 *   Reliable, and expected by the platform for this use. Started while the
 *   app is in the foreground, as Android 12+ requires.
 *
 * iOS (experimental): BLE events already wake the app via bluetooth-central,
 *   but the WebSocket stops delivering while suspended. Playing a continuous
 *   game soundscape with background audio keeps the app running so damage
 *   messages and feedback still arrive. This depends on the audio genuinely
 *   being part of the game, and may be questioned in App Store review; it is
 *   fine for TestFlight or ad hoc builds. Measure it with the diagnostics screen.
 */

let ambient: AudioPlayer | null = null;

export type BackgroundMode = "off" | "android-service" | "ios-soundscape";

export function availableMode(): BackgroundMode {
  if (Platform.OS === "android") return KeepAliveNative ? "android-service" : "off";
  if (Platform.OS === "ios") return "ios-soundscape";
  return "off";
}

export async function startBackground(mode: BackgroundMode, label: string): Promise<boolean> {
  // Feedback sounds must keep playing when the screen locks, whichever mode.
  await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: "mixWithOthers", shouldPlayInBackground: true });

  if (mode === "android-service" && KeepAliveNative) {
    if (Platform.OS === "android" && Platform.Version >= 33) {
      // Without this the service still runs, but its notification is hidden.
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).catch(() => undefined);
    }
    return KeepAliveNative.start("QR Laser Tag", label);
  }
  if (mode === "ios-soundscape") {
    ambient ??= createAudioPlayer(require("../assets/sounds/ambient.wav"));
    ambient.loop = true;
    ambient.volume = 0.25;
    ambient.play();
    return true;
  }
  return false;
}

export async function stopBackground() {
  KeepAliveNative?.stop();
  if (ambient) {
    ambient.pause();
  }
  await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: "mixWithOthers", shouldPlayInBackground: false });
}
