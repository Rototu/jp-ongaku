import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { api } from '../server/routes/api';
import * as srs from '../server/srs/store';
import {
  buildVocabChoices,
  capGlossAnswer,
  normalizeGloss,
  tooAlike,
  vocabChoices,
  type VocabCandidate,
} from '../server/srs/vocab-choices';
import type { Card, CardBack, CardFront, ReviewQueue } from '../shared/types';

/** Deterministic PRNG so option order is testable. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function candidate(
  id: number,
  glosses: string[],
  opts: { pos?: string | null; songIds?: number[] } = {},
): VocabCandidate {
  return {
    id,
    pos: opts.pos ?? null,
    glosses,
    songIds: opts.songIds ?? [],
  };
}

describe('normalizeGloss / tooAlike', () => {
  test('folds case, trimming, leading "to" and parentheses', () => {
    expect(normalizeGloss('  To Sleep ')).toBe('sleep');
    expect(normalizeGloss('sleeping (inactivity)')).toBe('sleeping');
    expect(normalizeGloss('(to) run')).toBe('run');
  });

  test('tooAlike catches near-identical options', () => {
    expect(tooAlike('I cannot see it', "I can't see it")).toBe(true);
    expect(tooAlike('to sleep', 'to run')).toBe(false);
  });

  test('caps an answer at the first three glosses on both sides', () => {
    expect(capGlossAnswer(['a', 'b', 'c', 'd'])).toBe('a; b; c');
    expect(capGlossAnswer(['  a ', '', 'b'])).toBe('a; b');
  });
});

describe('vocabChoices', () => {
  const target = {
    answer: 'to sleep; sleeping; inactivity',
    glosses: ['to sleep', 'sleeping', 'inactivity', 'rest'],
    pos: '名詞',
    songIds: [1],
    wordId: 1,
  };

  test('right answer present exactly once and options distinct', () => {
    const candidates = [
      candidate(2, ['night'], { pos: '名詞', songIds: [1] }),
      candidate(3, ['to run', 'to dash'], { pos: '動詞', songIds: [1] }),
      candidate(4, ['morning'], { pos: '名詞', songIds: [2] }),
      candidate(5, ['to eat'], { pos: '動詞', songIds: [2] }),
    ];
    const options = vocabChoices(target, candidates, seeded(42));
    expect(options).toHaveLength(4);
    expect(new Set(options).size).toBe(4);
    expect(options.filter((o) => o === target.answer)).toHaveLength(1);
  });

  test('is deterministic with a seeded rand', () => {
    const candidates = [
      candidate(2, ['night'], { pos: '名詞', songIds: [1] }),
      candidate(3, ['to run', 'to dash'], { pos: '動詞', songIds: [1] }),
      candidate(4, ['morning'], { pos: '名詞', songIds: [2] }),
      candidate(5, ['to eat'], { pos: '動詞', songIds: [2] }),
    ];
    expect(vocabChoices(target, candidates, seeded(123))).toEqual(
      vocabChoices(target, candidates, seeded(123)),
    );
  });

  test('never offers a distractor that shares any normalised gloss', () => {
    const candidates = [
      candidate(2, ['Sleep'], { songIds: [1] }),
      candidate(3, ['to sleep'], { songIds: [1] }),
      candidate(4, ['(sleeping)'], { songIds: [1] }),
      candidate(5, ['night'], { songIds: [1] }),
    ];
    const options = vocabChoices(target, candidates, seeded(7));
    expect(options).toContain('night');
    expect(options).not.toContain('Sleep');
    expect(options).not.toContain('to sleep');
    expect(options).not.toContain('(sleeping)');
  });

  test('skips near-identical meanings with tooAlike', () => {
    const candidates = [
      candidate(2, ['sleeping inactivity'], { songIds: [1] }),
      candidate(3, ['night'], { songIds: [1] }),
    ];
    const options = vocabChoices(target, candidates, seeded(7));
    expect(options).toContain('night');
    expect(options).not.toContain('sleeping inactivity');
  });

  test('prefers same song, then same part of speech, then any word', () => {
    const candidates = [
      candidate(2, ['to run', 'to dash'], { pos: '動詞', songIds: [1] }),
      candidate(3, ['morning'], { pos: '名詞', songIds: [2] }),
      candidate(4, ['to eat'], { pos: '動詞', songIds: [2] }),
      candidate(5, ['night'], { pos: '名詞', songIds: [1] }),
    ];
    const options = vocabChoices(target, candidates, () => 0);
    expect(options).toHaveLength(4);
    expect(options).toContain('night');
    expect(options).toContain('to run; to dash');
    expect(options).toContain('morning');
    expect(options).not.toContain('to eat');
  });

  test('caps both the right answer and distractors to three glosses', () => {
    const longTarget = {
      ...target,
      answer: 'to sleep; sleeping; inactivity; rest; nap',
      glosses: ['to sleep', 'sleeping', 'inactivity', 'rest', 'nap'],
    };
    const candidates = [
      candidate(2, ['night', 'evening', 'darkness', 'late'], { songIds: [1] }),
    ];
    const options = vocabChoices(longTarget, candidates, seeded(3));
    expect(options).toContain('to sleep; sleeping; inactivity');
    expect(options).toContain('night; evening; darkness');
    expect(options.some((o) => o.includes('rest'))).toBe(false);
    expect(options.some((o) => o.includes('late'))).toBe(false);
  });

  test('falls back to what is available, and omits the card with none', () => {
    const one = [candidate(2, ['night'], { songIds: [1] })];
    expect(vocabChoices(target, one, seeded(1))).toHaveLength(2);

    const two = [
      candidate(2, ['night'], { songIds: [1] }),
      candidate(3, ['morning'], { songIds: [2] }),
    ];
    expect(vocabChoices(target, two, seeded(1))).toHaveLength(3);

    const unsafe = [candidate(2, ['to sleep'], { songIds: [1] })];
    expect(vocabChoices(target, unsafe, seeded(1))).toEqual([]);
    expect(vocabChoices({ ...target, answer: '', glosses: [] }, one, seeded(1))).toEqual([]);
  });

  test('excludes the target word itself even when a gloss differs', () => {
    const candidates = [
      candidate(1, ['unrelated'], { songIds: [1] }),
      candidate(2, ['night'], { songIds: [1] }),
    ];
    const options = vocabChoices(target, candidates, seeded(9));
    expect(options).not.toContain('unrelated');
    expect(options).toContain('night');
  });
});

// --- DB-backed queue behaviour ------------------------------------------------

function insertSong(title: string): number {
  const db = getDb();
  return (
    db
      .prepare(
        `INSERT INTO songs (title, artist, source, created_at)
         VALUES (?, 'Test Artist', 'paste', datetime('now')) RETURNING id`,
      )
      .get(title) as { id: number }
  ).id;
}

function insertLine(songId: number, idx: number): number {
  const db = getDb();
  return (
    db
      .prepare(
        `INSERT INTO lines (song_id, idx, text, tokens)
         VALUES (?, ?, ?, '[]') RETURNING id`,
      )
      .get(songId, idx, `line ${idx}`) as { id: number }
  ).id;
}

function insertWord(opts: {
  lemma: string;
  reading: string;
  glosses: string[];
  pos?: string | null;
  songId?: number | null;
  lineId?: number | null;
}): number {
  const db = getDb();
  const id = (
    db
      .prepare(
        `INSERT INTO words
           (lemma, reading, romaji, furigana, glosses, pos, created_at)
         VALUES (?, ?, ?, '', ?, ?, datetime('now')) RETURNING id`,
      )
      .get(
        opts.lemma,
        opts.reading,
        opts.reading,
        JSON.stringify(opts.glosses),
        opts.pos ?? null,
      ) as { id: number }
  ).id;
  if (opts.songId != null && opts.lineId != null) {
    db.prepare(
      `INSERT INTO word_songs (word_id, song_id, line_id) VALUES (?, ?, ?)`,
    ).run(id, opts.songId, opts.lineId);
  }
  return id;
}

function insertCard(opts: {
  kind?: string;
  dedupeKey?: string;
  songId?: number | null;
  wordId?: number | null;
  front: CardFront;
  back: CardBack;
}): number {
  const db = getDb();
  const id = (
    db
      .prepare(
        `INSERT INTO cards
           (kind, song_id, word_id, dedupe_key, front, back, created_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
      )
      .get(
        opts.kind ?? 'vocab',
        opts.songId ?? null,
        opts.wordId ?? null,
        opts.dedupeKey ?? `k${Math.random()}`,
        JSON.stringify(opts.front),
        JSON.stringify(opts.back),
      ) as { id: number }
  ).id;
  db.prepare(
    `INSERT INTO srs (card_id, due_at) VALUES (?, datetime('now', '-1 minute'))`,
  ).run(id);
  return id;
}

function furigana(text: string, ruby: string) {
  return [{ text, ruby }];
}

describe('/review/queue vocab options', () => {
  beforeEach(() => {
    _setDbForTests(new Db(':memory:'));
  });

  afterEach(() => {
    _setDbForTests(null);
  });

  test('builds four meaning options from the same song and part of speech first', async () => {
    const songA = insertSong('Song A');
    const songB = insertSong('Song B');
    const lineA = insertLine(songA, 0);
    const lineB = insertLine(songB, 0);

    const targetWord = insertWord({
      lemma: '眠り',
      reading: 'ねむり',
      glosses: ['to sleep', 'sleeping', 'inactivity', 'rest'],
      pos: '名詞',
      songId: songA,
      lineId: lineA,
    });
    insertWord({
      lemma: '寝る',
      reading: 'ねる',
      glosses: ['to sleep'],
      pos: '動詞',
      songId: songA,
      lineId: lineA,
    });
    insertWord({
      lemma: '夜',
      reading: 'よる',
      glosses: ['night'],
      pos: '名詞',
      songId: songA,
      lineId: lineA,
    });
    insertWord({
      lemma: '走る',
      reading: 'はしる',
      glosses: ['to run', 'to dash'],
      pos: '動詞',
      songId: songA,
      lineId: lineA,
    });
    insertWord({
      lemma: '朝',
      reading: 'あさ',
      glosses: ['morning'],
      pos: '名詞',
      songId: songB,
      lineId: lineB,
    });
    insertWord({
      lemma: '食べる',
      reading: 'たべる',
      glosses: ['to eat'],
      pos: '動詞',
      songId: songB,
      lineId: lineB,
    });

    insertCard({
      songId: songA,
      wordId: targetWord,
      front: {
        prompt: 'What does this word mean?',
        jp: '眠り',
        furigana: furigana('眠り', 'ねむり'),
        romaji: 'nemuri',
      },
      back: {
        answer: 'to sleep; sleeping; inactivity; rest',
        reading: 'ねむり',
        romaji: 'nemuri',
        glosses: ['to sleep', 'sleeping', 'inactivity', 'rest'],
      },
    });

    const res = await api.request('/review/queue?limit=10&kinds=vocab&ahead=1');
    expect(res.status).toBe(200);
    const body = (await res.json()) as ReviewQueue;
    const card = body.cards.find((c) => c.kind === 'vocab')!;
    const options = body.vocab?.[card.id] ?? [];
    expect(options).toHaveLength(4);
    expect(new Set(options).size).toBe(4);
    expect(options).toContain('to sleep; sleeping; inactivity');
    expect(options).toContain('night');
    expect(options).toContain('to run; to dash');
    expect(options).toContain('morning');
    expect(options).not.toContain('to eat');
    // The client compares against back.answer, so it is the exact right option.
    expect(card.back.answer).toBe('to sleep; sleeping; inactivity');
    expect(options.filter((o) => o === card.back.answer)).toHaveLength(1);
  });

  test('omits the card from the map when no safe distractor exists', async () => {
    const song = insertSong('Solo');
    const line = insertLine(song, 0);
    const targetWord = insertWord({
      lemma: '眠り',
      reading: 'ねむり',
      glosses: ['to sleep'],
      pos: '名詞',
      songId: song,
      lineId: line,
    });
    insertCard({
      songId: song,
      wordId: targetWord,
      front: {
        prompt: 'What does this word mean?',
        jp: '眠り',
        furigana: furigana('眠り', 'ねむり'),
        romaji: 'nemuri',
      },
      back: {
        answer: 'to sleep',
        reading: 'ねむり',
        romaji: 'nemuri',
        glosses: ['to sleep'],
      },
    });

    const res = await api.request('/review/queue?limit=10&kinds=vocab&ahead=1');
    const body = (await res.json()) as ReviewQueue;
    const card = body.cards.find((c) => c.kind === 'vocab')!;
    expect(body.vocab?.[card.id]).toBeUndefined();
  });

  test('offers the options available when fewer than three safe distractors exist', () => {
    const song = insertSong('Two');
    const line = insertLine(song, 0);
    const wordId = insertWord({
      lemma: '眠り',
      reading: 'ねむり',
      glosses: ['to sleep'],
      pos: '名詞',
      songId: song,
      lineId: line,
    });
    insertCard({
      songId: song,
      wordId,
      front: {
        prompt: 'What does this word mean?',
        jp: '眠り',
        furigana: furigana('眠り', 'ねむり'),
      },
      back: { answer: 'to sleep', glosses: ['to sleep'] },
    });
    insertWord({
      lemma: '夜',
      reading: 'よる',
      glosses: ['night'],
      pos: '名詞',
      songId: song,
      lineId: line,
    });
    const cardId = getDb()
      .query<{ id: number }, []>("SELECT id FROM cards WHERE kind = 'vocab'")
      .get()!.id;
    const cards: Card[] = [srs.getCard(cardId)!];
    const out = buildVocabChoices(cards, seeded(5));
    const options = Object.values(out)[0] ?? [];
    expect(options).toHaveLength(2);
    expect(options).toContain('to sleep');
    expect(options).toContain('night');
  });

  test('vocab `given` rows never compare a meaning to a reading', () => {
    const db = getDb();
    const cardId = insertCard({
      kind: 'vocab',
      dedupeKey: 'vocab:given',
      front: {
        prompt: 'What does this word mean?',
        jp: '眠り',
        furigana: furigana('眠り', 'ねむり'),
      },
      back: { answer: 'to sleep; sleeping', glosses: ['to sleep', 'sleeping'] },
    });
    db.prepare('UPDATE srs SET lapses = 2 WHERE card_id = ?').run(cardId);
    // An old typed-reading row and a new English wrong pick.
    db.prepare(
      `INSERT INTO reviews (card_id, ts, quality, ms, given)
       VALUES (?, datetime('now'), 1, 500, ?)`,
    ).run(cardId, 'ねむり');
    db.prepare(
      `INSERT INTO reviews (card_id, ts, quality, ms, given)
       VALUES (?, datetime('now'), 1, 500, ?)`,
    ).run(cardId, 'to sleep');

    const clusters = srs.troubleClusters();
    expect(clusters.length).toBeGreaterThan(0);
    const items = clusters.flatMap((cluster) => cluster.items);
    // The old reading is not offered as a second "word" beside 眠り.
    expect(items).not.toContain('ねむり');
    expect(items).not.toContain('to sleep');

    // Vocab rows do not become cloze word-confusion patterns.
    const patterns = srs.mistakePatterns();
    expect(patterns.some((p) => p.kind === 'confusion')).toBe(false);
  });

  test('every queued card whose front has kanji carries furigana covering it', async () => {
    const song = insertSong('Guard');
    const line = insertLine(song, 0);
    const wordId = insertWord({
      lemma: '眠り',
      reading: 'ねむり',
      glosses: ['to sleep'],
      pos: '名詞',
      songId: song,
      lineId: line,
    });

    insertCard({
      kind: 'vocab',
      dedupeKey: 'vocab:guard',
      songId: song,
      wordId,
      front: {
        prompt: 'What does this word mean?',
        jp: '眠り',
        furigana: furigana('眠り', 'ねむり'),
        romaji: 'nemuri',
      },
      back: {
        answer: 'to sleep',
        reading: 'ねむり',
        romaji: 'nemuri',
        glosses: ['to sleep'],
      },
    });
    insertCard({
      kind: 'grammar',
      dedupeKey: 'grammar:guard',
      songId: song,
      front: {
        prompt: 'What does this do?',
        jp: '星が光っている',
        furigana: [
          { text: '星', ruby: 'ほし' },
          { text: 'が', ruby: '' },
          { text: '光', ruby: 'ひか' },
          { text: 'っている', ruby: '' },
        ],
        romaji: 'hoshi ga hikatte iru',
      },
      back: { answer: '〜ている' },
    });
    insertCard({
      kind: 'cloze',
      dedupeKey: 'cloze:guard',
      songId: song,
      front: {
        prompt: 'Which word fills the blank?',
        jp: '夜空に＿＿＿が光っている',
        furigana: [
          { text: '夜空', ruby: 'よぞら' },
          { text: 'に＿＿＿が', ruby: '' },
          { text: '光', ruby: 'ひか' },
          { text: 'っている', ruby: '' },
        ],
        romaji: 'yozora ni ___ ga hikatte iru',
      },
      back: { answer: '星', reading: 'ほし', romaji: 'hoshi', furigana: furigana('星', 'ほし') },
    });
    insertCard({
      kind: 'kanji',
      dedupeKey: 'kanji:guard',
      songId: song,
      front: {
        prompt: 'What is this kanji?',
        jp: '星',
        furigana: furigana('星', 'ほし'),
        romaji: 'hoshi',
      },
      back: { answer: 'star' },
    });
    insertCard({
      kind: 'recall',
      dedupeKey: 'recall:guard',
      songId: song,
      front: { prompt: 'How do you say this in Japanese?', meaning: 'night' },
      back: { answer: '夜', reading: 'よる', romaji: 'yoru' },
    });
    insertCard({
      kind: 'kana',
      dedupeKey: 'kana:guard',
      front: { prompt: 'Which romaji?', jp: 'シ' },
      back: { answer: 'shi', romaji: 'shi' },
    });

    const res = await api.request('/review/queue?limit=50&ahead=1');
    expect(res.status).toBe(200);
    const body = (await res.json()) as ReviewQueue;
    expect(body.cards.length).toBeGreaterThanOrEqual(5);

    const hasKanji = (s: string) => /[\u3400-\u9fff]/.test(s);
    for (const card of body.cards) {
      if (!card.front.jp || !hasKanji(card.front.jp)) continue;
      const segments = card.front.furigana ?? [];
      expect(segments.length).toBeGreaterThan(0);
      expect(segments.map((s) => s.text).join('')).toBe(card.front.jp);
      for (const segment of segments) {
        if (!hasKanji(segment.text)) continue;
        expect(segment.ruby.trim().length).toBeGreaterThan(0);
        expect(hasKanji(segment.ruby)).toBe(false);
      }
    }
  });
});
