import React, { useEffect, useRef, useState } from "react";
import { Image, ScrollView, Text, View } from "react-native";
import { ReadingStartVerifier, VerifyState } from "@qrlt/controller";
import { runtime } from "../runtime";
import { Button, colours, s } from "./ui";

/**
 * Lets a NETUM scanner count misses, following Arcade Controller Kit's
 * manual-attempts setup:
 *   1. switch the scanner to held-trigger mode (sent over Bluetooth),
 *   2. the player scans the reading-start enable code (a setup barcode),
 *   3. verify: a quiet period, then five pulls at a blank wall must give
 *      exactly five reading starts and no decodes.
 * The scanner keeps these settings, but the check is repeated each time it
 * connects, since nothing can be read back from the scanner to confirm them.
 */

export type Step = "intro" | "enable" | "verify" | "done";

export function TriggerSetupScreen({
  onClose,
  preview,
}: {
  onClose: () => void;
  /** Design preview only: open at a given step. */
  preview?: { step: Step; verify?: VerifyState };
}) {
  const [step, setStep] = useState<Step>(preview?.step ?? "intro");
  const [verify, setVerify] = useState<VerifyState | null>(preview?.verify ?? null);
  const [error, setError] = useState<string | null>(null);
  const verifier = useRef<ReadingStartVerifier | null>(null);

  // Setup scans and pulls must never reach the game as shots.
  useEffect(() => {
    const end = runtime.beginSetup((e) => verifier.current?.handle(e));
    return () => {
      verifier.current?.cancel();
      end();
    };
  }, []);

  async function enterHeldMode() {
    setError(null);
    try {
      const ok = await runtime.scanner?.enterManualMode();
      if (!ok) return setError("This scanner can't be switched over Bluetooth. Scan its manual-trigger setup code instead.");
      setStep("enable");
    } catch (e) {
      setError(`Couldn't send the setting: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function startCheck() {
    setStep("verify");
    verifier.current = new ReadingStartVerifier({
      onChange: (st) => {
        setVerify(st);
        if (st.phase === "passed") {
          runtime.scanner?.setReadingStartIsTrigger(true);
          setStep("done");
        }
      },
    });
    verifier.current.start();
  }

  return (
    <ScrollView style={{ backgroundColor: colours.bg }} contentContainerStyle={s.screen}>
      <Text style={s.h1}>Count missed shots</Text>

      {step === "intro" ? (
        <>
          <Text style={s.body}>
            Your scanner can report each trigger pull, even when it reads nothing. That lets the game count misses and
            spend ammunition properly. It takes about a minute.
          </Text>
          <Text style={s.muted}>
            The scanner keeps these settings after it's switched off. Other apps that expect plain scans are not
            affected.
          </Text>
          <Button title="Switch scanner to manual trigger" onPress={enterHeldMode} />
        </>
      ) : null}

      {step === "enable" ? (
        <>
          <Text style={s.body}>Scan this code with your scanner. It turns on trigger reporting.</Text>
          <View style={{ backgroundColor: "#fff", padding: 16, borderRadius: 12, alignItems: "center" }}>
            <Image
              source={require("../../assets/setup/enable.png")}
              style={{ width: "100%", aspectRatio: 715 / 250 }}
              resizeMode="contain"
              accessibilityLabel="Setup code that enables trigger reporting"
            />
          </View>
          <Text style={s.muted}>Turn your screen brightness up if it won't read.</Text>
          <Button title="I've scanned it" onPress={startCheck} />
        </>
      ) : null}

      {step === "verify" && verify ? (
        <View style={[s.card, { borderColor: verify.phase === "failed" ? colours.danger : colours.line }]}>
          <Text style={s.h2}>{verify.phase === "failed" ? "Check didn't pass" : "Checking your trigger"}</Text>
          <Text style={s.body}>{verify.message}</Text>
          {verify.phase === "pulls" || verify.phase === "settling" ? (
            <Text style={[s.h1, { fontVariant: ["tabular-nums"] }]}>
              {verify.pullsSeen} / {verify.pullsNeeded}
            </Text>
          ) : null}
          {verify.phase === "failed" ? (
            <View style={{ gap: 8 }}>
              <Button title="Try again" onPress={startCheck} />
              <Button title="Show the setup code again" kind="plain" onPress={() => setStep("enable")} />
            </View>
          ) : null}
        </View>
      ) : null}

      {step === "done" ? (
        <View style={s.card}>
          <Text style={s.h2}>Missed shots will count</Text>
          <Text style={s.body}>
            Each trigger pull is now a shot. Your scanner doesn't report letting go of the trigger, so a miss is
            confirmed when the shot window ends.
          </Text>
        </View>
      ) : null}

      {error ? <Text style={s.error}>{error}</Text> : null}
      <Button title={step === "done" ? "Back to the game" : "Not now, count hits only"} kind="plain" onPress={onClose} />
    </ScrollView>
  );
}
