import { createHash } from 'node:crypto';
import type { FuriganaSegment } from '../../shared/types';
import { dict } from '../dict';
import { getDb } from '../db';
import type { AnalyzedToken } from '../nlp/tokenize';
import { lineRomaji } from '../nlp/tokenize';
import { lineFurigana } from '../lesson/build';
import { shouldEnroll } from '../nlp/priority';
import { ANKI_ID_FIELD, ANKI_TAG } from './types';
import type { AnkiModelSpec, AnkiNoteSpec, AnkiPack } from './types';
import {
  ANKI_MODELS,
  GRAMMAR_MODEL,
  LINE_MODEL,
  VOCAB_MODEL,
} from './models';

/**
 * Builds the Anki pack for one song.
 *
 * Everything in `buildPack` is pure: the same input always produces the same
 * notes, ids and deck names, with no database, clock or randomness involved.
 * `loadPackInput` is the only place that reads the user database, so the pack
 * rules can be tested without a dictionary or a full lesson import.
 */

export interface PackInputLineAnalysis {
  translation: string | null;
  literal: string | null;
  notes: { pattern: string; explanation: string }[];
  chunks: { text: string; furigana: FuriganaSegment[] }[];
}

export interface PackInputLine {
  idx: number;
  text: string;
  tokens: AnalyzedToken[];
  analysis: PackInputLineAnalysis | null;
}

export interface PackInputWord {
  /** The dictionary's spelling. A note keeps its id when the word is shown in kana instead. */
  filedUnder?: string;
  lemma: string;
  reading: string;
  romaji: string;
  furigana: FuriganaSegment[];
  glosses: string[];
  pos: string | null;
  jlpt: number | null;
  /** Enrollment score stored on the word row. */
  priority: number;
  /** True when a vocabulary card already exists for this word. */
  enrolled: boolean;
  /** Line indices in this song where the word appears. */
  lineIdxs: number[];
}

export interface PackInputGrammar {
  key: string;
  pattern: string;
  explanation: string;
  /** Line indices in this song where the pattern occurs. */
  lineIdxs: number[];
}

export interface PackInput {
  song: { id: number; title: string; artist: string };
  lines: PackInputLine[];
  words: PackInputWord[];
  grammar: PackInputGrammar[];
}

/** Escapes field HTML and turns newlines into line breaks. */
export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

function escapeFuriganaText(value: string): string {
  return escapeHtml(value).replace(/\[/g, '&#91;').replace(/\]/g, '&#93;');
}

/**
 * Renders furigana segments in Anki's `kanji[reading]` field syntax, for use
 * inside `{{furigana:Field}}`.
 */
export function renderFurigana(segments: FuriganaSegment[]): string {
  let out = '';
  for (const segment of segments) {
    if (!segment || !segment.text) continue;
    if (segment.ruby) {
      const text = escapeFuriganaText(segment.text.replace(/ /g, '\u3000'));
      const ruby = escapeFuriganaText(segment.ruby);
      out += ` ${text}[${ruby}]`;
    } else {
      out += escapeFuriganaText(segment.text);
    }
  }
  return out;
}

function sanitizeDeckPart(value: string, fallback: string): string {
  let clean = String(value ?? '')
    .replace(/:{2,}/g, ':')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  clean = clean.replace(/^:/, '：').replace(/:$/, '：');
  return clean || fallback;
}

/** Full Anki deck path for a song and one of its card sections. */
export function deckPath(artist: string, title: string, section: string): string {
  const safeArtist = sanitizeDeckPart(artist, 'Unknown artist');
  const safeTitle = sanitizeDeckPart(title, 'Untitled');
  return `jp-ongaku::${safeArtist} – ${safeTitle}::${section}`;
}

function normalizeLineText(text: string): string {
  return String(text ?? '').trim().replace(/\s+/g, ' ');
}

/** Stable note id: `<kind>-<songId>-<hash12>`. */
export function noteId(
  kind: 'vocab' | 'line' | 'grammar',
  songId: number,
  contentKey: string,
): string {
  const hash = createHash('sha1').update(contentKey).digest('hex').slice(0, 12);
  return `${kind}-${songId}-${hash}`;
}

function coalesce(segments: FuriganaSegment[]): FuriganaSegment[] {
  const out: FuriganaSegment[] = [];
  for (const segment of segments) {
    if (!segment || !segment.text) continue;
    const last = out[out.length - 1];
    if (last && !last.ruby && !segment.ruby) last.text += segment.text;
    else out.push({ ...segment });
  }
  return out;
}

function lineFuriganaFor(line: PackInputLine): FuriganaSegment[] {
  const chunks = line.analysis?.chunks ?? [];
  const hasChunksWithRuby = chunks.some((chunk) => chunk.furigana && chunk.furigana.length > 0);
  let segments: FuriganaSegment[];
  if (hasChunksWithRuby) {
    segments = coalesce(
      chunks.flatMap((chunk) =>
        chunk.furigana && chunk.furigana.length > 0
          ? chunk.furigana
          : [{ text: chunk.text, ruby: '' }],
      ),
    );
  } else {
    const tokens = line.tokens.map((token) =>
      token.furigana && token.furigana.length > 0
        ? token
        : { ...token, furigana: [{ text: token.surface, ruby: '' }] },
    );
    segments = lineFurigana(tokens);
  }
  const usable = segments.filter((segment) => segment && segment.text.length > 0);
  return usable.length > 0 ? usable : [{ text: line.text, ruby: '' }];
}

function wordFurigana(word: PackInputWord): FuriganaSegment[] {
  if (word.furigana && word.furigana.length > 0) return word.furigana;
  if (!word.lemma) return [];
  const ruby = word.reading && word.reading !== word.lemma ? word.reading : '';
  return [{ text: word.lemma, ruby }];
}

function makeFields(
  model: AnkiModelSpec,
  values: Record<string, string>,
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const field of model.fields) {
    if (field === ANKI_ID_FIELD) continue;
    fields[field] = values[field] ?? '';
  }
  return fields;
}

function notesToHtml(notes: { pattern: string; explanation: string }[]): string {
  const text = notes
    .map((note) => {
      const pattern = String(note.pattern ?? '').trim();
      const explanation = String(note.explanation ?? '').trim();
      if (pattern && explanation) return `${pattern}: ${explanation}`;
      return pattern || explanation;
    })
    .filter(Boolean)
    .join('\n');
  return escapeHtml(text);
}

/**
 * Turns a song's loaded material into the note pack. Pure and deterministic:
 * notes are ordered vocabulary, lines, then grammar.
 */
export function buildPack(input: PackInput): AnkiPack {
  const { song } = input;
  const songTag = `${ANKI_TAG}::song-${song.id}`;
  const tags = [ANKI_TAG, songTag];
  const linesByIndex = new Map<number, PackInputLine>();
  const sortedLines = [...input.lines].sort((a, b) => a.idx - b.idx);
  for (const line of sortedLines) {
    if (!linesByIndex.has(line.idx)) linesByIndex.set(line.idx, line);
  }

  const notes: AnkiNoteSpec[] = [];

  // --- vocabulary -----------------------------------------------------------
  const vocabDeck = deckPath(song.artist, song.title, 'Vocab');
  const seenVocabKeys = new Set<string>();
  for (const word of input.words) {
    if (!word.enrolled && !shouldEnroll(word.priority)) continue;
    if (word.glosses.length === 0) continue;
    const contentKey = `${word.filedUnder ?? word.lemma}\u0000${word.reading}`;
    if (seenVocabKeys.has(contentKey)) continue;
    seenVocabKeys.add(contentKey);

    const lyricLines: PackInputLine[] = [];
    const seenLyrics = new Set<string>();
    for (const lineIdx of [...new Set(word.lineIdxs)].sort((a, b) => a - b)) {
      const line = linesByIndex.get(lineIdx);
      if (!line) continue;
      const key = normalizeLineText(line.text);
      if (!key || seenLyrics.has(key)) continue;
      seenLyrics.add(key);
      lyricLines.push(line);
    }

    const lyric = lyricLines
      .map((line) => renderFurigana(lineFuriganaFor(line)))
      .join('<br>');
    const lyricRomajiParts = lyricLines.map((line) => lineRomaji(line.tokens));
    const lyricRomaji = lyricRomajiParts.some(Boolean)
      ? escapeHtml(lyricRomajiParts.join('\n'))
      : '';
    const lyricTranslations = lyricLines.map(
      (line) => line.analysis?.translation ?? '',
    );
    const lyricTranslation = lyricTranslations.some(Boolean)
      ? escapeHtml(lyricTranslations.join('\n'))
      : '';

    notes.push({
      id: noteId('vocab', song.id, contentKey),
      deck: vocabDeck,
      model: VOCAB_MODEL.name,
      fields: makeFields(VOCAB_MODEL, {
        Word: renderFurigana(wordFurigana(word)),
        Reading: escapeHtml(word.reading),
        Romaji: escapeHtml(word.romaji ?? ''),
        Meanings: escapeHtml(word.glosses.join('; ')),
        POS: escapeHtml(word.pos ?? ''),
        JLPT: word.jlpt ? `N${word.jlpt}` : '',
        Lyric: lyric,
        LyricRomaji: lyricRomaji,
        LyricTranslation: lyricTranslation,
      }),
      tags,
    });
  }

  // --- lines ----------------------------------------------------------------
  const lineDeck = deckPath(song.artist, song.title, 'Lines');
  const seenLineKeys = new Set<string>();
  for (const line of sortedLines) {
    const key = normalizeLineText(line.text);
    if (!key || seenLineKeys.has(key)) continue;
    seenLineKeys.add(key);
    const analysis = line.analysis;

    notes.push({
      id: noteId('line', song.id, key),
      deck: lineDeck,
      model: LINE_MODEL.name,
      fields: makeFields(LINE_MODEL, {
        Line: renderFurigana(lineFuriganaFor(line)),
        Romaji: escapeHtml(lineRomaji(line.tokens)),
        Translation: escapeHtml(analysis?.translation ?? ''),
        Literal: escapeHtml(analysis?.literal ?? ''),
        Notes: notesToHtml(analysis?.notes ?? []),
      }),
      tags,
    });
  }

  // --- grammar --------------------------------------------------------------
  const grammarDeck = deckPath(song.artist, song.title, 'Grammar');
  const seenGrammarKeys = new Set<string>();
  for (const grammar of input.grammar) {
    if (seenGrammarKeys.has(grammar.key)) continue;
    seenGrammarKeys.add(grammar.key);

    const example = [...new Set(grammar.lineIdxs)]
      .sort((a, b) => a - b)
      .map((idx) => linesByIndex.get(idx))
      .find((line): line is PackInputLine => Boolean(line));

    notes.push({
      id: noteId('grammar', song.id, grammar.key),
      deck: grammarDeck,
      model: GRAMMAR_MODEL.name,
      fields: makeFields(GRAMMAR_MODEL, {
        Pattern: escapeHtml(grammar.pattern),
        Example: example ? renderFurigana(lineFuriganaFor(example)) : '',
        ExampleRomaji: example ? escapeHtml(lineRomaji(example.tokens)) : '',
        Explanation: escapeHtml(grammar.explanation),
        Translation: escapeHtml(example?.analysis?.translation ?? ''),
      }),
      tags,
    });
  }

  return { models: ANKI_MODELS, notes };
}

// --- database loading -------------------------------------------------------

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseSegments(raw: unknown): FuriganaSegment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is { text: unknown; ruby?: unknown } => Boolean(s) && typeof s === 'object')
    .map((s) => ({
      text: typeof s.text === 'string' ? s.text : '',
      ruby: typeof s.ruby === 'string' ? s.ruby : '',
    }))
    .filter((s) => s.text.length > 0);
}

/**
 * Reads everything `buildPack` needs for one song from the user database.
 * Returns null when the song does not exist.
 */
export function loadPackInput(songId: number): PackInput | null {
  const db = getDb();
  const song = db
    .query<{ id: number; title: string; artist: string }, [number]>(
      'SELECT id, title, artist FROM songs WHERE id = ?',
    )
    .get(songId);
  if (!song) return null;

  const lineRows = db
    .query<
      {
        id: number;
        idx: number;
        text: string;
        tokens: string;
        translation: string | null;
        literal: string | null;
        notes: string | null;
        chunks: string | null;
      },
      [number]
    >(
      `SELECT l.id, l.idx, l.text, l.tokens,
              a.translation, a.literal, a.notes, a.chunks
       FROM lines l
       LEFT JOIN line_analysis a ON a.line_id = l.id
       WHERE l.song_id = ?
       ORDER BY l.idx ASC`,
    )
    .all(songId);

  const lineIdToIdx = new Map<number, number>();
  const grammarOccurrences = new Map<string, Set<number>>();
  const lines: PackInputLine[] = [];

  for (const row of lineRows) {
    lineIdToIdx.set(row.id, row.idx);
    const rawTokens = parseJson<AnalyzedToken[]>(row.tokens, []);
    const tokens = Array.isArray(rawTokens) ? rawTokens : [];

    for (const token of tokens) {
      const grammar = (token as { grammar?: { key?: unknown }[] }).grammar;
      if (!Array.isArray(grammar)) continue;
      for (const note of grammar) {
        if (typeof note?.key !== 'string' || !note.key) continue;
        let seen = grammarOccurrences.get(note.key);
        if (!seen) {
          seen = new Set();
          grammarOccurrences.set(note.key, seen);
        }
        seen.add(row.idx);
      }
    }

    const hasAnalysis =
      row.translation !== null ||
      row.literal !== null ||
      row.notes !== null ||
      row.chunks !== null;
    const analysis: PackInputLineAnalysis | null = hasAnalysis
      ? {
          translation: row.translation,
          literal: row.literal,
          notes: parseJson<{ pattern?: unknown; explanation?: unknown }[]>(row.notes, [])
            .filter((n) => Boolean(n) && typeof n === 'object')
            .map((n) => ({
              pattern: typeof n.pattern === 'string' ? n.pattern : '',
              explanation: typeof n.explanation === 'string' ? n.explanation : '',
            })),
          chunks: parseJson<{ text?: unknown; furigana?: unknown }[]>(row.chunks, [])
            .filter((c) => Boolean(c) && typeof c === 'object')
            .map((c) => ({
              text: typeof c.text === 'string' ? c.text : '',
              furigana: parseSegments(c.furigana),
            })),
        }
      : null;

    lines.push({
      idx: row.idx,
      text: row.text,
      tokens,
      analysis,
    });
  }

  const wordRows = db
    .query<
      {
        id: number;
        lemma: string;
        reading: string;
        romaji: string;
        furigana: string;
        glosses: string;
        pos: string | null;
        jlpt: number | null;
        priority: number;
        enrolled: number;
        line_idx: number | null;
      },
      [number]
    >(
      `SELECT w.id, w.lemma, w.reading, w.romaji, w.furigana, w.glosses,
              w.pos, w.jlpt, w.priority,
              EXISTS (SELECT 1 FROM cards c
                WHERE c.word_id = w.id AND c.kind = 'vocab') AS enrolled,
              l.idx AS line_idx
       FROM word_songs ws
       JOIN words w ON w.id = ws.word_id
       LEFT JOIN lines l ON l.id = ws.line_id
       WHERE ws.song_id = ?
       ORDER BY w.id ASC, l.idx ASC`,
    )
    .all(songId);

  const wordsById = new Map<number, PackInputWord>();
  for (const row of wordRows) {
    let word = wordsById.get(row.id);
    if (!word) {
      const rawGlosses = parseJson<unknown[]>(row.glosses, []);
      word = {
        lemma: row.lemma,
        filedUnder: dict().filedUnder(row.lemma, row.reading),
        reading: row.reading,
        romaji: row.romaji,
        furigana: parseSegments(parseJson<unknown[]>(row.furigana, [])),
        glosses: Array.isArray(rawGlosses)
          ? rawGlosses.filter((g): g is string => typeof g === 'string')
          : [],
        pos: row.pos,
        jlpt: row.jlpt,
        priority: row.priority,
        enrolled: row.enrolled > 0,
        lineIdxs: [],
      };
      wordsById.set(row.id, word);
    }
    if (row.line_idx !== null && !word.lineIdxs.includes(row.line_idx)) {
      word.lineIdxs.push(row.line_idx);
    }
  }
  const words = [...wordsById.values()];

  const grammarRows = db
    .query<
      {
        id: number;
        key: string;
        pattern: string;
        explanation: string;
        line_id: number | null;
      },
      [number]
    >(
      `SELECT DISTINCT g.id, g.key, g.pattern, g.explanation, c.line_id
       FROM cards c
       JOIN grammar_items g ON g.id = c.grammar_id
       WHERE c.song_id = ? AND c.kind = 'grammar' AND c.grammar_id IS NOT NULL
       ORDER BY g.id ASC`,
    )
    .all(songId);

  const grammarById = new Map<
    number,
    { key: string; pattern: string; explanation: string; lineIdxs: Set<number> }
  >();
  for (const row of grammarRows) {
    let item = grammarById.get(row.id);
    if (!item) {
      item = {
        key: row.key,
        pattern: row.pattern,
        explanation: row.explanation,
        lineIdxs: new Set(),
      };
      grammarById.set(row.id, item);
    }
    const idx = row.line_id !== null ? lineIdToIdx.get(row.line_id) : undefined;
    if (idx !== undefined) item.lineIdxs.add(idx);
    for (const occurrence of grammarOccurrences.get(row.key) ?? []) {
      item.lineIdxs.add(occurrence);
    }
  }

  const grammar: PackInputGrammar[] = [...grammarById.values()].map((item) => ({
    key: item.key,
    pattern: item.pattern,
    explanation: item.explanation,
    lineIdxs: [...item.lineIdxs].sort((a, b) => a - b),
  }));

  return {
    song: { id: song.id, title: song.title, artist: song.artist },
    lines,
    words,
    grammar,
  };
}
