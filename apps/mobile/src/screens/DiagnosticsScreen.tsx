import React, { useEffect, useState } from "react";
import { ScrollView, Share, Switch, Text, View } from "react-native";
import { diagnostics } from "../diagnostics";
import { runtime, AppState } from "../runtime";
import { Button, colours, s } from "./ui";

/**
 * Phase 3 test bench. Typical run: start a game, lock the phone for a few
 * minutes while another player shoots you and you shoot the dummy bot, then
 * come back and share the report.
 */
export function DiagnosticsScreen({ state, onClose }: { state: AppState; onClose: () => void }) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const sum = diagnostics.summary(runtime.linkStats);
  const modeText =
    state.backgroundMode === "android-service"
      ? "Keep running with the screen off (foreground service)"
      : state.backgroundMode === "ios-soundscape"
        ? "Experimental: keep running with a game soundscape"
        : "Not available in this build";

  return (
    <ScrollView style={{ backgroundColor: colours.bg }} contentContainerStyle={s.screen}>
      <Text style={s.h1}>Screen-off play</Text>
      <View style={[s.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.body}>{modeText}</Text>
          <Text style={s.muted}>{state.backgroundActive ? "Active" : "Inactive"}</Text>
        </View>
        <Switch
          value={state.backgroundEnabled}
          disabled={state.backgroundMode === "off"}
          onValueChange={(v) => void runtime.setBackground(v)}
        />
      </View>

      <View style={s.card}>
        <Text style={s.h2}>Measurements</Text>
        <Row k="Time in background" v={`${sum.backgroundSeconds} s`} />
        <Row k="Server messages in background" v={`${sum.serverInBackground} of ${sum.serverTotal}`} />
        <Row k="Scanner events in background" v={`${sum.controllerInBackground} of ${sum.controllerTotal}`} />
        <Row k="Heartbeat round trip (median / 95%)" v={`${sum.rttMedianMs ?? "–"} / ${sum.rttP95Ms ?? "–"} ms`} />
        <Row k="Silences over 10 s" v={`${sum.gaps}, longest ${Math.round(sum.longestGapMs / 1000)} s`} />
        <Row k="Reconnects" v={`${sum.reconnects}`} />
      </View>

      <Button title="Share report" onPress={() => Share.share({ message: diagnostics.export(runtime.linkStats) })} />
      <Button title="Done" kind="plain" onPress={onClose} />
    </ScrollView>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
      <Text style={[s.muted, { flex: 1 }]}>{k}</Text>
      <Text style={[s.body, { fontVariant: ["tabular-nums"] }]}>{v}</Text>
    </View>
  );
}
