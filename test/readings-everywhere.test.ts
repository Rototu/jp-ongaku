import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests } from '../server/db';
import { buildLesson } from '../server/lesson/build';
import * as srs from '../server/srs/store';
import { parsePlain } from '../server/lyrics/lrc';
import { annotateText } from '../server/nlp/annotate';

/**
 * Kanji are decorative for this user: shown, never required. Any surface that
 * displays Japanese must therefore carry a reading — ruby, romaji, or both.
 * These tests cover the surfaces that are easy to forget: the trouble-line list,
 * the mistakes report, and the Japanese quoted inside English explanations.
 *
 * Fixture lines are written by hand for these tests.
 */

const FIXTURE = ['夜空に星が光っている', '君の声を探している', '大人になっても忘れない'].join('\n');

const hasKanji = (s: string) => /[一-鿿]/.test(s);

beforeEach(() => {
  _setDbForTests(new Db(':memory:'));
});

afterEach(() => {
  _setDbForTests(null);
});

async function importFixture() {
  return buildLesson({
    title: 'Readings Fixture',
    artist: 'Test Artist',
    source: 'paste',
    lines: parsePlain(FIXTURE),
    raw: FIXTURE,
  });
}

describe('trouble lines', () => {
  test('carry ruby and romaji for the line', async () => {
    await importFixture();
    const card = srs.queue({ limit: 50, includeAhead: true }).find((c) => c.kind === 'grammar')!;
    srs.grade(card.id, 0);
    srs.grade(card.id, 0);

    const lines = srs.troubleLines();
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.furigana.length).toBeGreaterThan(0);
      expect(line.furigana.map((s) => s.text).join('')).toBe(line.text);
      expect(line.romaji.length).toBeGreaterThan(0);
      expect(hasKanji(line.romaji)).toBe(false);
    }
  });
});

describe('prose annotation', () => {
  test('kanji quoted inside an English sentence gets ruby', async () => {
    const text = 'The 已然形 (realis form) of 見回す, used with the classical particle ど.';
    const segments = await annotateText(text);

    // Nothing is lost or reordered: the segments are the sentence.
    expect(segments.map((s) => s.text).join('')).toBe(text);

    const annotated = segments.filter((s) => s.ruby);
    expect(annotated.length).toBeGreaterThan(0);
    // Every kanji in the sentence sits under a reading.
    for (const seg of segments) {
      if (hasKanji(seg.text)) expect(seg.ruby.length).toBeGreaterThan(0);
    }
    // And no reading is itself kanji.
    for (const seg of annotated) expect(hasKanji(seg.ruby)).toBe(false);
  });

  test('text without kanji comes back as one plain segment', async () => {
    expect(await annotateText('look around')).toEqual([{ text: 'look around', ruby: '' }]);
    expect(await annotateText('Contraction of 〜ている.')).toEqual([
      { text: 'Contraction of 〜ている.', ruby: '' },
    ]);
    expect(await annotateText('')).toEqual([]);
  });

  test('compounds keep the reading of the whole word', async () => {
    const segments = await annotateText('大人 means adult.');
    expect(segments[0]).toEqual({ text: '大人', ruby: 'おとな' });
  });
});

describe('mistake report', () => {
  test('word examples come with romaji', async () => {
    await importFixture();
    const vocab = srs
      .queue({ limit: 50, includeAhead: true })
      .filter((c) => c.kind === 'vocab')
      .slice(0, 4);
    // Enough failures on one part of speech to trip the report's threshold.
    for (const card of vocab) {
      srs.grade(card.id, 0);
      srs.grade(card.id, 1);
    }

    const patterns = srs.mistakePatterns();
    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns) {
      for (const example of pattern.examples) {
        expect(example.text.length).toBeGreaterThan(0);
        if (hasKanji(example.text)) {
          expect(example.romaji.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
