/**
 * Streak stages shared by sound, haptics and the phone review UI.
 *
 * Fever, XP and the x2 multiplier rules live in combo/verdict and do not
 * depend on these names; stages only decide how the reward escalates.
 */
export type JuiceStage = 0 | 1 | 2 | 3 | 4;

export interface StageFuriganaSegment {
  text: string;
  rt: string;
}

export interface StageInfo {
  /** Stage number, same as the array index. */
  stage: JuiceStage;
  /** Japanese stage name without reading; empty for stage 0. */
  jp: string;
  /** Per-kanji readings so every kanji keeps its furigana. */
  segments: readonly StageFuriganaSegment[];
  /** Short English label shown next to the Japanese on the strip/burst. */
  en: string;
}

export const STAGE_INFO: readonly StageInfo[] = [
  { stage: 0, jp: '', segments: [], en: '' },
  {
    stage: 1,
    jp: '確変',
    segments: [
      { text: '確', rt: 'かく' },
      { text: '変', rt: 'へん' },
    ],
    en: 'Fever',
  },
  {
    stage: 2,
    jp: '激熱',
    segments: [
      { text: '激', rt: 'げき' },
      { text: '熱', rt: 'あつ' },
    ],
    en: 'Red Hot',
  },
  {
    stage: 3,
    jp: '超激熱',
    segments: [{ text: '超激熱', rt: 'ちょうげきあつ' }],
    en: 'Hyper',
  },
  {
    stage: 4,
    jp: '神',
    segments: [{ text: '神', rt: 'かみ' }],
    en: 'God Mode',
  },
];

/** The combo that opens each stage. */
export const STAGE_AT: Readonly<Record<JuiceStage, number>> = { 0: 0, 1: 5, 2: 10, 3: 15, 4: 20 };

export function stageFor(combo: number): JuiceStage {
  if (combo >= STAGE_AT[4]) return 4;
  if (combo >= STAGE_AT[3]) return 3;
  if (combo >= STAGE_AT[2]) return 2;
  if (combo >= STAGE_AT[1]) return 1;
  return 0;
}

/** Milestones are 5, 10, 15, 20, then every 10 (30, 40, ...). */
export function isMilestone(combo: number): boolean {
  return combo === 5 || combo === 10 || combo === 15 || (combo >= 20 && combo % 10 === 0);
}

export function stageInfo(stage: JuiceStage): StageInfo {
  return STAGE_INFO[stage];
}
