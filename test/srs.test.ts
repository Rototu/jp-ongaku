import { describe, expect, test } from 'bun:test';
import { interval } from '../web/src/components/bits';
import { schedule, freshState, LEECH_THRESHOLD } from '../server/srs/sm2';

const base = { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0 };
const NOW = new Date('2026-01-01T12:00:00Z');

describe('sm2 scheduling', () => {
  test('a new card comes back in 1, 2 or 4 days, by how well it was known', () => {
    expect([3, 4, 5].map((q) => schedule(base, q, NOW).intervalDays)).toEqual([1, 2, 4]);
    const r = schedule(base, 4, NOW);
    expect(r.reps).toBe(1);
    expect(r.dueAt.getTime()).toBe(NOW.getTime() + 2 * 86_400_000);
  });

  test('the second success stretches to about a week', () => {
    const once = { ...base, reps: 1, intervalDays: 2 };
    expect([3, 4, 5].map((q) => schedule(once, q, NOW).intervalDays)).toEqual([5, 6, 8]);
  });

  test('Hard, Good and Easy never show the same time', () => {
    for (const ease of [1.3, 1.7, 2.5, 3]) {
      for (const [reps, days] of [[0, 0], [1, 1], [1, 4], [2, 5], [2, 6], [2, 8], [3, 15], [4, 40], [5, 90], [6, 150]] as const) {
        const shown = [3, 4, 5].map((q) => interval(schedule({ ease, intervalDays: days, reps, lapses: 0 }, q, NOW).intervalDays));
        expect(new Set(shown).size).toBe(3);
      }
    }
  });

  test('missing a card again while relearning it is one lapse, not several', () => {
    let state = schedule({ ...base, reps: 3, intervalDays: 15 }, 0, NOW);
    const { ease } = state;
    for (let i = 0; i < 4; i++) state = schedule(state, 0, NOW);
    expect(state.lapses).toBe(1);
    expect(state.ease).toBe(ease);
    expect(state.leech).toBe(false);

    state = schedule(schedule(state, 4, NOW), 0, NOW);
    expect(state.lapses).toBe(2);
  });

  test('later successes multiply by ease', () => {
    const r = schedule({ ease: 2.5, intervalDays: 6, reps: 2, lapses: 0 }, 4, NOW);
    expect(r.intervalDays).toBeCloseTo(6 * r.ease, 5);
    expect(r.intervalDays).toBeGreaterThan(6);
  });

  test('a barely-correct answer grows more slowly than an easy one', () => {
    const hard = schedule({ ease: 2.5, intervalDays: 10, reps: 3, lapses: 0 }, 3, NOW);
    const easy = schedule({ ease: 2.5, intervalDays: 10, reps: 3, lapses: 0 }, 5, NOW);
    expect(hard.intervalDays).toBeLessThan(easy.intervalDays);
  });

  test('failing resets the interval and returns the card immediately', () => {
    const r = schedule({ ease: 2.5, intervalDays: 30, reps: 5, lapses: 0 }, 1, NOW);
    expect(r.reps).toBe(0);
    expect(r.lapses).toBe(1);
    expect(r.intervalDays).toBeLessThan(0.02); // ~10 minutes
    expect(r.dueAt.getTime()).toBeGreaterThan(NOW.getTime());
  });

  test('ease falls on failure and rises on easy answers', () => {
    expect(schedule(base, 0, NOW).ease).toBeLessThan(base.ease);
    expect(schedule(base, 5, NOW).ease).toBeGreaterThan(base.ease);
  });

  test('ease is clamped to a sane floor', () => {
    let state = { ...base };
    for (let i = 0; i < 25; i++) {
      const r = schedule(state, 0, NOW);
      state = { ease: r.ease, intervalDays: r.intervalDays, reps: r.reps, lapses: r.lapses };
    }
    expect(state.ease).toBeGreaterThanOrEqual(1.3);
  });

  test('cards flag as leeches at the lapse threshold', () => {
    const r = schedule({ ...base, reps: 1, lapses: LEECH_THRESHOLD - 1 }, 0, NOW);
    expect(r.leech).toBe(true);
  });

  test('cards below the threshold are not leeches', () => {
    const r = schedule({ ...base, lapses: 0 }, 0, NOW);
    expect(r.leech).toBe(false);
  });

  test('intervals are capped so cards never vanish for years', () => {
    const r = schedule({ ease: 3.0, intervalDays: 5000, reps: 20, lapses: 0 }, 5, NOW);
    expect(r.intervalDays).toBeLessThanOrEqual(730);
  });

  test('quality is clamped to the 0..5 range', () => {
    expect(schedule(base, 99, NOW).reps).toBe(1);
    expect(schedule(base, -5, NOW).lapses).toBe(1);
  });

  test('fresh cards are due immediately', () => {
    const s = freshState(NOW);
    expect(new Date(s.dueAt).getTime()).toBe(NOW.getTime());
    expect(s.reps).toBe(0);
    expect(s.leech).toBe(false);
  });
});
