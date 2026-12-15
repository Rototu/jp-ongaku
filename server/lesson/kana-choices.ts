import { toRomaji } from '../nlp/kana';
import { KATAKANA_BASIC, KATAKANA_COMBOS, KATAKANA_DAKUTEN } from './kana-deck';

/**
 * Four romaji options for a katakana card: the right reading plus three
 * look-alikes. Kana cards used to be self-graded; a pick between characters
 * that actually get confused turns them into a checked answer and drills the
 * distinction the deck exists for.
 */

const KATAKANA_DECK_CHARS = [
  ...KATAKANA_BASIC,
  ...KATAKANA_DAKUTEN,
  ...KATAKANA_COMBOS,
];

/** Shapes that look alike — the classic katakana mix-ups. */
const LOOKALIKE_GROUPS: string[][] = [
  ['シ', 'ツ', 'ソ', 'ン'],
  ['ク', 'ワ', 'タ', 'ウ'],
  ['ス', 'ヌ', 'メ'],
  ['ナ', 'メ', 'ケ'],
  ['チ', 'テ'],
  ['コ', 'ユ'],
  ['ロ', 'コ'],
  ['ヲ', 'フ', 'ラ'],
  ['ル', 'レ'],
  ['ノ', 'メ'],
  ['セ', 'ヤ'],
];

/** Dakuten and handakuten forms of a base character look alike too. */
const VOICING_GROUPS: string[][] = [
  ['ハ', 'バ', 'パ'],
  ['ヒ', 'ビ', 'ピ'],
  ['フ', 'ブ', 'プ'],
  ['ヘ', 'ベ', 'ペ'],
  ['ホ', 'ボ', 'ポ'],
  ['シ', 'ジ', 'ヂ'],
  ['チ', 'ヂ', 'ジ'],
  ['ス', 'ズ', 'ヅ'],
  ['ツ', 'ヅ', 'ズ'],
  ['カ', 'ガ'],
  ['キ', 'ギ'],
  ['ク', 'グ'],
  ['ケ', 'ゲ'],
  ['コ', 'ゴ'],
  ['サ', 'ザ'],
  ['セ', 'ゼ'],
  ['ソ', 'ゾ'],
  ['タ', 'ダ'],
  ['テ', 'デ'],
  ['ト', 'ド'],
];

function neighborMap(groups: string[][]): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const group of groups) {
    for (const char of group) {
      const list = (map[char] ??= []);
      for (const other of group) {
        if (other !== char && !list.includes(other)) list.push(other);
      }
    }
  }
  return map;
}

const SHAPE_LOOKALIKES = neighborMap(LOOKALIKE_GROUPS);
const VOICING_LOOKALIKES = neighborMap(VOICING_GROUPS);

/** Same-consonant or same-vowel digraphs, e.g. キャ -> キュ, キョ, シャ. */
function digraphLookalikes(char: string): string[] {
  const parts = Array.from(char);
  if (parts.length !== 2) return [];
  const [head, tail] = parts;
  const sameHead: string[] = [];
  const sameTail: string[] = [];
  for (const combo of KATAKANA_COMBOS) {
    const [h, t] = Array.from(combo);
    if (h === head && t !== tail) sameHead.push(combo);
    else if (t === tail && h !== head) sameTail.push(combo);
  }
  return [...sameHead, ...sameTail];
}

function shapeCandidates(char: string): string[] {
  return [...(SHAPE_LOOKALIKES[char] ?? []), ...digraphLookalikes(char)];
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The right romaji plus three distractor romaji, shuffled.
 *
 * Distractors come from the look-alike graph first, then from the deck's other
 * katakana. Romaji must stay unique — ジ/ヂ both read "ji" and ズ/ヅ both read
 * "zu" — so duplicate readings are skipped rather than offered twice.
 */
export function kanaChoices(
  char: string,
  rand: () => number = Math.random,
): string[] {
  const answer = toRomaji(char);
  if (!answer) return [];

  const used = new Set<string>([answer]);
  const distractors: string[] = [];

  const take = (candidates: string[]) => {
    for (const candidate of candidates) {
      if (distractors.length >= 3) return;
      const romaji = toRomaji(candidate);
      if (!romaji || used.has(romaji)) continue;
      used.add(romaji);
      distractors.push(romaji);
    }
  };

  // Shape look-alikes first, then voicing variants, then the rest of the deck.
  take(shuffle(shapeCandidates(char), rand));
  take(shuffle(VOICING_LOOKALIKES[char] ?? [], rand));

  if (distractors.length < 3) {
    const rest = KATAKANA_DECK_CHARS.filter((candidate) => candidate !== char);
    take(shuffle(rest, rand));
  }

  if (distractors.length < 3) return [];
  return shuffle([answer, ...distractors], rand);
}
