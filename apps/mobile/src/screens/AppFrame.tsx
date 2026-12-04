import React from "react";
import { StatusBar } from "expo-status-bar";
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { colours, isDark } from "./ui";

/** Keep every screen clear of display cutouts and Android's system bars. */
export function AppFrame({ children }: { children?: React.ReactNode }) {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colours.bg }}>
        <StatusBar style={isDark() ? "light" : "dark"} />
        {children}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
