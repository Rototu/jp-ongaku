import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { api } from '../server/routes/api';
import type { FuriganaSegment, JackpotWord } from '../shared/types';

/**
 * Server-side XP, levels and jackpot word data: every grade writes one
 * xp_events row in the same transaction as its review, and the queue resolves
 * jackpot words from the database only — never by calling the model.
 */

beforeEach(() => {
  _setDbForTests(new Db(':memory:'));
});

afterEach(() => {
  _setDbForTests(null);
});

function addCard(opts: {
  kind?: string;
  dedupeKey?: string;
  front?: Record<string, unknown>;
  back?: Record<string, unknown>;
  wordId?: number | null;
  lineId?: number | null;
  songId?: number | null;
} = {}): number {
  const db = getDb();
  const card = db
    .prepare(
      `INSERT INTO cards (kind, song_id, line_id, word_id, dedupe_key, front, back, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
    )
    .get(
      opts.kind ?? 'vocab',
      opts.songId ?? null,
      opts.lineId ?? null,
      opts.wordId ?? null,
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

function addSong(title: string, titleFurigana?: FuriganaSegment[]): number {
  const row = getDb()
    .prepare(
      `INSERT INTO songs (title, artist, source, created_at, title_furigana)
       VALUES (?, 'test', 'paste', datetime('now'), ?) RETURNING id`,
    )
    .get(title, titleFurigana ? JSON.stringify(titleFurigana) : null) as {
    id: number;
  };
  return row.id;
}

function addWord(opts: {
  lemma: string;
  reading?: string;
  romaji?: string;
  furigana?: FuriganaSegment[];
  glosses?: string[];
}): number {
  const row = getDb()
    .prepare(
      `INSERT INTO words (lemma, reading, romaji, furigana, glosses, created_at)
       VALUES (?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
    )
    .get(
      opts.lemma,
      opts.reading ?? opts.lemma,
      opts.romaji ?? '',
      JSON.stringify(opts.furigana ?? [{ text: opts.lemma, ruby: '' }]),
      JSON.stringify(opts.glosses ?? ['meaning']),
    ) as { id: number };
  return row.id;
}

function token(
  surface: string,
  rubyText: string,
  reading = rubyText,
  romaji = '',
  baseForm = surface,
): Record<string, unknown> {
  return {
    idx: 0,
    surface,
    reading,
    romaji,
    baseForm,
    baseReading: reading,
    pos: '名詞',
    posDetail: '',
    furigana: [{ text: surface, ruby: rubyText }],
    filler: false,
    priority: 1,
    grammar: [],
    parts: [surface],
  };
}

function addLine(opts: {
  songId: number;
  idx?: number;
  text: string;
  tokens?: Record<string, unknown>[];
  translation?: string | null;
  withAnalysis?: boolean;
}): number {
  const row = getDb()
    .prepare(
      `INSERT INTO lines (song_id, idx, text, tokens)
       VALUES (?, ?, ?, ?) RETURNING id`,
    )
    .get(
      opts.songId,
      opts.idx ?? Math.floor(Math.random() * 1_000_000),
      opts.text,
      JSON.stringify(opts.tokens ?? []),
    ) as { id: number };
  if (opts.withAnalysis || opts.translation !== undefined) {
    getDb()
      .prepare(
        `INSERT INTO line_analysis (line_id, translation, updated_at)
         VALUES (?, ?, datetime('now'))`,
      )
      .run(row.id, opts.translation ?? null);
  }
  return row.id;
}

function addWordSong(
  wordId: number,
  songId: number,
  lineId: number,
  seenAs: string | null,
): void {
  getDb()
    .prepare(
      `INSERT INTO word_songs (word_id, song_id, line_id, seen_as)
       VALUES (?, ?, ?, ?)`,
    )
    .run(wordId, songId, lineId, seenAs);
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
    expect(status).toBe(500);
    expect(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM reviews').get()?.n).toBe(0);
    expect(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM xp_events').get()?.n).toBe(0);
  });

  test('/stats exposes the all-time best streak from MAX(combo) in xp_events', async () => {
    const cardId = addCard();
    const before = await (await api.request('/stats')).json();
    expect(before.bestCombo).toBe(0);

    const juice = (combo: number, fever = false) => ({
      mode: 'checked',
      correct: true,
      peeked: false,
      combo,
      fever,
      jackpot: false,
    });
    await grade({ cardId, quality: 5, juice: juice(3) });
    await grade({ cardId, quality: 5, juice: juice(12, true) });
    await grade({ cardId, quality: 5, juice: juice(7, true) });

    const res = await api.request('/stats');
    expect(res.status).toBe(200);
    const stats = await res.json();
    expect(stats.bestCombo).toBe(12);
  });

  test('the combo carries over to the next session until a miss, whatever is graded by hand', async () => {
    const cardId = addCard();
    const running = async () => [
      (await (await api.request('/stats')).json()).combo,
      (await (await api.request('/review/queue')).json()).combo,
    ];
    const checked = (combo: number, correct = true) => ({
      mode: 'checked', correct, peeked: false, combo, fever: combo >= 5, jackpot: false,
    });
    expect(await running()).toEqual([0, 0]);

    await grade({ cardId, quality: 4, juice: checked(8), agoMs: 86_400_000 });
    await grade({ cardId, quality: 4 });
    expect(await running()).toEqual([8, 8]);

    // An older answer that arrives late does not take over.
    await grade({ cardId, quality: 4, juice: checked(3), agoMs: 2 * 86_400_000 });
    expect(await running()).toEqual([8, 8]);

    await grade({ cardId, quality: 0, juice: checked(0, false) });
    expect(await running()).toEqual([0, 0]);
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

describe('queue jackpot words', () => {
  test('every word_id card is eligible — vocab, recall and kana-only — but kana, listening and grammar are not', async () => {
    const wordId = addWord({
      lemma: '沈む',
      reading: 'しずむ',
      romaji: 'shizumu',
      furigana: [
        { text: '沈', ruby: 'しず' },
        { text: 'む', ruby: '' },
      ],
      glosses: ['to sink', 'be submerged'],
    });
    const kanaWordId = addWord({
      lemma: 'きらきら',
      reading: 'きらきら',
      romaji: 'kirakira',
      furigana: [{ text: 'きらきら', ruby: '' }],
      glosses: ['sparkling'],
    });
    const vocab = addCard({ kind: 'vocab', wordId });
    const recall = addCard({ kind: 'recall', wordId });
    const kanaOnlyWord = addCard({ kind: 'vocab', wordId: kanaWordId });
    const kana = addCard({ kind: 'kana' });
    const listening = addCard({ kind: 'listening' });
    const grammar = addCard({ kind: 'grammar' });
    const wordlessVocab = addCard({ kind: 'vocab' });

    const res = await api.request('/review/queue?limit=50&spelling=1');
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(Object.keys(body.jackpots).map(Number).sort((a, b) => a - b)).toEqual(
      [vocab, recall, kanaOnlyWord].sort((a, b) => a - b),
    );
    for (const ineligible of [kana, listening, grammar, wordlessVocab]) {
      expect(body.jackpots[ineligible]).toBeUndefined();
    }

    expect(body.jackpots[vocab]).toEqual({
      lemma: '沈む',
      reading: 'しずむ',
      romaji: 'shizumu',
      furigana: [
        { text: '沈', ruby: 'しず' },
        { text: 'む', ruby: '' },
      ],
      glosses: ['to sink', 'be submerged'],
      line: null,
    } satisfies JackpotWord);
    expect(body.jackpots[kanaOnlyWord].lemma).toBe('きらきら');
    expect(body.jackpots[kanaOnlyWord].romaji).toBe('kirakira');
    expect(body.jackpots[kanaOnlyWord].furigana).toEqual([
      { text: 'きらきら', ruby: '' },
    ]);
  });

  test('line choice uses the card line, else word_songs preferring the card song, and highlights seen_as', async () => {
    const songB = addSong('夜に駆ける', [
      { text: '夜', ruby: 'よる' },
      { text: 'に', ruby: '' },
      { text: '駆', ruby: 'か' },
      { text: 'ける', ruby: '' },
    ]);
    const songA = addSong('別の歌');
    const wordId = addWord({
      lemma: '沈む',
      reading: 'しずむ',
      romaji: 'shizumu',
      furigana: [
        { text: '沈', ruby: 'しず' },
        { text: 'む', ruby: '' },
      ],
      glosses: ['to sink'],
    });
    const otherLine = addLine({
      songId: songB,
      text: '沈む夜',
      tokens: [
        token('沈', 'しず', 'しず', 'shizu', '沈む'),
        token('む', '', 'む', 'mu', '沈む'),
        token('夜', 'よる', 'よる', 'yoru'),
      ],
    });
    const preferredLine = addLine({
      songId: songA,
      text: '沈んじゃった',
      tokens: [
        token('沈ん', 'しず', 'しずん', 'shizun', '沈む'),
        token('じゃった', '', 'じゃった', 'jatta'),
      ],
      translation: 'I sank.',
      withAnalysis: true,
    });
    const ownLine = addLine({
      songId: songB,
      text: '沈むように',
      tokens: [
        token('沈', 'しず', 'しず', 'shizu', '沈む'),
        token('む', '', 'む', 'mu', '沈む'),
        token('ように', '', 'ように', 'you ni'),
      ],
      translation: 'like sinking',
      withAnalysis: true,
    });
    addWordSong(wordId, songB, otherLine, '沈む');
    addWordSong(wordId, songA, preferredLine, '沈ん');
    addWordSong(wordId, songB, ownLine, '沈む');

    const ownCard = addCard({
      kind: 'vocab',
      wordId,
      lineId: ownLine,
      songId: songB,
    });
    const preferredCard = addCard({
      kind: 'vocab',
      wordId,
      songId: songA,
    });
    const songC = addSong('Third song');
    const firstLinkCard = addCard({
      kind: 'recall',
      wordId,
      songId: songC,
    });

    const res = await api.request('/review/queue?limit=50&spelling=1');
    expect(res.status).toBe(200);
    const body = await res.json();

    const own: JackpotWord = body.jackpots[ownCard];
    expect(own.line?.text).toBe('沈むように');
    expect(own.line?.translation).toBe('like sinking');
    expect(own.line?.songTitle).toBe('夜に駆ける');
    expect(own.line?.songTitleFurigana).toEqual([
      { text: '夜', ruby: 'よる' },
      { text: 'に', ruby: '' },
      { text: '駆', ruby: 'か' },
      { text: 'ける', ruby: '' },
    ]);
    expect(own.line?.romaji).toBe('shizu mu you ni');
    expect(own.line?.furigana).toEqual([
      { text: '沈', ruby: 'しず' },
      { text: 'むように', ruby: '' },
    ]);
    expect(own.line?.parts.find((part) => part.highlight)?.furigana.map((s) => s.text).join('')).toBe('沈む');

    const preferred: JackpotWord = body.jackpots[preferredCard];
    expect(preferred.line?.text).toBe('沈んじゃった');
    // word_songs.seen_as is the form the line actually wears — highlight it.
    expect(preferred.line?.highlight).toBe('沈ん');
    expect(preferred.line?.translation).toBe('I sank.');
    const hit = preferred.line?.parts.find((part) => part.highlight);
    expect(hit?.furigana.map((s) => s.text).join('')).toBe('沈ん');

    const first: JackpotWord = body.jackpots[firstLinkCard];
    expect(first.line?.text).toBe('沈む夜');
  });

  test('missing translation becomes null and a word without a line resolves with line null', async () => {
    const songId = addSong('Unanalysed');
    const translatedWord = addWord({
      lemma: '進む',
      reading: 'すすむ',
      romaji: 'susumu',
      glosses: ['to advance'],
    });
    const blankTranslationWord = addWord({
      lemma: '住む',
      reading: 'すむ',
      romaji: 'sumu',
      glosses: ['to live'],
    });
    const noLineWord = addWord({
      lemma: '包む',
      reading: 'つつむ',
      romaji: 'tsutsumu',
      glosses: ['to wrap'],
    });
    const unanalysedLine = addLine({
      songId,
      text: '進む道',
      tokens: [token('進', 'すす', 'すす', 'susu', '進む')],
    });
    const blankTranslationLine = addLine({
      songId,
      text: '住む街',
      tokens: [token('住', 'す', 'す', 'su', '住む')],
      translation: '   ',
      withAnalysis: true,
    });
    addWordSong(translatedWord, songId, unanalysedLine, '進む');
    addWordSong(blankTranslationWord, songId, blankTranslationLine, '住む');

    const noTranslationCard = addCard({ kind: 'vocab', wordId: translatedWord });
    const blankTranslationCard = addCard({
      kind: 'vocab',
      wordId: blankTranslationWord,
    });
    const noLineCard = addCard({ kind: 'recall', wordId: noLineWord });

    const res = await api.request('/review/queue?limit=50&spelling=1');
    expect(res.status).toBe(200);
    const body = await res.json();

    const noAnalysis: JackpotWord = body.jackpots[noTranslationCard];
    expect(noAnalysis.line?.text).toBe('進む道');
    expect(noAnalysis.line?.translation).toBeNull();

    const blank: JackpotWord = body.jackpots[blankTranslationCard];
    expect(blank.line?.text).toBe('住む街');
    expect(blank.line?.translation).toBeNull();

    const noLine: JackpotWord = body.jackpots[noLineCard];
    expect(noLine.lemma).toBe('包む');
    expect(noLine.line).toBeNull();
  });
});

describe('queue line breakdowns', () => {
  test('each analysed line is sent once, for word cards and line cards alike', async () => {
    const songId = addSong('Breakdown');
    const wordId = addWord({
      lemma: '光る',
      reading: 'ひかる',
      romaji: 'hikaru',
      furigana: [{ text: '光', ruby: 'ひか' }, { text: 'る', ruby: '' }],
      glosses: ['to shine'],
    });
    const read = addLine({ songId, text: '星が光る', translation: 'Stars shine' });
    const unread = addLine({ songId, text: '夜が来る' });
    getDb()
      .prepare('UPDATE line_analysis SET chunks = ?, literal = ? WHERE line_id = ?')
      .run(JSON.stringify([{ text: '星が光る', role: 'expression' }]), 'star shine', read);
    addWordSong(wordId, songId, read, '光る');
    addCard({ kind: 'vocab', wordId });
    addCard({ kind: 'listening', songId, lineId: read });
    addCard({ kind: 'listening', songId, lineId: unread });

    const { lines } = await (await api.request('/review/queue?limit=50&spelling=1')).json();
    expect(Object.keys(lines)).toEqual([String(read)]);
    expect(lines[read]).toMatchObject({
      songId,
      text: '星が光る',
      analysis: { translation: 'Stars shine', literal: 'star shine', notes: [], chunks: [{ text: '星が光る' }] },
    });
  });
});
