import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests, getDb } from '../server/db';
import { tokenizeLine, lineRomaji, lineKana } from '../server/nlp/tokenize';
import { isKanjiChar } from '../server/nlp/kana';
import { lineFurigana, CLOZE_BLANK } from '../server/lesson/build';
import { repairIterationMarks } from '../server/lesson/backfill-cards';
import type { AnalyzedToken } from '../server/nlp/tokenize';
import type { CardBack, CardFront, FuriganaSegment } from '../shared/types';

/**
 * A kanji repeat mark is kanji. 々 is never a word on its own, so it has to
 * stay attached to the character it repeats — with a reading over the whole
 * word — rather than showing as a bare symbol with no furigana.
 */

const hasKanji = (s: string) => [...s].some(isKanjiChar);

function expectKanjiUnderRuby(segments: FuriganaSegment[]) {
  for (const seg of segments) {
    if (!hasKanji(seg.text)) continue;
    expect(seg.ruby.length).toBeGreaterThan(0);
    expect(hasKanji(seg.ruby)).toBe(false);
  }
}

describe('iteration marks in the tokenizer', () => {
  test('日々 before Latin text stays one word with a reading and ruby', async () => {
    const toks = await tokenizeLine('悪夢に踊らされる日々head shot');
    const hibi = toks.find((t) => t.surface === '日々');
    expect(hibi).toBeDefined();
    expect(hibi?.reading).toBe('ひび');
    expect(hibi?.romaji).toBe('hibi');
    expect(hibi?.filler).toBe(false);
    expect(hibi?.furigana).toEqual([{ text: '日々', ruby: 'ひび' }]);
    expect(toks.some((t) => t.surface === '々')).toBe(false);
    expect(lineRomaji(toks)).toContain('hibi');
    expect(lineRomaji(toks)).not.toContain('々');
  });

  test('人々 kuromoji already keeps attached works mid-sentence', async () => {
    const toks = await tokenizeLine('人々の声が聞こえる');
    const people = toks.find((t) => t.surface === '人々');
    expect(people?.reading).toBe('ひとびと');
    expect(people?.romaji).toBe('hitobito');
    expect(people?.filler).toBe(false);
    expect(people?.furigana).toEqual([{ text: '人々', ruby: 'ひとびと' }]);
  });

  test('時々 keeps its dictionary reading and is one word', async () => {
    const toks = await tokenizeLine('時々そこには魔法が宿る');
    const sometimes = toks.find((t) => t.surface === '時々');
    expect(sometimes?.reading).toBe('ときどき');
    expect(sometimes?.romaji).toBe('tokidoki');
    expect(sometimes?.furigana).toEqual([{ text: '時々', ruby: 'ときどき' }]);
  });

  test('ゝ after kana merges into the preceding kana word', async () => {
    const toks = await tokenizeLine('こゝにいる');
    expect(toks[0].surface).toBe('こゝ');
    expect(toks[0].reading).toBe('ここ');
    expect(toks[0].romaji).toBe('koko');
    expect(toks[0].filler).toBe(false);
    expect(toks.some((t) => t.surface === 'ゝ')).toBe(false);
  });

  test('a 々 with nothing before it stays as it is', async () => {
    const toks = await tokenizeLine('々だけ');
    expect(toks[0].surface).toBe('々');
    expect(toks[0].filler).toBe(true);
    expect(toks[0].furigana).toEqual([{ text: '々', ruby: '' }]);
    expect(toks.some((t) => t.surface.includes('々') && t.surface !== '々')).toBe(false);
  });

  test('no non-filler token leaves a kanji (including 々) without ruby', async () => {
    const lines = [
      '悪夢に踊らされる日々head shot',
      '人々の声が聞こえる',
      '時々そこには魔法が宿る',
      '日々を過ごす',
      '理屈が 邪魔をする日々よ',
      '山々を見上げる',
      'こゝにいる',
    ];
    for (const line of lines) {
      const toks = await tokenizeLine(line);
      for (const t of toks.filter((x) => !x.filler)) {
        expect(t.furigana.map((s) => s.text).join('')).toBe(t.surface);
        expectKanjiUnderRuby(t.furigana);
      }
    }
  });
});

describe('repair of stored iteration-mark lines and cards', () => {
  const LINE = '悪夢に踊らされる日々head shot';

  beforeEach(() => {
    _setDbForTests(new Db(':memory:'));
  });

  afterEach(() => {
    _setDbForTests(null);
  });

  async function seedBrokenLesson() {
    const db = getDb();
    const good = await tokenizeLine(LINE);
    // Recreate the pre-fix stored token list: 日 + 々 as separate tokens.
    const old: AnalyzedToken[] = [];
    for (const t of good) {
      if (t.surface === '日々') {
        old.push({
          ...t,
          idx: old.length,
          surface: '日',
          reading: 'ひ',
          romaji: 'hi',
          baseForm: '日',
          baseReading: 'ひ',
          furigana: [{ text: '日', ruby: 'ひ' }],
          parts: ['日'],
        });
        old.push({
          ...t,
          idx: old.length,
          surface: '々',
          reading: '々',
          romaji: '々',
          baseForm: '々',
          baseReading: '々',
          pos: '記号',
          posDetail: '一般',
          furigana: [{ text: '々', ruby: '' }],
          filler: true,
          entry: undefined,
          grammar: [],
          priority: 0,
          parts: ['々'],
        });
      } else {
        old.push({ ...t, idx: old.length });
      }
    }

    const oldLineFuri = lineFurigana(old);
    const oldLineRomaji = lineRomaji(old);
    const targetIdx = old.findIndex((t) => t.surface === '踊ら');
    const blanked = old.map((t, i) => (i === targetIdx ? CLOZE_BLANK : t.surface)).join('');
    const clozeBack: CardBack = {
      answer: '踊ら',
      reading: 'おどら',
      romaji: 'odora',
      furigana: [{ text: '踊', ruby: 'おど' }, { text: 'ら', ruby: '' }],
      glosses: ['to dance'],
    };

    db.prepare(
      `INSERT INTO songs (id, title, artist, source, created_at)
       VALUES (1, 'Fixture', 'Artist', 'paste', '2024-01-01T00:00:00.000Z')`,
    ).run();
    db.prepare(
      `INSERT INTO lines (id, song_id, idx, text, verse_idx, tokens)
       VALUES (1, 1, 0, ?, 0, ?)`,
    ).run(LINE, JSON.stringify(old));

    const cards: { id: number; kind: string; dedupe_key: string; front: CardFront; back: CardBack }[] = [
      {
        id: 100,
        kind: 'cloze',
        dedupe_key: `cloze:1:${targetIdx}`,
        front: {
          prompt: 'Which word fills the blank?',
          jp: blanked,
          furigana: lineFurigana(old, targetIdx),
          romaji: old
            .map((t, i) => (i === targetIdx ? '___' : t.filler ? t.surface : t.romaji))
            .join(' ')
            .replace(/\s{2,}/g, ' ')
            .trim(),
          blankIdx: targetIdx,
          choices: [],
        },
        back: clozeBack,
      },
      {
        id: 101,
        kind: 'grammar',
        dedupe_key: 'grammar:1:passive',
        front: {
          prompt: 'What does 〜れる / 〜られる do?',
          jp: LINE,
          furigana: oldLineFuri,
          romaji: oldLineRomaji,
        },
        back: { answer: '〜れる / 〜られる', note: 'Passive or potential.' },
      },
      {
        id: 102,
        kind: 'listening',
        dedupe_key: 'listening:1',
        front: {
          prompt: 'What is this line saying?',
          audio: { youtubeId: 'dQw4w9WgXcQ', startMs: 1000, endMs: 5000 },
        },
        back: {
          answer: LINE,
          furigana: oldLineFuri,
          reading: lineKana(old),
          romaji: oldLineRomaji,
        },
      },
      {
        id: 103,
        kind: 'vocab',
        dedupe_key: 'vocab:999',
        front: {
          prompt: 'What does this word mean?',
          jp: '踊る',
          furigana: [{ text: '踊', ruby: 'おど' }, { text: 'る', ruby: '' }],
          romaji: 'odoru',
        },
        back: { answer: 'to dance', reading: 'おどる', romaji: 'odoru' },
      },
    ];

    const insCard = db.prepare(
      `INSERT INTO cards (id, kind, song_id, line_id, dedupe_key, front, back, created_at)
       VALUES (?, ?, 1, 1, ?, ?, ?, '2024-01-01T00:00:00.000Z')`,
    );
    for (const card of cards) {
      insCard.run(card.id, card.kind, card.dedupe_key, JSON.stringify(card.front), JSON.stringify(card.back));
    }

    const insSrs = db.prepare(
      `INSERT INTO srs (card_id, ease, interval_days, reps, lapses, due_at, last_quality, leech, suspended)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const card of cards) {
      insSrs.run(card.id, 2.3, 5, 3, 1, '2024-02-01T00:00:00.000Z', 4, 0, 0);
    }
    db.prepare(
      `INSERT INTO reviews (id, card_id, ts, quality, ms, given)
       VALUES (1, 100, '2024-01-02T00:00:00.000Z', 5, 1200, NULL)`,
    ).run();

    return { old, targetIdx };
  }

  function snapshot() {
    const db = getDb();
    return JSON.stringify({
      lines: db.query('SELECT id, tokens FROM lines ORDER BY id').all(),
      cards: db.query('SELECT id, kind, dedupe_key, front, back, created_at FROM cards ORDER BY id').all(),
      srs: db.query('SELECT * FROM srs ORDER BY card_id').all(),
      reviews: db.query('SELECT * FROM reviews ORDER BY id').all(),
    });
  }

  test('repairs tokens and card faces, preserves history, and is idempotent', async () => {
    const { old, targetIdx } = await seedBrokenLesson();
    const db = getDb();
    const before = snapshot();
    const vocabBefore = db.query<{ front: string; back: string }, []>(
      'SELECT front, back FROM cards WHERE id = 103',
    ).get();

    const first = await repairIterationMarks();
    expect(first.lines).toBe(1);
    expect(first.cards).toBe(3);

    const tokens = JSON.parse(
      db.query<{ tokens: string }, []>('SELECT tokens FROM lines WHERE id = 1').get()!.tokens,
    ) as AnalyzedToken[];
    const hibi = tokens.find((t) => t.surface === '日々');
    expect(hibi?.reading).toBe('ひび');
    expect(hibi?.romaji).toBe('hibi');
    expect(hibi?.filler).toBe(false);
    expect(hibi?.furigana).toEqual([{ text: '日々', ruby: 'ひび' }]);
    expect(tokens.some((t) => t.surface === '々')).toBe(false);
    for (const t of tokens.filter((x) => !x.filler)) expectKanjiUnderRuby(t.furigana);

    const readCard = (id: number) => {
      const row = db
        .query<{ front: string; back: string }, [number]>(
          'SELECT front, back FROM cards WHERE id = ?',
        )
        .get(id)!;
      return { front: JSON.parse(row.front) as CardFront, back: JSON.parse(row.back) as CardBack };
    };

    const cloze = readCard(100);
    expect(cloze.front.jp).toBe(old.map((t, i) => (i === targetIdx ? CLOZE_BLANK : t.surface)).join(''));
    expect(cloze.front.furigana?.map((s) => s.text).join('')).toBe(cloze.front.jp);
    expect(cloze.front.furigana?.some((s) => s.text.includes(CLOZE_BLANK) && !s.ruby)).toBe(true);
    expect(cloze.front.romaji).toContain('___');
    expect(cloze.front.romaji).toContain('hibi');
    expect(cloze.front.romaji).not.toContain('々');
    expectKanjiUnderRuby(cloze.front.furigana ?? []);
    // The cloze answer is not about the iteration mark and stays intact.
    expect(cloze.back).toEqual({
      answer: '踊ら',
      reading: 'おどら',
      romaji: 'odora',
      furigana: [{ text: '踊', ruby: 'おど' }, { text: 'ら', ruby: '' }],
      glosses: ['to dance'],
    });

    const grammar = readCard(101);
    expect(grammar.front.jp).toBe(LINE);
    expect(grammar.front.furigana?.map((s) => s.text).join('')).toBe(LINE);
    expect(grammar.front.romaji).toContain('hibi');
    expect(grammar.front.romaji).not.toContain('々');
    expectKanjiUnderRuby(grammar.front.furigana ?? []);

    const listening = readCard(102);
    expect(listening.back.answer).toBe(LINE);
    expect(listening.back.furigana?.map((s) => s.text).join('')).toBe(LINE);
    expect(listening.back.romaji).toContain('hibi');
    expect(listening.back.romaji).not.toContain('々');
    expect(listening.back.reading).toContain('ひび');
    expect(listening.back.reading).not.toContain('々');
    expectKanjiUnderRuby(listening.back.furigana ?? []);

    // Card ids, schedules, reviews and unrelated cards are untouched.
    for (const card of [100, 101, 102, 103]) {
      expect(db.query('SELECT id FROM cards WHERE id = ?').get(card)).toEqual({ id: card });
    }
    expect(db.query('SELECT * FROM srs ORDER BY card_id').all()).toEqual(
      JSON.parse(before).srs,
    );
    expect(db.query('SELECT * FROM reviews ORDER BY id').all()).toEqual(
      JSON.parse(before).reviews,
    );
    expect(
      db.query<{ front: string; back: string }, []>(
        'SELECT front, back FROM cards WHERE id = 103',
      ).get(),
    ).toEqual(vocabBefore);
    expect(old.length).toBeGreaterThan(0);

    const afterFirst = snapshot();
    const second = await repairIterationMarks();
    expect(second).toEqual({ lines: 0, cards: 0 });
    expect(snapshot()).toBe(afterFirst);
    expect(afterFirst).not.toBe(before);
  });
});
