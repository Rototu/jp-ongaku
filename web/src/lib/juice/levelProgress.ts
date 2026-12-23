import { levelFor, xpToReach } from '../../../../shared/xp';

/**
 * The end state a grade response reports. Structural so tests and callers can
 * pass any XpSummary/XpGradeResult without depending on the `gained` field.
 */
export interface SessionXpEnd {
  total: number;
  level: number;
  intoLevel: number;
  levelSpan: number;
  toNext: number;
}

export interface SessionLevelProgress {
  /** Total XP before the session's earned XP (never negative). */
  startXp: number;
  /** Total XP after the session, as reported by the server. */
  endXp: number;
  startLevel: number;
  endLevel: number;
  /** True when the session crossed into a higher level. */
  crossed: boolean;
  /** Progress within the starting level at session start, 0..1. */
  startFraction: number;
  /** Progress within the ending level at session end, 0..1. */
  endFraction: number;
  /** XP remaining to the next level at session end. */
  toNext: number;
  /** XP remaining to the next level at session start (before a level-up beat). */
  startToNext: number;
}

function finiteFloor(value: number, fallback: number): number {
  return Number.isFinite(value) ? Math.floor(value) : fallback;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Turns the last grade's XP summary and the session's earned XP into the two
 * bar positions the end screen animates between. Returns null when no grade
 * returned XP data, so the bar can be hidden while the XP total stays.
 */
export function sessionLevelProgress(
  endXp: SessionXpEnd | null | undefined,
  sessionXp: number,
): SessionLevelProgress | null {
  if (!endXp) return null;

  const endTotal = Math.max(0, finiteFloor(endXp.total, 0));
  const earned = Math.max(0, finiteFloor(sessionXp, 0));
  const startXp = Math.max(0, endTotal - earned);

  const startState = levelFor(startXp);
  // The server's last response is the source of truth for the end state.
  const endLevel = Math.max(1, finiteFloor(endXp.level, startState.level));
  const levelSpan = Math.max(1, finiteFloor(endXp.levelSpan, levelFor(endTotal).levelSpan));
  const fallbackInto = Math.max(0, endTotal - xpToReach(endLevel));
  const intoLevel = Math.max(0, finiteFloor(endXp.intoLevel, fallbackInto));
  const toNext = Math.max(
    0,
    finiteFloor(endXp.toNext, Math.max(0, levelSpan - intoLevel)),
  );

  const startFraction = clamp01(
    (startXp - xpToReach(startState.level)) / Math.max(1, startState.levelSpan),
  );
  const endFraction = clamp01(intoLevel / levelSpan);
  const startToNext = Math.max(0, xpToReach(startState.level + 1) - startXp);

  return {
    startXp,
    endXp: endTotal,
    startLevel: startState.level,
    endLevel,
    crossed: endLevel > startState.level,
    startFraction,
    endFraction,
    toNext,
    startToNext,
  };
}
