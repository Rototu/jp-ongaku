import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { _setMnemonicSourceForTests } from '../server/mnemonics';
import { dict } from '../server/dict';
import * as analyze from '../server/llm/analyze';
import { api } from '../server/routes/api';

/**
 * Server-side XP, levels and jackpot data: every grade writes one xp_events row
 * in the same transaction as its review, and the queue resolves jackpots from
 * caches only — never by calling the model.
 */

let dir: string;
let jsonl: string;

beforeEach(() => {
  _setDbForTests(new Db(':memory:'));
  dir = mkdtempSync(join(tmpdir(), 'ongaku-juice-'));
  jsonl = join(dir, 'kanji-mnemonics.jsonl');
  writeFileSync(
    jsonl,
    [
      {
        char: '駆',
        meaning: 'a horse dashing across the districts',
        reading: 'KU sounds like a coo',
        readingKey: 'ク',
        components: ['馬', '区'],
      },
    ]
      .map((r) => JSON.stringify(r))
      .join('\n'),
  );
  _setMnemonicSourceForTests(jsonl, join(dir, 'mnemonics.db'));
});

afterEach(() => {
  _setMnemonicSourceForTests();
  _setDbForTests(null);
  rmSync(dir, { recursive: true, force: true });
});

function addCard(opts: {
  kind?: string;
  dedupeKey?: string;
  front?: Record<string, unknown>;
  back?: Record<string, unknown>;
} = {}): number {
  const db = getDb();
  const card = db
    .prepare(
      `INSERT INTO cards (kind, dedupe_key, front, back, created_at)
       VALUES (?, ?, ?, ?, datetime('now')) RETURNING id`,
    )
    .get(
      opts.kind ?? 'vocab',
      opts.dedupeKey ?? `k${Math.random()}`,
      JSON.stringify(opts.front ?? { prompt: 'p', jp: '夜に駆ける' }),
      JSON.stringify(opts.back ?? { answer: 'to run at night' }),
    ) as { id: number };
  db.prepare('INSERT INTO srs (card_id, due_at) VALUES (?, ?)').run(
    card.id,
    new Date(Date.now() - 60_000).toISOString(),
  );
  return card.id;
}

async function grade(body: Record<string, unknown>) {
  const res = await api.request('/review/grade', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('XP persistence on grade', () => {
  test('grade with juice writes the xp_events row linked to the review', async () => {
    const cardId = addCard();
    const { status, body } = await grade({
      cardId,
      quality: 5,
      ms: 1234,
      juice: {
        mode: 'checked',
        correct: true,
        peeked: false,
        combo: 3,
        fever: true,
        jackpot: true,
      },
    });

    expect(status).toBe(200);
    expect(body.xp).toEqual({
      gained: 82,
      total: 82,
      level: 1,
      intoLevel: 82,
      levelSpan: 100,
      toNext: 18,
    });

    const db = getDb();
    const review = db
      .query<{ id: number; ts: string }, [number]>(
        'SELECT id, ts FROM reviews WHERE card_id = ?',
      )
      .get(cardId)!;
    const xp = db
      .query<
        {
          review_id: number;
          ts: string;
          xp: number;
          mode: string;
          correct: number;
          peeked: number;
          combo: number;
          fever: number;
          jackpot: number;
        },
        [number]
      >(
        `SELECT review_id, ts, xp, mode, correct, peeked, combo, fever, jackpot
         FROM xp_events WHERE review_id = ?`,
      )
      .get(review.id);

    expect(xp).toEqual({
      review_id: review.id,
      ts: review.ts,
      xp: 82,
      mode: 'checked',
      correct: 1,
      peeked: 0,
      combo: 3,
      fever: 1,
      jackpot: 1,
    });
  });

  test('grade without juice records a flat self-grade of 5 XP', async () => {
    const cardId = addCard();
    const { status, body } = await grade({ cardId, quality: 5, ms: 500 });

    expect(status).toBe(200);
    expect(body.xp).toEqual({
      gained: 5,
      total: 5,
      level: 1,
      intoLevel: 5,
      levelSpan: 100,
      toNext: 95,
    });

    const db = getDb();
    const xp = db
      .query<
        { xp: number; mode: string; correct: number; combo: number; fever: number; jackpot: number },
        []
      >('SELECT xp, mode, correct, combo, fever, jackpot FROM xp_events')
      .get();
    expect(xp).toEqual({
      xp: 5,
      mode: 'self',
      correct: 1,
      combo: 0,
      fever: 0,
      jackpot: 0,
    });
  });

  test('the review and xp_events rows roll back together', async () => {
    const cardId = addCard();
    const db = getDb();
    db.exec(
      `CREATE TRIGGER fail_xp BEFORE INSERT ON xp_events
       BEGIN SELECT RAISE(ABORT, 'xp write failed'); END`,
    );

    const { status } = await grade({ cardId, quality: 5, ms: 100 });
    expect(status).toBe(400);
    expect(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM reviews').get()?.n).toBe(0);
    expect(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM xp_events').get()?.n).toBe(0);
  });

  test('/stats reports cumulative XP and the level it reaches', async () => {
    const cardId = addCard();
    await grade({ cardId, quality: 5 });
    await grade({
      cardId,
      quality: 5,
      juice: { mode: 'checked', correct: true, peeked: false, combo: 0, fever: false, jackpot: false },
    });

    const res = await api.request('/stats');
    expect(res.status).toBe(200);
    const stats = await res.json();
    expect(stats.xp).toEqual({
      total: 15,
      level: 1,
      intoLevel: 15,
      levelSpan: 100,
      toNext: 85,
    });
  });
});

describe('queue jackpots', () => {
  test('resolves only cached or shipped kanji and never generates hooks', async () => {
    const db = getDb();
    // Shipped artifact has 駆, but not 夜 — the first kanji with a hook wins.
    const shippedCard = addCard({
      kind: 'vocab',
      front: { prompt: 'How do you read this word?', jp: '夜に駆ける' },
      back: { answer: 'to run at night' },
    });
    // A user-cached hook in kanji_mnemonics, with no shipped components.
    db.prepare(
      `INSERT INTO kanji_mnemonics (char, meaning, reading, reading_key, provider, created_at)
       VALUES ('言', 'lines from a mouth', 'GEN sounds like genie', 'ゲン', 'test', datetime('now'))`,
    ).run();
    const cachedCard = addCard({
      kind: 'recall',
      front: { prompt: 'Recall the word' },
      back: { answer: '言う' },
    });
    // No hook anywhere: absent from the map.
    const plainCard = addCard({
      kind: 'vocab',
      front: { prompt: 'p', jp: '未' },
      back: { answer: 'not yet' },
    });

    const generate = spyOn(analyze, 'generateKanjiMnemonics');
    try {
      const res = await api.request('/review/queue?limit=50');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(generate).not.toHaveBeenCalled();

      const kakeru = dict().kanji('駆');
      expect(body.jackpots[shippedCard]).toEqual({
        char: '駆',
        on: kakeru?.on ?? [],
        kun: kakeru?.kun ?? [],
        meanings: kakeru?.meanings ?? [],
        hook: {
          meaning: 'a horse dashing across the districts',
          reading: 'KU sounds like a coo',
        },
        parts: ['馬', '区'],
        word: '夜に駆ける',
      });
      const iu = dict().kanji('言');
      expect(body.jackpots[cachedCard]).toEqual({
        char: '言',
        on: iu?.on ?? [],
        kun: iu?.kun ?? [],
        meanings: iu?.meanings ?? [],
        hook: {
          meaning: 'lines from a mouth',
          reading: 'GEN sounds like genie',
        },
        parts: [],
        word: '言う',
      });
      expect(body.jackpots[plainCard]).toBeUndefined();
      expect(Object.keys(body.jackpots).sort()).toEqual(
        [String(shippedCard), String(cachedCard)].sort(),
      );
    } finally {
      generate.mockRestore();
    }
  });
});
