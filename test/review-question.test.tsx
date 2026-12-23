import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Card, CardBack, CardFront, CardKind, JackpotLine, ReviewLine } from '../shared/types';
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

function phoneCard(card: Card, prompt: string, { line = null, breakdown = null, revealed = false }: { line?: JackpotLine | null; breakdown?: ReviewLine | null; revealed?: boolean } = {}): string {
  return renderToStaticMarkup(
    <PhoneCard card={card} turn={0} prompt={prompt} line={line} breakdown={breakdown} onWord={nothing} revealed={revealed} selfGraded={false} peek={null} onPeek={nothing} onPlayer={nothing} playClip={nothing} mnemonic={null} glosses={[]} grading={null}>
      {null}
    </PhoneCard>,
  );
}

const FURIGANA = [
  { text: '眠', ruby: 'ねむ' },
  { text: 'り', ruby: '' },
];

/** One realistic card of every kind; every Japanese front carries ruby. */
const CASES: { kind: CardKind; card: Card; prompt: string }[] = [
  {
    kind: 'vocab',
    prompt: 'What does this word mean?',
    card: card('vocab', {
      prompt: 'What does this word mean?',
      jp: '眠り',
      furigana: FURIGANA,
      romaji: 'nemuri',
    }, { answer: 'to sleep; sleeping' }),
  },
  {
    kind: 'recall',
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
    prompt: 'What is this line saying?',
    card: card('listening', { prompt: 'What is this line saying?' }),
  },
  {
    kind: 'kana',
    prompt: 'Which romaji is this?',
    card: card('kana', { prompt: 'Which romaji is this?', jp: 'シ' }, { answer: 'shi' }),
  },
  {
    kind: 'kanji',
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
    expect(kinds.size).toBe(6);
  });

  test('prompts never ask how to read a word: vocab asks the meaning', () => {
    for (const c of CASES) {
      const prompt = promptForCard(c.card);
      expect(prompt).toBe(c.prompt);
      expect(prompt).not.toContain('How do you read');
    }
    const legacyVocab = card('vocab', {
      prompt: 'How do you read this word?',
      jp: '眠り',
      furigana: FURIGANA,
    }, { answer: 'to sleep' });
    expect(promptForCard(legacyVocab)).toBe('What does this word mean?');
  });

  test('a front containing kanji is never shown without furigana', () => {
    for (const c of CASES) {
      const prompt = promptForCard(c.card);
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
    const html = phoneCard(vocab.card, promptForCard(vocab.card));
    expect(html).toContain('<rt>ねむ</rt>');
    expect(html).toContain('What does it mean?');
    expect(html).not.toContain('read');
  });
});

describe('the lyric on the phone card', () => {
  const line: JackpotLine = {
    id: 1,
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

  test('a recall card hides the lyric until it is answered', () => {
    expect(show('recall', false)).not.toContain('<mark>');
    expect(show('recall', true)).toContain('<mark>');
  });
});

describe('the lyric word by word', () => {
  const chunk = (text: string, ruby: string, role: string) => ({
    text, reading: ruby || text, romaji: '', furigana: [{ text, ruby }], colorIdx: 0, role, meaning: `${role} meaning`, explanation: '', readingCheck: 'verified' as const,
  });
  const breakdown: ReviewLine = {
    songId: 1,
    text: '星が 光る',
    analysis: {
      translation: 'Stars shine',
      literal: 'star [subject] shine',
      notes: [{ key: 'ga', pattern: 'が', explanation: 'Marks the subject.', jlpt: 5 }],
      provider: 'test',
      chunks: [chunk('星', 'ほし', 'noun'), chunk('が', '', 'particle'), chunk('光る', 'ひかる', 'verb')],
    },
  };
  const line: JackpotLine = {
    id: 1, text: breakdown.text, furigana: [], parts: [], highlight: '光る', translation: 'Stars shine', romaji: '', songTitle: 'S', songTitleFurigana: null,
  };
  const words = (html: string) => html.match(/<button[^>]*ph-word.*?<\/button>/g) ?? [];
  const vocab = CASES.find((c) => c.kind === 'vocab')!;
  const grammar = CASES.find((c) => c.kind === 'grammar')!;
  const listening = CASES.find((c) => c.kind === 'listening')!;

  test('answering colours the words by role and makes them tappable', () => {
    const before = phoneCard(vocab.card, vocab.prompt, { line, breakdown });
    expect(words(before)).toHaveLength(3);
    expect(words(before).every((w) => w.includes('disabled'))).toBe(true);
    expect(before).not.toMatch(/class="c\d"/);

    const after = phoneCard(vocab.card, vocab.prompt, { line, breakdown, revealed: true });
    expect(words(after)).toHaveLength(3);
    expect(words(after).some((w) => w.includes('disabled'))).toBe(false);
    expect(after.match(/class="c\d"/g)).toEqual(['class="c0"', 'class="c2"', 'class="c1"']);
  });

  test('nothing about the line is given away before the answer', () => {
    for (const c of [vocab, listening, grammar]) {
      const html = phoneCard(c.card, c.prompt, { line: c === vocab ? line : null, breakdown });
      expect(html).not.toContain('Stars shine');
      expect(html).not.toContain('star [subject] shine');
      expect(html).not.toContain('Marks the subject.');
    }
    expect(words(phoneCard(listening.card, listening.prompt, { breakdown }))).toHaveLength(0);
  });

  test('every card about a line shows its translation, literal reading and grammar', () => {
    for (const c of [vocab, listening, grammar]) {
      const html = phoneCard(c.card, c.prompt, { line: c === vocab ? line : null, breakdown, revealed: true });
      expect(html).toContain('Stars shine');
      expect(html).toContain('star [subject] shine');
      expect(html).toContain('Marks the subject.');
      expect(words(html)).toHaveLength(3);
    }
  });

  test('the word asked about is marked, and the space the lyric has is kept', () => {
    const html = phoneCard(vocab.card, vocab.prompt, { line, breakdown });
    expect(words(html).filter((w) => w.includes('ph-asked'))).toHaveLength(1);
    expect(words(html).find((w) => w.includes('ph-asked'))).toContain('光る');
    expect(html).toContain('<span> <button');
  });

  test('the right word is marked when the split adds its own spaces', () => {
    const text = '小さな肩 震える今';
    const spaced: ReviewLine = {
      ...breakdown,
      text,
      analysis: {
        ...breakdown.analysis,
        chunks: [chunk('小さな', '', 'adjective'), chunk('肩', 'かた', 'noun'), chunk(' ', '', 'other'), chunk('震える', 'ふるえる', 'verb'), chunk('今', 'いま', 'noun')],
      },
    };
    const asked = (highlight: string) =>
      words(phoneCard(vocab.card, vocab.prompt, { line: { ...line, text, highlight }, breakdown: spaced })).filter((w) => w.includes('ph-asked'));
    for (const word of ['肩', '震える']) {
      expect(asked(word)).toHaveLength(1);
      expect(asked(word)[0]).toContain(word);
    }
    expect(words(phoneCard(vocab.card, vocab.prompt, { line, breakdown: spaced }))).toHaveLength(4);
  });
});

describe('the picture on a listening card', () => {
  const listening = CASES.find((c) => c.kind === 'listening')!;
  const heard = { ...listening.card, front: { ...listening.card.front, audio: { youtubeId: 'x', startMs: 0, endMs: 2000 } } };
  const show = (revealed: boolean) => phoneCard(heard, listening.prompt, { revealed });

  test('is covered until the answer, because lyric videos print it', () => {
    expect(show(false)).toContain('yt-cover');
    expect(show(true)).not.toContain('yt-cover');
  });

  test('keeps the player under the cover, so the clip can sound', () => {
    expect(show(false)).toContain('yt-frame');
  });
});
