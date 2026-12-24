import kuromoji from 'kuromoji';
import { join } from 'node:path';
import type { DictEntryLite, FuriganaSegment, GrammarNote, Token } from '../../shared/types';
import { ROOT } from '../paths';
import { dict } from '../dict';
import { alignFurigana } from './furigana';
import { hiragana, isKana, isKanjiChar, isLoanword, toRomaji } from './kana';
import { priorityFor } from './priority';
import { chunkTokens } from './merge';
import { detectPatterns } from './grammar';
import { functionWordGloss } from './particles';

export interface KuromojiToken {
  surface_form: string;
  pos: string;
  pos_detail_1: string;
  pos_detail_2: string;
  pos_detail_3: string;
  conjugated_type: string;
  conjugated_form: string;
  basic_form: string;
  reading?: string;
  pronunciation?: string;
}

interface Tokenizer {
  tokenize(text: string): KuromojiToken[];
}

const DIC_PATH = join(ROOT, 'node_modules', 'kuromoji', 'dict');

let tokenizerPromise: Promise<Tokenizer> | null = null;

/** kuromoji loads ~15MB of dictionary; do it once, lazily, and share it. */
export function getTokenizer(): Promise<Tokenizer> {
  if (!tokenizerPromise) {
    tokenizerPromise = new Promise((resolve, reject) => {
      kuromoji.builder({ dicPath: DIC_PATH }).build((err: Error | null, tokenizer: Tokenizer) => {
        if (err) reject(err);
        else resolve(tokenizer);
      });
    });
  }
  return tokenizerPromise;
}

/** POS tags that carry no vocabulary value on their own. */
const FILLER_POS = new Set(['記号', 'フィラー']);
/** POS tags that are grammar, not vocabulary — glossed, never auto-enrolled. */
const GRAMMAR_POS = new Set(['助詞', '助動詞']);

function isFiller(t: KuromojiToken): boolean {
  if (FILLER_POS.has(t.pos)) return true;
  return t.surface_form.trim() === '';
}

export function readingOf(t: KuromojiToken): string {
  // Unknown words (latin, symbols, novel katakana) come back without a reading.
  if (t.reading && t.reading !== '*') return hiragana(t.reading);
  return hiragana(t.surface_form);
}

function baseFormOf(t: KuromojiToken): string {
  return t.basic_form && t.basic_form !== '*' ? t.basic_form : t.surface_form;
}

/** Collapses adjacent unannotated segments so ruby markup stays tidy. */
function coalesce(segments: FuriganaSegment[]): FuriganaSegment[] {
  const out: FuriganaSegment[] = [];
  for (const s of segments) {
    const last = out[out.length - 1];
    if (last && !last.ruby && !s.ruby) last.text += s.text;
    else out.push({ ...s });
  }
  return out;
}

/** Romaji for one token, honouring particle pronunciation (は -> wa). */
function romajiFor(t: KuromojiToken, reading: string): string {
  const fw = functionWordGloss(t.surface_form, t.pos);
  if (fw?.romaji) return fw.romaji;
  return toRomaji(reading);
}

/**
 * Reading of a token's dictionary form, derived by replacing the inflected tail
 * of the surface reading with the dictionary form's tail. 走り/はしり + 走る
 * gives はしる, which lets the dictionary disambiguate by reading.
 */
function baseReadingGuess(
  head: KuromojiToken,
  headReading: string,
  baseForm: string,
): string | undefined {
  if (baseForm === head.surface_form) return headReading;
  const surface = head.surface_form;
  // Find the shared prefix of surface and base form; the reading keeps that
  // prefix's reading and takes the base form's remainder.
  let shared = 0;
  while (shared < surface.length && shared < baseForm.length && surface[shared] === baseForm[shared]) {
    shared++;
  }
  const droppedTail = [...surface].length - shared;
  if (droppedTail < 0 || shared === 0) return undefined;
  const kept = droppedTail === 0 ? headReading : headReading.slice(0, headReading.length - droppedTail);
  if (!kept) return undefined;
  return kept + baseForm.slice(shared);
}

/** Character classes for the Japanese iteration marks (々 and the kana forms). */
const ITERATION_MARKS = new Set(['々', 'ゝ', 'ゞ', 'ヽ', 'ヾ']);
const ITERATION_MARK_RE = /[々ゝゞヽヾ]/;

function isStandaloneIterationMark(s: string): boolean {
  return [...s].length === 1 && ITERATION_MARKS.has(s);
}

function surfaceEndsInKanji(s: string): boolean {
  const last = [...s].pop();
  return !!last && last !== '々' && isKanjiChar(last);
}

function surfaceEndsInKana(s: string): boolean {
  const last = [...s].pop();
  return !!last && !ITERATION_MARKS.has(last) && isKana(last);
}

/** Best dictionary reading for a surface containing an iteration mark. */
function dictionaryReadingFor(surface: string): string | undefined {
  const d = dict();
  const entry = d.lookup({ surface, baseForm: surface });
  if (
    entry?.reading &&
    entry.reading !== surface &&
    !ITERATION_MARK_RE.test(entry.reading) &&
    ![...entry.reading].some(isKanjiChar)
  ) {
    return hiragana(entry.reading);
  }
  for (const r of d.readingsFor(surface)) {
    if (!r || r === surface || [...r].some(isKanjiChar)) continue;
    return hiragana(r);
  }
  return undefined;
}

/** Voiced counterpart of a kana, for the voiced iteration marks ゞ/ヾ. */
const VOICED_KANA: Record<string, string> = {
  か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご',
  さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ',
  た: 'だ', ち: 'ぢ', つ: 'づ', て: 'で', と: 'ど',
  は: 'ば', ひ: 'び', ふ: 'ぶ', へ: 'べ', ほ: 'ぼ',
  う: 'ゔ',
  カ: 'ガ', キ: 'ギ', ク: 'グ', ケ: 'ゲ', コ: 'ゴ',
  サ: 'ザ', シ: 'ジ', ス: 'ズ', セ: 'ゼ', ソ: 'ゾ',
  タ: 'ダ', チ: 'ヂ', ツ: 'ヅ', テ: 'デ', ト: 'ド',
  ハ: 'バ', ヒ: 'ビ', フ: 'ブ', ヘ: 'ベ', ホ: 'ボ',
  ウ: 'ヴ',
};

/** Reading of the final kanji in a token, used to repeat it without rendaku. */
function lastKanjiReading(surface: string, reading: string): string {
  if ([...surface].length === 1) return reading;
  const chars = [...surface];
  let lastIdx = -1;
  for (let i = chars.length - 1; i >= 0; i--) {
    if (isKanjiChar(chars[i]) && chars[i] !== '々') {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx === -1) return reading;
  let offset = 0;
  for (const seg of alignFurigana(surface, reading)) {
    const len = [...seg.text].length;
    if (lastIdx >= offset && lastIdx < offset + len && seg.ruby) return seg.ruby;
    offset += len;
  }
  return reading;
}

/**
 * Reading for a surface with the trailing iteration mark replaced by its
 * repeated reading. Kanji 々 repeats the final kanji's reading (rendaku-free:
 * the dictionary supplies 日々=ひび / 時々=ときどき when it knows the word);
 * kana marks repeat the final kana, voicing it for ゞ/ヾ.
 */
function repeatIterationReading(prefixSurface: string, prefixReading: string, mark: string): string {
  if (mark === '々') {
    return prefixReading + lastKanjiReading(prefixSurface, prefixReading);
  }
  const last = [...prefixReading].pop();
  if (!last) return prefixReading;
  const repeated = mark === 'ゞ' || mark === 'ヾ' ? (VOICED_KANA[last] ?? last) : last;
  return prefixReading + repeated;
}

function repeatAttachedMark(surface: string): string | undefined {
  const chars = [...surface];
  const mark = chars.pop();
  if (!mark || !ITERATION_MARKS.has(mark)) return undefined;
  const prefix = chars.join('');
  if (!prefix) return undefined;
  let prefixReading: string;
  if ([...prefix].every((c) => isKana(c) || c === 'ー')) {
    prefixReading = hiragana(prefix);
  } else {
    const fromDict = dictionaryReadingFor(prefix);
    if (!fromDict) return undefined;
    prefixReading = fromDict;
  }
  return repeatIterationReading(prefix, prefixReading, mark);
}

/**
 * Folds a standalone iteration mark into the token before it. Kuromoji splits
 * 日々 when Latin or punctuation follows (日 + 々), which leaves the mark as a
 * bare filler symbol; joined here it becomes one word that can carry a reading
 * and ruby like any other. A mark with nothing before it is left alone.
 */
function mergeIterationMarks(tokens: KuromojiToken[]): KuromojiToken[] {
  const out: KuromojiToken[] = [];
  for (const t of tokens) {
    const mark = t.surface_form;
    const prev = out[out.length - 1];
    if (isStandaloneIterationMark(mark) && prev) {
      const eligible =
        mark === '々'
          ? surfaceEndsInKanji(prev.surface_form)
          : surfaceEndsInKana(prev.surface_form);
      if (eligible) {
        const surface = prev.surface_form + mark;
        const reading =
          dictionaryReadingFor(surface) ??
          repeatIterationReading(prev.surface_form, readingOf(prev), mark);
        const basic =
          prev.basic_form && prev.basic_form !== '*' && prev.basic_form === prev.surface_form
            ? surface
            : prev.basic_form && prev.basic_form !== '*'
              ? prev.basic_form
              : surface;
        out[out.length - 1] = {
          ...prev,
          surface_form: surface,
          basic_form: basic,
          reading,
          pronunciation: reading,
        };
        continue;
      }
    }
    out.push(t);
  }
  return out;
}

/**
 * Normalises tokens that already contain an iteration mark (人々, 時々, and the
 * marks kuromoji did keep attached). Their reading comes from the dictionary
 * when it knows the word; otherwise the tokenizer's own reading is kept, with a
 * repeat fallback for unknown attached forms such as カヽ.
 */
function normalizeIterationTokens(tokens: KuromojiToken[]): KuromojiToken[] {
  return tokens.map((t) => {
    const surface = t.surface_form;
    if (!ITERATION_MARK_RE.test(surface) || isStandaloneIterationMark(surface)) return t;
    const reading =
      dictionaryReadingFor(surface) ??
      (t.reading && t.reading !== '*' && !ITERATION_MARK_RE.test(t.reading)
        ? hiragana(t.reading)
        : repeatAttachedMark(surface));
    if (!reading) return t;
    return { ...t, reading, pronunciation: reading };
  });
}

/**
 * The entry under its kana, when the lyric has it in kana and so does everybody
 * else. The dictionary files そして under 而して, which nobody writes.
 */
export function spelledAsWritten(entry: DictEntryLite, surface: string): DictEntryLite {
  if (entry.headword === entry.reading || [...surface].some(isKanjiChar)) return entry;
  if (!dict().usuallyKana(entry)) return entry;
  return { ...entry, headword: entry.reading, kanjiForm: entry.headword };
}

/** Whether another, more common word is the one shown under this entry's kana. */
function sharesItsKana(entry: DictEntryLite): boolean {
  return !entry.kanjiForm && entry.headword === entry.reading && !dict().usuallyKana(entry);
}

export interface AnalyzedToken extends Token {
  /** Grammar patterns carried by this chunk. */
  grammar: GrammarNote[];
  /** Curated explanation when the chunk is a particle or auxiliary. */
  functionGloss?: string;
  /** Raw tokenizer surfaces that were merged into this chunk. */
  parts: string[];
  /** The word as the lyric has it, when a correction gave the token more or less than its surface. */
  seenAs?: string;
}

export async function tokenizeLine(text: string): Promise<AnalyzedToken[]> {
  const tokenizer = await getTokenizer();
  const raw = normalizeIterationTokens(mergeIterationMarks(tokenizer.tokenize(text)));
  const chunks = chunkTokens(raw);
  const d = dict();
  const out: AnalyzedToken[] = [];

  chunks.forEach((chunk, idx) => {
    const head = chunk.head;
    const surface = chunk.tokens.map((t) => t.surface_form).join('');
    const reading = chunk.tokens.map((t) => readingOf(t)).join('');
    const filler = chunk.tokens.every(isFiller);
    const baseForm = baseFormOf(head);
    const grammarOnly = GRAMMAR_POS.has(head.pos);

    const headReading = readingOf(head);
    const found =
      filler || grammarOnly
        ? undefined
        : d.lookup({
            surface: head.surface_form,
            reading: headReading,
            baseForm,
            // Reading of the dictionary form: the head's reading with its
            // inflected tail swapped back (走り/はしり -> 走る/はしる).
            baseReading: baseReadingGuess(head, headReading, baseForm),
            // Word class, so a kana-written verb cannot resolve to a noun that
            // happens to share its reading (きいて -> 聞く, never 菊).
            pos: head.pos,
          });

    const chosen = found && spelledAsWritten(found, head.surface_form);

    const fw = functionWordGloss(head.surface_form, head.pos);
    const grammar = filler ? [] : detectPatterns(chunk.tokens);

    const furigana = filler
      ? [{ text: surface, ruby: '' }]
      : coalesce(
          chunk.tokens.flatMap((t) => {
            if (isFiller(t) || isStandaloneIterationMark(t.surface_form)) {
              return [{ text: t.surface_form, ruby: '' }];
            }
            const tokenReading = readingOf(t);
            // 々 is a kanji repeat mark; the whole 日々 gets one ruby group
            // over both characters rather than a bare 々 segment.
            if (t.surface_form.includes('々')) {
              return [{ text: t.surface_form, ruby: tokenReading }];
            }
            return alignFurigana(t.surface_form, tokenReading);
          }),
        );

    // Romanise the chunk's full reading in one pass. Doing it per token loses
    // gemination and long vowels that straddle a token boundary
    // (だっ + た would come out "data" instead of "datta").
    const romaji = filler
      ? surface
      : chunk.tokens.length === 1
        ? romajiFor(head, reading)
        : toRomaji(reading);

    out.push({
      idx,
      surface,
      reading,
      romaji,
      baseForm,
      baseReading: chosen?.reading ?? headReading,
      pos: head.pos,
      posDetail: [head.pos_detail_1, head.pos_detail_2, head.pos_detail_3]
        .filter((x) => x && x !== '*')
        .join('/'),
      conjugation:
        chunk.tokens.length > 1
          ? chunk.tokens
              .slice(1)
              .map((t) => t.surface_form)
              .join(' + ')
          : undefined,
      furigana,
      filler,
      entry: chosen,
      functionGloss: fw?.gloss,
      grammar,
      parts: chunk.tokens.map((t) => t.surface_form),
      // A rarer word that looks the same in kana as a common one gets no card: the
      // two would share it.
      priority:
        filler || grammarOnly || (chosen && sharesItsKana(chosen))
          ? 0
          : priorityFor({
              pos: head.pos,
              posDetail: head.pos_detail_1,
              entry: chosen,
              loanword: isLoanword(surface),
            }),
    });
  });

  return out;
}

/** Romaji for a whole line, spaced by chunk so it reads naturally. */
export function lineRomaji(tokens: AnalyzedToken[]): string {
  return tokens
    .map((t) => (t.filler ? t.surface : t.romaji))
    .join(' ')
    .replace(/\s+([、。！？,.!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Kana-only rendering of a line, for listening prompts. */
export function lineKana(tokens: AnalyzedToken[]): string {
  return tokens.map((t) => (t.filler ? t.surface : t.reading)).join('');
}
