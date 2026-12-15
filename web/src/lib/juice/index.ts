/**
 * Juice layer client engine: combo/fever state machine, WebAudio synth,
 * haptics and the per-device mute preference.
 *
 * Guardrail: combo, fever and jackpot rewards only count app-checked answers.
 * Self-grades pay flat XP, so the reward layer never teaches lying to the
 * scheduler. XP amounts are computed in shared/xp.ts and passed in here.
 */
export { initialJuice, reduceJuice } from './combo';
export type { JuiceState, JuiceEvent, JuiceResult } from './combo';
export { JuiceSound, YO, sound } from './sound';
export type { JuiceSoundOptions, JuiceAudio } from './sound';
export { haptic } from './haptics';
export type { HapticKind } from './haptics';
export { isMuted, setMuted, useMuted } from './mute';
export { verdictFor } from './verdict';
export type { VerdictSource, VerdictOutcome } from './verdict';
export { shouldRollJackpot, JackpotRolls } from './jackpot';
export type { JackpotRollConditions, JackpotRollOptions } from './jackpot';
