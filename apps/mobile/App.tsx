import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Linking, SafeAreaView } from "react-native";
import { parseAppLink } from "./src/links";
import { StatusBar } from "expo-status-bar";
import { runtime } from "./src/runtime";
import { initFeedback } from "./src/feedback";
import { JoinScreen } from "./src/screens/JoinScreen";
import { ControllerScreen } from "./src/screens/ControllerScreen";
import { GameScreen } from "./src/screens/GameScreen";
import { QueueScreen } from "./src/screens/QueueScreen";
import { HistoryScreen } from "./src/screens/HistoryScreen";
import { LoanerScreen } from "./src/screens/LoanerScreen";
import { colours } from "./src/screens/ui";
import { useAppFonts } from "./src/fonts";

export default function App() {
  const state = useSyncExternalStore(runtime.subscribe, runtime.getState);
  const [pickController, setPickController] = useState(false);
  const fontsReady = useAppFonts();

  useEffect(() => {
    void initFeedback();
    // Remembered name first, then any link the app was opened with: a game,
    // the booth queue, a player card or a recovery code.
    const open = (url?: string | null) => {
      const link = url ? parseAppLink(url) : null;
      if (link) void runtime.openLink(link);
    };
    void runtime.restore().then(() => Linking.getInitialURL().then(open));
    const sub = Linking.addEventListener("url", ({ url }) => open(url));
    return () => sub.remove();
  }, []);

  if (!fontsReady || !state.restored) return <SafeAreaView style={{ flex: 1, backgroundColor: colours.bg }} />;

  const joined = state.link !== "idle" && state.link !== "failed";
  let screen: React.ReactNode;
  if (!joined && state.loaner) screen = <LoanerScreen state={state} />;
  else if (!joined && state.view === "queue" && state.queue) screen = <QueueScreen state={state} />;
  else if (!joined && state.view === "history" && state.history) screen = <HistoryScreen state={state} />;
  else if (!joined) screen = <JoinScreen error={state.linkDetail ?? state.lastError} />;
  else if (!state.controller || pickController) screen = <ControllerScreen onDone={() => setPickController(false)} />;
  else screen = <GameScreen state={state} onChangeController={() => setPickController(true)} />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colours.bg }}>
      <StatusBar style="light" />
      {screen}
    </SafeAreaView>
  );
}
