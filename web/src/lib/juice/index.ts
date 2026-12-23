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
export { stageFor, isMilestone, stageInfo, STAGE_INFO } from './stage';
export type { JuiceStage, StageInfo, StageFuriganaSegment } from './stage';
export { sessionLevelProgress } from './levelProgress';
export type { SessionLevelProgress, SessionXpEnd } from './levelProgress';
export {
  dareFor,
  endStageFor,
  feverBonusFor,
  feverShare,
  jackpotBonusFor,
  recordFor,
} from './endScreen';
export type {
  EndDare,
  EndStage,
  FeverShare,
  RecordResult,
} from './endScreen';
export { BeatClock, TEMPO, beatClock, now } from './beat';
export { noteTime, planCut } from './cut';
export type { Cut } from './cut';
export { JuiceSound, sound } from './sound';
export type { JuiceSoundOptions } from './sound';
export { haptic, hapticPattern } from './haptics';
export type { HapticKind, HapticCue } from './haptics';
export { isMuted, setMuted, useMuted } from './mute';
export { verdictFor } from './verdict';
export type { VerdictSource, VerdictOutcome } from './verdict';
export { shouldRollJackpot, JackpotRolls } from './jackpot';
export type { JackpotRollConditions, JackpotRollOptions } from './jackpot';
