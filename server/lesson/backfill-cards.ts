import { getDb } from '../db';
import type { AnalyzedToken } from '../nlp/tokenize';
import { lineKana, lineRomaji, tokenizeLine } from '../nlp/tokenize';
import { CLOZE_BLANK, lineFurigana } from './build';
import { alignFurigana } from '../nlp/furigana';
import { toRomaji } from '../nlp/kana';
import type { CardBack, CardFront } from '../../shared/types';

/**
 * Adds missing furigana and romaji to cards created before those fields existed.
 *
 * Grammar and cloze fronts used to render the example line as bare kanji, and
 * cloze/listening answers had no ruby — unusable for a learner who reads little
 * kanji. Rebuilding from the line's stored tokens avoids re-importing songs and
 * keeps every card id, so review history is untouched.
 */
export function backfillCardReadings(): number {
  const db = getDb();

  const rows = db
    .query<
      { id: number; kind: string; front: string; back: string; tokens: string | null },
      []
    >(
      `SELECT c.id, c.kind, c.front, c.back, l.tokens
       FROM cards c
       LEFT JOIN lines l ON l.id = c.line_id
       WHERE c.kind IN ('grammar', 'cloze', 'listening')`,
    )
    .all();

  const update = db.prepare('UPDATE cards SET front = ?, back = ? WHERE id = ?');
  let fixed = 0;

  db.transaction(() => {
    for (const row of rows) {
      if (!row.tokens) continue;

      const front = JSON.parse(row.front) as CardFront;
      const back = JSON.parse(row.back) as CardBack;
      const tokens = JSON.parse(row.tokens) as AnalyzedToken[];
      let changed = false;

      if (row.kind === 'grammar' && !front.furigana?.length) {
        front.furigana = lineFurigana(tokens);
        if (!front.romaji) front.romaji = lineRomaji(tokens);
        changed = true;
      }

      if (row.kind === 'cloze') {
        const blankIdx = front.blankIdx;
        if (!front.furigana?.length && typeof blankIdx === 'number') {
          front.furigana = lineFurigana(tokens, blankIdx);
          changed = true;
        }
        if (!back.furigana?.length && typeof blankIdx === 'number') {
          const target = tokens[blankIdx];
          if (target) {
            back.furigana = target.furigana;
            if (!back.reading) back.reading = target.reading;
            if (!back.romaji) back.romaji = target.romaji;
            changed = true;
          }
        }
      }

      if (row.kind === 'listening') {
        if (!back.furigana?.length) {
          back.furigana = lineFurigana(tokens);
          changed = true;
        }
        if (!back.reading) {
          back.reading = lineKana(tokens);
          changed = true;
        }
        if (!back.romaji) {
          back.romaji = lineRomaji(tokens);
          changed = true;
        }
      }

      if (changed) {
        update.run(JSON.stringify(front), JSON.stringify(back), row.id);
        fixed++;
      }
    }
  })();

  return fixed;
}

/**
 * Realigns stored vocabulary readings onto the dictionary form.
 *
 * `words.furigana`/`words.romaji` used to be copied from the token that
 * introduced the word, which describes the inflected surface (探している) rather
 * than the lemma the row stores (探す). Anywhere the lemma was shown — vocab card
 * fronts, the song vocabulary table, cloze distractors — the ruby belonged to a
 * different word. Recomputed from lemma + reading, which is deterministic.
 */
export function realignWordReadings(): number {
  const db = getDb();
  const rows = db
    .query<
      { id: number; lemma: string; reading: string; furigana: string; romaji: string },
      []
    >('SELECT id, lemma, reading, furigana, romaji FROM words')
    .all();

  const updateWord = db.prepare('UPDATE words SET furigana = ?, romaji = ? WHERE id = ?');
  const updateCard = db.prepare('UPDATE cards SET front = ?, back = ? WHERE id = ?');
  let fixed = 0;

  db.transaction(() => {
    for (const row of rows) {
      const expected = alignFurigana(row.lemma, row.reading);
      const expectedRomaji = toRomaji(row.reading);
      const stored = safeSegments(row.furigana);

      // The word row and its card are checked independently. A row that is
      // already correct can still have a card carrying the old surface reading,
      // so skipping the card when the row looks fine leaves the visible bug in
      // place — which is exactly what happened the first time round.
      const rowOk =
        stored.map((s) => s.text).join('') === row.lemma && row.romaji === expectedRomaji;
      if (!rowOk) {
        updateWord.run(JSON.stringify(expected), expectedRomaji, row.id);
        fixed++;
      }

      const card = db
        .query<{ id: number; front: string; back: string }, [number]>(
          "SELECT id, front, back FROM cards WHERE word_id = ? AND kind = 'vocab'",
        )
        .get(row.id);
      if (!card) continue;

      const front = JSON.parse(card.front) as CardFront;
      const back = JSON.parse(card.back) as CardBack;
      const frontOk =
        (front.furigana ?? []).map((s) => s.text).join('') === (front.jp ?? '') &&
        front.romaji === expectedRomaji;
      if (rowOk && frontOk) continue;

      front.jp = row.lemma;
      front.furigana = expected;
      front.romaji = expectedRomaji;
      back.reading = row.reading;
      back.romaji = expectedRomaji;
      updateCard.run(JSON.stringify(front), JSON.stringify(back), card.id);
      if (rowOk) fixed++;
    }
  })();

  return fixed;
}

/**
 * Fills in `word_songs.seen_as` for links made before the column existed.
 *
 * The surface is recoverable without re-importing: every line stores its parsed
 * tokens, and the token that introduced a word is the one whose dictionary entry
 * matches the word's lemma and reading. Until this runs, a word whose headword is
 * not what the lyrics show — の filed under 乃 — has no bar under it, because
 * nothing on the page can be matched to its SRS state.
 */
export function backfillWordSurfaces(): number {
  const db = getDb();
  const rows = db
    .query<
      { word_id: number; line_id: number; lemma: string; reading: string; tokens: string | null },
      []
    >(
      `SELECT ws.word_id, ws.line_id, w.lemma, w.reading, l.tokens
       FROM word_songs ws
       JOIN words w ON w.id = ws.word_id
       LEFT JOIN lines l ON l.id = ws.line_id
       WHERE ws.seen_as IS NULL`,
    )
    .all();

  const update = db.prepare(
    'UPDATE word_songs SET seen_as = ? WHERE word_id = ? AND line_id = ?',
  );
  let filled = 0;

  db.transaction(() => {
    for (const row of rows) {
      if (!row.tokens) continue;
      let tokens: AnalyzedToken[];
      try {
        tokens = JSON.parse(row.tokens) as AnalyzedToken[];
      } catch {
        continue;
      }
      const match = tokens.find(
        (t) => t.entry?.headword === row.lemma && t.entry?.reading === row.reading,
      );
      if (!match) continue;
      update.run(match.surface, row.word_id, row.line_id);
      filled++;
    }
  })();

  return filled;
}

/** What a listening card asks, once it started asking something answerable. */
const LISTENING_PROMPT = 'What is this line saying?';

/**
 * Repoints existing listening cards at the meaning question.
 *
 * The old card played a clip and then showed the line — "listen, then read the
 * line" — which the user graded against nothing but their own word. The card now
 * asks which of four meanings was sung, and the options are assembled per
 * session, so only the stored prompt needs moving. Card ids are untouched, so
 * the scheduling history of every line survives.
 */
export function backfillListeningPrompts(): number {
  const db = getDb();
  const changed = db
    .prepare(
      `UPDATE cards SET front = json_set(front, '$.prompt', ?)
        WHERE kind = 'listening' AND json_extract(front, '$.prompt') IS NOT ?`,
    )
    .run(LISTENING_PROMPT, LISTENING_PROMPT);
  return Number(changed.changes ?? 0);
}

function safeSegments(json: string): { text: string; ruby: string }[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Sanity check used by the UI/tests: cards that still show unreadable kanji. */
export function cardsMissingReadings(): number {
  const db = getDb();
  return (
    db
      .query<{ n: number }, []>(
        `SELECT COUNT(*) AS n FROM cards
         WHERE kind IN ('grammar', 'cloze')
           AND json_extract(front, '$.furigana') IS NULL`,
      )
      .get()?.n ?? 0
  );
}

export { CLOZE_BLANK };


const ITERATION_MARK_SQL = (() => {
  const marks = ['々', 'ゝ', 'ゞ', 'ヽ', 'ヾ'];
  return marks.map((m) => `text LIKE '%${m}%'`).join(' OR ');
})();

/**
 * Re-derives the stored tokens for every line containing an iteration mark
 * (々, ゝ, ゞ, ヽ, ヾ) and refreshes the cards built from those lines.
 *
 * Kuromoji splits 日々 before Latin text (日 + 々), so the stored token was a
 * bare 々 filler and every card built from that line carried bare kanji and a
 * literal 々 in its romaji. The tokenizer now folds the mark into its word; this
 * brings existing lines and card faces up to that derivation without touching
 * card ids, schedules, reviews, or unrelated back fields. Safe to run twice:
 * unchanged rows are left alone and a second pass reports 0 / 0.
 */
export async function repairIterationMarks(): Promise<{ lines: number; cards: number }> {
  const db = getDb();
  const rows = db
    .query<{ id: number; text: string; tokens: string }, []>(
      `SELECT id, text, tokens FROM lines WHERE ${ITERATION_MARK_SQL}`,
    )
    .all();

  // Tokenising is async; finish it before opening the write transaction.
  const prepared = [] as {
    id: number;
    text: string;
    oldTokensJson: string;
    oldTokens: AnalyzedToken[];
    tokens: AnalyzedToken[];
    tokensJson: string;
  }[];
  for (const row of rows) {
    const tokens = await tokenizeLine(row.text);
    let oldTokens: AnalyzedToken[] = [];
    try {
      const parsed = JSON.parse(row.tokens);
      if (Array.isArray(parsed)) oldTokens = parsed as AnalyzedToken[];
    } catch {
      /* a corrupt stored blob is simply replaced */
    }
    prepared.push({
      id: row.id,
      text: row.text,
      oldTokensJson: row.tokens,
      oldTokens,
      tokens,
      tokensJson: JSON.stringify(tokens),
    });
  }

  const updateLine = db.prepare('UPDATE lines SET tokens = ? WHERE id = ?');
  const updateCard = db.prepare('UPDATE cards SET front = ?, back = ? WHERE id = ?');
  const cardRows = db.prepare<
    { id: number; kind: string; front: string; back: string },
    [number]
  >('SELECT id, kind, front, back FROM cards WHERE line_id = ?');
  let lines = 0;
  let cards = 0;

  db.transaction(() => {
    for (const line of prepared) {
      if (line.tokensJson !== line.oldTokensJson) {
        updateLine.run(line.tokensJson, line.id);
        lines++;
      }

      for (const row of cardRows.all(line.id)) {
        const front = JSON.parse(row.front) as CardFront;
        const back = JSON.parse(row.back) as CardBack;

        if (row.kind === 'grammar') {
          front.furigana = lineFurigana(line.tokens);
          front.romaji = lineRomaji(line.tokens);
        } else if (row.kind === 'cloze') {
          const span = blankSpanInLine(line.text, front.jp);
          const oldBlank = typeof front.blankIdx === 'number' ? front.blankIdx : 0;
          const newBlank = mapBlankIndex(oldBlank, line.oldTokens, line.tokens);
          if (typeof front.blankIdx === 'number') front.blankIdx = newBlank;
          front.furigana = span
            ? furiganaWithBlankSpan(line.tokens, span.start, span.end)
            : lineFurigana(line.tokens, newBlank);
          front.romaji = span
            ? clozeRomajiForSpan(line.tokens, span.start, span.end)
            : clozeRomaji(line.tokens, newBlank);
          const target = line.tokens[newBlank];
          if (target) {
            if ('furigana' in back) back.furigana = target.furigana;
            if ('romaji' in back) back.romaji = target.romaji;
            if ('reading' in back) back.reading = target.reading;
          }
        } else if (row.kind === 'listening') {
          if ('furigana' in back) back.furigana = lineFurigana(line.tokens);
          if ('reading' in back) back.reading = lineKana(line.tokens);
          if ('romaji' in back) back.romaji = lineRomaji(line.tokens);
        } else {
          continue;
        }

        const frontJson = JSON.stringify(front);
        const backJson = JSON.stringify(back);
        if (frontJson !== row.front || backJson !== row.back) {
          updateCard.run(frontJson, backJson, row.id);
          cards++;
        }
      }
    }
  })();

  return { lines, cards };
}

/** Alias matching the other one-off card repairs in this module. */
export const backfillIterationMarks = repairIterationMarks;

/** Locates the cloze placeholder's character span in the original line. */
function blankSpanInLine(lineText: string, jp: string | undefined): { start: number; end: number } | null {
  if (!jp) return null;
  const at = jp.indexOf(CLOZE_BLANK);
  if (at < 0) return null;
  const prefix = jp.slice(0, at);
  const suffix = jp.slice(at + CLOZE_BLANK.length);
  if (!lineText.startsWith(prefix) || !lineText.endsWith(suffix)) return null;
  const start = prefix.length;
  const end = lineText.length - suffix.length;
  if (end < start) return null;
  return { start, end };
}

/** Maps a cloze token index from the old token list to the merged one. */
function mapBlankIndex(oldIndex: number, oldTokens: AnalyzedToken[], newTokens: AnalyzedToken[]): number {
  if (newTokens.length === 0) return oldIndex;
  if (oldTokens.length > 0 && oldIndex >= 0 && oldIndex < oldTokens.length) {
    let start = 0;
    for (let i = 0; i < oldIndex; i++) start += oldTokens[i].surface.length;
    let pos = 0;
    for (let i = 0; i < newTokens.length; i++) {
      const len = newTokens[i].surface.length;
      if (start >= pos && start < pos + len) return i;
      pos += len;
    }
  }
  return Math.min(Math.max(oldIndex, 0), newTokens.length - 1);
}

function clozeRomaji(tokens: AnalyzedToken[], blankIdx: number): string {
  return tokens
    .map((t, i) => {
      if (i === blankIdx) return '___';
      return t.filler ? t.surface : t.romaji;
    })
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Ruby over the line with the exact blank span cut out, splitting ruby as needed. */
function furiganaWithBlankSpan(tokens: AnalyzedToken[], start: number, end: number): { text: string; ruby: string }[] {
  const base = lineFurigana(tokens);
  return applyBlankSpan(base, start, end);
}

function applyBlankSpan(
  segments: { text: string; ruby: string }[],
  start: number,
  end: number,
): { text: string; ruby: string }[] {
  const pieces: { seg: { text: string; ruby: string }; s: number; e: number }[] = [];

  const visit = (seg: { text: string; ruby: string }, s: number) => {
    const e = s + seg.text.length;
    const splitsBoundary = (s < start && start < e) || (s < end && end < e);
    if (splitsBoundary && seg.ruby) {
      const aligned = alignFurigana(seg.text, seg.ruby);
      if (aligned.length > 1 && aligned.map((a) => a.text).join('') === seg.text) {
        let p = s;
        for (const a of aligned) {
          visit(a, p);
          p += a.text.length;
        }
        return;
      }
    }
    pieces.push({ seg, s, e });
  };
  let offset = 0;
  for (const seg of segments) {
    visit(seg, offset);
    offset += seg.text.length;
  }

  const out: { text: string; ruby: string }[] = [];
  let inserted = false;
  const push = (seg: { text: string; ruby: string }) => {
    if (!seg.text) return;
    const last = out[out.length - 1];
    if (last && !last.ruby && !seg.ruby) last.text += seg.text;
    else out.push({ ...seg });
  };
  for (const piece of pieces) {
    if (piece.e <= start) {
      push(piece.seg);
    } else if (piece.s >= end) {
      if (!inserted) {
        push({ text: CLOZE_BLANK, ruby: '' });
        inserted = true;
      }
      push(piece.seg);
    } else {
      if (piece.s < start) {
        push({ text: piece.seg.text.slice(0, start - piece.s), ruby: piece.seg.ruby });
      }
      if (!inserted) {
        push({ text: CLOZE_BLANK, ruby: '' });
        inserted = true;
      }
      if (piece.e > end) {
        push({ text: piece.seg.text.slice(end - piece.s), ruby: piece.seg.ruby });
      }
    }
  }
  if (!inserted) push({ text: CLOZE_BLANK, ruby: '' });
  return out;
}

/** Romaji for the line with the exact blank span replaced by ___. */
function clozeRomajiForSpan(tokens: AnalyzedToken[], start: number, end: number): string {
  const parts: string[] = [];
  let pos = 0;
  for (const t of tokens) {
    const s = pos;
    const e = pos + t.surface.length;
    pos = e;
    if (e <= start || s >= end) {
      parts.push(t.filler ? t.surface : t.romaji);
    } else if (s >= start && e <= end) {
      parts.push('___');
    } else {
      const localStart = Math.max(start, s) - s;
      const localEnd = Math.min(end, e) - s;
      parts.push(tokenRomajiWithBlank(t, localStart, localEnd));
    }
  }
  return parts.join(' ').replace(/\s{2,}/g, ' ').trim();
}

function tokenRomajiWithBlank(t: AnalyzedToken, start: number, end: number): string {
  const aligned = alignFurigana(t.surface, t.reading);
  let pos = 0;
  let out = '';
  let inserted = false;
  for (const seg of aligned) {
    const s = pos;
    const e = pos + seg.text.length;
    pos = e;
    if (e <= start) {
      out += toRomaji(seg.ruby || seg.text);
    } else if (s >= end) {
      if (!inserted) {
        out += '___';
        inserted = true;
      }
      out += toRomaji(seg.ruby || seg.text);
    } else {
      if (s < start) out += toRomaji(seg.text.slice(0, start - s));
      if (!inserted) {
        out += '___';
        inserted = true;
      }
      if (e > end) out += toRomaji(seg.text.slice(end - s));
    }
  }
  if (!inserted) out += '___';
  return out;
}
