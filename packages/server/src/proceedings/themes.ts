/**
 * Event themes: each conference event can give the scoreboard and web pages
 * its own colours, typeface and an optional logo, so the game feels part of
 * the event. A theme is a few base colours per light and dark mode; the rest
 * (secondary text, rules, text on buttons, focus rings) is derived, and every
 * theme must pass WCAG 2.2 AA contrast before it can be used.
 */

export type ThemeMode = "auto" | "light" | "dark";
export type FontId = "barlow" | "rubik" | "atkinson" | "system";

/** The colours a theme sets for one mode; everything else is derived. */
export interface BaseColours {
  paper: string; // page background
  surface: string; // panels and cards
  ink: string; // text
  accent: string; // buttons, highlights, the bridge arch
  red: string; // red team (also error text)
  blue: string; // blue team
}

export interface ThemeSettings {
  preset: string;
  mode: ThemeMode;
  font: FontId;
  light: BaseColours;
  dark: BaseColours;
  /** The decorative bridge arch across the scoreboard header. */
  motif: boolean;
  /** Whether an organiser-supplied logo is shown (stored separately). */
  logo: boolean;
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  /** The app icon edition built into the app for this look (apps/mobile/app.json), if any. */
  appIcon?: string;
  settings: ThemeSettings;
}

export const FONTS: Record<FontId, { name: string; display: string; body: string; weight: number; style: "normal" | "italic"; google: string | null }> = {
  barlow: {
    name: "Barlow (signage, the default)",
    display: '"Barlow Condensed", "Arial Narrow", sans-serif',
    body: '"Barlow", "Segoe UI", system-ui, sans-serif',
    weight: 700,
    style: "normal",
    google: "family=Barlow+Condensed:wght@600;700&family=Barlow:wght@400;600",
  },
  rubik: {
    name: "Rubik (rounded, bold italic headings)",
    display: '"Rubik", "Segoe UI", system-ui, sans-serif',
    body: '"Rubik", "Segoe UI", system-ui, sans-serif',
    weight: 800,
    style: "italic",
    google: "family=Rubik:ital,wght@0,400;0,600;0,700;1,800",
  },
  atkinson: {
    name: "Atkinson Hyperlegible (designed for low vision)",
    display: '"Atkinson Hyperlegible", system-ui, sans-serif',
    body: '"Atkinson Hyperlegible", system-ui, sans-serif',
    weight: 700,
    style: "normal",
    google: "family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,700",
  },
  system: {
    name: "The device's own (fastest to load)",
    display: 'system-ui, "Segoe UI", Roboto, sans-serif',
    body: 'system-ui, "Segoe UI", Roboto, sans-serif',
    weight: 700,
    style: "normal",
    google: null,
  },
};

export const PRESETS: Preset[] = [
  {
    id: "default",
    name: "QR Laser Tag",
    description: "Hi-vis safety yellow on slate, like arena marshal kit.",
    settings: {
      preset: "default",
      mode: "auto",
      font: "barlow",
      light: { paper: "#edf0f3", surface: "#ffffff", ink: "#1c2430", accent: "#f2c230", red: "#c4392d", blue: "#2d6fd6" },
      dark: { paper: "#141a23", surface: "#1e2631", ink: "#e8ecf1", accent: "#f2c230", red: "#ef6355", blue: "#5a92f0" },
      motif: false,
      logo: false,
    },
  },
  {
    id: "chi2027",
    name: "CHI 2027 Pittsburgh",
    appIcon: "Chi2027",
    description: "Bridge yellow, Pittsburgh navy and coral, from the CHI 2027 'Bridges' identity, with a yellow bridge across the scoreboard.",
    settings: {
      preset: "chi2027",
      mode: "auto",
      font: "rubik",
      light: { paper: "#ffffff", surface: "#fff4d9", ink: "#1b2a4a", accent: "#f4b32b", red: "#c8323a", blue: "#245f94" },
      dark: { paper: "#1b2a4a", surface: "#294270", ink: "#ffffff", accent: "#f4b32b", red: "#f79495", blue: "#6fb0ec" },
      motif: true,
      logo: false,
    },
  },
];

export const defaultTheme = (): ThemeSettings => structuredClone(PRESETS[0]!.settings);

// ---------------------------------------------------------------- colour maths

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (s: unknown): s is string => typeof s === "string" && HEX.test(s);

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;

/** Mix two colours: t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a), y = rgb(b);
  return toHex(x.map((v, i) => v + (y[i]! - v) * t));
}

function luminance(hex: string): number {
  return rgb(hex)
    .map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    })
    .reduce((acc, c, i) => acc + c * [0.2126, 0.7152, 0.0722][i]!, 0);
}

/** WCAG contrast ratio between two colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

function hue(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** Of the candidates, the colour that reads best on `bg`. */
const bestOn = (bg: string, ...candidates: string[]) => candidates.reduce((best, c) => (contrast(c, bg) > contrast(best, bg) ? c : best));

/**
 * Text for a coloured background: the theme's own text or background colour
 * when one passes (navy on bridge yellow keeps the brand), else whatever reads best.
 */
const inkOn = (bg: string, own: string[], fallback: string[]) => own.find((c) => contrast(c, bg) >= 4.5) ?? bestOn(bg, ...own, ...fallback);

// ---------------------------------------------------------------- derived palette

export interface Palette extends BaseColours {
  inkSoft: string;
  rule: string;
  accentInk: string;
  redInk: string;
  blueInk: string;
  ok: string;
  okInk: string;
  focus: string;
}

/** The full set of colours for one mode, derived from its base colours. */
export function derive(c: BaseColours, dark: boolean): Palette {
  // Secondary text: as soft as possible while still readable on both backgrounds
  let inkSoft = c.ink;
  for (let t = 0.45; t > 0; t -= 0.05) {
    const candidate = mix(c.ink, c.paper, t);
    if (contrast(candidate, c.paper) >= 4.6 && contrast(candidate, c.surface) >= 4.6) {
      inkSoft = candidate;
      break;
    }
  }
  const ok = dark ? "#4cc283" : "#1f7f4c";
  return {
    ...c,
    inkSoft,
    rule: mix(c.ink, c.paper, dark ? 0.8 : 0.82),
    accentInk: inkOn(c.accent, byContrast(c.accent, c.ink, c.paper), ["#000000", "#ffffff"]),
    redInk: inkOn(c.red, byContrast(c.red, c.ink, c.paper), ["#ffffff", "#000000"]),
    blueInk: inkOn(c.blue, byContrast(c.blue, c.ink, c.paper), ["#ffffff", "#000000"]),
    ok,
    okInk: bestOn(ok, "#ffffff", "#0d1a12"),
    // Focus rings must stand out from the background (3:1); the accent if it does, else the text colour
    focus: contrast(c.accent, c.paper) >= 3 && contrast(c.accent, c.surface) >= 3 ? c.accent : c.ink,
  };
}

/** The colours ordered by how well they read on `bg`, best first. */
const byContrast = (bg: string, ...cs: string[]) => [...cs].sort((a, b) => contrast(b, bg) - contrast(a, bg));

/** What the app needs: both palettes worked out, the typeface, mode and bridge. */
export function appTheme(t: ThemeSettings) {
  const icon = PRESETS.find((p) => p.id === t.preset)?.appIcon;
  return { mode: t.mode, font: t.font, motif: t.motif, ...(icon ? { icon } : {}), light: derive(t.light, false), dark: derive(t.dark, true) };
}

// ---------------------------------------------------------------- checks

export interface ContrastCheck {
  mode: "light" | "dark";
  what: string;
  ratio: number;
  needed: number;
  pass: boolean;
}

/** WCAG 2.2 AA checks for a theme: text 4.5:1, team colours and focus rings 3:1, teams told apart. */
export function checkTheme(t: ThemeSettings): ContrastCheck[] {
  const out: ContrastCheck[] = [];
  for (const mode of ["light", "dark"] as const) {
    const p = derive(t[mode], mode === "dark");
    const add = (what: string, a: string, b: string, needed: number) => {
      const ratio = Math.round(contrast(a, b) * 100) / 100;
      out.push({ mode, what, ratio, needed, pass: ratio >= needed });
    };
    add("Text on the background", p.ink, p.paper, 4.5);
    add("Text on panels", p.ink, p.surface, 4.5);
    add("Secondary text on panels", p.inkSoft, p.surface, 4.5);
    add("Text on accent buttons", p.accentInk, p.accent, 4.5);
    add("Red team and error text on panels", p.red, p.surface, 4.5);
    add("Blue team colour on the background", p.blue, p.paper, 3);
    add("Red team colour on the background", p.red, p.paper, 3);
    add("Text on red team colour", p.redInk, p.red, 4.5);
    add("Text on blue team colour", p.blueInk, p.blue, 4.5);
    add("Focus ring on the background", p.focus, p.paper, 3);
    const apart = Math.min(Math.abs(hue(p.red) - hue(p.blue)), 360 - Math.abs(hue(p.red) - hue(p.blue)));
    out.push({ mode, what: "Red and blue teams look different (hue apart, degrees)", ratio: Math.round(apart), needed: 60, pass: apart >= 60 });
  }
  return out;
}

/** Normalise settings from the console: unknown or malformed values fall back to the preset's. */
export function cleanTheme(input: Partial<ThemeSettings> | undefined): ThemeSettings {
  const preset = PRESETS.find((p) => p.id === input?.preset) ?? PRESETS[0]!;
  const base = structuredClone(preset.settings);
  if (!input) return base;
  const colours = (given: unknown, fallback: BaseColours): BaseColours => {
    const g = (given ?? {}) as Partial<BaseColours>;
    return {
      paper: isHex(g.paper) ? g.paper.toLowerCase() : fallback.paper,
      surface: isHex(g.surface) ? g.surface.toLowerCase() : fallback.surface,
      ink: isHex(g.ink) ? g.ink.toLowerCase() : fallback.ink,
      accent: isHex(g.accent) ? g.accent.toLowerCase() : fallback.accent,
      red: isHex(g.red) ? g.red.toLowerCase() : fallback.red,
      blue: isHex(g.blue) ? g.blue.toLowerCase() : fallback.blue,
    };
  };
  return {
    preset: preset.id,
    mode: input.mode === "light" || input.mode === "dark" ? input.mode : "auto",
    font: input.font && input.font in FONTS ? input.font : base.font,
    light: colours(input.light, base.light),
    dark: colours(input.dark, base.dark),
    motif: typeof input.motif === "boolean" ? input.motif : base.motif,
    logo: typeof input.logo === "boolean" ? input.logo : base.logo,
  };
}

// ---------------------------------------------------------------- stylesheet

function vars(p: Palette, dark: boolean, motif: boolean): string {
  const arch = motif ? `url("${bridgeArch(p.accent)}")` : "none";
  return [
    `--paper:${p.paper}`, `--surface:${p.surface}`, `--ink:${p.ink}`, `--ink-soft:${p.inkSoft}`, `--rule:${p.rule}`,
    `--hivis:${p.accent}`, `--hivis-ink:${p.accentInk}`, `--red:${p.red}`, `--blue:${p.blue}`,
    `--red-ink:${p.redInk}`, `--blue-ink:${p.blueInk}`, `--ok:${p.ok}`, `--ok-ink:${p.okInk}`, `--focus:${p.focus}`,
    `--motif:${arch}`, `color-scheme:${dark ? "dark" : "light"}`,
  ].join(";");
}

/**
 * The theme's stylesheet. It follows the same selectors as style.css (device
 * setting, or a forced light or dark page), so it overrides the defaults
 * exactly; it is inserted after the page's own styles.
 */
export function themeCss(t: ThemeSettings): string {
  const f = FONTS[t.font];
  const light = vars(derive(t.light, false), false, t.motif);
  const dark = vars(derive(t.dark, true), true, t.motif);
  const fonts = `--display:${f.display};--body:${f.body};--display-weight:${f.weight};--display-style:${f.style}`;
  return [
    f.google ? `@import url("https://fonts.googleapis.com/css2?${f.google}&display=swap");` : "",
    `:root{${fonts};${light}}`,
    t.mode === "auto" ? `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}` : "",
    `:root[data-theme="dark"]{${dark}}`,
    `:root[data-theme="light"]{${light}}`,
  ].filter(Boolean).join("\n") + "\n";
}

/** A shallow bridge arch with its deck and hangers, in the accent colour, as a CSS background. */
function bridgeArch(colour: string): string {
  const c = encodeURIComponent(colour);
  const hangers = Array.from({ length: 13 }, (_, i) => {
    const x = 40 + i * 40;
    const y = 58 - 46 * Math.sin((Math.PI * (x - 20)) / 520);
    return `M${x} ${y.toFixed(1)}V60`;
  }).join("");
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 560 64' preserveAspectRatio='none'><path d='M20 60Q280-44 540 60' fill='none' stroke='${c}' stroke-width='7'/><path d='M0 61H560' stroke='${c}' stroke-width='5'/><path d='${hangers}' stroke='${c}' stroke-width='3'/></svg>`;
  return `data:image/svg+xml,${svg.replace(/"/g, "'").replace(/#/g, "%23").replace(/</g, "%3C").replace(/>/g, "%3E")}`;
}
