import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Db } from '../server/sqlite';
import { _setDbForTests } from '../server/db';
import {
  KATAKANA_BASIC,
  KATAKANA_COMBOS,
  KATAKANA_DAKUTEN,
  seedKatakanaDeck,
} from '../server/lesson/kana-deck';
import { kanaChoices } from '../server/lesson/kana-choices';
import { api } from '../server/routes/api';
import { toRomaji } from '../server/nlp/kana';
import type { ReviewQueue } from '../shared/types';

/** Small deterministic PRNG so option order is testable. */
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

const DECK = [...KATAKANA_BASIC, ...KATAKANA_DAKUTEN, ...KATAKANA_COMBOS];

describe('kanaChoices', () => {
  test('gives four distinct romaji options with the right reading present', () => {
    for (const char of DECK) {
      const answer = toRomaji(char);
      const choices = kanaChoices(char, seeded(42));
      expect(choices).toHaveLength(4);
      expect(new Set(choices).size).toBe(4);
      expect(choices).toContain(answer);
      expect(choices.every((c) => c.length > 0)).toBe(true);
    }
  });

  test('prefers look-alike characters: シ offers tsu and so/n', () => {
    const choices = kanaChoices('シ', seeded(7));
    expect(choices).toContain('shi');
    expect(choices).toContain('tsu');
    expect(choices.includes('so') || choices.includes('n')).toBe(true);
  });

  test('voicing variants come first: ハ offers ba and pa', () => {
    const choices = kanaChoices('ハ', seeded(7));
    expect(choices).toContain('ha');
    expect(choices).toContain('ba');
    expect(choices).toContain('pa');
  });

  test('duplicate-romaji kana never collide', () => {
    for (const char of ['ジ', 'ヂ', 'ズ', 'ヅ']) {
      for (const seed of [1, 2, 3, 17, 99]) {
        const choices = kanaChoices(char, seeded(seed));
        expect(choices).toHaveLength(4);
        expect(new Set(choices).size).toBe(4);
        expect(choices.filter((c) => c === toRomaji(char))).toHaveLength(1);
      }
    }
  });

  test('is deterministic with a seeded rand', () => {
    expect(kanaChoices('ソ', seeded(123))).toEqual(kanaChoices('ソ', seeded(123)));
    expect(kanaChoices('キャ', seeded(5))).toEqual(kanaChoices('キャ', seeded(5)));
  });

  test('digraphs use same-consonant or same-vowel digraphs', () => {
    const choices = kanaChoices('キャ', seeded(11));
    const others = choices.filter((c) => c !== 'kya');
    expect(others).toHaveLength(3);
    // Any neighbour from the combo table is a digraph reading, not a lone kana.
    expect(others.some((c) => ['kyu', 'kyo', 'sha', 'shu', 'sho'].includes(c))).toBe(true);
  });
});

describe('/review/queue kana options', () => {
  beforeEach(() => {
    _setDbForTests(new Db(':memory:'));
  });

  afterEach(() => {
    _setDbForTests(null);
  });

  test('returns four romaji options for every kana card in the queue', async () => {
    seedKatakanaDeck();
    const res = await api.request('/review/queue?limit=10&kinds=kana&ahead=1');
    expect(res.status).toBe(200);
    const body = (await res.json()) as ReviewQueue;
    const kanaCards = body.cards.filter((card) => card.kind === 'kana');
    expect(kanaCards.length).toBeGreaterThan(0);
    expect(body.kana).toBeDefined();

    for (const card of kanaCards) {
      const options = body.kana?.[card.id];
      expect(options).toHaveLength(4);
      expect(new Set(options).size).toBe(4);
      expect(options).toContain(card.back.romaji);
    }
  });
});
