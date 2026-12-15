import { describe, expect, test } from 'bun:test';
import {
  JackpotRolls,
  shouldRollJackpot,
  type JackpotRollConditions,
} from '../web/src/lib/juice/jackpot';

function conditions(
  overrides: Partial<JackpotRollConditions> = {},
): JackpotRollConditions {
  return {
    checked: true,
    correct: true,
    peeked: false,
    hasJackpot: true,
    ...overrides,
  };
}

describe('shouldRollJackpot', () => {
  test('only a checked, correct, unpeeked answer with jackpot data rolls', () => {
    expect(shouldRollJackpot(conditions())).toBe(true);
    expect(shouldRollJackpot(conditions({ checked: false }))).toBe(false);
    expect(shouldRollJackpot(conditions({ correct: false }))).toBe(false);
    expect(shouldRollJackpot(conditions({ peeked: true }))).toBe(false);
    expect(shouldRollJackpot(conditions({ hasJackpot: false }))).toBe(false);
  });
});

describe('JackpotRolls', () => {
  test('uses the injected rand and respects the 1/12 threshold', () => {
    const rolls = new JackpotRolls();
    const win = rolls.roll(1, conditions(), { rand: () => 0 });
    expect(win).toBe(true);

    const rolls2 = new JackpotRolls();
    const lose = rolls2.roll(1, conditions(), { rand: () => 0.5 });
    expect(lose).toBe(false);
  });

  test('does not call rand for an ineligible verdict', () => {
    const rolls = new JackpotRolls();
    let calls = 0;
    const rand = () => {
      calls++;
      return 0;
    };
    expect(rolls.roll(7, conditions({ correct: false }), { rand })).toBe(false);
    expect(rolls.roll(7, conditions(), { rand })).toBe(false);
    expect(calls).toBe(0);
    expect(rolls.decidedFor(7)).toBe(true);
  });

  test('a card is decided at most once, even across retries', () => {
    const rolls = new JackpotRolls();
    let calls = 0;
    const lose = () => {
      calls++;
      return 0.99;
    };
    expect(rolls.roll(42, conditions(), { rand: lose })).toBe(false);
    expect(rolls.roll(42, conditions(), { rand: () => 0 })).toBe(false);
    expect(calls).toBe(1);

    // A different card still gets its own roll.
    expect(rolls.roll(43, conditions(), { rand: () => 0 })).toBe(true);
    expect(rolls.roll(43, conditions(), { rand: () => 0.99 })).toBe(true);
  });

  test('a wiped-out card is never rolled again for the same id', () => {
    const rolls = new JackpotRolls();
    expect(rolls.roll(5, conditions({ peeked: true }), { rand: () => 0 })).toBe(
      false,
    );
    expect(rolls.roll(5, conditions(), { rand: () => 0 })).toBe(false);
  });

  test('force never bypasses eligibility but wins an eligible roll', () => {
    const rolls = new JackpotRolls();
    expect(
      rolls.roll(9, conditions({ peeked: true }), { rand: () => 0.99, force: true }),
    ).toBe(false);
    expect(
      rolls.roll(10, conditions(), { rand: () => 0.99, force: true }),
    ).toBe(true);
  });

  test('reset clears the once-per-card memory for a new session', () => {
    const rolls = new JackpotRolls();
    expect(rolls.roll(3, conditions(), { rand: () => 0.99 })).toBe(false);
    expect(rolls.roll(3, conditions(), { rand: () => 0 })).toBe(false);
    rolls.reset();
    expect(rolls.roll(3, conditions(), { rand: () => 0 })).toBe(true);
  });
});
