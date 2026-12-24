import type { GradePreview, SrsState } from './types';

/**
 * SM-2 spaced repetition, as used by SuperMemo and Anki's classic scheduler.
 *
 * Quality scale (what the UI maps its buttons onto):
 *   0 blackout (Again) · 1 wrong · 2 wrong but familiar ·
 *   3 correct with effort (Hard) · 4 correct (Good) · 5 instant (Easy)
 * Anything below 3 is a miss: the interval resets and the card comes back
 * today.
 */

/** Lapses at or above this mark a card as a leech and route it to drills. */
export const LEECH_THRESHOLD = 3;

const MIN_EASE = 1.3;
const MAX_EASE = 3.0;

/**
 * Days until the next review after the first and the second success, and what
 * later intervals are multiplied by on top of the ease. `max` keeps an easy card
 * from vanishing for years. Every grade has its own step, so no two buttons ever
 * do the same thing.
 */
const STEPS = {
  hard: { first: 1, second: 5, factor: 0.8, max: 545 },
  good: { first: 2, second: 6, factor: 1, max: 640 },
  easy: { first: 4, second: 8, factor: 1.3, max: 730 },
} as const;
/** How soon a lapsed card returns, in days (10 minutes). */
const RELEARN_INTERVAL = 10 / (60 * 24);
/** Misses closer together than this, in days, belong to one sitting. */
const SITTING = 6 / 24;

export interface ScheduleInput {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  /** When the card was due. After a miss, that is minutes after the miss. */
  dueAt?: Date;
}

export interface ScheduleResult {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  dueAt: Date;
  leech: boolean;
}

export function freshState(now: Date = new Date()): SrsState {
  return {
    ease: 2.5,
    intervalDays: 0,
    reps: 0,
    lapses: 0,
    dueAt: now.toISOString(),
    leech: false,
    suspended: false,
  };
}

export function schedule(
  state: ScheduleInput,
  quality: number,
  now: Date = new Date(),
): ScheduleResult {
  const q = Math.max(0, Math.min(5, Math.round(quality)));

  // A missed card is asked again within minutes. Missing it once more is the same
  // forgetting, so it is not counted twice: three misses in one sitting would
  // otherwise make any new card a leech. On another day it counts.
  const missedAgain =
    q < 3 &&
    state.reps === 0 &&
    state.lapses > 0 &&
    state.dueAt !== undefined &&
    now.getTime() - state.dueAt.getTime() < SITTING * 86_400_000;

  // SM-2's ease adjustment, on every other answer.
  let ease = missedAgain
    ? state.ease
    : state.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  ease = Math.min(MAX_EASE, Math.max(MIN_EASE, ease));

  let reps = state.reps;
  let lapses = state.lapses;
  let intervalDays: number;

  if (q < 3) {
    if (!missedAgain) lapses += 1;
    reps = 0;
    intervalDays = RELEARN_INTERVAL;
  } else {
    reps += 1;
    const step = q === 3 ? STEPS.hard : q === 4 ? STEPS.good : STEPS.easy;
    if (reps === 1) intervalDays = step.first;
    else if (reps === 2) intervalDays = step.second;
    else intervalDays = state.intervalDays * ease * step.factor;
    intervalDays = Math.min(step.max, Math.max(1, intervalDays));
  }

  const dueAt = new Date(now.getTime() + intervalDays * 86_400_000);

  return { ease, intervalDays, reps, lapses, dueAt, leech: lapses >= LEECH_THRESHOLD };
}

/** What each passing grade would set, in days. */
export function previewOf(state: ScheduleInput): GradePreview {
  return {
    hard: schedule(state, 3).intervalDays,
    good: schedule(state, 4).intervalDays,
    easy: schedule(state, 5).intervalDays,
  };
}

/** Days until due; negative means overdue. */
export function daysUntil(dueAt: string, now: Date = new Date()): number {
  return (new Date(dueAt).getTime() - now.getTime()) / 86_400_000;
}

/** Cards with an interval past this are "mature" in the stats panel. */
export const MATURE_DAYS = 21;
