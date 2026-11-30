import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Linking, SafeAreaView } from "react-native";
import { parseJoinUrl } from "@qrlt/protocol";
import { StatusBar } from "expo-status-bar";
import { runtime } from "./src/runtime";
import { initFeedback } from "./src/feedback";
import { JoinScreen } from "./src/screens/JoinScreen";
import { ControllerScreen } from "./src/screens/ControllerScreen";
import { GameScreen } from "./src/screens/GameScreen";
import { colours } from "./src/screens/ui";
import { useAppFonts } from "./src/fonts";

export default function App() {
  const state = useSyncExternalStore(runtime.subscribe, runtime.getState);
  const [pickController, setPickController] = useState(false);
  const fontsReady = useAppFonts();

  useEffect(() => {
    void initFeedback();
    // Remembered name first, then any join link the app was opened with.
    const open = (url?: string | null) => {
      const target = url ? parseJoinUrl(url) : null;
      if (target) void runtime.openJoinLink(target);
    };
    void runtime.restore().then(() => Linking.getInitialURL().then(open));
    const sub = Linking.addEventListener("url", ({ url }) => open(url));
    return () => sub.remove();
  }, []);

  if (!fontsReady || !state.restored) return <SafeAreaView style={{ flex: 1, backgroundColor: colours.bg }} />;

  const joined = state.link !== "idle" && state.link !== "failed";
  let screen: React.ReactNode;
  if (!joined) screen = <JoinScreen error={state.linkDetail ?? state.lastError} />;
  else if (!state.controller || pickController) screen = <ControllerScreen onDone={() => setPickController(false)} />;
  else screen = <GameScreen state={state} onChangeController={() => setPickController(true)} />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colours.bg }}>
      <StatusBar style="light" />
      {screen}
    </SafeAreaView>
  );
}
