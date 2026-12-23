import { describe, expect, test } from 'bun:test';
import type { Card, ReviewQueue } from '../shared/types';
import { isRepeat, repeatLabel, shuffled, withRepeat } from '../web/src/lib/session';

const card = (id: number, reps = 0) => ({ id, srs: { reps } }) as Card;
const session = (n: number): ReviewQueue => ({
  cards: Array.from({ length: n }, (_, i) => card(i)),
  previews: {},
  listening: {},
});
const PREVIEW = { hard: 1, good: 2, easy: 4 };
const ids = (s: ReviewQueue) => s.cards.map((c) => c.id);

/** Misses the card at `pos` and answers the rest, returning how many cards later it came back. */
function gap(pos: number, total: number): number {
  const next = withRepeat(session(total), pos, card(pos, 0), PREVIEW);
  expect(next.cards).toHaveLength(total + 1);
  return ids(next).lastIndexOf(pos) - pos;
}

describe('Again', () => {
  test('asks the card once more, ten cards later', () => {
    expect(gap(0, 30)).toBe(10);
    expect(gap(5, 30)).toBe(10);
  });

  test('asks it last when fewer cards are left, and at once after the last card', () => {
    expect(gap(25, 30)).toBe(5);
    expect(gap(28, 30)).toBe(2);
    expect(gap(29, 30)).toBe(1);
  });

  test('keeps every other card, in order', () => {
    const next = withRepeat(session(30), 3, card(3), PREVIEW);
    expect(ids(next).filter((id, i) => !(id === 3 && i > 3))).toEqual(ids(session(30)));
  });

  test('says on the button when that is', () => {
    expect(repeatLabel(0, 30)).toBe('in 10 cards');
    expect(repeatLabel(28, 30)).toBe('in 2 cards');
    expect(repeatLabel(29, 30)).toBe('next card');
  });

  test('brings the card back with its new schedule', () => {
    const next = withRepeat(session(30), 0, card(0, 7), PREVIEW);
    expect(next.cards[10]!.srs.reps).toBe(7);
    expect(next.previews[0]).toEqual(PREVIEW);
    expect(isRepeat(next.cards, 0)).toBe(false);
    expect(isRepeat(next.cards, 10)).toBe(true);
    expect(isRepeat(next.cards, 11)).toBe(false);
  });

  test('a repeat can be missed again', () => {
    let s = withRepeat(session(1), 0, card(0), PREVIEW);
    s = withRepeat(s, 1, card(0), PREVIEW);
    expect(ids(s)).toEqual([0, 0, 0]);
  });
});

test('shuffling keeps every option', () => {
  expect(shuffled(['a', 'b', 'c', 'd']).sort()).toEqual(['a', 'b', 'c', 'd']);
});
