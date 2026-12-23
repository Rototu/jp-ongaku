import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Card, CardBack, CardFront, CardKind, JackpotLine } from '../shared/types';
import { PhoneCard } from '../web/src/views/review/PhoneCard';
import { CardQuestion, promptForCard } from '../web/src/views/review/question';

const HAS_KANJI = /[\u3400-\u9fff]/;

function card(kind: CardKind, front: CardFront, back: CardBack = { answer: 'x' }): Card {
  return {
    id: 1,
    kind,
    songId: null,
    songTitle: null,
    front,
    back,
    srs: {
      ease: 2.5,
      intervalDays: 0,
      reps: 0,
      lapses: 0,
      dueAt: new Date().toISOString(),
      leech: false,
      suspended: false,
    },
  };
}

const nothing = () => {};

function phoneCard(card: Card, prompt: string, { line = null, revealed = false }: { line?: JackpotLine | null; revealed?: boolean } = {}): string {
  return renderToStaticMarkup(
    <PhoneCard card={card} prompt={prompt} line={line} revealed={revealed} selfGraded={false} peek={null} onPeek={nothing} onPlayer={nothing} playClip={nothing} mnemonic={null} glosses={[]}>
      {null}
    </PhoneCard>,
  );
}

const FURIGANA = [
  { text: '眠', ruby: 'ねむ' },
  { text: 'り', ruby: '' },
];

/** One realistic card of every kind; every Japanese front carries ruby. */
const CASES: { kind: CardKind; card: Card; typed: boolean; prompt: string }[] = [
  {
    kind: 'vocab',
    typed: false,
    prompt: 'What does this word mean?',
    card: card('vocab', {
      prompt: 'What does this word mean?',
      jp: '眠り',
      furigana: FURIGANA,
      romaji: 'nemuri',
    }, { answer: 'to sleep; sleeping' }),
  },
  {
    kind: 'cloze',
    typed: true,
    prompt: 'Which word fills the blank? Type it.',
    card: card('cloze', {
      prompt: 'Which word fills the blank?',
      jp: '夜空に＿＿＿が光っている',
      furigana: [
        { text: '夜空', ruby: 'よぞら' },
        { text: 'に＿＿＿が', ruby: '' },
        { text: '光', ruby: 'ひか' },
        { text: 'っている', ruby: '' },
      ],
      romaji: 'yozora ni ___ ga hikatte iru',
    }, {
      answer: '星',
      reading: 'ほし',
      romaji: 'hoshi',
      furigana: [{ text: '星', ruby: 'ほし' }],
    }),
  },
  {
    kind: 'recall',
    typed: true,
    prompt: 'How do you say this in Japanese?',
    card: card('recall', {
      prompt: 'How do you say this in Japanese?',
      meaning: 'night; evening',
    }, {
      answer: '夜',
      reading: 'よる',
      romaji: 'yoru',
      furigana: [{ text: '夜', ruby: 'よる' }],
    }),
  },
  {
    kind: 'grammar',
    typed: false,
    prompt: 'What does 〜ている do?',
    card: card('grammar', {
      prompt: 'What does 〜ている do?',
      jp: '星が光っている',
      furigana: [
        { text: '星', ruby: 'ほし' },
        { text: 'が', ruby: '' },
        { text: '光', ruby: 'ひか' },
        { text: 'っている', ruby: '' },
      ],
      romaji: 'hoshi ga hikatte iru',
    }, { answer: '〜ている' }),
  },
  {
    kind: 'listening',
    typed: false,
    prompt: 'What is this line saying?',
    card: card('listening', { prompt: 'What is this line saying?' }),
  },
  {
    kind: 'kana',
    typed: false,
    prompt: 'Which romaji is this?',
    card: card('kana', { prompt: 'Which romaji is this?', jp: 'シ' }, { answer: 'shi' }),
  },
  {
    kind: 'kanji',
    typed: false,
    prompt: 'What is this kanji?',
    card: card('kanji', {
      prompt: 'What is this kanji?',
      jp: '星',
      furigana: [{ text: '星', ruby: 'ほし' }],
      romaji: 'hoshi',
    }, { answer: 'star' }),
  },
];

describe('review question guard', () => {
  test('every card kind has a case (no kind is left untested)', () => {
    const kinds = new Set(CASES.map((c) => c.kind));
    expect(kinds.size).toBe(7);
  });

  test('prompts never ask how to read a word: vocab asks the meaning, cloze the blank', () => {
    for (const c of CASES) {
      const prompt = promptForCard(c.card, c.typed);
      expect(prompt).toBe(c.prompt);
      expect(prompt).not.toContain('How do you read');
      expect(prompt).not.toContain('read the missing word');
    }
    const legacyVocab = card('vocab', {
      prompt: 'How do you read this word?',
      jp: '眠り',
      furigana: FURIGANA,
    }, { answer: 'to sleep' });
    expect(promptForCard(legacyVocab, false)).toBe('What does this word mean?');
  });

  test('a front containing kanji is never shown without furigana', () => {
    for (const c of CASES) {
      const prompt = promptForCard(c.card, c.typed);
      if (c.card.front.jp && HAS_KANJI.test(c.card.front.jp)) {
        const segments = c.card.front.furigana ?? [];
        // If this fails, the fixture itself is unsafe: add the ruby.
        expect(segments.length).toBeGreaterThan(0);
        expect(segments.map((s) => s.text).join('')).toBe(c.card.front.jp);
        for (const segment of segments) {
          if (!HAS_KANJI.test(segment.text)) continue;
          expect(segment.ruby.trim().length).toBeGreaterThan(0);
          expect(HAS_KANJI.test(segment.ruby)).toBe(false);
        }
      }

      for (const html of [
        renderToStaticMarkup(<CardQuestion card={c.card} prompt={prompt} />),
        phoneCard(c.card, prompt),
      ]) {
        if (c.card.front.jp && HAS_KANJI.test(c.card.front.jp)) {
          expect(html).toContain('<ruby>');
          expect(html).toContain('<rt>');
        }
        // Strip ruby blocks (kanji + its reading) and then tags: no bare kanji
        // may remain anywhere in the rendered question.
        const bare = html
          .replace(/<ruby>[\s\S]*?<\/ruby>/g, '')
          .replace(/<[^>]+>/g, '');
        expect(bare).not.toMatch(HAS_KANJI);
      }
    }
  });

  test('the phone asks what a word means, with its furigana', () => {
    const vocab = CASES.find((c) => c.kind === 'vocab')!;
    const html = phoneCard(vocab.card, promptForCard(vocab.card, false));
    expect(html).toContain('<rt>ねむ</rt>');
    expect(html).toContain('What does it mean?');
    expect(html).not.toContain('read');
  });
});

describe('the lyric on the phone card', () => {
  const line: JackpotLine = {
    text: '眠りから',
    furigana: FURIGANA,
    parts: [
      { furigana: FURIGANA, highlight: true },
      { furigana: [{ text: 'から', ruby: '' }], highlight: false },
    ],
    highlight: '眠り',
    translation: 'From sleep',
    romaji: 'nemuri kara',
    songTitle: 'Sonare',
    songTitleFurigana: null,
  };
  const show = (kind: CardKind, revealed: boolean) => {
    const c = CASES.find((entry) => entry.kind === kind)!;
    return phoneCard(c.card, c.prompt, { line, revealed });
  };

  test('a word is shown in its lyric, and the translation waits for the answer', () => {
    expect(show('vocab', false)).toContain('<mark>');
    expect(show('vocab', false)).not.toContain('From sleep');
    expect(show('vocab', true)).toContain('From sleep');
  });

  test.each(['recall', 'cloze'] as const)('a %s card hides the lyric until it is answered', (kind) => {
    expect(show(kind, false)).not.toContain('<mark>');
    expect(show(kind, true)).toContain('<mark>');
  });
});
