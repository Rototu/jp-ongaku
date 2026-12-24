import { getDb } from '../db';
import { dict } from '../dict';
import { hasKanji, hiragana, isKanjiChar, katakana } from '../nlp/kana';
import { spelledAsWritten, tokenizeLine, type AnalyzedToken } from '../nlp/tokenize';
import { saveLineWords, tokenSpans, type LineWord } from '../lesson/line-words';
import type { DictEntryLite, DictSense } from '../../shared/types';
import type { Completer } from './analyze';
import { complete, extractJson, resolveProvider } from './provider';

/**
 * Checks the dictionary word behind each word of a song.
 *
 * The local lookup goes token by token and picks the likeliest entry, which in a
 * lyric is wrong about one time in ten. The model sees the whole line and what it
 * means. It only gets to choose, among the dictionary's words and their senses.
 * An answer the dictionary does not back is thrown away and the local one stays.
 */

const SYSTEM = `You check vocabulary flashcards made from Japanese song lyrics.
A program split each line into words and looked each one up in a dictionary, one word at a time and
without understanding the line. Most of its answers are right. Find the ones that are wrong.
Reply with JSON only.`;

const BATCH_SIZE = 6;
/** Senses listed per word. Past these the dictionary gets obscure. */
const MAX_SENSES = 5;

interface LineRow {
  id: number;
  idx: number;
  text: string;
  translation: string | null;
  /** What an earlier check stored, as JSON. */
  words: string | null;
}

interface CheckLine extends LineRow {
  tokens: AnalyzedToken[];
}

interface Verdict {
  n?: number[];
  word?: string | null;
  reading?: string | null;
  sense?: number | null;
}

/** The words of a line that would become study material. */
function studied(tokens: AnalyzedToken[]): number[] {
  return tokens.flatMap((t, i) => (!t.filler && t.entry && t.priority > 0 ? [i] : []));
}

function buildPrompt(batch: CheckLine[]): string {
  const lines = batch.map((row) => {
    const looked = new Set(studied(row.tokens));
    const words = row.tokens
      .map((t, i) => {
        if (t.filler) return null;
        if (!looked.has(i) || !t.entry) return `  ${i}. ${t.surface}`;
        const senses = t.entry.senses
          .slice(0, MAX_SENSES)
          .map((s, k) => `[${k + 1}] ${s.glosses.slice(0, 3).join('; ')}`);
        return `  ${i}. ${t.surface} -> ${t.entry.headword} (${t.entry.reading}) = ${senses.join(' ')}`;
      })
      .filter(Boolean);
    return `LINE ${row.idx}: ${row.text}\n${row.translation ? `meaning: ${row.translation}\n` : ''}${words.join('\n')}`;
  });
  return `${lines.join('\n\n')}

Go through every numbered word that has an arrow. The card teaches sense [1]. Report the word when:
- it is a different word: かけてくる "comes running" is 駆ける, not 掛ける "to hang"; 虹 is a rainbow, not 二次;
- it is a cut-off piece, or a piece of a set phrase that would mislead on its own: 死に + 物狂い is
  死に物狂い, 気 + づく is 気づく. List all the numbers the whole word covers in "n";
- it is no word at all here, but a particle, an ending, or a leftover: の and ん in のだ / んだ are
  not 野 "field" and "yes". Give "word": null;
- the word is right but this line uses another of its listed senses: 吐く in 息を吐く is
  "to breathe out", not "to vomit". Repeat the word with the number of that sense.
Leave out everything that is right or a matter of taste. These are not errors:
- a different spelling, or a natural translation that differs from the dictionary's wording;
- an inflected form (passive, causative, potential, negative, -たい, -さ, -そう) under its plain word;
- a noun whose する is listed apart; two words that each mean what they say (歩く + 出す, 目 + の前).

Return a JSON array with one object per line:
{ "idx": <line number>, "wrong": [
  { "n": [<word numbers>], "word": "<dictionary form, as a dictionary lists it>",
    "reading": "<its reading in hiragana>" },
  { "n": [<word number>], "word": "<the same word>", "reading": "<reading>", "sense": <sense number> },
  { "n": [<word number>], "word": null }
] }
Use "wrong": [] for a line without errors.`;
}

/**
 * What the card says when a line uses another sense of a word than its main one.
 * The main one stays in front, since the card stands for the word in every song.
 */
function meaningFor(entry: DictEntryLite, sense: DictSense): string[] {
  const main = entry.senses[0].glosses[0];
  return [main, ...sense.glosses.filter((g) => g !== main).slice(0, 2)];
}

/**
 * Whether a word can be what the lyric has there: it shares a kanji with it, or
 * begins with the same sound. Without this a wrong number would put the right
 * word in the wrong place.
 */
function fits(headword: string, reading: string, text: string, first: AnalyzedToken): boolean {
  if ([...headword].some((c) => isKanjiChar(c) && text.includes(c))) return true;
  return [first.reading, text].some((said) => hiragana(said ?? '')[0] === hiragana(reading)[0]);
}

/** Turns one answer into a correction, or says why it does not hold up. */
function judge(verdict: Verdict, tokens: AnalyzedToken[], text: string): LineWord | string {
  if (!Array.isArray(verdict?.n)) return 'malformed';
  const numbers = [...new Set(verdict.n)].sort((a, b) => a - b);
  const spans = tokenSpans(tokens, text);
  if (numbers.length === 0 || numbers.some((n) => !spans[n] || tokens[n].filler)) return 'no such word';
  const first = numbers[0];
  const last = numbers[numbers.length - 1];
  const looked = new Set(studied(tokens));
  for (let i = first; i <= last; i++) {
    if (looked.has(i) && !numbers.includes(i)) return 'swallows a word it does not mention';
  }
  const start = spans[first].start;
  const word = { start, text: text.slice(start, spans[last].end) };

  if (verdict.word === null) {
    // Particles and cut-off pieces are short and in kana. Anything longer is a word.
    const fragment = numbers.every(
      (n) => !tokens[n].entry || (tokens[n].entry!.reading.length <= 2 && !hasKanji(tokens[n].surface)),
    );
    return fragment ? { ...word, headword: null, reading: null, meaning: null } : 'drops a real word';
  }

  if (typeof verdict.word !== 'string' || typeof verdict.reading !== 'string') return 'malformed';
  // JMdict reads a loanword in katakana.
  const headword = verdict.word.trim();
  const reading = [hiragana, katakana].map((as) => as(verdict.reading!.trim())).find((r) => dict().find(headword, r));
  const found = reading && dict().find(headword, reading);
  if (!found) return 'not in the dictionary';

  const same = numbers.length === 1 && tokens[first].entry?.id === found.id;
  // The senses were only listed for the word that was looked up.
  const sense = same ? found.senses[(verdict.sense ?? 1) - 1] : undefined;
  const meaning = sense && sense !== found.senses[0] ? meaningFor(found, sense) : null;
  if (same && !meaning) return 'the same word';
  if (!same && !fits(headword, reading, word.text, tokens[first])) return 'not what the lyric says';
  // Spelled as the local lookup spells it, or one word would become two.
  const entry = same ? tokens[first].entry! : spelledAsWritten(found, word.text);
  return { ...word, headword: entry.headword, reading: entry.reading, meaning };
}

export interface WordCheck {
  checked: number;
  corrected: number;
  /** Whether any line's words differ from what was stored, a withdrawn correction included. */
  changed: boolean;
  /** Answers that did not hold up, and why. */
  rejected: string[];
  errors: string[];
}

/**
 * Checks the lines of a song that were not checked yet, and stores what was wrong.
 * `force` asks again about the lines the model checked before, never about those
 * checked by hand.
 */
export async function checkSongWords(
  songId: number,
  { completer = complete, force = false }: { completer?: Completer; force?: boolean } = {},
): Promise<WordCheck> {
  const rows = getDb()
    .query<LineRow, [number, number]>(
      `SELECT l.id, l.idx, l.text, a.translation, w.words
       FROM lines l
       LEFT JOIN line_analysis a ON a.line_id = l.id
       LEFT JOIN line_words w ON w.line_id = l.id
       WHERE l.song_id = ? AND (w.line_id IS NULL OR (? AND w.source = 'model'))
       ORDER BY l.idx`,
    )
    .all(songId, force ? 1 : 0);

  // A chorus is asked about once, and gets the same answer every time.
  const byText = new Map<string, LineRow[]>();
  for (const row of rows) byText.set(row.text, [...(byText.get(row.text) ?? []), row]);
  // Split afresh: the stored tokens may already carry an earlier correction.
  const distinct: CheckLine[] = [];
  for (const [row] of byText.values()) distinct.push({ ...row, tokens: await tokenizeLine(row.text) });

  const result: WordCheck = { checked: 0, corrected: 0, changed: false, rejected: [], errors: [] };
  const batches: CheckLine[][] = [];
  for (let i = 0; i < distinct.length; i += BATCH_SIZE) batches.push(distinct.slice(i, i + BATCH_SIZE));

  const textOf = getDb().query<{ text: string }, [number]>('SELECT text FROM lines WHERE id = ?');
  const run = async (batch: CheckLine[]) => {
    const answer = extractJson<{ idx?: number; wrong?: Verdict[] }[]>(
      await completer(buildPrompt(batch), SYSTEM),
    );
    if (!Array.isArray(answer)) throw new Error('expected a JSON array of lines');
    for (const row of batch) {
      const line = answer.find((a) => a?.idx === row.idx);
      if (!line || !Array.isArray(line.wrong ?? [])) continue;
      const words: LineWord[] = [];
      for (const verdict of line.wrong ?? []) {
        const word = judge(verdict, row.tokens, row.text);
        if (typeof word === 'string') result.rejected.push(`${row.text}: ${verdict?.word} - ${word}`);
        else words.push(word);
      }
      for (const twin of byText.get(row.text)!) {
        // The song may have been imported again while the model was thinking.
        if (textOf.get(twin.id)?.text !== row.text) continue;
        saveLineWords(twin.id, words, 'model');
        result.changed ||= JSON.stringify(words) !== (twin.words ?? '[]');
        result.checked++;
        result.corrected += words.length;
      }
    }
  };

  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const batch = batches[next++];
      try {
        await run(batch);
      } catch (err) {
        result.errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  };
  const workers = Math.max(1, Math.min(resolveProvider().concurrency, batches.length));
  await Promise.all(Array.from({ length: workers }, worker));
  return result;
}
