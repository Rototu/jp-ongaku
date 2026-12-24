import type { Db } from '../sqlite';
import { getDb, nowIso } from '../db';
import { dict } from '../dict';
import { isLoanword } from '../nlp/kana';
import { priorityFor } from '../nlp/priority';
import { spelledAsWritten, type AnalyzedToken } from '../nlp/tokenize';
import type { DictEntryLite } from '../../shared/types';

/**
 * Which dictionary word a stretch of a lyric really is.
 *
 * The local lookup sees one token at a time. It cannot know that かけてくる is 駆ける
 * "to run" and not 掛ける "to hang", or that 死に物狂い is one word. What was checked
 * against the whole line is stored here and laid over the local lookup every time
 * the lesson is built, so a rebuild does not bring the wrong word back.
 */
export interface LineWord {
  /** Where the word starts in the line's text. */
  start: number;
  /** The word as the lyric has it. A correction whose text moved is ignored. */
  text: string;
  /** The dictionary form, or null when this is no word to study. */
  headword: string | null;
  reading: string | null;
  /** What it means here, as one to three short glosses. Null keeps the dictionary's. */
  meaning: string[] | null;
}

/** A line checked by hand is not checked again by the model. */
export type LineWordSource = 'hand' | 'model';

export function saveLineWords(lineId: number, words: LineWord[], source: LineWordSource): void {
  getDb()
    .prepare(
      `INSERT INTO line_words (line_id, words, source, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (line_id) DO UPDATE SET
         words = excluded.words, source = excluded.source, updated_at = excluded.updated_at
       WHERE line_words.source <> 'hand' OR excluded.source = 'hand'`,
    )
    .run(lineId, JSON.stringify(words), source, nowIso());
}

/** A song's corrections, by the line's position. */
export function lineWordsOf(db: Db, songId: number): Map<number, LineWord[]> {
  const rows = db
    .query<{ idx: number; words: string }, [number]>(
      'SELECT l.idx, w.words FROM line_words w JOIN lines l ON l.id = w.line_id WHERE l.song_id = ?',
    )
    .all(songId);
  return new Map(rows.map((row) => [row.idx, JSON.parse(row.words) as LineWord[]]));
}

/**
 * The corrected meaning of each word, over all songs. A word has one card, so it
 * has one meaning: the one checked by hand, or else the first one checked.
 */
export function correctedMeanings(db: Db): Map<string, string[]> {
  const rows = db
    .query<{ words: string }, []>(
      "SELECT words FROM line_words WHERE words <> '[]' ORDER BY source = 'hand' DESC, line_id",
    )
    .all();
  const meanings = new Map<string, string[]>();
  for (const word of rows.flatMap((row) => JSON.parse(row.words) as LineWord[])) {
    const key = wordKey(word.headword ?? '', word.reading ?? '');
    if (word.headword && word.meaning && !meanings.has(key)) meanings.set(key, word.meaning);
  }
  return meanings;
}

export const wordKey = (headword: string, reading: string) => `${headword}|${reading}`;

/** The tokens' positions in the line. */
export function tokenSpans(tokens: AnalyzedToken[], text: string): { start: number; end: number }[] {
  let at = 0;
  return tokens.map((token) => {
    const found = text.indexOf(token.surface, at);
    const start = found < 0 ? at : found;
    at = start + token.surface.length;
    return { start, end: at };
  });
}

/** The tokens with the line's corrections laid over them. */
export function applyLineWords(tokens: AnalyzedToken[], text: string, words: LineWord[]): AnalyzedToken[] {
  const live = words.filter((w) => text.startsWith(w.text, w.start));
  if (live.length === 0) return tokens;

  const spans = tokenSpans(tokens, text);
  const covered = (word: LineWord) =>
    tokens.flatMap((token, i) =>
      !token.filler && spans[i].start < word.start + word.text.length && spans[i].end > word.start ? [i] : [],
    );

  const out = tokens.map((token) => ({ ...token }));
  for (const i of live.flatMap(covered)) {
    out[i].entry = undefined;
    out[i].priority = 0;
  }
  for (const word of live) {
    const entry = entryFor(word);
    const i = covered(word).find((at) => !out[at].entry);
    if (!entry || i === undefined) continue;
    const token = out[i];
    token.entry = entry;
    token.seenAs = word.text;
    // The word class came with the wrong split: にやける began with a particle.
    token.priority = priorityFor({ pos: '', posDetail: '', entry, loanword: isLoanword(word.text) });
  }
  return out;
}

/** The dictionary's entry for a corrected word. One it does not have is built from its meaning. */
function entryFor({ text, headword, reading, meaning }: LineWord): DictEntryLite | undefined {
  if (!headword || !reading) return undefined;
  const found = dict().find(headword, reading);
  if (found) {
    const { kanjiForm } = spelledAsWritten(found, text);
    return { ...found, headword, reading, kanjiForm: headword === reading ? kanjiForm : undefined };
  }
  if (!meaning) return undefined;
  return {
    id: '',
    headword,
    reading,
    common: true,
    freqRank: null,
    jlpt: null,
    senses: [{ pos: [], glosses: meaning, misc: [], info: [] }],
  };
}
