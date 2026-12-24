import { afterEach, beforeEach, expect, test } from 'bun:test';
import { _setDbForTests, getDb } from '../server/db';
import { api } from '../server/routes/api';
import { Db } from '../server/sqlite';

/** Answers that reach the server late, twice, or for a card that is gone. */

const HOUR = 3_600_000;

beforeEach(() => _setDbForTests(new Db(':memory:')));
afterEach(() => _setDbForTests(null));

function addCard(): number {
  const db = getDb();
  const { id } = db
    .prepare(
      `INSERT INTO cards (kind, dedupe_key, front, back, created_at)
       VALUES ('vocab', ?, '{}', '{"answer":"night"}', datetime('now')) RETURNING id`,
    )
    .get(`k${Math.random()}`) as { id: number };
  db.prepare('INSERT INTO srs (card_id, due_at) VALUES (?, ?)').run(id, new Date().toISOString());
  return id;
}

async function grade(body: Record<string, unknown>) {
  const res = await api.request('/review/grade', { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

const count = (table: 'reviews' | 'xp_events') =>
  getDb().query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n;

test('an answer sent twice counts once', async () => {
  const cardId = addCard();
  const answer = { cardId, quality: 4, id: 'a1' };
  const first = await grade(answer);
  const second = await grade(answer);

  expect(second.status).toBe(200);
  expect(second.body.card.srs).toEqual(first.body.card.srs);
  expect(second.body.xp).toEqual(first.body.xp);
  expect(second.body.card.srs.reps).toBe(1);
  expect(count('reviews')).toBe(1);
  expect(count('xp_events')).toBe(1);
});

test('a second answer to the same card is a new one', async () => {
  const cardId = addCard();
  await grade({ cardId, quality: 0, id: 'a1' });
  const { body } = await grade({ cardId, quality: 4, id: 'a2' });
  expect(body.card.srs).toMatchObject({ reps: 1, lapses: 1 });
  expect(count('reviews')).toBe(2);
});

test('answers without an id, from an old page, each count', async () => {
  const cardId = addCard();
  await grade({ cardId, quality: 4 });
  await grade({ cardId, quality: 4 });
  expect(count('reviews')).toBe(2);
});

test('a late answer is dated and scheduled from when it was given', async () => {
  const { body } = await grade({ cardId: addCard(), quality: 4, id: 'a1', agoMs: 30 * HOUR });
  const { ts } = getDb().query<{ ts: string }, []>('SELECT ts FROM reviews').get()!;
  const age = Date.now() - Date.parse(ts);
  expect(Math.abs(age - 30 * HOUR)).toBeLessThan(5_000);
  expect(Date.parse(body.dueAt) - Date.parse(ts)).toBe(2 * 24 * HOUR);
});

test('an answer is never dated in the future', async () => {
  await grade({ cardId: addCard(), quality: 4, agoMs: -5 * HOUR });
  const { ts } = getDb().query<{ ts: string }, []>('SELECT ts FROM reviews').get()!;
  expect(Date.parse(ts)).toBeLessThanOrEqual(Date.now());
});

test('only a card that is gone is refused for good', async () => {
  expect((await grade({ cardId: 999, quality: 4 })).status).toBe(404);
  const cardId = addCard();
  getDb().exec('DROP TABLE xp_events');
  expect((await grade({ cardId, quality: 4 })).status).toBe(500);
  expect(count('reviews')).toBe(0);
});

test('a late answer does not undo a newer one from another device', async () => {
  const cardId = addCard();
  const now = (await grade({ cardId, quality: 4 })).body.card.srs;
  const late = await grade({ cardId, quality: 0, id: 'a1', agoMs: 3 * HOUR });
  expect(late.body.card.srs).toEqual(now);
  expect(count('reviews')).toBe(2);
});

test('a reason for a card that is gone is refused for good', async () => {
  const res = await api.request('/cards/999/reason', {
    method: 'POST',
    body: JSON.stringify({ reason: 'meaning' }),
  });
  expect(res.status).toBe(404);
});
