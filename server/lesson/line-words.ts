import type { Db } from '../sqlite';
import { getDb, nowIso } from '../db';
import { dict } from '../dict';
import { isLoanword } from '../nlp/kana';
import { priorityFor } from '../nlp/priority';
import { tokenizeLine, type AnalyzedToken } from '../nlp/tokenize';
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

interface CheckedLine {
  words: string;
  source: LineWordSource;
  updated_at: string;
}

/**
 * What was checked in a song, for lyrics that may have changed since. A line that
 * stayed in place keeps its own; one that moved is found by its text.
 */
export function checkedLines(db: Db, songId: number, texts: string[]): (CheckedLine | undefined)[] {
  const rows = db
    .query<CheckedLine & { idx: number; text: string }, [number]>(
      `SELECT l.idx, l.text, w.words, w.source, w.updated_at
       FROM line_words w JOIN lines l ON l.id = w.line_id WHERE l.song_id = ? ORDER BY l.idx`,
    )
    .all(songId);
  const inPlace = new Map(rows.map((row) => [`${row.idx}|${row.text}`, row]));
  const byText = new Map(rows.map((row) => [row.text, row]));
  return texts.map((text, i) => inPlace.get(`${i}|${text}`) ?? byText.get(text));
}

/** A stored line split afresh, with its corrections. */
export async function tokenizeStoredLine(lineId: number, text: string): Promise<AnalyzedToken[]> {
  const checked = getDb()
    .query<{ words: string }, [number]>('SELECT words FROM line_words WHERE line_id = ?')
    .get(lineId);
  const tokens = await tokenizeLine(text);
  return checked ? applyLineWords(tokens, text, JSON.parse(checked.words)) : tokens;
}

/** Files what was checked under the lines as they are now. */
export function moveCheckedLines(db: Db, lineIds: number[], checked: (CheckedLine | undefined)[]): void {
  const held = db.query<CheckedLine, [number]>('SELECT words, source, updated_at FROM line_words WHERE line_id = ?');
  const put = db.prepare(
    `INSERT INTO line_words (line_id, words, source, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (line_id) DO UPDATE SET
       words = excluded.words, source = excluded.source, updated_at = excluded.updated_at`,
  );
  lineIds.forEach((id, i) => {
    const now = checked[i];
    const before = held.get(id);
    if (!now && before) db.prepare('DELETE FROM line_words WHERE line_id = ?').run(id);
    if (now && (now.words !== before?.words || now.source !== before.source)) {
      put.run(id, now.words, now.source, now.updated_at);
    }
  });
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
    const entry = entryFor(word);
    if (entry && word.meaning && !meanings.has(wordKey(entry))) meanings.set(wordKey(entry), word.meaning);
  }
  return meanings;
}

/** The same for a word however it is spelled: 未だ and まだ are one entry. */
export const wordKey = ({ id, headword, reading }: DictEntryLite) => `${id || headword}|${reading}`;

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
function entryFor({ headword, reading, meaning }: LineWord): DictEntryLite | undefined {
  if (!headword || !reading) return undefined;
  const found = dict().find(headword, reading);
  if (found) {
    const moved = headword === reading && found.headword !== headword && dict().usuallyKana(found);
    return { ...found, headword, reading, kanjiForm: moved ? found.headword : undefined };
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
