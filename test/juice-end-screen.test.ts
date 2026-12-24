import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  sessionLevelProgress,
  type SessionXpEnd,
} from '../web/src/lib/juice/levelProgress';
import { SessionComplete } from '../web/src/views/review/SessionComplete';

const endXp = (
  total: number,
  level: number,
  intoLevel: number,
  levelSpan: number,
  toNext: number,
): SessionXpEnd => ({ total, level, intoLevel, levelSpan, toNext });

describe('session level progress', () => {
  test('same-level session fills from its starting point to the end', () => {
    const progress = sessionLevelProgress(endXp(180, 2, 80, 200, 120), 40);
    expect(progress).toEqual({
      startXp: 140,
      endXp: 180,
      startLevel: 2,
      endLevel: 2,
      crossed: false,
      startFraction: 0.2,
      endFraction: 0.4,
      toNext: 120,
      startToNext: 160,
    });
  });

  test('a session that crossed a level fills to full and restarts on the new level', () => {
    const progress = sessionLevelProgress(endXp(330, 3, 30, 300, 270), 80);
    expect(progress).toEqual({
      startXp: 250,
      endXp: 330,
      startLevel: 2,
      endLevel: 3,
      crossed: true,
      startFraction: 0.75,
      endFraction: 0.1,
      toNext: 270,
      startToNext: 50,
    });
  });

  test('no xp data hides the bar', () => {
    expect(sessionLevelProgress(null, 120)).toBeNull();
    expect(sessionLevelProgress(undefined, 120)).toBeNull();
  });

  test('session XP larger than the reported total clamps the start at zero', () => {
    const progress = sessionLevelProgress(endXp(30, 1, 30, 100, 70), 500);
    expect(progress?.startXp).toBe(0);
    expect(progress?.startFraction).toBe(0);
    expect(progress?.crossed).toBe(false);
  });
});

describe('end screen rendered buttons', () => {
  const render = (songId?: number) =>
    renderToStaticMarkup(
      createElement(SessionComplete, {
        answered: { correct: 4, total: 4 },
        learned: 1,
        songId,
        sessionXp: 40,
        onAgain: () => {},
        onDone: () => {},
        onOpenSong: songId ? () => {} : undefined,
      }),
    );

  test('no song renders exactly one Another round and no stage button', () => {
    const html = render();
    expect(html.match(/Another round/g)).toHaveLength(1);
    expect(html).toContain('That’s enough');
    expect(html).not.toContain('Take the stage');
  });

  test('song at >=70% renders Take the stage next to Another round', () => {
    const html = render(14);
    expect(html.match(/Another round/g)).toHaveLength(1);
    expect(html).toContain('Take the stage');
    expect(html).toContain('That’s enough');
  });

  test('song below 70% locks stage mode and renders one Another round', () => {
    const low = renderToStaticMarkup(
      createElement(SessionComplete, {
        answered: { correct: 2, total: 4 },
        learned: 1,
        songId: 14,
        sessionXp: 40,
        onAgain: () => {},
        onDone: () => {},
        onOpenSong: () => {},
      }),
    );
    expect(low).not.toContain('Take the stage');
    expect(low.match(/Another round/g)).toHaveLength(1);
  });

  test('desktop keeps the plain XP line and hides phone juice UI', () => {
    const html = render();
    expect(html).toContain('+40 XP');
    expect(html).not.toContain('Play cut');
  });
});
