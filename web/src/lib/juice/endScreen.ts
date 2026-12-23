import { STAGE_AT, stageFor, type JuiceStage } from './stage';

function nonNegativeInt(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/** Whether this round beat the best combo ever, and what that best was before it. */
export function recordFor(
  sessionBest: number,
  previousRecord: number | null | undefined,
): { isNew: boolean; previous: number } {
  const previous = nonNegativeInt(previousRecord ?? 0);
  return { isNew: nonNegativeInt(sessionBest) > previous, previous };
}

/** What the next round is for: the next stage up, or past God Mode, the record itself. */
export type EndDare = { combo: number; stage: JuiceStage } | { combo: number; stage: null };

export function dareFor(bestCombo: number, previousRecord: number): EndDare {
  const best = nonNegativeInt(bestCombo);
  const stage = stageFor(best);
  if (stage === 4) return { combo: Math.max(best, nonNegativeInt(previousRecord)), stage: null };
  const next = (stage + 1) as JuiceStage;
  return { combo: STAGE_AT[next], stage: next };
}
