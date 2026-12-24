import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { buildLesson, rebuildLesson } from '../server/lesson/build';
import { saveLineWords, type LineWord } from '../server/lesson/line-words';
import { RECALL_UNLOCK_DAYS, unlockRecallCards } from '../server/srs/recall';
import * as srs from '../server/srs/store';
import { parsePlain } from '../server/lyrics/lrc';

/**
 * Corrections to the word behind a stretch of a lyric.
 *
 * The local lookup goes token by token, so it takes 気をつけて for 気 "spirit" and
 * つける "to attach". What was checked against the whole line has to win, survive
 * a rebuild, and cost the user nothing they earned on the wrong card.
 */

beforeEach(() => {
  _setDbForTests(new Db(':memory:'));
});

afterEach(() => {
  _setDbForTests(null);
});

async function importSong(text: string, title = 'Line Words'): Promise<number> {
  const { songId } = await buildLesson({
    title,
    artist: 'Test Artist',
    source: 'paste',
    lines: parsePlain(text),
    raw: text,
  });
  return songId;
}

interface WordRow {
  id: number;
  lemma: string;
  reading: string;
  glosses: string[];
  seenAs: string;
}

function wordsOf(songId: number): WordRow[] {
  return getDb()
    .query<Omit<WordRow, 'glosses'> & { glosses: string }, [number]>(
      `SELECT w.id, w.lemma, w.reading, w.glosses, ws.seen_as AS seenAs
       FROM word_songs ws JOIN words w ON w.id = ws.word_id WHERE ws.song_id = ? ORDER BY ws.line_id, w.id`,
    )
    .all(songId)
    .map((row) => ({ ...row, glosses: JSON.parse(row.glosses) }));
}

const lemmas = (songId: number) => wordsOf(songId).map((w) => w.lemma);

const lineId = (songId: number, idx = 0) =>
  getDb()
    .query<{ id: number }, [number, number]>('SELECT id FROM lines WHERE song_id = ? AND idx = ?')
    .get(songId, idx)!.id;

function vocabCard(lemma: string) {
  const row = getDb()
    .query<{ id: number }, [string]>(
      "SELECT c.id FROM cards c JOIN words w ON w.id = c.word_id WHERE c.kind = 'vocab' AND w.lemma = ?",
    )
    .get(lemma);
  return row && srs.getCard(row.id);
}

const correct = (text: string, line: string, headword: string | null, reading: string | null = null, meaning: string[] | null = null): LineWord => ({
  start: line.indexOf(text),
  text,
  headword,
  reading,
  meaning,
});

describe('a corrected line', () => {
  const LINE = '虹と気をつけて歩く';

  test('teaches the right words, whole, and keeps them through a rebuild', async () => {
    const song = await importSong(LINE);
    expect(lemmas(song)).toEqual(expect.arrayContaining(['気', 'つける']));

    saveLineWords(lineId(song), [correct('気をつけて', LINE, '気をつける', 'きをつける')], 'hand');
    await rebuildLesson(song);
    await rebuildLesson(song);

    expect(lemmas(song)).not.toContain('気');
    expect(lemmas(song)).not.toContain('つける');
    expect(wordsOf(song)).toContainEqual(
      expect.objectContaining({ lemma: '気をつける', reading: 'きをつける', seenAs: '気をつけて' }),
    );
    expect(vocabCard('気をつける')!.back.answer).toStartWith('to be careful');
  });

  test('takes the word filed under that spelling, not one that borrows it', async () => {
    const song = await importSong(LINE);
    saveLineWords(lineId(song), [correct('虹', LINE, '虹', 'にじ')], 'hand');
    await rebuildLesson(song);
    expect(wordsOf(song).find((w) => w.lemma === '虹')!.glosses).toEqual(['rainbow']);
  });

  test('takes a word in kana for the common one, not for a particle', async () => {
    const line = '猫のように歩く';
    const song = await importSong(line);
    saveLineWords(lineId(song), [correct('よう', line, 'よう', 'よう', ['like'])], 'hand');
    await rebuildLesson(song);
    const { glosses } = wordsOf(song).find((w) => w.lemma === 'よう')!;
    expect(glosses).toEqual(expect.arrayContaining(['like', 'appearing ...']));
  });

  test('takes a native kana word before an obscure one that sounds the same', async () => {
    const line = 'あら雨だ';
    const song = await importSong(line);
    saveLineWords(lineId(song), [correct('あら', line, 'あら', 'あら')], 'hand');
    await rebuildLesson(song);
    expect(wordsOf(song).find((w) => w.lemma === 'あら')!.glosses[0]).toBe('oh!');
  });

  test('teaches nothing where there is no word', async () => {
    const song = await importSong(LINE);
    saveLineWords(lineId(song), [correct('虹', LINE, null)], 'hand');
    await rebuildLesson(song);
    expect(wordsOf(song).some((w) => w.seenAs === '虹')).toBe(false);
  });

  test('can hold a word the dictionary does not have', async () => {
    const line = '煙ったい部屋';
    const song = await importSong(line);
    saveLineWords(lineId(song), [correct('煙ったい', line, '煙ったい', 'けむったい', ['smoky'])], 'hand');
    await rebuildLesson(song);
    expect(vocabCard('煙ったい')!.back).toMatchObject({ answer: 'smoky', reading: 'けむったい' });
  });

  test('a correction for text that is no longer there is ignored', async () => {
    const song = await importSong(LINE);
    const before = lemmas(song);
    saveLineWords(lineId(song), [{ ...correct('虹', LINE, null), start: 3 }], 'hand');
    await rebuildLesson(song);
    expect(lemmas(song)).toEqual(before);
  });

  test('checked by hand stays as it is when the model has another opinion', async () => {
    const song = await importSong(LINE);
    saveLineWords(lineId(song), [], 'hand');
    saveLineWords(lineId(song), [correct('虹', LINE, null)], 'model');
    await rebuildLesson(song);
    expect(wordsOf(song).some((w) => w.seenAs === '虹')).toBe(true);
  });
});

describe('a corrected meaning', () => {
  test('reaches a card the user added for a word below the bar', async () => {
    const line = '煙ったい部屋';
    const song = await importSong(line);
    saveLineWords(lineId(song), [correct('煙ったい', line, '型崩れ', 'かたくずれ')], 'hand');
    await rebuildLesson(song);
    const word = wordsOf(song).find((w) => w.lemma === '型崩れ')!;
    expect(vocabCard('型崩れ')).toBeNull();
    srs.enrollWord(word.id);

    saveLineWords(lineId(song), [correct('煙ったい', line, '型崩れ', 'かたくずれ', ['losing shape'])], 'hand');
    await rebuildLesson(song);
    expect(vocabCard('型崩れ')!.back.answer).toBe('losing shape');
  });

  const LINE = '息を吐く';
  const MEANING = ['to breathe out', 'to spit out', 'to vomit'];

  test('comes first on both cards and leaves the schedule alone', async () => {
    const song = await importSong(LINE);
    const { id } = vocabCard('吐く')!;
    getDb().prepare('UPDATE srs SET reps = 3, interval_days = ? WHERE card_id = ?').run(RECALL_UNLOCK_DAYS, id);
    unlockRecallCards();
    const schedule = srs.getCard(id)!.srs;

    saveLineWords(lineId(song), [correct('吐く', LINE, '吐く', 'はく', MEANING)], 'hand');
    await rebuildLesson(song);

    expect(vocabCard('吐く')).toMatchObject({ id, back: { answer: MEANING.join('; ') }, srs: schedule });
    const recall = getDb().query<{ front: string }, []>("SELECT front FROM cards WHERE kind = 'recall'").get()!;
    expect(JSON.parse(recall.front).meaning).toBe(MEANING.join('; '));
  });

  test('holds in every other song with that word', async () => {
    const song = await importSong(LINE);
    saveLineWords(lineId(song), [correct('吐く', LINE, '吐く', 'はく', MEANING)], 'hand');
    await rebuildLesson(song);
    const other = await importSong('嘘を吐く', 'Another');
    expect(wordsOf(other).find((w) => w.lemma === '吐く')!.glosses.slice(0, 3)).toEqual(MEANING);
  });
});

describe('a card for the wrong word', () => {
  const LINE = '虹を探す';
  const count = (sql: string) => getDb().query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${sql}`).get()!.n;

  async function answeredThenCorrected() {
    const song = await importSong(LINE);
    const wrong = vocabCard('探す')!;
    srs.grade(wrong.id, 4, 1000, null, { mode: 'checked', peeked: false, combo: 1, fever: false });
    saveLineWords(lineId(song), [correct('探す', LINE, null)], 'hand');
    await rebuildLesson(song);
    return { song, wrong };
  }

  test('leaves the deck but keeps the reviews and the XP', async () => {
    const { wrong } = await answeredThenCorrected();
    expect(srs.queue({ limit: 200, includeAhead: true }).map((c) => c.id)).not.toContain(wrong.id);
    expect(count('reviews')).toBe(1);
    expect(count('xp_events')).toBe(1);
  });

  test('can come back as a new card when the correction is taken back', async () => {
    const { song, wrong } = await answeredThenCorrected();
    saveLineWords(lineId(song), [], 'hand');
    await rebuildLesson(song);
    const card = vocabCard('探す')!;
    expect(card.id).not.toBe(wrong.id);
    expect(card.srs.reps).toBe(0);
  });

  test('is deleted when nobody ever answered it', async () => {
    const song = await importSong(LINE);
    const { id } = vocabCard('探す')!;
    saveLineWords(lineId(song), [correct('探す', LINE, null)], 'hand');
    const { cardsPruned } = (await rebuildLesson(song))!;
    expect(srs.getCard(id)).toBeNull();
    expect(cardsPruned).toBe(1);
  });
});

describe('a word usually written in kana', () => {
  test('is shown in kana, and an older kanji card keeps its history', async () => {
    const song = await importSong('まだここにいる');
    const word = wordsOf(song).find((w) => w.lemma === 'まだ')!;
    const card = vocabCard('まだ')!;
    // The state a library from before this rule is in.
    getDb().prepare("UPDATE words SET lemma = '未だ' WHERE id = ?").run(word.id);
    getDb().prepare('UPDATE srs SET reps = 5 WHERE card_id = ?').run(card.id);

    await rebuildLesson(song);

    expect(lemmas(song)).toContain('まだ');
    expect(lemmas(song)).not.toContain('未だ');
    expect(vocabCard('まだ')).toMatchObject({ id: card.id, front: { jp: 'まだ' }, srs: { reps: 5 } });
  });

  test.each([
    ['kana first', 'まだ来ない', '未だ来ない'],
    ['kanji first', '未だ来ない', 'まだ来ない'],
  ])('is one word however the songs spell it, %s', async (_, first, second) => {
    await importSong(first, 'First');
    await importSong(second, 'Second');
    const rows = getDb().query<{ lemma: string }, []>("SELECT lemma FROM words WHERE reading = 'まだ'").all();
    expect(rows).toEqual([{ lemma: 'まだ' }]);
  });

  test('stays in kanji when that is how the lyric has it', async () => {
    const song = await importSong('未だ来ない');
    expect(lemmas(song)).toContain('未だ');
  });
});
