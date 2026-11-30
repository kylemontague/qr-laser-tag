/**
 * Parse a vest roster written as lines of "team: ranges", e.g.
 *   red: 01-06, 13
 *   blue: 07-12
 * Numbers keep the zero-padding of the first number in each range.
 */
export function parseVestRoster(text: string): { vestTeams: Record<string, string>; errors: string[] } {
  const vestTeams: Record<string, string> = {};
  const errors: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = /^([a-z0-9_-]{1,16})\s*:\s*(.+)$/i.exec(line);
    if (!m) {
      errors.push(`Not understood: "${line}". Use team: 01-06, 09`);
      continue;
    }
    const team = m[1]!.toLowerCase();
    for (const part of m[2]!.split(",").map((p) => p.trim()).filter(Boolean)) {
      const r = /^([A-Za-z0-9]{1,8})(?:\s*-\s*([A-Za-z0-9]{1,8}))?$/.exec(part);
      if (!r) {
        errors.push(`Not a vest or range: "${part}"`);
        continue;
      }
      const [, a, b] = r;
      if (!b) {
        vestTeams[a!.toUpperCase()] = team;
        continue;
      }
      const from = Number(a), to = Number(b);
      if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from > 200) {
        errors.push(`Range not understood: "${part}"`);
        continue;
      }
      for (let n = from; n <= to; n++) vestTeams[String(n).padStart(a!.length, "0")] = team;
    }
  }
  return { vestTeams, errors };
}

/** The reverse of parseVestRoster, compressing consecutive vests into ranges. */
export function formatVestRoster(vestTeams: Record<string, string>): string {
  const byTeam = new Map<string, string[]>();
  for (const [vest, team] of Object.entries(vestTeams)) byTeam.set(team, [...(byTeam.get(team) ?? []), vest]);
  return [...byTeam.entries()]
    .map(([team, vests]) => {
      const sorted = vests.sort((x, y) => Number(x) - Number(y) || x.localeCompare(y));
      const parts: string[] = [];
      for (let i = 0; i < sorted.length; ) {
        let j = i;
        while (j + 1 < sorted.length && Number(sorted[j + 1]) === Number(sorted[j]) + 1 && sorted[j + 1]!.length === sorted[i]!.length) j++;
        parts.push(j > i ? `${sorted[i]}-${sorted[j]}` : sorted[i]!);
        i = j + 1;
      }
      return `${team}: ${parts.join(", ")}`;
    })
    .join("\n");
}
