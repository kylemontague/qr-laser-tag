import React, { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { parseJoinUrl } from "@qrlt/protocol";
import { runtime } from "../runtime";
import { QrScanScreen } from "./QrScanScreen";
import { Button, Field, colours, s } from "./ui";

/**
 * Joining: ask for a name once (remembered), then scan the join code on the
 * scoreboard. Typing the server and game code is the fallback.
 */
export function JoinScreen({ error, startScanning = false }: { error?: string | null; startScanning?: boolean }) {
  const st = runtime.getState();
  const [editingName, setEditingName] = useState(!st.displayName);
  const [name, setName] = useState(st.displayName);
  const [scanning, setScanning] = useState(startScanning);
  const [manual, setManual] = useState(false);
  const [url, setUrl] = useState(st.serverUrl);
  const [code, setCode] = useState(st.sessionCode);

  if (editingName) {
    return (
      <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Text style={s.h1}>What should we call you?</Text>
        <Text style={s.muted}>Shown on the scoreboard. You can change it later.</Text>
        <Field label="Your name" value={name} onChangeText={setName} maxLength={32} autoFocus autoComplete="name" />
        <Button
          title="Save"
          disabled={!name.trim()}
          onPress={async () => {
            await runtime.setName(name);
            setEditingName(false);
          }}
        />
        {st.displayName ? <Button title="Cancel" kind="plain" onPress={() => setEditingName(false)} /> : null}
      </KeyboardAvoidingView>
    );
  }

  if (scanning) {
    return (
      <QrScanScreen
        title="Scan the join code"
        hint="It's on the scoreboard before the game starts."
        onCancel={() => setScanning(false)}
        onCode={(text) => {
          const target = parseJoinUrl(text);
          if (!target) return "That isn't a join code. Scan the code on the scoreboard.";
          setScanning(false);
          void runtime.join(target.serverUrl, target.code);
          return true;
        }}
      />
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colours.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={[s.screen, { flexGrow: 1 }]}>
        <Text style={s.h1}>QR Laser Tag</Text>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <Text style={s.body}>Playing as {st.displayName}</Text>
          <Text style={[s.label, { textDecorationLine: "underline" }]} onPress={() => setEditingName(true)} accessibilityRole="button">
            Change
          </Text>
        </View>

        {error ? <Text style={s.error}>{error}</Text> : null}

        <View style={[s.card, { gap: 14, marginTop: 8 }]}>
          <Text style={s.h2}>Join a game</Text>
          <Text style={s.body}>Scan the code on the scoreboard. It has everything needed to join.</Text>
          <Button title="Scan the join code" onPress={() => setScanning(true)} />
        </View>

        {manual ? (
          <View style={{ gap: 14 }}>
            <Field label="Server" value={url} onChangeText={setUrl} autoCapitalize="none" keyboardType="url" />
            <Field label="Game code" value={code} onChangeText={(t) => setCode(t.toUpperCase())} autoCapitalize="characters" />
            <Button
              title="Join game"
              kind="plain"
              disabled={!url.startsWith("ws") || code.length < 4}
              onPress={() => runtime.join(url.trim(), code.trim())}
            />
          </View>
        ) : (
          <Button title="Type the code instead" kind="plain" onPress={() => setManual(true)} />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
