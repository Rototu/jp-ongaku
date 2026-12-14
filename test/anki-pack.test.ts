import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../server/sqlite';
import { _setDbForTests } from '../server/db';
import type { AnalyzedToken } from '../server/nlp/tokenize';
import type { FuriganaSegment } from '../shared/types';
import { ANKI_ID_FIELD, ANKI_TAG } from '../server/anki/types';
import { ANKI_MODELS, GRAMMAR_MODEL, LINE_MODEL, VOCAB_MODEL } from '../server/anki/models';
import {
  buildPack,
  deckPath,
  escapeHtml,
  loadPackInput,
  noteId,
  renderFurigana,
} from '../server/anki/pack';
import type {
  PackInput,
  PackInputGrammar,
  PackInputLine,
  PackInputLineAnalysis,
  PackInputWord,
} from '../server/anki/pack';

function tok(
  surface: string,
  furigana: FuriganaSegment[],
  romaji = 'romaji',
): AnalyzedToken {
  return {
    surface,
    furigana,
    romaji,
    filler: false,
  } as AnalyzedToken;
}

function makeLine(
  idx: number,
  text: string,
  opts: {
    tokens?: AnalyzedToken[];
    analysis?: Partial<PackInputLineAnalysis> | null;
  } = {},
): PackInputLine {
  const tokens = opts.tokens ?? [tok(text, [{ text, ruby: '' }])];
  let analysis: PackInputLineAnalysis | null = null;
  if (opts.analysis !== undefined && opts.analysis !== null) {
    analysis = {
      translation: opts.analysis.translation ?? null,
      literal: opts.analysis.literal ?? null,
      notes: opts.analysis.notes ?? [],
      chunks: opts.analysis.chunks ?? [],
    };
  }
  return { idx, text, tokens, analysis };
}

function makeWord(overrides: Partial<PackInputWord> = {}): PackInputWord {
  return {
    lemma: '星',
    reading: 'ほし',
    romaji: 'hoshi',
    furigana: [{ text: '星', ruby: 'ほし' }],
    glosses: ['star'],
    pos: '名詞',
    jlpt: 5,
    priority: 80,
    enrolled: false,
    lineIdxs: [],
    ...overrides,
  };
}

function makeGrammar(overrides: Partial<PackInputGrammar> = {}): PackInputGrammar {
  return {
    key: 'te-iru',
    pattern: '〜ている',
    explanation: 'Progressive or resulting state.',
    lineIdxs: [],
    ...overrides,
  };
}

function makeInput(overrides: Partial<PackInput> = {}): PackInput {
  return {
    song: { id: 7, title: '夜に駆ける', artist: 'YOASOBI' },
    lines: [],
    words: [],
    grammar: [],
    ...overrides,
  };
}

function notesFor(pack: ReturnType<typeof buildPack>, model: string) {
  return pack.notes.filter((note) => note.model === model);
}

describe('furigana encoding', () => {
  test('puts one leading ASCII space before every ruby segment', () => {
    expect(renderFurigana([{ text: '夜空', ruby: 'よぞら' }])).toBe(' 夜空[よぞら]');
    expect(
      renderFurigana([
        { text: '夜空', ruby: 'よぞら' },
        { text: 'に', ruby: '' },
      ]),
    ).toBe(' 夜空[よぞら]に');
    expect(
      renderFurigana([
        { text: '漢字', ruby: 'かんじ' },
        { text: '字', ruby: 'じ' },
      ]),
    ).toBe(' 漢字[かんじ] 字[じ]');
  });

  test('escapes literal brackets in segments without ruby', () => {
    expect(renderFurigana([{ text: 'a[b]c', ruby: '' }])).toBe('a&#91;b&#93;c');
  });

  test('escapes literal brackets inside ruby segments', () => {
    expect(renderFurigana([{ text: '漢[字]', ruby: 'かん[じ]' }])).toBe(
      ' 漢&#91;字&#93;[かん&#91;じ&#93;]',
    );
  });

  test('replaces spaces inside a ruby segment with U+3000', () => {
    expect(renderFurigana([{ text: '日 本', ruby: 'にほん' }])).toBe(
      ' 日\u3000本[にほん]',
    );
  });

  test('skips empty segments', () => {
    expect(
      renderFurigana([
        { text: '', ruby: 'x' },
        { text: 'あ', ruby: '' },
        { text: '', ruby: '' },
      ]),
    ).toBe('あ');
  });

  test('escapes HTML inside furigana segments', () => {
    expect(renderFurigana([{ text: '<&>', ruby: '' }])).toBe('&lt;&amp;&gt;');
    expect(renderFurigana([{ text: '漢', ruby: '<&>' }])).toBe(
      ' 漢[&lt;&amp;&gt;]',
    );
  });
});

describe('HTML escaping', () => {
  test('escapes ampersands, angle brackets and newlines', () => {
    expect(escapeHtml('a & <b> c\nd')).toBe('a &amp; &lt;b&gt; c<br>d');
  });

  test('every text field is escaped in the built notes', () => {
    const input = makeInput({
      lines: [
        makeLine(0, '<b>line</b> & \n end', {
          analysis: {
            translation: '<i>translation</i> & more',
            literal: 'literal <raw>',
            notes: [{ pattern: '<pre>', explanation: 'a & b\nnext' }],
          },
        }),
      ],
      words: [
        makeWord({
          lemma: '星',
          reading: 'ほし',
          furigana: [{ text: '<星>', ruby: 'ほし' }],
          glosses: ['star & <light>', 'second\nline'],
          pos: '<noun>',
        }),
      ],
      grammar: [
        makeGrammar({
          pattern: '<pattern>',
          explanation: 'one & <two>',
          lineIdxs: [0],
        }),
      ],
    });
    const pack = buildPack(input);
    const vocab = notesFor(pack, VOCAB_MODEL.name)[0];
    const line = notesFor(pack, LINE_MODEL.name)[0];
    const grammar = notesFor(pack, GRAMMAR_MODEL.name)[0];

    expect(vocab.fields.Word).toBe(' &lt;星&gt;[ほし]');
    expect(vocab.fields.Meanings).toBe('star &amp; &lt;light&gt;; second<br>line');
    expect(vocab.fields.POS).toBe('&lt;noun&gt;');
    expect(line.fields.Line).toBe('&lt;b&gt;line&lt;/b&gt; &amp; <br> end');
    expect(line.fields.Translation).toBe('&lt;i&gt;translation&lt;/i&gt; &amp; more');
    expect(line.fields.Literal).toBe('literal &lt;raw&gt;');
    expect(line.fields.Notes).toBe('&lt;pre&gt;: a &amp; b<br>next');
    expect(grammar.fields.Pattern).toBe('&lt;pattern&gt;');
    expect(grammar.fields.Explanation).toBe('one &amp; &lt;two&gt;');
    // The Japanese-only field carries the furigana markup, not the gloss.
    expect(line.fields.Line).not.toContain('translation');
  });
});

describe('deck names', () => {
  test('sanitizes artist and title and uses an en dash', () => {
    expect(deckPath('A::B', 'T\n\tX::Y', 'Vocab')).toBe(
      'jp-ongaku::A:B – T X:Y::Vocab',
    );
  });

  test('collapses repeated separators and trims', () => {
    expect(deckPath('  A::::B  ', '\n\tTitle\t\n', 'Lines')).toBe(
      'jp-ongaku::A:B – Title::Lines',
    );
  });

  test('falls back when the sanitized name is empty', () => {
    expect(deckPath(' \n\t ', '  ', 'Grammar')).toBe(
      'jp-ongaku::Unknown artist – Untitled::Grammar',
    );
  });

  test('turns boundary colons into fullwidth colons', () => {
    expect(deckPath('Artist', 'Re:Re:', 'Vocab')).toBe(
      'jp-ongaku::Artist – Re:Re：::Vocab',
    );
    expect(deckPath(':Artist', ':Title:', 'Lines')).toBe(
      'jp-ongaku::：Artist – ：Title：::Lines',
    );
    expect(deckPath('A::', 'B::', 'Grammar')).toBe(
      'jp-ongaku::A： – B：::Grammar',
    );
  });

  test('all three decks are used by the built pack', () => {
    const input = makeInput({
      song: { id: 7, title: 'T::X', artist: 'A::B' },
      lines: [makeLine(0, '夜空に星が光っている')],
      words: [makeWord({ lineIdxs: [0] })],
      grammar: [makeGrammar({ lineIdxs: [0] })],
    });
    const pack = buildPack(input);
    expect(new Set(pack.notes.map((n) => n.deck))).toEqual(
      new Set([
        'jp-ongaku::A:B – T:X::Vocab',
        'jp-ongaku::A:B – T:X::Lines',
        'jp-ongaku::A:B – T:X::Grammar',
      ]),
    );
  });
});

describe('stable ids', () => {
  test('uses <kind>-<songId>-<sha1-12> for every note', () => {
    const input = makeInput({
      lines: [makeLine(0, '夜空に星が光っている')],
      words: [makeWord({ lineIdxs: [0] })],
      grammar: [makeGrammar({ lineIdxs: [0] })],
    });
    const pack = buildPack(input);
    expect(pack.notes).toHaveLength(3);
    for (const note of pack.notes) {
      expect(note.id).toMatch(/^(vocab|line|grammar)-7-[0-9a-f]{12}$/);
    }
  });

  test('hashes the documented content keys', () => {
    const vocabKey = '星\u0000ほし';
    const lineKey = '夜空に 星が光っている';
    const vocabHash = createHash('sha1').update(vocabKey).digest('hex').slice(0, 12);
    const lineHash = createHash('sha1').update(lineKey).digest('hex').slice(0, 12);

    expect(noteId('vocab', 7, vocabKey)).toBe(`vocab-7-${vocabHash}`);
    expect(noteId('line', 7, lineKey)).toBe(`line-7-${lineHash}`);
    expect(noteId('grammar', 7, 'te-iru')).toBe(
      `grammar-7-${createHash('sha1').update('te-iru').digest('hex').slice(0, 12)}`,
    );

    const pack = buildPack(
      makeInput({
        lines: [makeLine(0, '  夜空に\t星が光っている  ')],
      }),
    );
    expect(pack.notes[0].id).toBe(`line-7-${lineHash}`);
  });

  test('is stable across identical builds and changes with song id', () => {
    const input = makeInput({
      lines: [makeLine(0, '夜空に星が光っている')],
      words: [makeWord({ lineIdxs: [0] })],
      grammar: [makeGrammar({ lineIdxs: [0] })],
    });
    const first = buildPack(input);
    const second = buildPack(input);
    expect(second.notes.map((n) => n.id)).toEqual(first.notes.map((n) => n.id));
    expect(second).toEqual(first);

    const other = buildPack({
      ...input,
      song: { ...input.song, id: 8 },
    });
    expect(other.notes.map((n) => n.id)).not.toEqual(first.notes.map((n) => n.id));
  });

  test('deduplicates repeated content so ids within a pack stay unique', () => {
    const input = makeInput({
      lines: [
        makeLine(0, '夜空に星が光っている'),
        makeLine(1, '夜空に星が光っている'),
        makeLine(2, '  夜空に星が光っている  '),
      ],
      words: [
        makeWord({ lineIdxs: [0] }),
        makeWord({ lemma: '星', reading: 'ほし', priority: 90, lineIdxs: [1] }),
      ],
      grammar: [
        makeGrammar({ lineIdxs: [0] }),
        makeGrammar({ key: 'te-iru', lineIdxs: [1] }),
      ],
    });
    const pack = buildPack(input);
    expect(pack.notes).toHaveLength(3);
    expect(new Set(pack.notes.map((n) => n.id)).size).toBe(pack.notes.length);
  });
});

describe('pack contents', () => {
  test('a chorus repeated four times becomes one line note', () => {
    const chorus = '君の声を探している';
    const input = makeInput({
      lines: [
        makeLine(0, chorus, { analysis: { translation: 'I am searching for your voice' } }),
        makeLine(1, '夜空に星が光っている'),
        makeLine(2, chorus),
        makeLine(3, chorus),
        makeLine(4, chorus),
      ],
    });
    const lines = notesFor(buildPack(input), LINE_MODEL.name);
    expect(lines).toHaveLength(2);
    const note = lines.find((n) => n.fields.Line.includes('君の声'))!;
    expect(note.fields.Translation).toBe('I am searching for your voice');
  });

  test('uses the first grammar occurrence (lowest line idx)', () => {
    const input = makeInput({
      lines: [
        makeLine(0, 'First occurrence line', {
          analysis: {
            translation: 'first translation',
            chunks: [{ text: 'First occurrence line', furigana: [{ text: 'First', ruby: 'いち' }] }],
          },
        }),
        makeLine(1, 'Second occurrence line', {
          analysis: { translation: 'second translation' },
        }),
        makeLine(2, 'Third occurrence line'),
      ],
      grammar: [makeGrammar({ lineIdxs: [2, 0, 1] })],
    });
    const grammar = notesFor(buildPack(input), GRAMMAR_MODEL.name)[0];
    expect(grammar.fields.Example).toContain('First');
    expect(grammar.fields.Example).not.toContain('Third');
    expect(grammar.fields.Translation).toBe('first translation');
  });

  test('fills every non-id field of the model and no extras', () => {
    const input = makeInput({
      lines: [makeLine(0, '夜空に星が光っている')],
      words: [makeWord({ lineIdxs: [0] })],
      grammar: [makeGrammar({ lineIdxs: [0] })],
    });
    const pack = buildPack(input);
    expect(pack.models.map((m) => m.name)).toEqual([
      VOCAB_MODEL.name,
      LINE_MODEL.name,
      GRAMMAR_MODEL.name,
    ]);
    expect(pack.models).toEqual(ANKI_MODELS);
    for (const model of pack.models) {
      expect(model.fields[0]).toBe(ANKI_ID_FIELD);
      for (const template of model.templates) {
        expect(template.front).not.toContain(ANKI_ID_FIELD);
        expect(template.back).not.toContain(ANKI_ID_FIELD);
      }
    }
    for (const note of pack.notes) {
      const model = pack.models.find((m) => m.name === note.model)!;
      const expected = model.fields.slice(1).sort();
      expect(Object.keys(note.fields).sort()).toEqual(expected);
      for (const value of Object.values(note.fields)) {
        expect(typeof value).toBe('string');
      }
      expect(note.fields).not.toHaveProperty(ANKI_ID_FIELD);
    }
  });

  test('templates guard optional romaji, always show the answer divider and support both night classes', () => {
    for (const model of ANKI_MODELS) {
      const back = model.templates[0].back;
      expect(back).toContain('<hr id="answer" class="divider">');
      expect(back.match(/<hr\b/g)).toHaveLength(1);
      expect(model.css).toContain('.nightMode');
      expect(model.css).toContain('.night_mode');
    }
    expect(VOCAB_MODEL.templates[0].back).toContain('{{#Romaji}}');
    expect(LINE_MODEL.templates[0].back).toContain('{{#Romaji}}');
    expect(GRAMMAR_MODEL.templates[0].back).toContain('{{#ExampleRomaji}}');
    expect(LINE_MODEL.templates[0].back).not.toContain('{{#Translation}}');
    expect(GRAMMAR_MODEL.templates[0].back).not.toContain('{{#Explanation}}');
    expect(GRAMMAR_MODEL.templates[0].back).not.toContain('{{#Translation}}');
  });

  test('every front template shows its romaji field', () => {
    expect(VOCAB_MODEL.templates[0].front).toContain('{{#Romaji}}');
    expect(VOCAB_MODEL.templates[0].front).toContain('{{Romaji}}');
    expect(LINE_MODEL.templates[0].front).toContain('{{#Romaji}}');
    expect(LINE_MODEL.templates[0].front).toContain('{{Romaji}}');
    expect(GRAMMAR_MODEL.templates[0].front).toContain('{{#ExampleRomaji}}');
    expect(GRAMMAR_MODEL.templates[0].front).toContain('{{ExampleRomaji}}');
  });

  test('tags are the base tag and the song tag with no whitespace', () => {
    const input = makeInput({
      lines: [makeLine(0, '夜空に星が光っている')],
      words: [makeWord({ lineIdxs: [0] })],
      grammar: [makeGrammar({ lineIdxs: [0] })],
    });
    for (const note of buildPack(input).notes) {
      expect(note.tags).toEqual([ANKI_TAG, 'jp-ongaku::song-7']);
      for (const tag of note.tags) {
        expect(tag).not.toMatch(/\s/);
      }
    }
  });

  test('exports only enrolled or qualified vocabulary', () => {
    const input = makeInput({
      lines: [makeLine(0, '夜空に星が光っている')],
      words: [
        makeWord({ lemma: '星', reading: 'ほし', priority: 80, enrolled: false }),
        makeWord({
          lemma: '低',
          reading: 'ひく',
          furigana: [{ text: '低', ruby: 'ひく' }],
          priority: 10,
          enrolled: false,
        }),
        makeWord({
          lemma: '手動',
          reading: 'しゅどう',
          furigana: [{ text: '手動', ruby: 'しゅどう' }],
          priority: 10,
          enrolled: true,
        }),
      ],
    });
    const vocab = notesFor(buildPack(input), VOCAB_MODEL.name);
    expect(vocab.map((n) => n.fields.Word)).toEqual([' 星[ほし]', ' 手動[しゅどう]']);
    expect(vocab.some((n) => n.fields.Word.includes('低'))).toBe(false);
  });

  test('line notes fall back to plain text instead of a blank front', () => {
    const input = makeInput({
      lines: [
        makeLine(0, '夜空に星が光っている', { tokens: [] }),
        makeLine(1, '<raw> line', {
          tokens: [tok('', [])],
          analysis: { chunks: [{ text: '', furigana: [] }] },
        }),
      ],
    });
    const lines = notesFor(buildPack(input), LINE_MODEL.name);
    expect(lines[0].fields.Line).toBe('夜空に星が光っている');
    expect(lines[1].fields.Line).toBe('&lt;raw&gt; line');
  });

  test('line notes work without analysis and prefer chunks over tokens', () => {
    const input = makeInput({
      lines: [
        makeLine(0, '夜空に星が光っている', {
          tokens: [
            tok('夜空', [{ text: '夜空', ruby: 'よぞら' }], 'yozora'),
            tok('に星が光っている', [{ text: 'に星が光っている', ruby: '' }], 'ni hoshi'),
          ],
          analysis: {
            chunks: [
              {
                text: '夜空',
                furigana: [{ text: '夜空', ruby: 'ちがう' }],
              },
              {
                text: 'に星が光っている',
                furigana: [{ text: 'に星が光っている', ruby: '' }],
              },
            ],
          },
        }),
        makeLine(1, '君の声を探している', {
          tokens: [
            tok('君', [{ text: '君', ruby: 'きみ' }], 'kimi'),
            tok('の声を探している', [{ text: 'の声を探している', ruby: '' }], 'no koe'),
          ],
          analysis: null,
        }),
      ],
    });
    const lines = notesFor(buildPack(input), LINE_MODEL.name);
    expect(lines[0].fields.Line).toBe(' 夜空[ちがう]に星が光っている');
    expect(lines[1].fields.Line).toBe(' 君[きみ]の声を探している');
    expect(lines[1].fields.Translation).toBe('');
    expect(lines[1].fields.Literal).toBe('');
    expect(lines[1].fields.Notes).toBe('');
    expect(lines[1].fields.Romaji).toContain('kimi');
  });

  test('vocabulary lyric lines are deduped and carry furigana plus translation', () => {
    const chorus = '夜空に星が光っている';
    const input = makeInput({
      lines: [
        makeLine(0, chorus, {
          analysis: { translation: 'The stars shine in the night sky' },
        }),
        makeLine(1, chorus, {
          analysis: { translation: 'duplicate occurrence' },
        }),
        makeLine(2, '君の声を探している', {
          analysis: { translation: 'I am searching for your voice' },
        }),
      ],
      words: [makeWord({ lineIdxs: [0, 1, 2] })],
    });
    const vocab = notesFor(buildPack(input), VOCAB_MODEL.name)[0];
    expect(vocab.fields.Lyric).toContain('夜空');
    expect(vocab.fields.Lyric).toContain('君');
    expect(vocab.fields.Lyric.split('<br>')).toHaveLength(2);
    expect(vocab.fields.LyricTranslation).toBe(
      'The stars shine in the night sky<br>I am searching for your voice',
    );
    expect(vocab.fields.Meanings).toBe('star');
    expect(vocab.fields.JLPT).toBe('N5');
  });
});

describe('loadPackInput against a temporary database', () => {
  test('reads song, lines, enrolled words and carded grammar', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ongaku-anki-'));
    const db = new Db(join(dir, 'test.db'));
    _setDbForTests(db);
    try {
      const now = new Date().toISOString();
      const songId = (
        db
          .prepare(
            `INSERT INTO songs (title, artist, source, created_at)
             VALUES (?, ?, 'paste', ?) RETURNING id`,
          )
          .get('夜に駆ける', 'YOASOBI', now) as { id: number }
      ).id;

      const line0Tokens = [
        {
          surface: '夜空に星が光っている',
          romaji: 'yozora ni hoshi ga hikatte iru',
          filler: false,
          furigana: [
            { text: '夜空', ruby: 'よぞら' },
            { text: 'に星が光っている', ruby: '' },
          ],
          grammar: [
            { key: 'te-iru', pattern: '〜ている', explanation: 'local', jlpt: 5 },
          ],
        },
      ];
      const line2Tokens = [
        {
          surface: '君の声を探している',
          romaji: 'kimi no koe o sagashite iru',
          filler: false,
          furigana: [
            { text: '君', ruby: 'きみ' },
            { text: 'の声を探している', ruby: '' },
          ],
          grammar: [
            { key: 'te-iru', pattern: '〜ている', explanation: 'local', jlpt: 5 },
          ],
        },
      ];

      const insertLine = db.prepare(
        `INSERT INTO lines (song_id, idx, text, tokens) VALUES (?, ?, ?, ?) RETURNING id`,
      );
      const line0Id = (
        insertLine.get(
          songId,
          0,
          '夜空に星が光っている',
          JSON.stringify(line0Tokens),
        ) as { id: number }
      ).id;
      insertLine.get(
        songId,
        1,
        '夜空に星が光っている',
        JSON.stringify(line0Tokens),
      );
      const line2Id = (
        insertLine.get(
          songId,
          2,
          '君の声を探している',
          JSON.stringify(line2Tokens),
        ) as { id: number }
      ).id;

      db.prepare(
        `INSERT INTO line_analysis (line_id, translation, literal, notes, chunks, provider, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        line0Id,
        'The stars shine in the night sky',
        'night sky stars shining',
        JSON.stringify([
          { key: 'llm:te', pattern: 'LLM pattern', explanation: 'LLM note' },
        ]),
        JSON.stringify([
          {
            text: '夜空に星が光っている',
            furigana: [
              { text: '夜空', ruby: 'よぞら' },
              { text: 'に星が光っている', ruby: 'かがやく' },
            ],
          },
        ]),
        'test',
        now,
      );
      db.prepare(
        `INSERT INTO line_analysis (line_id, translation, literal, notes, chunks, provider, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        line2Id,
        'I am searching for your voice',
        null,
        '[]',
        '[]',
        'test',
        now,
      );

      const insertWord = db.prepare(
        `INSERT INTO words (lemma, reading, romaji, furigana, glosses, pos, jlpt, common, priority, loanword, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?) RETURNING id`,
      );
      const hoshiId = (
        insertWord.get(
          '星',
          'ほし',
          'hoshi',
          JSON.stringify([{ text: '星', ruby: 'ほし' }]),
          JSON.stringify(['star']),
          '名詞',
          5,
          80,
          now,
        ) as { id: number }
      ).id;
      const lowId = (
        insertWord.get(
          '低',
          'ひく',
          'hiku',
          JSON.stringify([{ text: '低', ruby: 'ひく' }]),
          JSON.stringify(['low']),
          '名詞',
          null,
          10,
          now,
        ) as { id: number }
      ).id;
      const manualId = (
        insertWord.get(
          '手動',
          'しゅどう',
          'shudou',
          JSON.stringify([{ text: '手動', ruby: 'しゅどう' }]),
          JSON.stringify(['manual']),
          '名詞',
          null,
          10,
          now,
        ) as { id: number }
      ).id;

      const link = db.prepare(
        `INSERT INTO word_songs (word_id, song_id, line_id, seen_as) VALUES (?, ?, ?, ?)`,
      );
      link.run(hoshiId, songId, line0Id, '星');
      link.run(hoshiId, songId, line2Id, '星');
      link.run(lowId, songId, line0Id, '低');
      link.run(manualId, songId, line2Id, '手動');

      const grammarId = (
        db
          .prepare(
            `INSERT INTO grammar_items (key, pattern, explanation, jlpt, created_at)
             VALUES (?, ?, ?, ?, ?) RETURNING id`,
          )
          .get('te-iru', '〜ている / 〜てる', 'Progressive state.', 5, now) as {
          id: number;
        }
      ).id;
      // The stored card points at the later occurrence (idx 2); the pack must
      // still choose the first occurrence (idx 0) from the song's lines.
      db.prepare(
        `INSERT INTO cards (kind, song_id, line_id, word_id, grammar_id, dedupe_key, front, back, created_at)
         VALUES ('grammar', ?, ?, NULL, ?, ?, '{}', '{}', ?)`,
      ).run(songId, line2Id, grammarId, `grammar:${songId}:te-iru`, now);
      db.prepare(
        `INSERT INTO cards (kind, song_id, line_id, word_id, grammar_id, dedupe_key, front, back, created_at)
         VALUES ('vocab', ?, NULL, ?, NULL, ?, '{}', '{}', ?)`,
      ).run(songId, manualId, `vocab:${manualId}`, now);

      const input = loadPackInput(songId);
      expect(input).not.toBeNull();
      expect(loadPackInput(songId + 999)).toBeNull();

      const pack = buildPack(input!);
      const vocab = notesFor(pack, VOCAB_MODEL.name);
      const lines = notesFor(pack, LINE_MODEL.name);
      const grammar = notesFor(pack, GRAMMAR_MODEL.name);

      expect(vocab.map((n) => n.fields.Word)).toEqual([' 星[ほし]', ' 手動[しゅどう]']);
      expect(vocab[0].fields.Lyric).toContain('夜空');
      expect(vocab[0].fields.Lyric).toContain('君');
      expect(vocab[0].fields.LyricTranslation).toBe(
        'The stars shine in the night sky<br>I am searching for your voice',
      );
      // Chunks win over tokens for line furigana.
      expect(lines[0].fields.Line).toBe(' 夜空[よぞら] に星が光っている[かがやく]');
      expect(lines[0].fields.Notes).toBe('LLM pattern: LLM note');
      expect(lines[1].fields.Line).toBe(' 君[きみ]の声を探している');
      expect(lines[1].fields.Translation).toBe('I am searching for your voice');
      // Only the carded grammar item is exported, using its first occurrence.
      expect(grammar).toHaveLength(1);
      expect(grammar[0].fields.Pattern).toBe('〜ている / 〜てる');
      expect(grammar[0].fields.Example).toBe(
        ' 夜空[よぞら] に星が光っている[かがやく]',
      );
      expect(grammar[0].fields.Translation).toBe('The stars shine in the night sky');
    } finally {
      _setDbForTests(null);
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
