import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { haptic, type HapticKind } from '../web/src/lib/juice/haptics';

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
});
