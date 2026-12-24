/**
 * The juice layer's XP rules, pure so both server and client can read them.
 *
 * Only app-checked answers can build a combo or earn drops; self-grades get
 * flat XP so lying to the SRS never pays. Kept free of database and DOM code:
 * the server persists what these functions return, and the phone renders the
 * same numbers locally while the animation runs.
 */

/** How an answer was judged: verified by the app, or graded by the user. */
export type AnswerMode = 'checked' | 'self';

export interface XpFacts {
  mode: AnswerMode;
  /** The app's verdict for `checked`; `quality >= 3` for `self` (unused there). */
  correct: boolean;
  peeked: boolean;
  /** Combo count AFTER this answer. */
  combo: number;
  fever: boolean;
  jackpot: boolean;
}

/** The facts for a grade the user gave themselves: flat XP, no combo, no drops. */
export function selfFacts(quality: number): XpFacts {
  return { mode: 'self', correct: quality >= 3, peeked: false, combo: 0, fever: false, jackpot: false };
}

export const SELF_XP = 5;
export const WRONG_XP = 1;
export const PEEKED_XP = 5;
export const CORRECT_XP = 10;
export const COMBO_BONUS_XP = 2;
export const FEVER_MULTIPLIER = 2;
export const JACKPOT_BONUS_XP = 50;
export const JACKPOT_ODDS = 1 / 12;
export const LEVEL_FACTOR = 50;

export interface XpLevel {
  level: number;
  intoLevel: number;
  levelSpan: number;
  toNext: number;
}

export interface XpSummary extends XpLevel {
  total: number;
}

export interface XpGradeResult extends XpSummary {
  gained: number;
}

export function xpFor(f: XpFacts): number {
  if (f.mode === 'self') return SELF_XP;
  if (!f.correct) return WRONG_XP;
  if (f.peeked) return PEEKED_XP;
  const base = CORRECT_XP + COMBO_BONUS_XP * f.combo;
  const multiplied = base * (f.fever ? FEVER_MULTIPLIER : 1);
  return multiplied + (f.jackpot ? JACKPOT_BONUS_XP : 0);
}

/**
 * Cumulative XP needed to reach `level`.
 *
 * Level 1 starts at zero; each level n costs 50 * n * (n - 1) in total, so the
 * steps stretch as 100, 200, 300, 400… (L2 = 100, L3 = 300, L4 = 600, L5 = 1000).
 */
export function xpToReach(level: number): number {
  if (level <= 1) return 0;
  return LEVEL_FACTOR * level * (level - 1);
}

export function levelFor(totalXp: number): XpLevel {
  const xp = Number.isFinite(totalXp) ? Math.max(0, Math.floor(totalXp)) : 0;
  // Solve 50 * n * (n - 1) <= xp, then nudge for floating-point edges.
  let level = Math.max(1, Math.floor((1 + Math.sqrt(1 + (4 * xp) / LEVEL_FACTOR)) / 2));
  while (xpToReach(level + 1) <= xp) level++;
  while (xpToReach(level) > xp) level--;
  const start = xpToReach(level);
  const next = xpToReach(level + 1);
  const levelSpan = next - start;
  const intoLevel = xp - start;
  return { level, intoLevel, levelSpan, toNext: levelSpan - intoLevel };
}

export function rollJackpot(rand: () => number = Math.random): boolean {
  return rand() < JACKPOT_ODDS;
}
