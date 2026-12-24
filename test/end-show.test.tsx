import { describe, expect, test } from 'bun:test';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { dareFor, recordFor, setDare } from '../web/src/lib/juice';
import { EndShow } from '../web/src/views/review/EndShow';

const nothing = () => {};
const end = (props: Partial<ComponentProps<typeof EndShow>>): string =>
  renderToStaticMarkup(
    <EndShow
      title="Sonare" notes={[1, 2, 0, 1]} answered={{ correct: 3, total: 4 }} learned={2} bestCombo={2}
      recordBefore={9} streakDays={5} xp={1234} level={null} onAgain={nothing} onDone={nothing} onStage={null} {...props}
    />,
  );
const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('the dare', () => {
  test.each([[0, 5, 1], [4, 5, 1], [5, 10, 2], [12, 15, 3], [19, 20, 4]] as const)(
    'after a best of %d, aim for ×%d',
    (best, combo, stage) => expect(dareFor(best, 30)).toEqual({ combo, stage }),
  );

  test('past God Mode the record is the target, even when it was just set', () => {
    expect(dareFor(22, 30)).toEqual({ combo: 30, stage: null });
    expect(dareFor(34, 30)).toEqual({ combo: 34, stage: null });
  });
});

describe('the dare before a set', () => {
  test.each([
    [30, 12, { combo: 12, stage: null }],
    [10, 12, { combo: 10, stage: 2 }],
    [30, 3, { combo: 20, stage: 4 }],
    [4, 0, null],
  ] as const)('%d cards against a record of %d', (cards, record, dare) => expect(setDare(cards, record)).toEqual(dare));

  test.each([
    [10, 30, 8, { combo: 15, stage: 3 }],
    [10, 12, 8, { combo: 12, stage: null }],
    [10, 12, 12, { combo: 20, stage: 4 }],
    [2, 12, 12, null],
    [10, 40, 25, null],
  ] as const)('%d cards against a record of %d, already on %d', (cards, record, combo, dare) =>
    expect(setDare(cards, record, combo)).toEqual(dare));
});

describe('the record', () => {
  test('is only new when it is beaten', () => {
    expect(recordFor(8, 5)).toEqual({ isNew: true, previous: 5 });
    expect(recordFor(8, 8)).toEqual({ isNew: false, previous: 8 });
    expect(recordFor(3, null)).toEqual({ isNew: true, previous: 0 });
    expect(recordFor(0, null)).toEqual({ isNew: false, previous: 0 });
  });
});

describe('phone end screen', () => {
  test('names the round by its best stage and dares the next one', () => {
    const html = text(end({ bestCombo: 12 }));
    expect(html).toContain('Red Hot ×12');
    expect(html).toContain('Hit ×15 next round for Hyper');
    expect(html).toContain('+1,234 XP');
  });

  test('a beaten record is stamped, next to the one it replaced', () => {
    const html = text(end({ bestCombo: 12 }));
    expect(html).toContain('New record');
    expect(html).toContain('×9Old record');
    expect(text(end({}))).toContain('×9Your record');
  });

  test('claims no record while the old one is unknown', () => {
    expect(text(end({ bestCombo: 12, recordBefore: null }))).not.toContain('New record');
  });

  test('draws one bar per card, and a miss is the shortest', () => {
    const wave = end({}).match(/ph-wave.*?<\/button>/s)![0];
    const heights = [...wave.matchAll(/height:(\d+)px/g)].map((m) => Number(m[1]));
    expect(heights).toHaveLength(4);
    expect(Math.min(...heights)).toBe(heights[2]);
  });

  test('has nothing to play when every card was retired', () => {
    expect(end({ notes: [], answered: { correct: 0, total: 0 }, bestCombo: 0 })).not.toContain('Play cut');
  });

  test('offers the stage only when the song is ready for it', () => {
    expect(end({})).not.toContain('Take the stage');
    expect(end({ onStage: nothing })).toContain('Take the stage');
  });
});
