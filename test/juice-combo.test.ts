import { describe, expect, test } from 'bun:test';
import {
  initialJuice,
  reduceJuice,
  type JuiceEvent,
  type JuiceState,
} from '../web/src/lib/juice/combo';

function answer(overrides: Partial<JuiceEvent> = {}): JuiceEvent {
  return {
    type: 'answer',
    mode: 'checked',
    correct: true,
    peeked: false,
    jackpot: false,
    xp: 10,
    ...overrides,
  };
}

function run(state: JuiceState, events: JuiceEvent[]) {
  let current = state;
  let result = { state, feverStarted: false, comboBroken: false };
  for (const event of events) {
    result = reduceJuice(current, event);
    current = result.state;
  }
  return result;
}

describe('juice combo reducer', () => {
  test('initial state is empty', () => {
    expect(initialJuice()).toEqual({ combo: 0, best: 0, fever: false, xp: 0 });
  });

  test('a round carries on the last one: same combo, fever still on, its own best', () => {
    expect(initialJuice(4).fever).toBe(false);
    const { state } = reduceJuice(initialJuice(12), answer({}));
    expect(state).toMatchObject({ combo: 13, best: 13, fever: true });
    const missed = reduceJuice(initialJuice(12), answer({ correct: false }));
    expect(missed).toMatchObject({ comboBroken: true, state: { combo: 0, best: 0, fever: false } });
  });

  test('checked correct not peeked builds combo, best and xp', () => {
    const result = reduceJuice(initialJuice(), answer({ xp: 12 }));
    expect(result.state).toEqual({ combo: 1, best: 1, fever: false, xp: 12 });
    expect(result.feverStarted).toBe(false);
    expect(result.comboBroken).toBe(false);
  });

  test('fever starts exactly when combo reaches 5', () => {
    let state = initialJuice();
    const flags: boolean[] = [];
    expect(state.fever).toBe(false);
    for (let n = 1; n <= 6; n++) {
      const result = reduceJuice(state, answer());
      state = result.state;
      flags.push(result.feverStarted);
      expect(state.combo).toBe(n);
      expect(state.fever).toBe(n >= 5);
    }
    // Only the fifth answer (4 -> 5) starts fever.
    expect(flags).toEqual([false, false, false, false, true, false]);
    expect(state.best).toBe(6);
  });

  test('checked wrong resets combo and ends fever', () => {
    const feverish = run(initialJuice(), Array.from({ length: 5 }, () => answer())).state;
    expect(feverish.fever).toBe(true);

    const result = reduceJuice(feverish, answer({ correct: false, xp: 0 }));
    expect(result.state.combo).toBe(0);
    expect(result.state.fever).toBe(false);
    expect(result.state.best).toBe(5);
    expect(result.comboBroken).toBe(true);
    expect(result.feverStarted).toBe(false);
  });

  test('peeked correct holds combo and never starts fever', () => {
    let state = run(initialJuice(), Array.from({ length: 4 }, () => answer())).state;
    expect(state.combo).toBe(4);

    const result = reduceJuice(state, answer({ peeked: true, xp: 5 }));
    expect(result.state.combo).toBe(4);
    expect(result.state.best).toBe(4);
    expect(result.state.fever).toBe(false);
    expect(result.state.xp).toBe(state.xp + 5);
    expect(result.feverStarted).toBe(false);
    expect(result.comboBroken).toBe(false);

    const feverish = run(initialJuice(), Array.from({ length: 5 }, () => answer())).state;
    const peekedInFever = reduceJuice(feverish, answer({ peeked: true }));
    expect(peekedInFever.state.combo).toBe(5);
    expect(peekedInFever.state.fever).toBe(true);
    expect(peekedInFever.feverStarted).toBe(false);
  });

  test('peeked wrong still breaks combo because app-checked', () => {
    const state = run(initialJuice(), Array.from({ length: 3 }, () => answer())).state;
    const result = reduceJuice(state, answer({ correct: false, peeked: true, xp: 0 }));
    expect(result.state.combo).toBe(0);
    expect(result.comboBroken).toBe(true);
  });

  test('self grades hold combo and fever whether right or wrong', () => {
    const state = run(initialJuice(), Array.from({ length: 3 }, () => answer())).state;
    expect(state.combo).toBe(3);

    const selfCorrect = reduceJuice(state, answer({ mode: 'self', xp: 4 }));
    expect(selfCorrect.state.combo).toBe(3);
    expect(selfCorrect.state.fever).toBe(false);
    expect(selfCorrect.state.xp).toBe(state.xp + 4);
    expect(selfCorrect.feverStarted).toBe(false);
    expect(selfCorrect.comboBroken).toBe(false);

    const selfWrong = reduceJuice(state, answer({ mode: 'self', correct: false, xp: 4 }));
    expect(selfWrong.state.combo).toBe(3);
    expect(selfWrong.state.best).toBe(3);
    expect(selfWrong.comboBroken).toBe(false);

    const atFour = run(initialJuice(), Array.from({ length: 4 }, () => answer())).state;
    const selfAtFour = reduceJuice(atFour, answer({ mode: 'self' }));
    expect(selfAtFour.state.combo).toBe(4);
    expect(selfAtFour.state.fever).toBe(false);
    expect(selfAtFour.feverStarted).toBe(false);

    const feverish = run(initialJuice(), Array.from({ length: 5 }, () => answer())).state;
    const selfInFever = reduceJuice(feverish, answer({ mode: 'self', correct: false }));
    expect(selfInFever.state.combo).toBe(5);
    expect(selfInFever.state.fever).toBe(true);
  });

  test('best tracks the maximum ever reached', () => {
    let state = reduceJuice(initialJuice(), answer()).state;
    state = reduceJuice(state, answer()).state;
    state = reduceJuice(state, answer()).state;
    expect(state.best).toBe(3);
    state = reduceJuice(state, answer({ correct: false })).state;
    expect(state.best).toBe(3);
    expect(state.combo).toBe(0);
    state = reduceJuice(state, answer()).state;
    expect(state.best).toBe(3);
    state = reduceJuice(state, answer()).state;
    state = reduceJuice(state, answer()).state;
    state = reduceJuice(state, answer()).state;
    expect(state.combo).toBe(4);
    expect(state.best).toBe(4);
  });

  test('comboBroken only when a checked miss drops a combo of at least 3', () => {
    for (let combo = 0; combo <= 4; combo++) {
      const state: JuiceState = { combo, best: combo, fever: false, xp: 0 };
      const result = reduceJuice(state, answer({ correct: false, xp: 0 }));
      expect(result.comboBroken).toBe(combo >= 3);
      expect(result.state.combo).toBe(0);
    }
  });

  test('xp accumulates on every event and jackpot is pass-through', () => {
    let state = initialJuice();
    state = reduceJuice(state, answer({ xp: 7 })).state;
    state = reduceJuice(state, answer({ jackpot: true, xp: 50 })).state;
    state = reduceJuice(state, answer({ mode: 'self', correct: false, xp: 3 })).state;
    state = reduceJuice(state, answer({ correct: false, xp: 0 })).state;
    expect(state.xp).toBe(60);
    // jackpot flag never changes combo/fever by itself
    expect(state.combo).toBe(0);
    expect(state.fever).toBe(false);
  });
});
