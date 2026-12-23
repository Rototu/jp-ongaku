import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { buildLesson, rebuildLesson } from '../server/lesson/build';
import { parsePlain } from '../server/lyrics/lrc';
import * as srs from '../server/srs/store';

/**
 * Fill-in-the-blank cards tested whether you remember the lyric, not whether you
 * know the Japanese. No song makes them any more, and a library that still has
 * them stops serving them without losing the reviews they earned.
 */

const LYRICS = ['夜空に星が光っている', '君の声を探している'].join('\n');
let db: Db;

beforeEach(() => {
  db = new Db(':memory:');
  _setDbForTests(db);
});

afterEach(() => {
  _setDbForTests(null);
});

async function importSong() {
  return buildLesson({
    title: 'Fixture',
    artist: 'Test Artist',
    source: 'paste',
    lines: parsePlain(LYRICS),
    raw: LYRICS,
  });
}

/** A card as an older version of the app left it: scheduled, on a real word. */
function addOldBlankCard(songId: number): number {
  const word = getDb()
    .query<{ word_id: number; line_id: number }, [number]>(
      'SELECT word_id, line_id FROM word_songs WHERE song_id = ? LIMIT 1',
    )
    .get(songId)!;
  const card = getDb()
    .query<{ id: number }, [number, number, number]>(
      `INSERT INTO cards (kind, song_id, line_id, word_id, dedupe_key, front, back, created_at)
       VALUES ('cloze', ?, ?, ?, 'cloze:old:1', '{"prompt":"Which word fills the blank?"}',
               '{"answer":"星"}', '2026-01-01T00:00:00.000Z') RETURNING id`,
    )
    .get(songId, word.line_id, word.word_id)!;
  getDb()
    .prepare("INSERT INTO srs (card_id, due_at) VALUES (?, '2026-01-01T00:00:00.000Z')")
    .run(card.id);
  return card.id;
}

const reopen = () => _setDbForTests(db);
const reviewCount = () =>
  getDb().query<{ n: number }, []>('SELECT COUNT(*) AS n FROM reviews').get()!.n;

describe('fill-in-the-blank cards', () => {
  test('importing a song makes none', async () => {
    await importSong();
    const kinds = getDb()
      .query<{ kind: string }, []>('SELECT DISTINCT kind FROM cards ORDER BY kind')
      .all()
      .map((r) => r.kind);
    expect(kinds).toEqual(['grammar', 'vocab']);
  });

  test('old ones leave the queue and every count when the app opens', async () => {
    const { songId } = await importSong();
    const before = srs.stats();
    const id = addOldBlankCard(songId);
    expect(srs.queue({ limit: 200 }).some((c) => c.id === id)).toBe(true);

    reopen();
    expect(srs.queue({ limit: 200, includeAhead: true }).some((c) => c.id === id)).toBe(false);
    const after = srs.stats();
    expect(after.dueNow).toBe(before.dueNow);
    expect(after.totalCards).toBe(before.totalCards);
    expect(after.wordsKnown).toBe(before.wordsKnown);
  });

  test('the reviews they earned keep the streak, through a rebuild too', async () => {
    const { songId } = await importSong();
    srs.grade(addOldBlankCard(songId), 5);
    const before = srs.stats();
    expect(before.streakDays).toBe(1);

    reopen();
    await rebuildLesson(songId);
    expect(reviewCount()).toBe(1);
    const after = srs.stats();
    expect(after.streakDays).toBe(1);
    expect(after.reviewsToday).toBe(before.reviewsToday);
    expect(after.accuracy7d).toBe(before.accuracy7d);
  });
});
