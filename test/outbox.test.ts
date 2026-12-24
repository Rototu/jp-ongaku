import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { _setDbForTests, getDb } from '../server/db';
import { api as server } from '../server/routes/api';
import { Db } from '../server/sqlite';
import type { Card } from '../shared/types';
import { api, outbox as appOutbox } from '../web/src/lib/api';
import { createOutbox, type Outcome, type Outgoing } from '../web/src/lib/outbox';
import { answered } from '../web/src/lib/session';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('outbox', () => {
  let storage = memoryStorage();
  let seen: Outgoing[] = [];
  beforeEach(() => {
    storage = memoryStorage();
    seen = [];
  });

  /** An outbox whose sends end however `reply` says. */
  const open = (reply: (item: Outgoing) => Outcome) =>
    createOutbox(
      async (item) => {
        seen.push(item);
        return reply(item);
      },
      () => storage,
    );
  const sentCards = () => seen.map((i) => i.cardId);

  test('keeps what it could not send, for the next visit, with the same id and time', async () => {
    const before = open(() => 'unreachable');
    before.add(1, '/x', { quality: 4 });
    before.add(2, '/x', { quality: 0 });
    await before.flush();
    expect(before.waiting()).toBe(2);
    const [first] = seen;

    seen = [];
    const after = open(() => 'sent');
    await after.flush();
    expect(sentCards()).toEqual([1, 2]);
    expect(seen[0]).toEqual(first!);
    expect(after.waiting()).toBe(0);

    seen = [];
    await open(() => 'sent').flush();
    expect(seen).toEqual([]);
  });

  test('stops at the first item when nothing gets through', async () => {
    const box = open(() => 'unreachable');
    for (const id of [1, 2, 3]) box.add(id, '/x', {});
    await box.flush();
    expect(new Set(sentCards())).toEqual(new Set([1]));
    expect(box.waiting()).toBe(3);
  });

  test('an item the server chokes on holds back its own card and no other', async () => {
    const box = open((i) => (i.cardId === 1 ? 'failed' : 'sent'));
    box.add(1, '/miss', {});
    box.add(2, '/x', {});
    box.add(1, '/repeat', {});
    await box.flush();
    expect(seen.map((i) => i.path)).toEqual(['/miss', '/x']);
    expect(box.waiting()).toBe(2);
  });

  test('drops what the server refuses for good', async () => {
    const box = open(() => 'refused');
    box.add(1, '/x', {});
    await box.flush();
    expect(box.waiting()).toBe(0);
    await box.flush();
    expect(seen).toHaveLength(1);
  });

  test('sends one at a time, including what is added meanwhile', async () => {
    let busy = 0;
    let most = 0;
    const box = createOutbox(
      async (item) => {
        most = Math.max(most, ++busy);
        await Bun.sleep(2);
        busy--;
        seen.push(item);
        return 'sent';
      },
      () => storage,
    );
    box.add(1, '/x', {});
    box.add(2, '/x', {});
    await Bun.sleep(1);
    box.add(3, '/x', {});
    await box.flush();
    expect(sentCards()).toEqual([1, 2, 3]);
    expect(most).toBe(1);
  });

  test('is quiet about items that are simply on their way', async () => {
    const box = open(() => 'sent');
    const counts: number[] = [];
    box.onWaiting(() => counts.push(box.waiting()));
    box.add(1, '/x', {});
    await box.flush();
    expect(counts).toEqual([]);
  });

  test('still delivers when the browser refuses to store anything', async () => {
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    let up = false;
    const box = createOutbox(async (item) => {
      seen.push(item);
      return up ? 'sent' : 'unreachable';
    }, () => full);
    box.add(1, '/x', {});
    await box.flush();
    expect(box.waiting()).toBe(1);
    up = true;
    await box.flush();
    expect(box.waiting()).toBe(0);
  });
});

describe('an answer, from the app to the database', () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let line: 'up' | 'down' | 'loses replies' = 'up';
  let fetching: ReturnType<typeof spyOn>;

  beforeEach(() => {
    _setDbForTests(new Db(':memory:'));
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage() });
    line = 'up';
    fetching = spyOn(globalThis, 'fetch').mockImplementation((async (url: string, init?: RequestInit) => {
      if (line === 'down') throw new TypeError('Failed to fetch');
      const res = await server.request(url.replace('/api', ''), init);
      if (line === 'loses replies') throw new TypeError('Failed to fetch');
      return res;
    }) as typeof fetch);
  });
  afterEach(() => {
    fetching.mockRestore();
    _setDbForTests(null);
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });

  function addCard(): number {
    const db = getDb();
    const { id } = db
      .prepare(
        `INSERT INTO cards (kind, dedupe_key, front, back, created_at)
         VALUES ('listening', ?, '{}', '{"answer":"night"}', datetime('now')) RETURNING id`,
      )
      .get(`k${Math.random()}`) as { id: number };
    db.prepare('INSERT INTO srs (card_id, due_at) VALUES (?, ?)').run(id, new Date().toISOString());
    return id;
  }
  const reviews = () => getDb().query<{ quality: number }, []>('SELECT quality FROM reviews ORDER BY id').all();
  const stored = async (id: number): Promise<Card> =>
    (await api.queue({ ahead: true })).cards.find((c) => c.id === id)!;

  test('counts once when the server saved it but the reply was lost', async () => {
    const id = addCard();
    line = 'loses replies';
    api.grade(id, 4, 900);
    await appOutbox.flush();
    expect(appOutbox.waiting()).toBe(1);
    expect(reviews()).toHaveLength(1);

    line = 'up';
    await appOutbox.flush();
    expect(appOutbox.waiting()).toBe(0);
    expect(reviews()).toHaveLength(1);
    expect((await api.stats()).xp.total).toBe(5);
  });

  test('arrives in order after a while without a connection, and the app had the schedule right', async () => {
    const id = addCard();
    const start = await stored(id);
    line = 'down';
    api.grade(id, 0, 900);
    api.grade(id, 4, 900);
    await appOutbox.flush();
    expect(reviews()).toEqual([]);

    line = 'up';
    await appOutbox.flush();
    expect(reviews()).toEqual([{ quality: 0 }, { quality: 4 }]);
    const { ease, intervalDays, reps, lapses, dueAt } = answered(answered(start.srs, 0).srs, 4).srs;
    const row = getDb()
      .query<{ due_at: string }, [number]>('SELECT ease, interval_days, reps, lapses, due_at FROM srs WHERE card_id = ?')
      .get(id)!;
    expect(row).toMatchObject({ ease, interval_days: intervalDays, reps, lapses });
    expect(Math.abs(Date.parse(row.due_at) - Date.parse(dueAt))).toBeLessThan(2_000);
  });

  test('a page that is not ours does not count as delivered', async () => {
    const id = addCard();
    fetching.mockImplementation((async () => new Response('<html>Sign in to Wi-Fi</html>')) as unknown as typeof fetch);
    api.grade(id, 4, 900);
    await appOutbox.flush();
    expect(appOutbox.waiting()).toBe(1);
  });

  test('no new round is served while answers cannot get through', async () => {
    const id = addCard();
    line = 'down';
    api.grade(id, 4, 900);
    await appOutbox.flush();
    // The first request after the server wakes is the send that times out, not the read.
    fetching.mockImplementation((async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') throw new TypeError('signal timed out');
      return server.request(url.replace('/api', ''), init);
    }) as typeof fetch);
    await expect(api.queue({ ahead: true })).rejects.toThrow('Could not reach the server');
    await appOutbox.flush();
  });

  test('an error page from the server holds back one card, not the rest', async () => {
    const [bad, good] = [addCard(), addCard()];
    fetching.mockImplementation((async (url: string, init?: RequestInit) =>
      url.includes('/reason')
        ? new Response('Internal Server Error', { status: 500 })
        : server.request(url.replace('/api', ''), init)) as typeof fetch);
    api.cardReason(bad, 'meaning');
    api.grade(good, 4, 900);
    await appOutbox.flush();
    expect(reviews()).toHaveLength(1);
    expect(appOutbox.waiting()).toBe(1);
  });

  test('a reason for a deleted card is dropped', async () => {
    api.cardReason(999, 'meaning');
    await appOutbox.flush();
    expect(appOutbox.waiting()).toBe(0);
  });

  test('a retired card stays out of the queue', async () => {
    const id = addCard();
    api.retire(id);
    expect(await stored(id)).toBeUndefined();
  });
});
