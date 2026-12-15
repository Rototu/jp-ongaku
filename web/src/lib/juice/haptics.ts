import { isMuted } from './mute';

export type HapticKind = 'pick' | 'correct' | 'miss' | 'jackpot' | 'fever';

const PATTERNS: Record<HapticKind, number | number[]> = {
  pick: 8,
  correct: [20, 40, 20],
  miss: 60,
  jackpot: [40, 40, 200],
  fever: [30, 30, 30, 30, 80],
};

export function haptic(kind: HapticKind, muted: () => boolean = isMuted): void {
  try {
    if (muted()) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    // Vibration is optional; unsupported or blocked devices stay silent.
  }
}
