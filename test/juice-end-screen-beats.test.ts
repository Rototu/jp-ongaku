import { describe, expect, test } from 'bun:test';
import {
  dareFor,
  endStageFor,
  feverBonusFor,
  feverShare,
  jackpotBonusFor,
  recordFor,
} from '../web/src/lib/juice/endScreen';
import type { JuiceStage } from '../web/src/lib/juice/stage';
import {
  COMBO_BONUS_XP,
  CORRECT_XP,
  JACKPOT_BONUS_XP,
  xpFor,
  type XpFacts,
} from '../shared/xp';

const facts = (over: Partial<XpFacts> = {}): XpFacts => ({
  mode: 'checked',
  correct: true,
  peeked: false,
  combo: 0,
  fever: false,
  jackpot: false,
  ...over,
});

describe('end screen stage choice', () => {
  const stages: [number, JuiceStage, string][] = [
    [0, 0, 'Set finished.'],
    [4, 0, 'Set finished.'],
    [5, 1, 'Fever run!'],
    [9, 1, 'Fever run!'],
    [10, 2, 'Red hot!'],
    [14, 2, 'Red hot!'],
    [15, 3, 'HYPER!'],
    [19, 3, 'HYPER!'],
    [20, 4, 'GODLIKE!'],
    [25, 4, 'GODLIKE!'],
  ];

  test.each(stages)('combo %d uses stage %d and headline %s', (combo, stage, headline) => {
    const result = endStageFor(combo);
    expect(result.stage).toBe(stage);
    expect(result.headline).toBe(headline);
    if (stage === 0) {
      expect(result.particleCount).toBe(0);
      expect(result.shake).toBe(false);
      expect(result.flash).toBe(false);
    } else {
      expect(result.particleCount).toBeGreaterThan(0);
      expect(result.info.en.length).toBeGreaterThan(0);
      expect(result.info.segments.every((segment) => segment.rt.length > 0)).toBe(true);
    }
  });

  test('particles rise with each stage and RED HOT+ shakes and flashes', () => {
    const counts = [0, 5, 10, 15, 20].map((combo) => endStageFor(combo).particleCount);
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i]).toBeGreaterThan(counts[i - 1]);
    }
    expect(endStageFor(9).shake).toBe(false);
    expect(endStageFor(9).flash).toBe(false);
    expect(endStageFor(10).shake).toBe(true);
    expect(endStageFor(10).flash).toBe(true);
  });
});

describe('end screen fever share', () => {
  test('fever bonus is the extra base XP and never includes the jackpot', () => {
    const f = facts({ combo: 10, fever: true });
    expect(feverBonusFor(f)).toBe(CORRECT_XP + COMBO_BONUS_XP * 10);
    expect(jackpotBonusFor(f)).toBe(0);
    expect(feverBonusFor(f)).toBe(xpFor(f) / 2);
  });

  test('fever share splits fever and jackpot separately', () => {
    const f = facts({ combo: 10, fever: true, jackpot: true });
    const fever = feverBonusFor(f);
    const jackpot = jackpotBonusFor(f);
    const total = xpFor(f);
    expect(fever).toBe(30);
    expect(jackpot).toBe(JACKPOT_BONUS_XP);
    expect(total).toBe(110);
    expect(feverShare(total, fever, jackpot)).toEqual({
      totalXp: 110,
      feverXp: 30,
      jackpotXp: 50,
      regularXp: 30,
    });
  });

  test('fever share without a jackpot has a zero jackpot line', () => {
    const f = facts({ combo: 4, fever: true });
    const total = xpFor(f);
    expect(feverShare(total, feverBonusFor(f), jackpotBonusFor(f))).toEqual({
      totalXp: 36,
      feverXp: 18,
      jackpotXp: 0,
      regularXp: 18,
    });
  });

  test('no fever, self-grades, wrong and peeked answers earn no fever bonus', () => {
    expect(feverBonusFor(facts({ combo: 8, fever: false }))).toBe(0);
    expect(feverBonusFor(facts({ mode: 'self', fever: true, combo: 8 }))).toBe(0);
    expect(feverBonusFor(facts({ correct: false, fever: true, combo: 8 }))).toBe(0);
    expect(feverBonusFor(facts({ peeked: true, fever: true, combo: 8 }))).toBe(0);
  });

  test('a jackpot is only counted when it was actually awarded', () => {
    expect(jackpotBonusFor(facts({ jackpot: true }))).toBe(JACKPOT_BONUS_XP);
    expect(jackpotBonusFor(facts({ mode: 'self', jackpot: true }))).toBe(0);
    expect(jackpotBonusFor(facts({ peeked: true, jackpot: true }))).toBe(0);
    expect(feverShare(20, 30, 50)).toEqual({
      totalXp: 20,
      feverXp: 20,
      jackpotXp: 0,
      regularXp: 0,
    });
  });
});

describe('end screen record logic', () => {
  test('beating the previous record is a new record', () => {
    expect(recordFor(8, 5)).toEqual({ kind: 'new', record: 8, sessionBest: 8 });
    expect(recordFor(12, 12 - 1)).toEqual({ kind: 'new', record: 12, sessionBest: 12 });
  });

  test('tying or missing the previous record keeps the existing record', () => {
    expect(recordFor(8, 8)).toEqual({ kind: 'existing', record: 8, sessionBest: 8 });
    expect(recordFor(7, 12)).toEqual({ kind: 'existing', record: 12, sessionBest: 7 });
  });

  test('no record yet is quiet until a streak is set', () => {
    expect(recordFor(0, 0)).toEqual({ kind: 'none', record: 0, sessionBest: 0 });
    expect(recordFor(0, null)).toEqual({ kind: 'none', record: 0, sessionBest: 0 });
    expect(recordFor(3, null)).toEqual({ kind: 'new', record: 3, sessionBest: 3 });
    expect(recordFor(4, 0)).toEqual({ kind: 'new', record: 4, sessionBest: 4 });
  });
});

describe('end screen dare', () => {
  test('chases the next stage when it is close', () => {
    expect(dareFor({ bestCombo: 7, record: 0 })).toEqual({
      kind: 'stage',
      text: '×3 more to reach RED HOT',
      label: 'Go for RED HOT ▸',
      targetStage: 2,
    });
    expect(dareFor({ bestCombo: 12, record: 0 })).toEqual({
      kind: 'stage',
      text: '×3 more to reach HYPER',
      label: 'Go for HYPER ▸',
      targetStage: 3,
    });
    expect(dareFor({ bestCombo: 18, record: 30 })).toEqual({
      kind: 'stage',
      text: '×2 more to reach GOD MODE',
      label: 'Go for GOD MODE ▸',
      targetStage: 4,
    });
  });

  test('beats a reachable record otherwise', () => {
    expect(dareFor({ bestCombo: 10, record: 12 })).toEqual({
      kind: 'record',
      text: 'Beat your record ×12',
      label: 'Beat ×12 ▸',
      record: 12,
    });
    expect(dareFor({ bestCombo: 20, record: 20 })).toEqual({
      kind: 'record',
      text: 'Beat your record ×20',
      label: 'Beat ×20 ▸',
      record: 20,
    });
  });

  test('a new peak chases the next milestone instead of repeating the record', () => {
    expect(dareFor({ bestCombo: 20, record: 19 })).toEqual({
      kind: 'keep',
      text: 'Next milestone ×25',
      label: 'Go for ×25 ▸',
    });
    expect(dareFor({ bestCombo: 16, record: 15 })).toEqual({
      kind: 'keep',
      text: 'Next milestone ×20',
      label: 'Go for ×20 ▸',
    });
  });

  test('keeps the fever going when neither is in reach', () => {
    expect(dareFor({ bestCombo: 11, record: 40 })).toEqual({
      kind: 'keep',
      text: 'Keep the fever going',
      label: 'Keep the fever going ▸',
    });
    expect(dareFor({ bestCombo: 0, record: 0 })).toEqual({
      kind: 'keep',
      text: 'Keep the fever going',
      label: 'Keep the fever going ▸',
    });
  });
});
