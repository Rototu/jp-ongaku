import {
  COMBO_BONUS_XP,
  CORRECT_XP,
  JACKPOT_BONUS_XP,
  type XpFacts,
} from '../../../../shared/xp';
import { STAGE_INFO, stageFor, type JuiceStage, type StageInfo } from './stage';

export interface FeverShare {
  totalXp: number;
  feverXp: number;
  jackpotXp: number;
  regularXp: number;
}

export function feverBonusFor(facts: XpFacts): number {
  if (facts.mode !== 'checked' || !facts.correct || facts.peeked || !facts.fever) return 0;
  return CORRECT_XP + COMBO_BONUS_XP * Math.max(0, facts.combo);
}

export function jackpotBonusFor(facts: XpFacts): number {
  if (facts.mode !== 'checked' || !facts.correct || facts.peeked || !facts.jackpot) return 0;
  return JACKPOT_BONUS_XP;
}

function nonNegativeInt(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

export function feverShare(
  sessionXp: number,
  feverXp: number,
  jackpotXp: number,
): FeverShare {
  const totalXp = nonNegativeInt(sessionXp);
  const fever = Math.min(totalXp, nonNegativeInt(feverXp));
  const jackpot = Math.min(Math.max(0, totalXp - fever), nonNegativeInt(jackpotXp));
  return {
    totalXp,
    feverXp: fever,
    jackpotXp: jackpot,
    regularXp: Math.max(0, totalXp - fever - jackpot),
  };
}

export interface RecordResult {
  kind: 'new' | 'existing' | 'none';
  record: number;
  sessionBest: number;
}

export function recordFor(
  sessionBest: number,
  previousRecord: number | null | undefined,
): RecordResult {
  const best = nonNegativeInt(sessionBest);
  const previous = nonNegativeInt(previousRecord ?? 0);
  if (best > previous) return { kind: 'new', record: best, sessionBest: best };
  const record = Math.max(previous, best);
  return { kind: record > 0 ? 'existing' : 'none', record, sessionBest: best };
}

export interface EndStage {
  stage: JuiceStage;
  info: StageInfo;
  headline: string;
  particleCount: number;
  shake: boolean;
  flash: boolean;
}

const HEADLINES: Record<JuiceStage, string> = {
  0: 'Set finished.',
  1: 'Fever run!',
  2: 'Red hot!',
  3: 'HYPER!',
  4: 'GODLIKE!',
};

const PARTICLES: Record<JuiceStage, number> = { 0: 0, 1: 14, 2: 22, 3: 30, 4: 42 };

export function endStageFor(bestCombo: number): EndStage {
  const stage = stageFor(Math.max(0, nonNegativeInt(bestCombo)));
  return {
    stage,
    info: STAGE_INFO[stage],
    headline: HEADLINES[stage],
    particleCount: PARTICLES[stage],
    shake: stage >= 2,
    flash: stage >= 2,
  };
}

type DareKind = 'stage' | 'record' | 'keep';

export interface EndDare {
  kind: DareKind;
  text: string;
  label: string;
  targetStage?: JuiceStage;
  record?: number;
}

const NEXT_STAGE_AT: readonly number[] = [5, 10, 15, 20];
const STAGE_DARE_GAP = 3;
const RECORD_DARE_GAP = 10;

export function dareFor({
  bestCombo,
  record,
}: {
  bestCombo: number;
  record: number;
}): EndDare {
  const combo = nonNegativeInt(bestCombo);
  const stage = stageFor(combo);
  if (stage < 4) {
    const targetStage = (stage + 1) as JuiceStage;
    const gap = NEXT_STAGE_AT[stage] - combo;
    if (gap > 0 && gap <= STAGE_DARE_GAP) {
      const en = STAGE_INFO[targetStage].en;
      return {
        kind: 'stage',
        text: `×${gap} more to reach ${en}`,
        label: `Go for ${en} ▸`,
        targetStage,
      };
    }
  }
  const bestRecord = nonNegativeInt(record);
  if (bestRecord < combo) {
    const next = Math.ceil((combo + 1) / 5) * 5;
    return { kind: 'keep', text: `Next milestone ×${next}`, label: `Go for ×${next} ▸` };
  }
  if (bestRecord > 0 && bestRecord >= combo && bestRecord - combo <= RECORD_DARE_GAP) {
    return {
      kind: 'record',
      text: `Beat your record ×${bestRecord}`,
      label: `Beat ×${bestRecord} ▸`,
      record: bestRecord,
    };
  }
  return { kind: 'keep', text: 'Keep the fever going', label: 'Keep the fever going ▸' };
}
