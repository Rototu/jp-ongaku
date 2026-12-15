import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  haptic,
  hapticPattern,
  type HapticKind,
} from '../web/src/lib/juice/haptics';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let calls: Array<number | number[]> = [];

function installNavigator(value: unknown): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value,
  });
}

beforeEach(() => {
  calls = [];
  installNavigator({
    vibrate: (pattern: number | number[]) => {
      calls.push(pattern);
      return true;
    },
  });
});

afterEach(() => {
  if (originalNavigator) {
    Object.defineProperty(globalThis, 'navigator', originalNavigator);
  } else {
    Reflect.deleteProperty(globalThis, 'navigator');
  }
});

describe('juice haptics', () => {
  test('each kind uses the prototype pattern', () => {
    const expected: Record<HapticKind, number | number[]> = {
      pick: 8,
      correct: [20, 40, 20],
      miss: 60,
      jackpot: [40, 40, 200],
      fever: [30, 30, 30, 30, 80],
    };
    for (const kind of Object.keys(expected) as HapticKind[]) {
      haptic(kind, () => false);
    }
    expect(calls).toEqual([
      expected.pick,
      expected.correct,
      expected.miss,
      expected.jackpot,
      expected.fever,
    ]);
  });

  test('muted haptics do nothing', () => {
    haptic('jackpot', () => true);
    expect(calls).toEqual([]);
  });

  test('unsupported navigator is a no-op', () => {
    installNavigator({});
    expect(() => haptic('pick', () => false)).not.toThrow();
    expect(calls).toEqual([]);
  });

  test('a throwing vibrate is swallowed', () => {
    installNavigator({
      vibrate: () => {
        throw new Error('blocked');
      },
    });
    expect(() => haptic('fever', () => false)).not.toThrow();
  });

  test('consecutive hits inside a stage alternate patterns', () => {
    let previous = '';
    for (let combo = 1; combo <= 30; combo++) {
      const pattern = hapticPattern('correct', { combo });
      const serialized = JSON.stringify(pattern);
      expect(serialized).not.toBe(previous);
      previous = serialized;
    }
    const stageOne = [6, 7, 8, 9].map((combo) =>
      JSON.stringify(hapticPattern('correct', { combo })),
    );
    expect(stageOne[0]).not.toBe(stageOne[1]);
    expect(stageOne[1]).not.toBe(stageOne[2]);
    expect(stageOne[2]).not.toBe(stageOne[3]);
  });

  test('ordinary hits stay under 200ms and milestones under 600ms', () => {
    const total = (pattern: number | number[]) =>
      Array.isArray(pattern) ? pattern.reduce((sum, n) => sum + n, 0) : pattern;
    for (let combo = 1; combo <= 40; combo++) {
      const ordinary = hapticPattern('correct', { combo, milestone: false });
      const milestone = hapticPattern('correct', { combo, milestone: true });
      expect(total(ordinary)).toBeLessThan(200);
      expect(total(milestone)).toBeLessThan(600);
      expect(total(milestone)).toBeGreaterThan(total(ordinary));
    }
    expect(total(hapticPattern('miss', { combo: 6 }))).toBeLessThan(200);
  });

  test('haptic uses the stage cue and richer broken-stage miss', () => {
    haptic('correct', () => false, { combo: 6 });
    haptic('correct', () => false, { combo: 7 });
    haptic('correct', () => false, { combo: 5 });
    haptic('miss', () => false, { combo: 6 });
    haptic('miss', () => false, { combo: 4 });
    expect(calls[0]).not.toEqual(calls[1]);
    expect(calls[2]).toEqual([30, 35, 30, 35, 85]);
    expect(calls[3]).toEqual([45, 35, 30]);
    expect(calls[4]).toBe(60);
  });
});
