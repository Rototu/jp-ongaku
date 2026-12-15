import { describe, expect, test } from 'bun:test';
import {
  JACKPOT_BONUS_XP,
  JACKPOT_ODDS,
  levelFor,
  rollJackpot,
  xpFor,
  xpToReach,
  type XpFacts,
} from '../shared/xp';

const facts = (overrides: Partial<XpFacts> = {}): XpFacts => ({
  mode: 'checked',
  correct: true,
  peeked: false,
  combo: 0,
  fever: false,
  jackpot: false,
  ...overrides,
});

describe('xpFor', () => {
  test('self-grades get a flat 5 XP whatever the grade', () => {
    for (const correct of [true, false]) {
      for (const peeked of [true, false]) {
        for (const combo of [0, 3, 12]) {
          for (const fever of [true, false]) {
            for (const jackpot of [true, false]) {
              expect(
                xpFor(facts({ mode: 'self', correct, peeked, combo, fever, jackpot })),
              ).toBe(5);
            }
          }
        }
      }
    }
  });

  test('a checked wrong answer gives 1 XP even with combo, fever or jackpot', () => {
    expect(xpFor(facts({ correct: false }))).toBe(1);
    expect(
      xpFor(
        facts({
          correct: false,
          combo: 4,
          fever: true,
          jackpot: true,
        }),
      ),
    ).toBe(1);
  });

  test('a peeked correct answer gives 5 XP and no bonuses', () => {
    expect(xpFor(facts({ peeked: true }))).toBe(5);
    expect(
      xpFor(
        facts({
          peeked: true,
          combo: 5,
          fever: true,
          jackpot: true,
        }),
      ),
    ).toBe(5);
  });

  test('a checked correct answer earns 10 plus 2 per combo', () => {
    expect(xpFor(facts({ combo: 0 }))).toBe(10);
    expect(xpFor(facts({ combo: 1 }))).toBe(12);
    expect(xpFor(facts({ combo: 3 }))).toBe(16);
  });

  test('fever doubles the base and combo, jackpot adds a flat 50', () => {
    expect(xpFor(facts({ combo: 2, fever: true }))).toBe(28);
    expect(xpFor(facts({ jackpot: true }))).toBe(10 + JACKPOT_BONUS_XP);
    expect(xpFor(facts({ combo: 3, fever: true, jackpot: true }))).toBe(82);
  });
});

describe('level curve', () => {
  test('xpToReach follows 50 * n * (n - 1)', () => {
    expect(xpToReach(1)).toBe(0);
    expect(xpToReach(2)).toBe(100);
    expect(xpToReach(3)).toBe(300);
    expect(xpToReach(4)).toBe(600);
    expect(xpToReach(5)).toBe(1000);
  });

  test('level boundaries at 99/100 and 299/300 XP', () => {
    expect(levelFor(99)).toEqual({ level: 1, intoLevel: 99, levelSpan: 100, toNext: 1 });
    expect(levelFor(100)).toEqual({ level: 2, intoLevel: 0, levelSpan: 200, toNext: 200 });
    expect(levelFor(299)).toEqual({ level: 2, intoLevel: 199, levelSpan: 200, toNext: 1 });
    expect(levelFor(300)).toEqual({ level: 3, intoLevel: 0, levelSpan: 300, toNext: 300 });
  });

  test('zero and negative totals sit at the start of level 1', () => {
    expect(levelFor(0)).toEqual({ level: 1, intoLevel: 0, levelSpan: 100, toNext: 100 });
    expect(levelFor(-20)).toEqual({ level: 1, intoLevel: 0, levelSpan: 100, toNext: 100 });
  });

  test('a total deep on the curve lands on the right level', () => {
    expect(levelFor(1000).level).toBe(5);
    expect(levelFor(999)).toEqual({ level: 4, intoLevel: 399, levelSpan: 400, toNext: 1 });
  });
});

describe('rollJackpot', () => {
  test('odds are 1 in 12 and the roll is strictly below them', () => {
    expect(JACKPOT_ODDS).toBe(1 / 12);
    expect(rollJackpot(() => 0)).toBe(true);
    expect(rollJackpot(() => JACKPOT_ODDS - 1e-9)).toBe(true);
    expect(rollJackpot(() => JACKPOT_ODDS)).toBe(false);
    expect(rollJackpot(() => 0.999)).toBe(false);
  });

  test('the injected rand is called once per roll', () => {
    let calls = 0;
    rollJackpot(() => {
      calls++;
      return 0.5;
    });
    expect(calls).toBe(1);
  });
});
