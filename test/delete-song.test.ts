import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { buildLesson } from '../server/lesson/build';
import { saveLineWords } from '../server/lesson/line-words';
import { pruneMismatchedGrammarCards } from '../server/lesson/regrade-grammar';
import { api } from '../server/routes/api';
import * as srs from '../server/srs/store';

beforeEach(() => _setDbForTests(new Db(':memory:')));
afterEach(() => _setDbForTests(null));

/** Written for these tests, not taken from any song. */
const SKY = ['夜空に星が光っている', '君の声を探している', '走り続ければ届くだろう'];

function importSong(title: string, texts: string[], youtubeId?: string) {
  return buildLesson({
    title,
    artist: 'Test Artist',
    source: 'paste',
    youtubeId,
    raw: texts.join('\n'),
    lines: texts.map((text, i) => ({ text, timeMs: i * 4000 })),
  });
}

interface CardRow {
  id: number;
  kind: string;
  song_id: number | null;
  line_id: number | null;
}

const cards = (where = '1 = 1') =>
  getDb().query<CardRow, []>(`SELECT id, kind, song_id, line_id FROM cards WHERE ${where}`).all();
const count = (table: string) => getDb().query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n;
const wordCard = (lemma: string) =>
  getDb()
    .query<CardRow, [string]>(
      "SELECT c.id, c.kind, c.song_id, c.line_id FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lemma = ? AND c.kind = 'vocab'",
    )
    .get(lemma);
const answerAll = () => {
  for (const card of cards()) srs.grade(card.id, 5);
};
const history = () => ({ reviews: count('reviews'), xp: count('xp_events') });
const remove = (id: number) => api.request(`/songs/${id}`, { method: 'DELETE' });
const nothingDangles = () => expect(getDb().query('PRAGMA foreign_key_check').all()).toEqual([]);

describe('deleting a song', () => {
  test('works after every card was answered, and keeps the reviews and the XP', async () => {
    const { songId } = await importSong('Sky', SKY, 'dQw4w9WgXcQ');
    answerAll();
    const before = history();
    expect(before.xp).toBeGreaterThan(0);

    const res = await remove(songId);

    expect(await res.json()).toEqual({ deleted: true });
    expect(count('songs')).toBe(0);
    expect(count('lines')).toBe(0);
    expect(count('words')).toBe(0);
    expect(count('srs')).toBe(0);
    expect(srs.queue({ limit: 50 })).toEqual([]);
    expect(history()).toEqual(before);
    nothingDangles();
  });

  test('leaves nothing behind when no card was answered', async () => {
    const { songId } = await importSong('Sky', SKY);
    await remove(songId);
    expect(count('cards')).toBe(0);
    expect(count('words')).toBe(0);
  });

  test('a word another song also has keeps its card and its schedule, whichever song goes', async () => {
    for (const gone of [0, 1]) {
      _setDbForTests(new Db(':memory:'));
      const songs = [await importSong('Sky', SKY), await importSong('Star', ['星を見る'])];
      const card = wordCard('星')!;
      srs.grade(card.id, 5);
      const schedule = () => getDb().query('SELECT * FROM srs WHERE card_id = ?').get(card.id);
      const before = schedule();

      await remove(songs[gone].songId);

      const left = songs[1 - gone].songId;
      expect(wordCard('星')).toMatchObject({ id: card.id, song_id: left });
      expect(schedule()).toEqual(before);
      expect(cards(`song_id IS NOT ${left} OR line_id NOT IN (SELECT id FROM lines)`)).toEqual([]);
      nothingDangles();
    }
  });

  test('the same song can be imported and studied again', async () => {
    const { songId, cardsCreated } = await importSong('Sky', SKY);
    answerAll();
    await remove(songId);
    expect((await importSong('Sky', SKY)).cardsCreated).toBe(cardsCreated);
  });

  test('a card that belongs to this song on another song\'s line goes to that song', async () => {
    const a = await importSong('Sky', SKY);
    const b = await importSong('Star', ['星を見る']);
    const card = wordCard('星')!;
    srs.grade(card.id, 5);
    // Left like this by earlier versions, after a re-import dropped the line.
    getDb()
      .prepare('DELETE FROM word_songs WHERE song_id = ? AND word_id = (SELECT word_id FROM cards WHERE id = ?)')
      .run(a.songId, card.id);
    expect(card.song_id).toBe(a.songId);

    await remove(a.songId);

    expect(wordCard('星')).toMatchObject({ id: card.id, song_id: b.songId });
    expect(getDb().query('SELECT reps FROM srs WHERE card_id = ?').get(card.id)).toEqual({ reps: 1 });
  });

  test('readings typed for another song stay', async () => {
    const a = await importSong('Sky', SKY);
    const b = await importSong('夜空', ['星を見る']);
    getDb().prepare("UPDATE songs SET title_romaji = 'sora', artist_romaji = 'mine' WHERE id = ?").run(b.songId);

    await remove(a.songId);

    expect(getDb().query('SELECT title_romaji, artist_romaji FROM songs').all()).toEqual([
      { title_romaji: 'sora', artist_romaji: 'mine' },
    ]);
  });

  test('a song that is not there is reported as not deleted', async () => {
    expect(await (await remove(99)).json()).toEqual({ deleted: false });
  });
});

describe('importing a song again with fewer lines', () => {
  test('works after its cards were answered, and keeps the history', async () => {
    const { songId } = await importSong('Sky', SKY, 'dQw4w9WgXcQ');
    answerAll();
    const before = history();

    await importSong('Sky', SKY.slice(0, 1), 'dQw4w9WgXcQ');

    expect(count('lines')).toBe(1);
    expect(history()).toEqual(before);
    expect(wordCard('声')).toBeNull();
    expect(cards(`song_id = ${songId} AND line_id NOT IN (SELECT id FROM lines)`)).toEqual([]);
    nothingDangles();
  });

  test('a word added by hand stays when an earlier line has it too', async () => {
    await importSong('Sky', ['星を見る', '星が光る']);
    const card = wordCard('星')!;
    const [first, second] = getDb().query<{ id: number }, []>('SELECT id FROM lines ORDER BY idx').all();
    getDb().prepare("UPDATE cards SET line_id = ?, dedupe_key = 'by-hand' WHERE id = ?").run(second.id, card.id);
    srs.grade(card.id, 5);

    await importSong('Sky', ['星を見る']);

    expect(cards("dedupe_key = 'by-hand'")).toMatchObject([{ id: card.id, line_id: first.id }]);
  });
});

test('a meaning corrected on a line that is gone goes with it', async () => {
  await importSong('Sky', ['星を見る', '星が光る']);
  const line = getDb().query<{ id: number }, []>('SELECT id FROM lines ORDER BY idx DESC').get()!;
  saveLineWords(line.id, [{ start: 0, text: '星', headword: '星', reading: 'ほし', meaning: ['star performer'] }], 'hand');
  await importSong('Sky', ['星を見る', '星が光る']);
  const back = () => getDb().query<{ back: string }, []>("SELECT back FROM cards WHERE kind = 'vocab' AND back LIKE '%star%'").get()!.back;
  expect(back()).toContain('star performer');

  await importSong('Sky', ['星を見る']);

  expect(back()).not.toContain('star performer');
});

test('taking a video away works after a listening card was answered', async () => {
  const { songId } = await importSong('Sky', SKY, 'dQw4w9WgXcQ');
  answerAll();
  const before = history();
  const res = await api.request(`/songs/${songId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ youtubeId: null }),
  });
  expect(res.status).toBe(200);
  expect(cards(`kind = 'listening' AND song_id = ${songId}`)).toEqual([]);
  expect(history()).toEqual(before);
});

test('a grammar card that asks about a form its line does not have goes even when answered', async () => {
  await importSong('Sky', SKY);
  const card = cards("kind = 'grammar'")[0];
  srs.grade(card.id, 5);
  const before = history();
  getDb().prepare("UPDATE cards SET front = json_set(front, '$.jp', '星') WHERE id = ?").run(card.id);

  expect(pruneMismatchedGrammarCards().removed).toBe(1);

  expect(cards(`id = ${card.id} AND kind = 'grammar' AND song_id IS NOT NULL`)).toEqual([]);
  expect(history()).toEqual(before);
  // The next check leaves it alone.
  expect(pruneMismatchedGrammarCards().removed).toBe(0);
});
