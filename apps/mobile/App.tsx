import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Linking } from "react-native";
import { parseAppLink } from "./src/links";
import { AppFrame } from "./src/screens/AppFrame";
import { runtime } from "./src/runtime";
import { initFeedback } from "./src/feedback";
import { JoinScreen } from "./src/screens/JoinScreen";
import { ControllerScreen } from "./src/screens/ControllerScreen";
import { ScannerStaffScreen } from "./src/screens/ScannerStaffScreen";
import { GameScreen } from "./src/screens/GameScreen";
import { QueueScreen } from "./src/screens/QueueScreen";
import { HistoryScreen } from "./src/screens/HistoryScreen";
import { LoanerScreen } from "./src/screens/LoanerScreen";
import { useColorScheme } from "react-native";
import { applyTheme } from "./src/screens/ui";
import { useAppFonts } from "./src/fonts";

export default function App() {
  const state = useSyncExternalStore(runtime.subscribe, runtime.getState);
  const [pickController, setPickController] = useState(false);
  const [staffSetup, setStaffSetup] = useState(false);
  const fontsReady = useAppFonts();
  const scheme = useColorScheme();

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

  useEffect(() => { if (state.link === "idle" || state.link === "failed") setPickController(false); }, [state.link]);

  if (!fontsReady || !state.restored) return <AppFrame />;

  const joined = state.link !== "idle" && state.link !== "failed";

  // Wear the event's look while in its game, queue or history; QR Laser Tag's own elsewhere
  const theme = joined
    ? state.event?.theme
    : state.loaner
      ? null
      : state.view === "queue"
        ? state.queue?.theme
        : state.view === "history"
          ? state.history?.theme
          : null;
  applyTheme(theme, scheme);
  let screen: React.ReactNode;
  if (staffSetup) screen = <ScannerStaffScreen onDone={() => setStaffSetup(false)} />;
  else if (!joined && state.loaner) screen = <LoanerScreen state={state} />;
  else if (!joined && state.view === "queue" && state.queue) screen = <QueueScreen state={state} />;
  else if (!joined && state.view === "history" && state.history) screen = <HistoryScreen state={state} />;
  else if (!joined) screen = <JoinScreen error={state.linkDetail ?? state.lastError} onStaffSetup={() => setStaffSetup(true)} />;
  else if (pickController) screen = <ControllerScreen autoStart onDone={() => setPickController(false)} />;
  else screen = <GameScreen state={state} onChangeController={() => setPickController(true)} />;

  return (
    <AppFrame>
      {screen}
    </AppFrame>
  );
}
