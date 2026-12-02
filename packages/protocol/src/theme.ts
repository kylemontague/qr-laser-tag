import { z } from "zod";

/** One mode's colours, fully worked out by the server (the app does no colour maths). */
export const ThemePalette = z.object({
  paper: z.string(),
  surface: z.string(),
  ink: z.string(),
  inkSoft: z.string(),
  rule: z.string(),
  accent: z.string(),
  accentInk: z.string(),
  red: z.string(),
  redInk: z.string(),
  blue: z.string(),
  blueInk: z.string(),
  ok: z.string(),
  okInk: z.string(),
  focus: z.string(),
});
export type ThemePalette = z.infer<typeof ThemePalette>;

/**
 * A conference event's look, sent to the app when a player joins one of its
 * games, opens its queue or looks at their games there. Every pairing has
 * passed WCAG AA contrast checks on the server.
 */
export const EventTheme = z.object({
  mode: z.enum(["auto", "light", "dark"]),
  font: z.enum(["barlow", "rubik", "atkinson", "system"]),
  motif: z.boolean(),
  /** An app icon edition bundled with the app for this event (e.g. "Chi2027"), if there is one. */
  icon: z.string().max(40).optional(),
  light: ThemePalette,
  dark: ThemePalette,
});
export type EventTheme = z.infer<typeof EventTheme>;
