import { expect, test } from 'bun:test';
import { cardsInMinutes, estimateMinutes } from '../web/src/components/bits';

test('five minutes is ten cards, and longer sessions follow from that', () => {
  expect([5, 15, 30, 60].map(cardsInMinutes)).toEqual([10, 30, 60, 120]);
  expect([10, 30, 60, 120].map((cards) => estimateMinutes(cards))).toEqual([5, 15, 30, 60]);
});
