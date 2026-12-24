import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { buildLesson, rebuildLesson } from '../server/lesson/build';
import { saveLineWords, type LineWord } from '../server/lesson/line-words';
import { RECALL_UNLOCK_DAYS, unlockRecallCards } from '../server/srs/recall';
import { repairIterationMarks } from '../server/lesson/backfill-cards';
import { rescopeGrammarCards } from '../server/lesson/rescope-grammar';
import { pruneMismatchedGrammarCards } from '../server/lesson/regrade-grammar';
import { dict } from '../server/dict';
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
  test('goes from every card when it is taken back', async () => {
    const line = '息を吐く';
    const song = await importSong(line);
    const { id } = vocabCard('吐く')!;
    getDb().prepare('UPDATE srs SET reps = 3, interval_days = ? WHERE card_id = ?').run(RECALL_UNLOCK_DAYS, id);
    saveLineWords(lineId(song), [correct('吐く', line, '吐く', 'はく', ['to breathe out, slowly and at length'])], 'hand');
    await rebuildLesson(song);
    unlockRecallCards();
    saveLineWords(lineId(song), [], 'hand');
    await rebuildLesson(song);
    const faces = getDb().query<{ front: string; back: string }, []>('SELECT front, back FROM cards WHERE word_id IS NOT NULL').all();
    expect(JSON.stringify([faces, wordsOf(song)])).not.toContain('at length');
  });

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

describe('a song imported again', () => {
  const importAgain = (lines: string[], youtubeId?: string) =>
    buildLesson({
      title: 'Line Words',
      artist: 'Test Artist',
      source: 'paste',
      lines: lines.map((text, i) => ({ text, timeMs: i * 5000 })),
      raw: lines.join('\n'),
      youtubeId,
    });

  test('keeps its timings and its listening cards when the import has no timings', async () => {
    const { songId: song } = await importAgain(['虹を探す', '猫がいる'], 'abc123');
    const listening = () =>
      getDb().query<{ id: number }, [number]>("SELECT id FROM cards WHERE kind = 'listening' AND song_id = ?").all(song);
    const before = listening();
    for (const { id } of before) srs.grade(id, 4, 1000);
    await importSong('虹を探す\n猫がいる');
    expect(listening()).toEqual(before);
    expect(srs.getCard(before[0].id)!.srs.reps).toBe(1);
  });

  test('takes its corrections along when the lines move', async () => {
    const line = '虹と気をつけて歩く';
    const { songId: song } = await importAgain([line, '猫がいる']);
    saveLineWords(lineId(song), [correct('気をつけて', line, '気をつける', 'きをつける')], 'hand');
    await rebuildLesson(song);
    const { id } = vocabCard('気をつける')!;

    await importAgain(['新しい朝が来た', line, '猫がいる']);

    expect(vocabCard('気をつける')!.id).toBe(id);
    expect(lemmas(song)).not.toContain('気');
    const checked = getDb().query<{ line_id: number }, []>('SELECT line_id FROM line_words').all();
    expect(checked).toEqual([{ line_id: lineId(song, 1) }]);
  });

  test('keeps its video and its listening cards when the import names none', async () => {
    const { songId: song } = await importAgain(['虹を探す'], 'abc123');
    const listening = () =>
      getDb().query<{ id: number }, [number]>("SELECT id FROM cards WHERE kind = 'listening' AND song_id = ?").all(song);
    const before = listening();
    expect(before).toHaveLength(1);
    await importAgain(['虹を探す']);
    expect(listening()).toEqual(before);
  });
});

test('the repair at start-up leaves corrections in place', async () => {
  const line = '時々気をつけて歩く';
  const song = await importSong(line);
  saveLineWords(lineId(song), [correct('気をつけて', line, '気をつける', 'きをつける')], 'hand');
  await rebuildLesson(song);
  expect(await repairIterationMarks()).toEqual({ lines: 0, cards: 0 });
});

describe('a card that is taken out', () => {
  test('is never mistaken for a card in use', async () => {
    const song = await importSong('窓が開いていない');
    const grammar = getDb().query<{ id: number }, []>("SELECT id FROM cards WHERE kind = 'grammar'").all();
    expect(grammar.length).toBeGreaterThan(0);
    for (const { id } of grammar) srs.grade(id, 4, 1000);
    getDb().prepare("UPDATE lines SET text = '猫を見た' WHERE song_id = ?").run(song);
    await rebuildLesson(song);

    rescopeGrammarCards();
    pruneMismatchedGrammarCards();
    expect((await rebuildLesson(song))!.cardsPruned).toBe(0);
    expect(getDb().query<{ n: number }, []>('SELECT COUNT(*) AS n FROM reviews').get()!.n).toBe(grammar.length);

    getDb().prepare("UPDATE lines SET text = '窓が開いていない' WHERE song_id = ?").run(song);
    await rebuildLesson(song);
    rescopeGrammarCards();
    const back = getDb().query<{ id: number }, [number]>("SELECT id FROM cards WHERE kind = 'grammar' AND song_id = ?").all(song);
    expect(back).toHaveLength(grammar.length);
  });

  test('moves to another song that has the word', async () => {
    const a = await importSong('猫を探す', 'A');
    const b = await importSong('猫が歩く', 'B');
    const { id } = vocabCard('猫')!;
    saveLineWords(lineId(a), [correct('猫', '猫を探す', null)], 'hand');
    await rebuildLesson(a);
    expect(vocabCard('猫')).toMatchObject({ id, songId: b, lineId: lineId(b) });
  });

  test('does not take a withdrawn meaning along', async () => {
    const line = '息を吐く';
    const a = await importSong(line, 'A');
    const [spit] = wordsOf(a).filter((w) => w.lemma === '吐く').map((w) => w.glosses[0]);
    saveLineWords(lineId(a), [correct('吐く', line, '吐く', 'はく', ['to breathe out'])], 'hand');
    await rebuildLesson(a);
    await importSong('嘘を吐く', 'B');
    saveLineWords(lineId(a), [correct('吐く', line, null)], 'hand');
    await rebuildLesson(a);
    expect(vocabCard('吐く')!.back.answer).toStartWith(spit);
  });
});

describe('a word usually written in kana', () => {
  test('never shares its card with a rarer word that looks the same', async () => {
    // あれ is "that" (彼) here, and "huh?" on its own.
    const [that, huh] = ['あれは星', 'あれ？違う'];
    const song = await importSong(that, 'A');
    const { id } = vocabCard('あれ')!;
    // A library from before this rule: the common word in kanji, the rarer one under the kana.
    getDb().prepare("UPDATE words SET lemma = '彼' WHERE lemma = 'あれ'").run();
    getDb().prepare('UPDATE srs SET reps = 2 WHERE card_id = ?').run(id);
    getDb()
      .prepare("INSERT INTO words (lemma, reading, romaji, furigana, glosses, pos, common, priority, created_at) VALUES ('あれ', 'あれ', 'are', '[]', '[\"huh?\"]', '', 1, 50, '')")
      .run();
    const other = await importSong(huh, 'B');

    await rebuildLesson(song);
    await rebuildLesson(other);

    expect(vocabCard('あれ')).toMatchObject({ id, srs: { reps: 2 } });
    expect(vocabCard('あれ')!.back.answer).toStartWith('that');
  });

  test('takes the same one of two equally common words as the lookup', async () => {
    // Rock music and a lock are both filed under ロック.
    await importSong('ロックが好き');
    expect(vocabCard('ロック')!.back.answer).toStartWith('rock');
  });

  test('keeps the card with the history when a library has the word twice', async () => {
    const line = '鍵を失くした';
    const a = await importSong(line, 'A');
    saveLineWords(lineId(a), [correct('失くした', line, '失くす', 'なくす')], 'hand');
    await rebuildLesson(a);
    // A library from before this rule has one row for each spelling.
    getDb().prepare("UPDATE words SET reading = '-' WHERE lemma = '失くす'").run();
    const b = await importSong('夢をなくした', 'B');
    getDb().prepare("UPDATE words SET reading = 'なくす' WHERE lemma = '失くす'").run();
    const { id } = vocabCard('なくす')!;
    srs.grade(id, 4, 1000);

    await rebuildLesson(a);
    const once = [wordsOf(a), wordsOf(b)];
    expect(vocabCard('なくす')).toMatchObject({ id, srs: { reps: 1 } });
    expect(once.map((words) => words.filter((w) => w.reading === 'なくす').length)).toEqual([1, 1]);
    await rebuildLesson(b);
    await rebuildLesson(a);
    expect([wordsOf(a), wordsOf(b)]).toEqual(once);
  });

  test('stays one word when the corrected spelling was there first', async () => {
    const line = '鍵を失くした';
    const a = await importSong(line, 'A');
    saveLineWords(lineId(a), [correct('失くした', line, '失くす', 'なくす')], 'hand');
    await rebuildLesson(a);
    const { id } = vocabCard('失くす')!;
    await importSong('夢をなくした', 'B');
    expect(vocabCard('失くす')).toBeNull();
    expect(vocabCard('なくす')!.id).toBe(id);
  });

  test('keeps its links in every song when one of them was corrected into kana', async () => {
    const [a, b] = [await importSong('鍵を失くした', 'A'), await importSong('なくしたくない', 'B')];
    // B is from before this rule.
    getDb().prepare("UPDATE words SET lemma = '無くす' WHERE lemma = 'なくす'").run();
    saveLineWords(lineId(a), [correct('失くした', '鍵を失くした', 'なくす', 'なくす')], 'hand');
    await rebuildLesson(a);
    await rebuildLesson(b);
    expect(lemmas(a)).toContain('なくす');
    expect(lemmas(b)).toContain('なくす');
    expect(lemmas(b)).not.toContain('無くす');
  });

  test('keeps a corrected meaning when another song has it in kana', async () => {
    const line = '未だ来ない';
    const song = await importSong(line, 'A');
    saveLineWords(lineId(song), [correct('未だ', line, '未だ', 'まだ', ['not yet'])], 'hand');
    await rebuildLesson(song);
    await importSong('まだ来ない', 'B');
    expect(vocabCard('まだ')!.back.answer).toBe('not yet');
  });

  test('keeps the Anki note it had under its kanji', () => {
    expect(dict().filedUnder('まだ', 'まだ')).toBe('未だ');
    expect(dict().filedUnder('猫', 'ねこ')).toBe('猫');
  });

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
