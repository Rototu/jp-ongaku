import { describe, expect, test } from 'bun:test';
import { BeatClock, TEMPO } from '../web/src/lib/juice/beat';
import { planCut } from '../web/src/lib/juice/cut';
import type { JuiceStage } from '../web/src/lib/juice/stage';

const STAGES: JuiceStage[] = [0, 1, 2, 3, 4];
const run = (cards: number) => Array.from({ length: cards }, (_, i) => i + 1);

describe('BeatClock', () => {
  test('a right answer lands on a beat, whenever it comes', () => {
    const clock = new BeatClock(0);
    for (const t of [0.31, 1.07, 1.9, 4.444]) {
      clock.hit(4, t);
      expect(clock.beat(t)).toBe(Math.round(clock.beat(t)));
    }
    expect(clock.beat(4.444 + TEMPO[4]) - clock.beat(4.444)).toBeCloseTo(1);
  });

  test('light sticks are forward on the beat and behind the shoulder before it', () => {
    const clock = new BeatClock(0);
    for (const beat of [1, 2, 3]) {
      expect(clock.chop(beat * TEMPO[0])).toBeGreaterThan(0.9);
      expect(clock.chop((beat + 0.7) * TEMPO[0])).toBeLessThan(-0.9);
    }
  });

  test('the slam takes under a tenth of a second at God Mode', () => {
    const clock = new BeatClock(0);
    clock.hit(4, 0);
    expect(clock.chop(2 * TEMPO[4] - 0.095)).toBeLessThan(-0.9);
    expect(clock.chop(2 * TEMPO[4])).toBeGreaterThan(0.9);
  });

  test('nothing jumps when an answer moves the beat', () => {
    const moves = (clock: BeatClock, t: number) => [clock.sway(t), clock.chop(t), clock.chop(t, true)];
    const clock = new BeatClock(0);
    for (const t of [0.13, 0.22, 0.47, 0.71, 1.33]) {
      const before = moves(clock, t);
      clock.hit(3, t);
      moves(clock, t).forEach((angle, i) => expect(angle).toBeCloseTo(before[i], 6));
    }
  });

  test('a moved beat is back in step before the next one', () => {
    const moved = new BeatClock(0);
    moved.hit(0, 0.2);
    const steady = new BeatClock(0.2);
    const later = 0.2 + TEMPO[0] * 0.95;
    expect(moved.beat(later)).toBeCloseTo(steady.beat(later));
    expect(moved.chop(later)).toBeCloseTo(steady.chop(later), 4);
    expect(moved.sway(later)).toBeCloseTo(steady.sway(later), 4);
  });

  test('a miss drops back to the opening tempo without a jump or a pump', () => {
    const clock = new BeatClock();
    clock.hit(4, 0);
    const before = { beat: clock.beat(3.1), sway: clock.sway(3.1) };
    clock.rest(3.1);
    expect(clock.beat(3.1)).toBeCloseTo(before.beat, 9);
    expect(clock.sway(3.1)).toBeCloseTo(before.sway, 9);
    expect(clock.beat(3.1 + TEMPO[0]) - clock.beat(3.1)).toBeCloseTo(1, 9);
    expect(clock.pump(3.1)).toBeLessThan(0.01);
  });

  test('the beams change sides on every beat', () => {
    const clock = new BeatClock(0);
    const sides = [0, 1, 2, 3].map((beat) => Math.sign(clock.sway((beat + 0.3) * TEMPO[0])));
    expect(sides).toEqual([-1, 1, -1, 1]);
  });

  test('a hit pumps at once and fades within half a second', () => {
    const clock = new BeatClock(0);
    clock.hit(2, 3);
    expect(clock.pump(3)).toBe(1);
    expect(clock.pump(3.5)).toBeLessThan(0.05);
    clock.drop(4);
    expect(clock.pump(4)).toBe(1);
  });

  test('beat 0 of a cut falls on its start', () => {
    const clock = new BeatClock(0);
    const cut = planCut(run(20));
    clock.startCut(cut, 5.1, 5);
    expect(clock.beat(5.1)).toBeCloseTo(0);
    expect(clock.beat(5.1 + cut.dropBeat * cut.beat)).toBeCloseTo(cut.dropBeat);
    expect(clock.pump(5)).toBe(0);
    expect(clock.pump(5.1)).toBe(1);
  });
});

describe('planCut', () => {
  test('better rounds play faster', () => {
    const beats = [3, 5, 10, 15, 20].map((best) => planCut(run(best)).beat);
    expect(beats).toEqual(STAGES.map((stage) => TEMPO[stage]));
    expect([...beats].sort((a, b) => b - a)).toEqual(beats);
  });

  test('the stage is the best the round reached, not where it ended', () => {
    expect(planCut([...run(12), 0, 1]).stage).toBe(2);
    expect(planCut([0, 0]).stage).toBe(0);
  });

  test('no round of up to 30 cards outstays eight seconds', () => {
    for (let cards = 1; cards <= 30; cards++) {
      expect(planCut(run(cards)).seconds).toBeLessThan(8);
      expect(planCut(Array(cards).fill(0)).seconds).toBeLessThan(8);
    }
    expect(planCut(run(29)).seconds).toBeLessThan(6.5);
  });
});
