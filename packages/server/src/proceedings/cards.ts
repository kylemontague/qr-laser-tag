import { randomInt } from "node:crypto";

/**
 * Codes that move a player's identity to another phone.
 *
 * A player card (6 characters, e.g. "K7Q-M2P") lets a booth phone play one
 * game as someone: it lasts 10 minutes and works once. If the player has been
 * called for a booth game, the card carries that game too, so the booth phone
 * joins it straight away.
 *
 * A recovery code (10 characters, e.g. "K7QXM-2PA9B") is permanent: it restores
 * a player's games and profile on a new phone or browser. It is stored with
 * the profile; whoever holds it can see that history, so players are told to
 * keep it to themselves.
 */

// Crockford base32: no I, L, O or U, so codes are easy to read aloud and type
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CARD_MS = 10 * 60_000;

export function makeCode(length: number): string {
  let s = "";
  for (let i = 0; i < length; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

/** Accepts codes typed with spaces, dashes, lower case, or O for 0 and I/L for 1. */
export function normaliseCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}

export const formatCode = (c: string) => (c.length === 6 ? `${c.slice(0, 3)}-${c.slice(3)}` : `${c.slice(0, 5)}-${c.slice(5)}`);

export interface PlayerCard {
  code: string;
  eventId: string;
  profileId: string;
  gameCode: string | null;
  expiresAt: number;
}

export class PlayerCards {
  private cards = new Map<string, PlayerCard>();
  private attempts = new Map<string, { n: number; since: number }>();

  constructor(private now: () => number = Date.now) {}

  issue(eventId: string, profileId: string, gameCode: string | null): PlayerCard {
    this.sweep();
    // One live card per player: a new one replaces the old
    for (const [k, c] of this.cards) if (c.profileId === profileId) this.cards.delete(k);
    let code: string;
    do code = makeCode(6);
    while (this.cards.has(code));
    const card = { code, eventId, profileId, gameCode, expiresAt: this.now() + CARD_MS };
    this.cards.set(code, card);
    return card;
  }

  /** Use a card: it works once. */
  take(code: string): PlayerCard | null {
    this.sweep();
    const c = this.cards.get(code);
    if (!c) return null;
    this.cards.delete(code);
    return c;
  }

  /** Slows down guessing: at most 30 tries per address per 10 minutes. */
  allowAttempt(who: string): boolean {
    const now = this.now();
    const a = this.attempts.get(who);
    if (!a || now - a.since > CARD_MS) {
      this.attempts.set(who, { n: 1, since: now });
      return true;
    }
    a.n++;
    return a.n <= 30;
  }

  private sweep() {
    const now = this.now();
    for (const [k, c] of this.cards) if (c.expiresAt < now) this.cards.delete(k);
    if (this.attempts.size > 5000) this.attempts.clear();
  }
}
