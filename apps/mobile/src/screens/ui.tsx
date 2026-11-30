import React from "react";
import { Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from "react-native";

/** Shared with the web pages (packages/server/public/assets/style.css, dark theme). */
export const colours = {
  bg: "#141a23",
  card: "#1e2631",
  line: "#2e3846",
  text: "#e8ecf1",
  muted: "#9aa6b4",
  accent: "#f2c230", // hi-vis yellow: primary actions only
  accentInk: "#1c2430",
  ok: "#4cc283",
  danger: "#ef6355",
  red: "#ef6355",
  blue: "#5a92f0",
};

export const fonts = {
  display: "BarlowCondensed_700Bold",
  displaySemi: "BarlowCondensed_600SemiBold",
  body: "Barlow_400Regular",
  bodySemi: "Barlow_600SemiBold",
};

export function Button(props: { title: string; onPress: () => void; kind?: "primary" | "plain" | "danger"; disabled?: boolean; style?: ViewStyle }) {
  // Primary is filled hi-vis; the rest are outlined, as on the web pages.
  const primary = !props.kind || props.kind === "primary";
  const edge = props.kind === "danger" ? colours.danger : primary ? colours.accent : colours.text;
  const fg = primary ? colours.accentInk : edge;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      disabled={props.disabled}
      style={({ pressed }) => [
        s.btn,
        { backgroundColor: primary ? colours.accent : "transparent", borderColor: edge, opacity: props.disabled ? 0.4 : pressed ? 0.75 : 1 },
        props.style,
      ]}
    >
      <Text style={[s.btnText, { color: fg }]}>{props.title}</Text>
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const { label, ...rest } = props;
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor={colours.muted} autoCorrect={false} {...rest} style={[s.input, rest.style]} />
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colours.bg, padding: 20, gap: 16 },
  h1: { color: colours.text, fontSize: 34, lineHeight: 36, fontFamily: fonts.display },
  h2: { color: colours.text, fontSize: 22, lineHeight: 24, fontFamily: fonts.display },
  body: { color: colours.text, fontSize: 16, lineHeight: 23, fontFamily: fonts.body },
  muted: { color: colours.muted, fontSize: 14, lineHeight: 20, fontFamily: fonts.body },
  label: { color: colours.muted, fontSize: 14, fontFamily: fonts.bodySemi },
  big: { color: colours.text, fontSize: 30, lineHeight: 32, fontFamily: fonts.display, fontVariant: ["tabular-nums"] },
  input: { backgroundColor: colours.card, borderColor: colours.line, borderWidth: 1, borderRadius: 6, color: colours.text, padding: 12, fontSize: 16, fontFamily: fonts.body },
  btn: { borderRadius: 6, borderWidth: 2, paddingVertical: 13, paddingHorizontal: 18, alignItems: "center" },
  btnText: { fontSize: 19, fontFamily: fonts.displaySemi, letterSpacing: 0.3 },
  card: { backgroundColor: colours.card, borderRadius: 14, padding: 16, gap: 8 },
  error: { color: colours.danger, fontSize: 14, lineHeight: 20, fontFamily: fonts.bodySemi },
});
