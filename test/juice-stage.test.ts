import { describe, expect, test } from 'bun:test';
import { STAGE_INFO, isMilestone, stageFor, stageInfo } from '../web/src/lib/juice/stage';

describe('juice stages', () => {
  test('stageFor maps combo boundaries to 0-4', () => {
    for (const combo of [-3, 0, 1, 2, 3, 4]) expect(stageFor(combo)).toBe(0);
    for (const combo of [5, 6, 7, 8, 9]) expect(stageFor(combo)).toBe(1);
    for (const combo of [10, 11, 12, 13, 14]) expect(stageFor(combo)).toBe(2);
    for (const combo of [15, 16, 17, 18, 19]) expect(stageFor(combo)).toBe(3);
    for (const combo of [20, 21, 25, 30, 40, 99]) expect(stageFor(combo)).toBe(4);
  });

  test('isMilestone is 5, 10, 15, 20 then every 10', () => {
    for (let combo = 0; combo <= 4; combo++) expect(isMilestone(combo)).toBe(false);
    expect(isMilestone(5)).toBe(true);
    for (const combo of [6, 7, 8, 9]) expect(isMilestone(combo)).toBe(false);
    expect(isMilestone(10)).toBe(true);
    for (const combo of [11, 12, 13, 14]) expect(isMilestone(combo)).toBe(false);
    expect(isMilestone(15)).toBe(true);
    for (const combo of [16, 17, 18, 19]) expect(isMilestone(combo)).toBe(false);
    expect(isMilestone(20)).toBe(true);
    for (const combo of [21, 22, 23, 24, 25, 26, 27, 28, 29]) {
      expect(isMilestone(combo)).toBe(false);
    }
    for (const combo of [30, 40, 50, 70, 100]) expect(isMilestone(combo)).toBe(true);
    for (const combo of [35, 45, 55, 99]) expect(isMilestone(combo)).toBe(false);
  });

  test('stage metadata carries the stage names and kanji furigana', () => {
    expect(STAGE_INFO).toHaveLength(5);
    expect(stageInfo(0).jp).toBe('');
    expect(stageInfo(1)).toMatchObject({ jp: '確変', en: 'Fever' });
    expect(stageInfo(1).segments.map((s) => s.text).join('')).toBe('確変');
    expect(stageInfo(1).segments.map((s) => s.rt).join('')).toBe('かくへん');
    expect(stageInfo(2)).toMatchObject({ jp: '激熱' });
    expect(stageInfo(2).segments.map((s) => s.rt).join('')).toBe('げきあつ');
    expect(stageInfo(3)).toMatchObject({ jp: '超激熱' });
    expect(stageInfo(3).segments.map((s) => s.rt).join('')).toBe('ちょうげきあつ');
    expect(stageInfo(4)).toMatchObject({ jp: '神' });
    expect(stageInfo(4).segments.map((s) => s.rt).join('')).toBe('かみ');
  });
});
