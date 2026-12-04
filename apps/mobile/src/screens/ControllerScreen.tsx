import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, ScrollView, Text, View } from "react-native";
import * as Crypto from "expo-crypto";
import QRCode from "react-native-qrcode-svg";
import { netumNt1228blProfile, ScannerPractice, type PracticeState } from "@qrlt/controller";
import { bleManager } from "../ble/BlePlxLink";
import { ensureBlePermissions } from "../ble/permissions";
import { findControllers } from "../ble/findControllers";
import { runtime } from "../runtime";
import { Button, colours, s } from "./ui";

type Phase = "idle" | "searching" | "checking" | "identify" | "practice" | "complete" | "failed";

/** The player sees a physical pairing/practice flow, never Bluetooth configuration. */
export function ControllerScreen({ onDone, preview, autoStart = false }: {
  onDone?: () => void;
  autoStart?: boolean;
  preview?: "target" | "miss" | "complete";
}) {
  const [phase, setPhase] = useState<Phase>(preview === "complete" ? "complete" : preview ? "practice" : autoStart ? "searching" : "idle");
  const [practiceState, setPracticeState] = useState<PracticeState | null>(preview ? {
    phase: preview === "target" ? "target" : preview === "miss" ? "miss" : "passed", message: "",
  } : null);
  const [challenge, setChallenge] = useState("QLT:P:preview");
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const alive = useRef(true);
  const abort = useRef<AbortController | null>(null);
  const task = useRef<Promise<void> | null>(null);
  const practice = useRef<ScannerPractice | null>(null);
  const endSetup = useRef<(() => void) | null>(null);
  const candidate = useRef<string | null>(null);
  const rejected = useRef(new Set<string>());

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    const kickoff = autoStart && !preview && phase !== "complete" ? setTimeout(() => {
      void (task.current ?? Promise.resolve()).finally(() => { if (!cancelled) find(); });
    }, 0) : undefined;
    return () => {
      cancelled = true;
      clearTimeout(kickoff);
      alive.current = false;
      abort.current?.abort();
      practice.current?.cancel();
      endSetup.current?.();
      if (!preview && !runtime.getState().controllerPaired) void runtime.releaseController(false);
    };
  }, []);

  async function connect() {
    const operation = new AbortController();
    abort.current = operation;
    const { signal } = operation;
    setError(null);
    setBlocked(false);
    setPhase("searching");
    try {
      await runtime.releaseController(false);
      const permission = await ensureBlePermissions();
      if (signal.aborted) return;
      if (permission !== "granted") {
        setBlocked(permission === "blocked");
        throw new Error("Allow Nearby devices so your phone can find its controller. On older Android phones, allow Location for Bluetooth discovery.");
      }
      if (await bleManager.state() !== "PoweredOn") throw new Error("Turn Bluetooth on, then try again.");
      const candidates = await findControllers(signal);
      for (const device of candidates) {
        if (signal.aborted) return;
        if (rejected.current.has(device.id)) continue;
        setPhase("checking");
        // Only the Netum model's GATT signature and hardware reply can pass.
        const compatible = await runtime.useBleScanner(device.id, netumNt1228blProfile);
        if (signal.aborted) return;
        if (!compatible) continue;
        candidate.current = device.id;
        const scanner = runtime.scanner!;
        endSetup.current?.();
        endSetup.current = runtime.beginSetup((event) => {
          practice.current?.handle(event);
          if (event.type === "status" && !event.connected && alive.current && !signal.aborted) {
            setError("Your controller disconnected. Find it again.");
            setPhase("failed");
          }
        });
        setPhase("identify");
        await scanner.identify(signal);
        if (signal.aborted) return;
        const code = `QLT:P:${Crypto.randomUUID()}`;
        setChallenge(code);
        setPhase("practice");
        practice.current = new ScannerPractice({
          challenge: code,
          onChange: (state) => {
            if (!alive.current || signal.aborted) return;
            setPracticeState(state);
            if (state.phase === "passed") {
              void runtime.confirmController().then(() => {
                if (alive.current && !signal.aborted) setPhase("complete");
              }).catch((e) => {
                if (alive.current && !signal.aborted) { setError(String(e)); setPhase("failed"); }
              });
            }
          },
        });
        practice.current.start();
        return;
      }
      throw new Error("No available compatible controller found. Hold yours close, wake it with its trigger, and try again. A helper can check its setup.");
    } catch (e) {
      if (alive.current && !signal.aborted) {
        setError(e instanceof Error ? e.message : String(e));
        setPhase("failed");
        await runtime.releaseController(false);
      }
    }
  }

  function find() {
    if (task.current || preview) return;
    const running = connect();
    task.current = running;
    void running.finally(() => { if (task.current === running) task.current = null; });
  }

  async function cancel(another = false) {
    if (cancelling) return;
    setCancelling(true);
    if (another && candidate.current) rejected.current.add(candidate.current);
    abort.current?.abort();
    practice.current?.cancel();
    endSetup.current?.();
    endSetup.current = null;
    await runtime.releaseController(false);
    await task.current;
    candidate.current = null;
    if (!alive.current) return;
    setCancelling(false);
    setPracticeState(null);
    setPhase("idle");
    if (another) find();
  }

  const practicing = phase === "practice";
  const target = practicing && practiceState?.phase === "target";
  const miss = practicing && practiceState?.phase === "miss";
  const failedPractice = practicing && practiceState?.phase === "failed";
  const busy = phase === "searching" || phase === "checking" || phase === "identify" || (practicing && !target && !miss && !failedPractice);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colours.bg }} contentContainerStyle={[s.screen, { flex: undefined, flexGrow: 1 }]}>
      <Text style={s.h1}>{phase === "complete" ? "You're ready" : target ? "Try your controller" : miss ? "Try a practice miss" : "Connect your controller"}</Text>
      {phase === "idle" || phase === "failed" ? <>
        <Text style={s.body}>Hold a controller close to your phone. We'll find one and make it beep and flash so you can pick it up.</Text>
        <Button title="Find controller" onPress={find} disabled={cancelling} />
      </> : null}
      {busy ? <View style={[s.card, { gap: 16 }]}>
        <ActivityIndicator size="large" color={colours.accent} />
        <Text style={s.body} accessibilityLiveRegion="polite">{phase === "searching" ? "Looking for an available controller…" : phase === "checking" ? "Checking a nearby controller…" : phase === "identify" ? "Pick up the controller that beeps and flashes. Keep its trigger released for a moment." : practiceState?.message || "Checking your controller…"}</Text>
      </View> : null}
      {target ? <>
        <Text style={s.body}>With the controller in your hand, scan this target. That connects your controller to this phone.</Text>
        <View style={{ backgroundColor: "#fff", padding: 24, borderRadius: 16, alignItems: "center" }}>
          <QRCode value={challenge} size={220} quietZone={12} ecl="M" />
        </View>
        <Text style={s.muted} accessibilityLiveRegion="polite">{practiceState?.message}</Text>
      </> : null}
      {miss ? <>
        <Text style={s.body}>Aim at the empty target below and squeeze the trigger once. A miss counts as a shot too.</Text>
        <View style={[s.card, { alignItems: "center", justifyContent: "center", minHeight: 220 }]} accessibilityLabel="Empty practice target; squeeze the controller trigger once">
          <View style={{ width: 120, height: 120, borderRadius: 60, borderWidth: 3, borderColor: colours.muted }} />
        </View>
      </> : null}
      {failedPractice ? <>
        <Text style={s.body} accessibilityRole="alert">{practiceState?.message}</Text>
        <Button title="Try the practice again" onPress={() => { practice.current?.start(); }} />
        <Text style={s.muted}>A helper can use Event team setup to prepare this controller.</Text>
      </> : null}
      {phase === "complete" ? <>
        <Text style={s.body}>That's your controller. You've practised a hit and a miss. Keep it with you for the game.</Text>
        <Button title="Continue" onPress={() => onDone?.()} />
      </> : null}
      {error ? <Text style={s.error} accessibilityRole="alert">{error}</Text> : null}
      {blocked ? <Button title="Open settings" kind="plain" onPress={() => void Linking.openSettings()} /> : null}
      {phase !== "idle" && phase !== "complete" ? <Button title="Find a different controller" kind="plain" disabled={cancelling} onPress={() => void cancel(true)} /> : null}
      <Button title={phase === "complete" ? "Release this controller" : "Back"} kind="plain" disabled={cancelling} onPress={() => void cancel().then(() => onDone?.())} />
    </ScrollView>
  );
}
