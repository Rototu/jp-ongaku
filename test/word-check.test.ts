import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { buildLesson, rebuildLesson } from '../server/lesson/build';
import { saveLineWords } from '../server/lesson/line-words';
import { checkSongWords } from '../server/llm/words';
import { parsePlain } from '../server/lyrics/lrc';

/**
 * The model's check of a song's words.
 *
 * It may choose among what the dictionary has and nothing else. Whatever does not
 * hold up is thrown away, and the local lookup stays.
 */

beforeEach(() => {
  _setDbForTests(new Db(':memory:'));
});

afterEach(() => {
  _setDbForTests(null);
});

const LINE = '虹と気をつけて歩く'; // 虹 と 気 を つけて 歩く

async function importSong(text = LINE): Promise<number> {
  const { songId } = await buildLesson({
    title: 'Word Check',
    artist: 'Test Artist',
    source: 'paste',
    lines: parsePlain(text),
    raw: text,
  });
  return songId;
}

function wordsOf(songId: number) {
  return getDb()
    .query<{ lemma: string; glosses: string }, [number]>(
      'SELECT w.lemma, w.glosses FROM word_songs ws JOIN words w ON w.id = ws.word_id WHERE ws.song_id = ?',
    )
    .all(songId)
    .map((w) => ({ lemma: w.lemma, glosses: JSON.parse(w.glosses) as string[] }));
}

/** Runs the check with a canned answer for the first line, and builds the lesson again. */
async function check(songId: number, wrong: object[]) {
  const result = await checkSongWords(songId, {
    completer: async () => JSON.stringify([{ idx: 0, wrong }]),
  });
  await rebuildLesson(songId);
  return result;
}

describe('an answer the dictionary backs', () => {
  test('replaces the pieces with the whole word', async () => {
    const song = await importSong();
    expect(await check(song, [{ n: [2, 3, 4], word: '気をつける', reading: 'きをつける' }])).toMatchObject({
      checked: 1,
      corrected: 1,
      errors: [],
    });
    const lemmas = wordsOf(song).map((w) => w.lemma);
    expect(lemmas).toContain('気をつける');
    expect(lemmas).not.toContain('気');
  });

  test('puts another sense of the word behind its main one', async () => {
    const song = await importSong('息を吐く');
    const main = wordsOf(song).find((w) => w.lemma === '吐く')!.glosses[0];
    await check(song, [{ n: [2], word: '吐く', reading: 'はく', sense: 2 }]);
    const { glosses } = wordsOf(song).find((w) => w.lemma === '吐く')!;
    expect(glosses[0]).toBe(main);
    expect(glosses[1]).not.toBe('to throw up');
  });
});

describe('an answer that does not hold up', () => {
  test.each([
    ['a word that does not exist', { n: [0], word: '虹虹虹', reading: 'にじにじにじ' }],
    ['a reading the word does not have', { n: [0], word: '虹', reading: 'あめ' }],
    ['the word that is already there', { n: [5], word: '歩く', reading: 'あるく' }],
    ['a sense that is not listed', { n: [5], word: '歩く', reading: 'あるく', sense: 99 }],
    ['a number that is not in the line', { n: [42], word: '虹', reading: 'にじ' }],
    ['no number at all', { word: '虹', reading: 'にじ' }],
    ['a real word called no word', { n: [5], word: null }],
    ['the right word in the wrong place', { n: [5], word: '猫', reading: 'ねこ' }],
    ['a number that is no list', { n: 0, word: '虹', reading: 'にじ' }],
    ['a word that is no text', { n: [0], word: 7, reading: 'にじ' }],
    ['nothing', null as unknown as object],
    ['a span over a word it does not mention', { n: [2, 5], word: '虹', reading: 'にじ' }],
  ])('%s changes nothing', async (_, answer) => {
    const song = await importSong();
    const before = wordsOf(song);
    expect(await check(song, [answer])).toMatchObject({ corrected: 0, errors: [] });
    expect(wordsOf(song)).toEqual(before);
  });

  test('that is no JSON leaves the lines to be checked again', async () => {
    const song = await importSong();
    const result = await checkSongWords(song, { completer: async () => 'sorry' });
    expect(result.checked).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(await check(song, [])).toMatchObject({ checked: 1 });
  });
});

test('one bad answer does not cost the others', async () => {
  const song = await importSong();
  const good = { n: [2, 3, 4], word: '気をつける', reading: 'きをつける' };
  expect(await check(song, [{ n: 3 }, good])).toMatchObject({ checked: 1, corrected: 1, errors: [] });
});

test('asked again, it starts from the lyric and leaves hand corrections alone', async () => {
  const song = await importSong([LINE, '猫がいる'].join('\n'));
  const ids = getDb().query<{ id: number }, []>('SELECT id FROM lines ORDER BY idx').all().map((l) => l.id);
  await check(song, [{ n: [2, 3, 4], word: '気をつける', reading: 'きをつける' }]);
  saveLineWords(ids[1], [], 'hand');

  const prompts: string[] = [];
  const completer = async (prompt: string) => {
    prompts.push(prompt);
    return JSON.stringify([{ idx: 0, wrong: [] }]);
  };
  // Nothing is corrected any more, and that is a change the lesson has to get.
  expect(await checkSongWords(song, { completer, force: true })).toMatchObject({ corrected: 0, changed: true });
  await rebuildLesson(song);

  expect(prompts.join()).toContain('4. つけて');
  expect(prompts.join()).not.toContain('猫がいる');
  expect(wordsOf(song).map((w) => w.lemma)).toContain('気');
});

test('a line sung twice is asked about once, and a checked line never again', async () => {
  const song = await importSong([LINE, '猫がいる', LINE].join('\n'));
  const prompts: string[] = [];
  const completer = async (prompt: string) => {
    prompts.push(prompt);
    return JSON.stringify([
      { idx: 0, wrong: [{ n: [0], word: '虹', reading: 'にじ' }] },
      { idx: 1, wrong: [] },
    ]);
  };
  expect(await checkSongWords(song, { completer })).toMatchObject({ checked: 3, corrected: 2 });
  expect(prompts.join().split(LINE)).toHaveLength(2);
  expect(await checkSongWords(song, { completer })).toMatchObject({ changed: false });
  expect(prompts).toHaveLength(1);
});

test('a line that changed while the model was asked stays to be checked', async () => {
  const song = await importSong([LINE, '猫がいる'].join('\n'));
  const result = await checkSongWords(song, {
    completer: async () => {
      await importSong(['犬が歩く', '猫がいる'].join('\n'));
      return JSON.stringify([{ idx: 0, wrong: [] }, { idx: 1, wrong: [] }]);
    },
  });
  expect(result).toMatchObject({ checked: 1, errors: [] });
});
