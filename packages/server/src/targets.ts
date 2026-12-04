import QRCode from "qrcode";
import { arenaCode, vestCode } from "@qrlt/protocol";

/**
 * Printable sheet of vest and arena target codes. Codes use QR alphanumeric
 * mode and error-correction level L, which keeps modules as large as possible
 * for long-range scanning. Compare sizes and levels in phase 1 trials.
 */
const TEAM_COLOURS: Record<string, string> = { red: "#d9483b", blue: "#2d6fd6", green: "#2e9e63", yellow: "#f2c230" };

export async function targetSheet(opts: {
  from: number;
  to: number;
  arena: string[];
  sizeCm: number;
  /** When given, each vest is labelled and colour-banded with its team. */
  vestTeams?: Record<string, string>;
}) {
  if (!Number.isSafeInteger(opts.from) || !Number.isSafeInteger(opts.to) ||
      opts.from < 1 || opts.to < opts.from || opts.to > 9999 || opts.to - opts.from >= 100 ||
      !Number.isFinite(opts.sizeCm) || opts.arena.length > 100 ||
      opts.arena.some((t) => !/^[A-Za-z0-9]{1,8}$/.test(t))) {
    throw new Error("Invalid target sheet range or size");
  }
  const items: { label: string; code: string; team?: string }[] = [];
  for (let n = opts.from; n <= opts.to; n++) {
    const id = String(n).padStart(2, "0");
    const team = opts.vestTeams?.[id];
    const suffix = team ? `, ${team} team` : "";
    items.push({ label: `Vest ${id}, front${suffix}`, code: vestCode(id, "front"), team });
    items.push({ label: `Vest ${id}, back${suffix}`, code: vestCode(id, "back"), team });
  }
  for (const t of opts.arena) items.push({ label: `Arena target ${t.toUpperCase()}`, code: arenaCode(t) });

  const cards = await Promise.all(
    items.map(async (it) => {
      const svg = await QRCode.toString(it.code, { type: "svg", errorCorrectionLevel: "L", margin: 4 });
      const band = it.team ? ` style="--band:${TEAM_COLOURS[it.team] ?? "#555"}" class="banded"` : "";
      return `<figure${band}>${svg}<figcaption><b>${it.label}</b><span>${it.code}</span></figcaption></figure>`;
    }),
  );
  const size = Math.min(19, Math.max(3, opts.sizeCm));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>QR Laser Tag targets</title>
<style>
  @page { size: A4; margin: 10mm; }
  body { font-family: system-ui, sans-serif; margin: 0; background: #fff; color: #000; }
  figure { margin: 0 auto 8mm; width: ${size}cm; page-break-inside: avoid; text-align: center; }
  figure svg { width: ${size}cm; height: ${size}cm; display: block; }
  figcaption { display: flex; justify-content: space-between; font-size: 11pt; padding: 0 1cm; }
  figcaption span { font-family: ui-monospace, monospace; color: #555; }
  /* Team band above the code (outside its quiet zone), so vests are easy to sort */
  figure.banded { border-top: 0.6cm solid var(--band); padding-top: 0.2cm; }
</style></head><body>${cards.join("\n")}</body></html>`;
}
