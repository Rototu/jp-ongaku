import { STAGE_AT } from './stage';

export interface JuiceState {
  combo: number;
  best: number;
  fever: boolean;
  xp: number;
}

export interface JuiceEvent {
  type: 'answer';
  mode: 'checked' | 'self';
  correct: boolean;
  peeked: boolean;
  jackpot: boolean;
  xp: number;
}

export interface JuiceResult {
  state: JuiceState;
  feverStarted: boolean;
  comboBroken: boolean;
}

/** The start of a round, on the combo the last one ended with. `best` is this round's own, so it starts over. */
export function initialJuice(combo = 0): JuiceState {
  return { combo, best: 0, fever: combo >= STAGE_AT[1], xp: 0 };
}

/**
 * Pure combo/fever/xp state machine.
 *
 * Only app-checked answers build or break the combo. A checked answer that was
 * peeked holds the combo (and never starts fever); self-grades always hold it,
 * right or wrong. XP is supplied by the caller and only accumulated here.
 *
 * `jackpot` is part of the event for completeness; whether a jackpot is allowed
 * (not peeked, card has loot) is decided by the caller.
 */
export function reduceJuice(state: JuiceState, event: JuiceEvent): JuiceResult {
  const previousCombo = state.combo;
  let combo = state.combo;
  let fever = state.fever;
  let feverStarted = false;
  let comboBroken = false;

  if (event.mode === 'self') {
    // Self-graded answers hold the combo and fever, regardless of correctness.
  } else if (!event.correct) {
    combo = 0;
    fever = false;
    comboBroken = previousCombo >= 3;
  } else if (!event.peeked) {
    combo = previousCombo + 1;
    if (!fever && combo === 5) {
      fever = true;
      feverStarted = true;
    }
  }
  // A checked, correct, peeked answer holds the combo and leaves fever alone.

  return {
    state: {
      combo,
      best: Math.max(state.best, combo),
      fever,
      xp: state.xp + event.xp,
    },
    feverStarted,
    comboBroken,
  };
}
