import React, { useState } from "react";
import { Alert, KeyboardAvoidingView, Linking, Platform, ScrollView, Text, View } from "react-native";
import { runtime } from "../runtime";
import { originFor, parseAppLink } from "../links";
import { QrScanScreen } from "./QrScanScreen";
import { currentIcon, standardIcon } from "../appIcon";
import { Button, Field, colours, s } from "./ui";

/**
 * Home: ask for a name once (remembered), then scan a code: a game's join
 * code, the booth queue on the scoreboard, or a recovery code. Typing the
 * server and game code is the fallback.
 */
export function JoinScreen({ error, startScanning = false, onStaffSetup }: { error?: string | null; startScanning?: boolean; onStaffSetup?: () => void }) {
  const st = runtime.getState();
  const [editingName, setEditingName] = useState(!st.displayName);
  const [name, setName] = useState(st.displayName);
  const [scanning, setScanning] = useState(startScanning);
  // An event's icon edition in use, so the home screen can offer the standard one back
  const [iconEdition, setIconEdition] = useState(() => currentIcon());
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
        title="Scan a code"
        hint="The code on the scoreboard, to queue or join a game, or your recovery code."
        onCancel={() => setScanning(false)}
        onCode={(text) => {
          const link = parseAppLink(text);
          if (!link) return "That isn't a QR Laser Tag code. Scan the code on the scoreboard.";
          setScanning(false);
          void runtime.openLink(link);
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
        {st.notice ? <Text style={s.body}>{st.notice}</Text> : null}

        <View style={[s.card, { gap: 14, marginTop: 8 }]}>
          <Text style={s.h2}>Play</Text>
          <Text style={s.body}>Scan the code on the scoreboard to queue for the next game, or to join one.</Text>
          <Button title="Scan a code" onPress={() => setScanning(true)} />
        </View>

        {st.lastEvent ? (
          <View style={[s.card, { gap: 10 }]}>
            <Text style={s.h2}>{st.lastEvent.name || "Your event"}</Text>
            {st.queue ? (
              <Button title="Back to your place in the queue" onPress={() => runtime.setView("queue")} />
            ) : (
              <Button title="Queue at the booth" kind="plain" onPress={() => void runtime.openQueue(st.lastEvent!.origin, st.lastEvent!.eventId)} />
            )}
            <Button title="Your games" kind="plain" onPress={() => void runtime.openHistory(st.lastEvent!.origin, st.lastEvent!.eventId)} />
          </View>
        ) : null}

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

        {iconEdition ? (
          <Text
            style={[s.muted, { marginTop: "auto", textAlign: "center", textDecorationLine: "underline" }]}
            accessibilityRole="button"
            onPress={() => void standardIcon().then(() => setIconEdition(currentIcon()))}
          >
            Use the standard app icon
          </Text>
        ) : null}

        {onStaffSetup ? <Button title="Event team setup" kind="plain" onPress={onStaffSetup} /> : null}

        <Text
          style={[s.muted, { marginTop: iconEdition ? 0 : "auto", textAlign: "center", fontSize: 13 }]}
          accessibilityRole="link"
          onPress={() => void Linking.openURL(`${originFor(st.serverUrl)}/source`)}
        >
          QR Laser Tag · free software (AGPL-3.0) · <Text style={{ textDecorationLine: "underline" }}>Source code</Text>
        </Text>

        <Text
          style={[s.muted, { textAlign: "center", textDecorationLine: "underline" }]}
          accessibilityRole="button"
          onPress={() =>
            Alert.alert(
              "Make this a booth phone?",
              "For phones the booth lends to players. It plays each game as whoever's player card it scans, then forgets them.",
              [{ text: "Cancel", style: "cancel" }, { text: "Make it a booth phone", onPress: () => void runtime.setLoaner(true) }],
            )
          }
        >
          Booth phone mode (for referees)
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
