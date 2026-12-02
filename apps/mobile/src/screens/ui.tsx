import React from "react";
import { Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { EventTheme } from "@qrlt/protocol";

/**
 * The app's colours and type. They start as QR Laser Tag's own look (shared
 * with the web pages' dark theme) and change to a conference event's look
 * while the player is in that event (applyTheme). Screens read them as they
 * render, so a change shows on the next render.
 */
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

export const fonts: { display: string | undefined; heading: string | undefined; displaySemi: string | undefined; body: string | undefined; bodySemi: string | undefined } = {
  /** Screen titles and big numbers. */
  display: "BarlowCondensed_700Bold",
  /** Subheadings: upright, so a theme's italic display type stays for titles and numbers. */
  heading: "BarlowCondensed_700Bold",
  displaySemi: "BarlowCondensed_600SemiBold",
  body: "Barlow_400Regular",
  bodySemi: "Barlow_600SemiBold",
};

const DEFAULT_COLOURS = { ...colours };
const DEFAULT_FONTS = { ...fonts };

/** Typefaces bundled with the app (fonts.ts loads them), by the theme's typeface choice. */
const THEME_FONTS: Record<EventTheme["font"], typeof fonts> = {
  barlow: DEFAULT_FONTS,
  rubik: { display: "Rubik_800ExtraBold_Italic", heading: "Rubik_700Bold", displaySemi: "Rubik_600SemiBold", body: "Rubik_400Regular", bodySemi: "Rubik_600SemiBold" },
  atkinson: { display: "AtkinsonHyperlegible_700Bold", heading: "AtkinsonHyperlegible_700Bold", displaySemi: "AtkinsonHyperlegible_700Bold", body: "AtkinsonHyperlegible_400Regular", bodySemi: "AtkinsonHyperlegible_700Bold" },
  system: { display: undefined, heading: undefined, displaySemi: undefined, body: undefined, bodySemi: undefined },
};

let applied = "default";
let motif = false;
let dark = true;

/**
 * Wear an event's look, or QR Laser Tag's own (null). `scheme` is the
 * phone's light or dark setting, used when the event follows each screen.
 * Every colour pairing was checked for contrast on the server.
 */
export function applyTheme(theme: EventTheme | null | undefined, scheme: "light" | "dark" | null | undefined) {
  const mode = !theme ? "dark" : theme.mode === "auto" ? (scheme === "light" ? "light" : "dark") : theme.mode;
  const key = theme ? `${JSON.stringify(theme)}|${mode}` : "default";
  if (key === applied) return;
  applied = key;
  if (!theme) {
    Object.assign(colours, DEFAULT_COLOURS);
    Object.assign(fonts, DEFAULT_FONTS);
    motif = false;
    dark = true;
  } else {
    const p = theme[mode];
    Object.assign(colours, {
      bg: p.paper, card: p.surface, line: p.rule, text: p.ink, muted: p.inkSoft,
      accent: p.accent, accentInk: p.accentInk, ok: p.ok, danger: p.red, red: p.red, blue: p.blue,
    });
    Object.assign(fonts, THEME_FONTS[theme.font] ?? DEFAULT_FONTS);
    motif = theme.motif;
    dark = mode === "dark";
  }
  s = makeStyles();
}

/** Whether the look in use is dark (for the status bar). */
export const isDark = () => dark;

/** The event's bridge across a panel (CHI 2027), when its look has one. */
export function Bridge() {
  if (!motif) return null;
  const c = colours.accent;
  return (
    <Svg viewBox="0 0 560 64" preserveAspectRatio="none" width="100%" height={24} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Path d="M20 60Q280-44 540 60" fill="none" stroke={c} strokeWidth={7} />
      <Path d="M0 61H560" stroke={c} strokeWidth={5} />
      <Path d="M80 60V40M140 60V27M200 60V18M260 60V14M320 60V14M380 60V18M440 60V27M500 60V40" stroke={c} strokeWidth={3} />
    </Svg>
  );
}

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

const makeStyles = () => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colours.bg, padding: 20, gap: 16 },
  h1: { color: colours.text, fontSize: 34, lineHeight: 36, fontFamily: fonts.display },
  h2: { color: colours.text, fontSize: 22, lineHeight: 26, fontFamily: fonts.heading },
  body: { color: colours.text, fontSize: 16, lineHeight: 23, fontFamily: fonts.body },
  muted: { color: colours.muted, fontSize: 14, lineHeight: 20, fontFamily: fonts.body },
  label: { color: colours.muted, fontSize: 14, fontFamily: fonts.bodySemi },
  // Condensed Barlow fits "Reloading" or "12/12" in a third of the screen at 30; wider typefaces need a little less
  big: { color: colours.text, fontSize: fonts.display === DEFAULT_FONTS.display ? 30 : 25, lineHeight: 32, fontFamily: fonts.display, fontVariant: ["tabular-nums"] },
  input: { backgroundColor: colours.card, borderColor: colours.line, borderWidth: 1, borderRadius: 6, color: colours.text, padding: 12, fontSize: 16, fontFamily: fonts.body },
  btn: { borderRadius: 6, borderWidth: 2, paddingVertical: 13, paddingHorizontal: 18, alignItems: "center" },
  btnText: { fontSize: 19, fontFamily: fonts.displaySemi, letterSpacing: 0.3 },
  card: { backgroundColor: colours.card, borderRadius: 14, padding: 16, gap: 8 },
  error: { color: colours.danger, fontSize: 14, lineHeight: 20, fontFamily: fonts.bodySemi },
});
/** The shared styles, rebuilt whenever the look changes. */
export let s = makeStyles();

