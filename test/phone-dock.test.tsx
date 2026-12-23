import { describe, expect, test } from 'bun:test';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { checkReading } from '../shared/kana';
import type { Card } from '../shared/types';
import { shortMeaning, tileLabels } from '../web/src/views/review/meaning';
import { PhoneDock } from '../web/src/views/review/PhoneDock';

const nothing = () => {};
const card: Card = {
  id: 1,
  kind: 'vocab',
  songId: null,
  songTitle: null,
  front: { prompt: 'What does this word mean?', jp: '眠り' },
  back: { answer: 'sleep', reading: 'ねむり', furigana: [{ text: '眠', ruby: 'ねむ' }, { text: 'り', ruby: '' }] },
  srs: { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, dueAt: '', leech: false, suspended: false },
};

const dock = (props: Partial<ComponentProps<typeof PhoneDock>>): string =>
  renderToStaticMarkup(
    <PhoneDock
      card={card} options={['sleep', 'night', 'star', 'sky']} choices={[]} correctChoice="sleep" chosen={null}
      typedCheck={null} isTypedCard={false} revealed={false} missed={false} xp={null}
      preview={{ again: 0.007, hard: 1, good: 3, easy: 7 }} armed busy={false}
      onPick={nothing} onSubmitTyped={nothing} onReveal={nothing} onGrade={nothing} {...props}
    />,
  );
const buttons = (html: string) => html.match(/<button/g)?.length;

describe('phone dock', () => {
  test('offers the four picks before the answer, and no grades', () => {
    const html = dock({});
    expect(buttons(html)).toBe(4);
    expect(html).not.toContain('Good');
  });

  test('a right pick shows what it earned and all four grades', () => {
    const html = dock({ chosen: 'sleep', revealed: true, xp: 40 });
    expect(html).toContain('+40 XP');
    expect(buttons(html)).toBe(4);
    expect(html).toContain('3 days');
  });

  test('a wrong pick shows both answers and can only come back as Again', () => {
    const html = dock({ chosen: 'night', revealed: true, missed: true, xp: 1 });
    expect(html).toContain('<b data-size="l">sleep</b>');
    expect(html).toContain('<s>night</s>');
    expect(html).not.toContain('XP');
    expect(buttons(html)).toBe(1);
    expect(html).toContain('Again');
  });

  test('answers that shorten to the same text are told apart after a wrong pick too', () => {
    const [right, wrong] = ['gentle breeze over the water; calm', 'gentle breeze over the water; storm'].map((s) => `${s} that comes at night`);
    const html = dock({ options: [right, wrong], correctChoice: right, chosen: wrong, revealed: true, missed: true });
    expect(html).toContain(right);
    expect(html).toContain(`<s>${wrong}</s>`);
  });

  test('a mistyped word shows its furigana, marks the wrong kana and lets you grade yourself', () => {
    const html = dock({ options: [], isTypedCard: true, typedCheck: checkReading('ねむり', 'ねみり'), revealed: true, xp: 1 });
    expect(html).toContain('<rt>ねむ</rt>');
    expect(html).toContain('<span class="wrong">み</span>');
    expect(buttons(html)).toBe(4);
  });

  test('a self-graded card asks for the answer first, then how well you knew it', () => {
    expect(dock({ options: [] })).toContain('Show answer');
    expect(dock({ options: [], revealed: true })).toContain('How well did you know it?');
  });
});

describe('short meanings', () => {
  test('keep the first senses that fit, and never split inside brackets', () => {
    expect(shortMeaning('to lose; to miss (a chance; opportunity); to lose (a loved one)')).toBe('to lose; to miss (a chance; opportunity)');
    expect(shortMeaning('star')).toBe('star');
  });

  test('always keep the first sense, however long', () => {
    const long = 'to sink below the surface and become unable to breathe';
    expect(shortMeaning(`${long}; to drown`)).toBe(long);
  });

  test('two options that would read the same keep their full text', () => {
    const long = 'to entrust a matter to someone else';
    expect(tileLabels([`${long}; to leave`, `${long}; to deposit`, 'star; planet'])).toEqual([`${long}; to leave`, `${long}; to deposit`, 'star; planet']);
  });
});
