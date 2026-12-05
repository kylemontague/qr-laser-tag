/** Known feeds must have one catalogue. */
export interface KnownProgrammeFeed {
  id: string;
  label: string;
  url: string;
  edition: { venue: string; year: number } | null;
  use: "past" | "current" | "test";
  selectedByDefault: boolean;
  expectsVersion: boolean;
}

export const PROGRAMME_FEEDS: readonly KnownProgrammeFeed[] = [
  ...[2026, 2025, 2024, 2023].map((year): KnownProgrammeFeed => ({
    id: `chi${year}`,
    label: `CHI ${year}`,
    url: `https://chidigitalexperience.org/data/chi${year}/latest.json`,
    edition: { venue: "CHI", year },
    use: "past",
    selectedByDefault: true,
    expectsVersion: true,
  })),
  {
    id: "chi2027", label: "CHI 2027", url: "https://chidigitalexperience.org/data/chi2027/latest.json",
    edition: { venue: "CHI", year: 2027 }, use: "current", selectedByDefault: false, expectsVersion: true,
  },
  {
    id: "sandbox", label: "Sandbox — Test only", url: "https://chidigitalexperience.org/data/sandbox/latest.json",
    edition: null, use: "test", selectedByDefault: false, expectsVersion: true,
  },
];

/** Cache-busting parameters must not hide a recognised test feed. */
export function knownProgrammeFeed(url: string): KnownProgrammeFeed | null {
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return null;
    return PROGRAMME_FEEDS.find((feed) => {
      const known = new URL(feed.url);
      return parsed.origin === known.origin && parsed.pathname === known.pathname;
    }) ?? null;
  } catch { return null; }
}
