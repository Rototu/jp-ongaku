import { isMuted } from './mute';
import { isMilestone, stageFor, type JuiceStage } from './stage';

export type HapticKind = 'pick' | 'correct' | 'miss' | 'jackpot' | 'fever';

export interface HapticCue {
  /** Combo after a correct answer, or the combo a miss is breaking. */
  combo?: number;
  /** Overrides the automatic milestone check. */
  milestone?: boolean;
}

/** Two alternating patterns per stage, all ordinary hits under 200ms total. */
const ORDINARY: Record<JuiceStage, readonly [number[], number[]]> = {
  0: [
    [20, 38, 18],
    [16, 32, 24],
  ],
  1: [
    [26, 34, 24],
    [18, 30, 34],
  ],
  2: [
    [20, 28, 16, 28, 30],
    [28, 30, 18, 28, 20],
  ],
  3: [
    [16, 26, 22, 26, 42],
    [24, 26, 16, 26, 38],
  ],
  4: [
    [18, 28, 16, 28, 22, 26, 36],
    [24, 28, 16, 28, 16, 28, 40],
  ],
};

const MILESTONE: Record<JuiceStage, number[]> = {
  0: [30, 35, 30, 35, 85],
  1: [30, 35, 30, 35, 85],
  2: [30, 35, 25, 30, 25, 35, 110],
  3: [24, 30, 24, 28, 28, 28, 34, 34, 130],
  4: [32, 34, 22, 28, 32, 34, 22, 28, 45, 35, 150],
};

const MILESTONE_4_ODD: number[] = [
  24, 28, 24, 28, 36, 36, 24, 28, 50, 36, 145,
];

const LEGACY: Record<HapticKind, number | number[]> = {
  pick: 8,
  correct: [20, 40, 20],
  miss: 60,
  jackpot: [40, 40, 200],
  fever: [30, 30, 30, 30, 80],
};

/** Pure pattern lookup; useful for tests and for callers that need the length. */
export function hapticPattern(kind: HapticKind, cue: HapticCue = {}): number | number[] {
  if (kind === 'miss') {
    if (cue.combo !== undefined && stageFor(cue.combo) >= 1) return [45, 35, 30];
    return LEGACY.miss;
  }
  if (kind !== 'correct' || cue.combo === undefined) return LEGACY[kind];
  const combo = Math.abs(Math.trunc(cue.combo));
  const stage = stageFor(combo);
  if (cue.milestone ?? isMilestone(combo)) {
    if (stage === 4 && Math.floor(combo / 10) % 2 === 1) return MILESTONE_4_ODD;
    return MILESTONE[stage];
  }
  return ORDINARY[stage][combo % 2];
}

export function haptic(
  kind: HapticKind,
  muted: () => boolean = isMuted,
  cue: HapticCue = {},
): void {
  try {
    if (muted()) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    navigator.vibrate(hapticPattern(kind, cue));
  } catch {
    // Vibration is optional; unsupported or blocked devices stay silent.
  }
}
