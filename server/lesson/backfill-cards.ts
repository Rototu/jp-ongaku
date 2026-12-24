import { getDb } from '../db';
import type { AnalyzedToken } from '../nlp/tokenize';
import { lineKana, lineRomaji } from '../nlp/tokenize';
import { tokenizeStoredLine } from './line-words';
import { lineFurigana } from './build';
import { alignFurigana } from '../nlp/furigana';
import { toRomaji } from '../nlp/kana';
import type { CardBack, CardFront } from '../../shared/types';

/**
 * Adds missing furigana and romaji to cards created before those fields existed.
 *
 * Grammar fronts used to render the example line as bare kanji, and listening
 * answers had no ruby — unusable for a learner who reads little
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
       WHERE c.kind IN ('grammar', 'listening')`,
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
 * fronts, the song vocabulary table — the ruby belonged to a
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
         WHERE kind = 'grammar'
           AND json_extract(front, '$.furigana') IS NULL`,
      )
      .get()?.n ?? 0
  );
}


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
    tokens: AnalyzedToken[];
    tokensJson: string;
  }[];
  for (const row of rows) {
    const tokens = await tokenizeStoredLine(row.id, row.text);
    prepared.push({
      id: row.id,
      text: row.text,
      oldTokensJson: row.tokens,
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
