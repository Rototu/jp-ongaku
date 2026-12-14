import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { _setDbForTests } from '../server/db';
import { Db } from '../server/sqlite';
import { api } from '../server/routes/api';
import { exportSongToAnki } from '../server/anki/export';
import type { AnkiResponse } from '../server/anki/connect';

interface FakeAnkiOptions {
  version?: number;
  networkError?: string;
  failAction?: { action: string; error: string };
}

interface FakeAnkiRequest {
  action: string;
  params: Record<string, unknown>;
}

/** Minimal in-memory AnkiConnect for the export route. */
function fakeAnki(opts: FakeAnkiOptions = {}) {
  const requests: FakeAnkiRequest[] = [];
  let nextNoteId = 9000;

  const reply = (result: unknown, error: string | null = null) => ({
    result,
    error,
  });

  const handle = (action: string, params: Record<string, unknown>) => {
    if (opts.failAction?.action === action) {
      return reply(null, opts.failAction.error);
    }
    switch (action) {
      case 'version':
        return reply(opts.version ?? 6);
      case 'modelNames':
        return reply([]);
      case 'createModel':
        return reply(null);
      case 'multi': {
        const actions = (params.actions ?? []) as FakeAnkiRequest[];
        const results = actions.map((child) => {
          if (opts.failAction?.action === child.action) {
            return reply(null, opts.failAction.error);
          }
          switch (child.action) {
            case 'createDeck':
              return reply(null);
            case 'findNotes':
              return reply([]);
            default:
              return reply(null);
          }
        });
        return reply(results);
      }
      case 'addNotes': {
        const notes = (params.notes ?? []) as unknown[];
        return reply(notes.map(() => nextNoteId++));
      }
      default:
        return reply(null);
    }
  };

  const transport = async (
    _url: string,
    init: { method: string; headers: Record<string, string>; body: string },
  ): Promise<AnkiResponse> => {
    if (opts.networkError) throw new Error(opts.networkError);
    const body = JSON.parse(init.body) as FakeAnkiRequest;
    requests.push(body);
    return {
      ok: true,
      status: 200,
      json: async () => handle(body.action, body.params ?? {}),
    };
  };

  return { requests, transport };
}

function seedSong() {
  const dir = mkdtempSync(join(tmpdir(), 'ongaku-anki-export-'));
  const db = new Db(join(dir, 'test.db'));
  _setDbForTests(db);
  const now = new Date().toISOString();
  const songId = (
    db
      .prepare(
        `INSERT INTO songs (title, artist, source, created_at)
         VALUES (?, ?, 'paste', ?) RETURNING id`,
      )
      .get('夜に駆ける', 'YOASOBI', now) as { id: number }
  ).id;

  const tokens = [
    {
      surface: '夜空に星が光っている',
      romaji: 'yozora ni hoshi ga hikatte iru',
      filler: false,
      furigana: [
        { text: '夜空', ruby: 'よぞら' },
        { text: 'に星が光っている', ruby: '' },
      ],
      grammar: [],
    },
  ];
  db.prepare(
    `INSERT INTO lines (song_id, idx, text, tokens) VALUES (?, ?, ?, ?)`,
  ).run(songId, 0, '夜空に星が光っている', JSON.stringify(tokens));

  return {
    songId,
    cleanup() {
      _setDbForTests(null);
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function withFakeFetch<T>(
  fake: ReturnType<typeof fakeAnki>,
  run: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.ANKICONNECT_URL;
  globalThis.fetch = fake.transport as unknown as typeof fetch;
  process.env.ANKICONNECT_URL = 'http://anki.test:8765';
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.ANKICONNECT_URL;
    else process.env.ANKICONNECT_URL = originalUrl;
  }
}

describe('POST /api/songs/:id/anki-export', () => {
  test('exports the song pack and reports added and updated notes', async () => {
    const { songId, cleanup } = seedSong();
    const fake = fakeAnki();
    try {
      const res = await withFakeFetch(fake, () =>
        api.request(`/songs/${songId}/anki-export`, { method: 'POST' }),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({
        added: 1,
        updated: 0,
        decks: ['jp-ongaku::YOASOBI – 夜に駆ける::Lines'],
      });
      expect(fake.requests.some((r) => r.action === 'addNotes')).toBe(true);
    } finally {
      cleanup();
    }
  });

  test('rejects an unknown song with 404 without calling Anki', async () => {
    const { cleanup } = seedSong();
    const fake = fakeAnki();
    try {
      const res = await withFakeFetch(fake, () =>
        api.request('/songs/9999/anki-export', { method: 'POST' }),
      );
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'song not found' });
      expect(fake.requests).toHaveLength(0);

      const invalid = await withFakeFetch(fake, () =>
        api.request('/songs/not-a-number/anki-export', { method: 'POST' }),
      );
      expect(invalid.status).toBe(404);
      expect(fake.requests).toHaveLength(0);
    } finally {
      cleanup();
    }
  });

  test('maps an unreachable Anki to 503 with an actionable message', async () => {
    const { songId, cleanup } = seedSong();
    const fake = fakeAnki({ networkError: 'connect ECONNREFUSED' });
    try {
      const res = await withFakeFetch(fake, () =>
        api.request(`/songs/${songId}/anki-export`, { method: 'POST' }),
      );
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error:
          "Can't reach Anki. Open Anki desktop and make sure the AnkiConnect add-on is installed.",
      });
    } finally {
      cleanup();
    }
  });

  test('maps an outdated AnkiConnect to 502', async () => {
    const { songId, cleanup } = seedSong();
    const fake = fakeAnki({ version: 5 });
    try {
      const res = await withFakeFetch(fake, () =>
        api.request(`/songs/${songId}/anki-export`, { method: 'POST' }),
      );
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({
        error: 'Update the AnkiConnect add-on',
      });
    } finally {
      cleanup();
    }
  });

  test('maps an AnkiConnect action error to 502 with its message', async () => {
    const { songId, cleanup } = seedSong();
    const fake = fakeAnki({
      failAction: { action: 'createModel', error: 'model is locked' },
    });
    try {
      const res = await withFakeFetch(fake, () =>
        api.request(`/songs/${songId}/anki-export`, { method: 'POST' }),
      );
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({
        error: 'AnkiConnect action "createModel" failed: model is locked',
      });
    } finally {
      cleanup();
    }
  });

  test('the helper accepts an injected transport directly', async () => {
    const { songId, cleanup } = seedSong();
    const fake = fakeAnki();
    try {
      const outcome = await exportSongToAnki(songId, {
        url: 'http://anki.test:8765',
        transport: fake.transport,
      });
      expect(outcome.ok).toBe(true);
      if (outcome.ok) expect(outcome.result.added).toBe(1);
    } finally {
      cleanup();
    }
  });
});
