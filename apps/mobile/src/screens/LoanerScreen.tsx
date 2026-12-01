import React, { useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { runtime, AppState } from "../runtime";
import { parseAppLink } from "../links";
import { QrScanScreen } from "./QrScanScreen";
import { Button, colours, s } from "./ui";

/**
 * Booth phone mode: a phone the booth lends to players. It waits for a
 * player card, plays that one game as them (with their papers and history),
 * then forgets them and waits for the next card.
 */
export function LoanerScreen({ state }: { state: AppState }) {
  const [scanning, setScanning] = useState(false);
  const guest = state.guest;

  if (scanning) {
    return (
      <QrScanScreen
        title={guest ? "Scan the join code" : "Scan a player card"}
        hint={guest ? "The game's code, on the scoreboard." : "The player shows it on their phone, from the queue."}
        onCancel={() => setScanning(false)}
        onCode={(text) => {
          const link = parseAppLink(text);
          if (!link || link.kind === "queue") return guest ? "That isn't a join code." : "That isn't a player card.";
          setScanning(false);
          void runtime.openLink(link);
          return true;
        }}
      />
    );
  }

  return (
    <ScrollView contentContainerStyle={[s.screen, { gap: 16, flexGrow: 1 }]}>
      <Text style={[s.label, { color: colours.accent }]}>Booth phone</Text>
      <Text style={s.h1}>{guest ? `Ready for ${guest.displayName}` : "Next player"}</Text>
      <Text style={s.body}>
        {guest
          ? "Scan the game's join code to start. After the game this phone forgets them."
          : "Scan the player card on the player's phone. This phone then plays their game as them, and their games and papers come with them."}
      </Text>
      {state.notice ? <Text style={s.error}>{state.notice}</Text> : null}
      <Button title={guest ? "Scan the join code" : "Scan a player card"} onPress={() => setScanning(true)} />
      {guest ? <Button title="Cancel: wrong player" kind="plain" onPress={() => void runtime.finishLoan()} /> : null}
      <View style={{ marginTop: "auto" }}>
        <Button
          title="Stop being a booth phone"
          kind="plain"
          onPress={() =>
            Alert.alert("Stop booth phone mode?", "This phone will go back to playing as its owner.", [
              { text: "Cancel", style: "cancel" },
              { text: "Stop", onPress: () => void runtime.setLoaner(false) },
            ])
          }
        />
      </View>
    </ScrollView>
  );
}
