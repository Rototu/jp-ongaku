import type { Db } from '../sqlite';
import type { AnalyzedToken } from '../nlp/tokenize';
import { tokenizeLine, lineRomaji, lineKana } from '../nlp/tokenize';
import { shouldEnroll } from '../nlp/priority';
import { isLoanword, toRomaji } from '../nlp/kana';
import { isNegated } from '../nlp/polarity';
import { alignFurigana } from '../nlp/furigana';
import { getDb, nowIso } from '../db';
import { freshState } from '../../shared/sm2';
import type { ParsedLine } from '../lyrics/lrc';
import { dict } from '../dict';
import { groupVerses } from '../lyrics/lrc';
import { annotate } from './titles';
import { applyLineWords, checkedLines, correctedMeanings, moveCheckedLines, wordKey } from './line-words';
import { refreshRecallCard } from '../srs/recall';
import type { CardBack, CardFront, DictEntryLite, FuriganaSegment, LyricSource } from '../../shared/types';
import { isProviderId } from '../lyrics/providers';

/**
 * Turns raw lyric lines into a stored lesson: tokenised lines, deduplicated
 * vocabulary, grammar items, and SRS cards.
 *
 * Everything is keyed so re-importing the same song is idempotent — you never
 * end up with two cards for 星 because two songs used it.
 */

export interface BuildInput {
  title: string;
  artist: string;
  album?: string | null;
  source: LyricSource;
  /** The provider's own id; absent for pasted lyrics. */
  sourceId?: number | null;
  durationMs?: number | null;
  youtubeId?: string | null;
  /** Free-text background the user pasted, handed to the model at analysis. */
  context?: string | null;
  lines: ParsedLine[];
  /** Original text, used for blank-line verse detection. */
  raw: string;
}

export interface BuildResult {
  songId: number;
  lineCount: number;
  verseCount: number;
  wordsEnrolled: number;
  wordsSongOnly: number;
  grammarPoints: number;
  cardsCreated: number;
  /** Cards this pass found the song no longer has any use for. */
  cardsPruned: number;
}

/**
 * Ruby for a whole line, built by concatenating its tokens' aligned furigana.
 */
export function lineFurigana(tokens: AnalyzedToken[]): FuriganaSegment[] {
  const out: FuriganaSegment[] = [];
  for (const seg of tokens.flatMap((token) => token.furigana)) {
    const last = out[out.length - 1];
    // Merge runs with no ruby so the markup stays compact.
    if (last && !last.ruby && !seg.ruby) last.text += seg.text;
    else out.push({ ...seg });
  }
  return out;
}

/**
 * The line under a card's answer explaining the form the lyrics used.
 *
 * Two things belong here, and both are about the gap between the dictionary and
 * the song: the surface the word wore on the line, and — when the surface is
 * negative — the fact that its meaning is flipped. Without the second, a learner
 * reading 見えない below "to be seen" has been told the opposite of the lyric.
 */
function noteForSurface(token: AnalyzedToken, headword?: string): string | undefined {
  const parts: string[] = [];
  const seen = token.seenAs ?? token.surface;
  if (headword && seen !== headword) {
    parts.push(`Seen in the song as ${seen}${token.seenAs ? '' : ` (${token.romaji})`}`);
  }
  if (isNegated(token)) {
    const lemma = token.entry?.headword ?? token.baseForm;
    parts.push(`Negative form of ${lemma} — the 〜ない tail flips the meaning`);
  }
  return parts.length > 0 ? parts.join('. ') : undefined;
}

export async function buildLesson(input: BuildInput): Promise<BuildResult> {
  const db = getDb();
  const now = nowIso();

  const verses = groupVerses(input.lines, input.raw);

  // Tokenise before opening the write transaction: it is async and the
  // tokenizer is shared, so holding a transaction across it would block.
  const tokenized: AnalyzedToken[][] = [];
  for (const line of input.lines) {
    tokenized.push(await tokenizeLine(line.text));
  }

  const titleAnn = await annotate(input.title);
  const artistAnn = await annotate(input.artist);

  const existing = db
    .query<{ id: number; youtube_id: string | null }, [string, string]>(
      'SELECT id, youtube_id FROM songs WHERE title = ? AND artist = ?',
    )
    .get(input.title, input.artist);
  // The song keeps its video and its timings when the import has none, so its
  // listening cards stay too.
  const timings = new Map(
    db
      .query<{ idx: number; time_ms: number | null }, [number]>('SELECT idx, time_ms FROM lines WHERE song_id = ?')
      .all(existing?.id ?? 0)
      .map((line) => [line.idx, line.time_ms]),
  );
  input = {
    ...input,
    youtubeId: input.youtubeId ?? existing?.youtube_id,
    lines: input.lines.map((line, i) => ({ ...line, timeMs: line.timeMs ?? timings.get(i) ?? null })),
  };

  const checked = existing ? checkedLines(db, existing.id, input.lines.map((l) => l.text)) : [];
  input.lines.forEach((line, i) => {
    const row = checked[i];
    if (row) tokenized[i] = applyLineWords(tokenized[i], line.text, JSON.parse(row.words));
  });

  let songId: number;
  let movedTo = new Set<number>();
  let stats: Omit<BuildResult, 'songId' | 'lineCount' | 'verseCount'> = {
    wordsEnrolled: 0,
    wordsSongOnly: 0,
    grammarPoints: 0,
    cardsCreated: 0,
    cardsPruned: 0,
  };

  db.transaction(() => {
    if (existing) {
      songId = existing.id;
      // Same title and artist, so readings already there stay: they may be typed by hand.
      db.prepare(
        `UPDATE songs SET album = ?, source = ?, source_id = COALESCE(?, source_id),
         duration_ms = COALESCE(?, duration_ms), youtube_id = COALESCE(?, youtube_id), synced = ?,
         title_furigana = COALESCE(title_furigana, ?), title_romaji = COALESCE(NULLIF(title_romaji, ''), ?),
         artist_furigana = COALESCE(artist_furigana, ?), artist_romaji = COALESCE(NULLIF(artist_romaji, ''), ?),
         context = COALESCE(?, context)
         WHERE id = ?`,
      ).run(
        input.album ?? null,
        input.source,
        input.sourceId ?? null,
        input.durationMs ?? null,
        input.youtubeId ?? null,
        input.lines.some((l) => l.timeMs !== null) ? 1 : 0,
        titleAnn ? JSON.stringify(titleAnn.furigana) : null,
        titleAnn ? titleAnn.romaji : '',
        artistAnn ? JSON.stringify(artistAnn.furigana) : null,
        artistAnn ? artistAnn.romaji : '',
        input.context?.trim() || null,
        songId,
      );
      // What was corrected on a line that is going no longer counts for its words.
      db.prepare(
        'DELETE FROM line_words WHERE line_id IN (SELECT id FROM lines WHERE song_id = ? AND idx >= ?)',
      ).run(songId, input.lines.length);
    } else {
      const res = db
        .prepare(
          `INSERT INTO songs (title, artist, album, source, source_id, youtube_id, duration_ms, synced, analyzed, created_at,
                              title_furigana, title_romaji, artist_furigana, artist_romaji, context)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.title,
          input.artist,
          input.album ?? null,
          input.source,
          input.sourceId ?? null,
          input.youtubeId ?? null,
          input.durationMs ?? null,
          input.lines.some((l) => l.timeMs !== null) ? 1 : 0,
          now,
          titleAnn ? JSON.stringify(titleAnn.furigana) : null,
          titleAnn ? titleAnn.romaji : '',
          artistAnn ? JSON.stringify(artistAnn.furigana) : null,
          artistAnn ? artistAnn.romaji : '',
          input.context?.trim() || null,
        );
      songId = Number(res.lastInsertRowid);
    }

    // Lines are updated in place rather than deleted and re-inserted.
    // Deleting them would cascade to cards and from there to reviews,
    // throwing away the user's history the moment they re-import a song to
    // pick up better or newly synced lyrics.
    const insLine = db.prepare(
      `INSERT INTO lines (song_id, idx, text, time_ms, verse_idx, tokens)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (song_id, idx) DO UPDATE SET
         text      = excluded.text,
         time_ms   = COALESCE(excluded.time_ms, time_ms),
         verse_idx = excluded.verse_idx,
         tokens    = excluded.tokens
       RETURNING id`,
    );

    const lineIds: number[] = [];
    input.lines.forEach((line, i) => {
      const row = insLine.get(
        songId,
        i,
        line.text,
        line.timeMs,
        verses[i] ?? 0,
        JSON.stringify(tokenized[i]),
      ) as { id: number };
      lineIds.push(row.id);
    });
    if (existing) moveCheckedLines(db, lineIds, checked);

    for (const verse of new Set(verses)) {
      db.prepare(
        `INSERT INTO verse_progress (song_id, verse_idx, state, lines_done, updated_at)
         VALUES (?, ?, 'new', 0, ?)
         ON CONFLICT (song_id, verse_idx) DO NOTHING`,
      ).run(songId, verse, now);
    }

    const built = materialize(db, songId, lineIds, tokenized, input, now);
    // Only an existing song can have leftovers, and only its own rows are
    // considered — a first import has nothing to prune.
    const pruned = existing
      ? pruneStale(db, songId, built)
      : { cardsPruned: 0, linksPruned: 0, movedTo };
    movedTo = pruned.movedTo;
    // Lines past the end of the new lyrics go last, once no card needs them.
    const { length } = input.lines;
    for (const id of freeLines(db, songId, length)) movedTo.add(id);
    db.prepare('DELETE FROM lines WHERE song_id = ? AND idx >= ?').run(songId, length);

    stats = {
      wordsEnrolled: built.wordsEnrolled,
      wordsSongOnly: built.wordsSongOnly,
      grammarPoints: built.grammarPoints,
      cardsCreated: built.cardsCreated,
      cardsPruned: pruned.cardsPruned,
    };
  })();

  // A card that went to another song is written for that song: its line, its meaning.
  for (const id of movedTo) {
    const other = await rebuildLesson(id);
    stats.cardsCreated += other?.cardsCreated ?? 0;
    stats.cardsPruned += other?.cardsPruned ?? 0;
  }

  return {
    songId: songId!,
    lineCount: input.lines.length,
    verseCount: new Set(verses).size,
    ...stats,
  };
}

/**
 * Rebuilds a song's lesson from the lyrics already stored for it.
 *
 * The same path as an import, minus the network: lines come from the database, so
 * a fix to tokenising, the dictionary or a card's wording reaches songs the user
 * imported before the fix existed. Card ids and SRS state survive, since every
 * write is the same upsert an import uses.
 */
export async function rebuildLesson(songId: number): Promise<BuildResult | null> {
  const db = getDb();
  const song = db
    .query<
      {
        id: number;
        title: string;
        artist: string;
        album: string | null;
        source: string;
        source_id: number | null;
        duration_ms: number | null;
        youtube_id: string | null;
        context: string | null;
      },
      [number]
    >(
      `SELECT id, title, artist, album, source, source_id, duration_ms, youtube_id, context
       FROM songs WHERE id = ?`,
    )
    .get(songId);
  if (!song) return null;

  const lines = db
    .query<{ text: string; time_ms: number | null; verse_idx: number }, [number]>(
      'SELECT text, time_ms, verse_idx FROM lines WHERE song_id = ? ORDER BY idx ASC',
    )
    .all(songId);
  if (lines.length === 0) return null;

  // Verses are regrouped from the stored verse indices rather than from blank
  // lines: the raw lyrics are not kept, and the recorded grouping is the one the
  // user has been studying against.
  const raw = rawFromVerses(lines);

  return buildLesson({
    title: song.title,
    artist: song.artist,
    album: song.album,
    source: isProviderId(song.source) ? song.source : 'paste',
    sourceId: song.source_id,
    durationMs: song.duration_ms,
    youtubeId: song.youtube_id,
    context: song.context,
    lines: lines.map((l) => ({ text: l.text, timeMs: l.time_ms })),
    raw,
  });
}

/** Reconstructs the blank-line layout that produced a set of verse indices. */
function rawFromVerses(lines: { text: string; verse_idx: number }[]): string {
  const out: string[] = [];
  let current = lines[0]?.verse_idx ?? 0;
  for (const line of lines) {
    if (line.verse_idx !== current) {
      out.push('');
      current = line.verse_idx;
    }
    out.push(line.text);
  }
  return out.join('\n');
}

function materialize(
  db: Db,
  songId: number,
  lineIds: number[],
  tokenized: AnalyzedToken[][],
  input: BuildInput,
  now: string,
) {
  let wordsEnrolled = 0;
  let wordsSongOnly = 0;
  let grammarPoints = 0;
  let cardsCreated = 0;
  // Every dedupe key and word link this pass produced. A rebuild uses them to
  // spot what the song no longer has any use for — a vocab card for 菊
  // "chrysanthemum", built when きいて resolved to the wrong entry, otherwise
  // keeps coming up forever.
  const keys = new Set<string>();
  const wordLinks = new Set<string>();

  const upsertWord = db.prepare(
    `INSERT INTO words (lemma, reading, romaji, furigana, glosses, pos, jlpt, common, priority, loanword, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (lemma, reading) DO UPDATE SET
       priority = MAX(priority, excluded.priority),
       furigana = excluded.furigana,
       glosses  = excluded.glosses
     RETURNING id`,
  );
  const respell = db.prepare('UPDATE words SET lemma = ? WHERE id = ?');
  const readAs = db.query<StoredWord, [string]>('SELECT id, lemma, reading, glosses FROM words WHERE reading = ?');
  const refreshed = new Set<number>();
  const meanings = correctedMeanings(db);
  // 事 is the こと of another song. One word has one row and one card, under its
  // kana as soon as any lyric has it that way.
  const wordRow = db.query<{ id: number }, [string, string]>(
    'SELECT id FROM words WHERE lemma = ? AND reading = ?',
  );
  const inKanaIfKnown = (entry: DictEntryLite): DictEntryLite =>
    entry.headword !== entry.reading && dict().usuallyKana(entry) && wordRow.get(entry.reading, entry.reading)
      ? { ...entry, headword: entry.reading, kanjiForm: entry.headword }
      : entry;
  // The surface goes in on conflict too: a re-import of an existing lesson is the
  // path by which older links pick the column up.
  const linkWord = db.prepare(
    `INSERT INTO word_songs (word_id, song_id, line_id, seen_as) VALUES (?, ?, ?, ?)
     ON CONFLICT (word_id, line_id) DO UPDATE SET seen_as = excluded.seen_as`,
  );
  const upsertGrammar = db.prepare(
    `INSERT INTO grammar_items (key, pattern, explanation, jlpt, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET explanation = excluded.explanation
     RETURNING id`,
  );

  const insCard = db.prepare(
    // The links are refreshed on conflict as well as the faces. A rebuild can
    // resolve a word differently — きいて used to land on 菊 and now lands on
    // 聞く — and a card left pointing at the old word row would be deleted with
    // it while its key was still in use.
    `INSERT INTO cards (kind, song_id, line_id, word_id, grammar_id, dedupe_key, front, back, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (dedupe_key) DO UPDATE SET
       front      = excluded.front,
       back       = excluded.back,
       line_id    = excluded.line_id,
       word_id    = excluded.word_id,
       grammar_id = excluded.grammar_id
     RETURNING id`,
  );
  const insSrs = db.prepare(
    `INSERT INTO srs (card_id, ease, interval_days, reps, lapses, due_at, leech, suspended)
     VALUES (?, 2.5, 0, 0, 0, ?, 0, 0)
     ON CONFLICT (card_id) DO NOTHING`,
  );

  const hasCard = db.query<{ id: number }, [string]>('SELECT id FROM cards WHERE dedupe_key = ?');
  const addCard = (
    kind: string,
    dedupeKey: string,
    front: CardFront,
    back: CardBack,
    refs: { lineId?: number; wordId?: number; grammarId?: number },
  ) => {
    const row = insCard.get(
      kind,
      songId,
      refs.lineId ?? null,
      refs.wordId ?? null,
      refs.grammarId ?? null,
      dedupeKey,
      JSON.stringify(front),
      JSON.stringify(back),
      now,
    ) as { id: number } | null;
    keys.add(dedupeKey);
    if (!row) return;
    const fresh = freshState();
    const before = db
      .query<{ n: number }, [number]>('SELECT COUNT(*) AS n FROM srs WHERE card_id = ?')
      .get(row.id);
    insSrs.run(row.id, fresh.dueAt);
    if ((before?.n ?? 0) === 0) cardsCreated++;
  };

  tokenized.forEach((tokens, lineIdx) => {
    const lineId = lineIds[lineIdx];
    const lineText = input.lines[lineIdx].text;
    const romaji = lineRomaji(tokens);

    // --- vocabulary ---------------------------------------------------------
    const studyable = tokens.filter((t) => !t.filler && t.entry && t.priority > 0);

    for (const token of studyable) {
      const entry = inKanaIfKnown(token.entry!);
      // A corrected meaning comes first: cards and answer choices show the first three.
      const corrected = meanings.get(wordKey(entry));
      const listed = entry.senses.flatMap((s) => s.glosses);
      const glosses = corrected ? [...new Set([...corrected, ...listed])].slice(0, 6) : listed.slice(0, 6);
      if (glosses.length === 0) continue;

      // Ruby and romaji must describe the *dictionary form* stored alongside
      // them. The token's own furigana belongs to the inflected surface
      // (探している), so reusing it for the lemma (探す) puts the wrong reading
      // above the word everywhere the lemma is shown.
      const lemmaFurigana = alignFurigana(entry.headword, entry.reading);
      const lemmaRomaji = toRomaji(entry.reading);

      // The same word, stored earlier under a kanji spelling the lyric does not use.
      // Renaming it keeps its card and its history.
      const sameReading = entry.kanjiForm ? readAs.all(entry.reading) : [];
      const inKanji = sameReading.filter(
        (w) => w.lemma !== entry.headword && dict().find(w.lemma, w.reading)?.id === entry.id,
      );
      let kept = sameReading.find((w) => w.lemma === entry.headword);
      for (const word of inKanji) {
        const inKana = kept;
        kept = inKana ? uniteWords(db, inKana, word, listed) : word;
        respell.run(entry.headword, kept.id);
        // Earlier lines of this song may have been linked to the row that went.
        const gone = kept === word ? inKana : word;
        for (const link of gone ? [...wordLinks] : []) {
          const [id, line] = link.split(':');
          if (Number(id) === gone!.id) wordLinks.add(`${kept.id}:${line}`);
        }
      }

      const row = upsertWord.get(
        entry.headword,
        entry.reading,
        lemmaRomaji,
        JSON.stringify(lemmaFurigana),
        JSON.stringify(glosses),
        token.pos,
        entry.jlpt,
        entry.common ? 1 : 0,
        token.priority,
        isLoanword(token.surface) ? 1 : 0,
        now,
      ) as { id: number };
      refreshed.add(row.id);

      linkWord.run(row.id, songId, lineId, token.seenAs ?? token.surface);
      wordLinks.add(`${row.id}:${lineId}`);

      // A word below the bar has a card only if the user added it. It is kept up to date too.
      const vocabKey = `vocab:${row.id}`;
      if (shouldEnroll(token.priority) || hasCard.get(vocabKey)) {
        addCard(
          'vocab',
          vocabKey,
          {
            prompt: 'What does this word mean?',
            jp: entry.headword,
            furigana: lemmaFurigana,
            romaji: lemmaRomaji,
          },
          {
            answer: (corrected ?? glosses).slice(0, 3).join('; '),
            reading: entry.reading,
            romaji: lemmaRomaji,
            glosses,
            // How it appeared in the song, with its own reading, since the
            // inflected form is what the user will meet again.
            note: noteForSurface(token, entry.headword),
          },
          { wordId: row.id, lineId },
        );
        wordsEnrolled++;
      } else {
        wordsSongOnly++;
      }
    }

    // --- grammar ------------------------------------------------------------
    for (const note of tokens.flatMap((t) => t.grammar)) {
      const g = upsertGrammar.get(
        note.key,
        note.pattern,
        note.explanation,
        note.jlpt,
        now,
      ) as { id: number };
      addCard(
        'grammar',
        // Scoped to the song: the front of a grammar card is one of *this*
        // song's lines. A key shared across songs meant the second import
        // overwrote the example with a line the card does not belong to, so
        // studying song A served a lyric from song B.
        `grammar:${songId}:${note.key}`,
        {
          prompt: `What does ${note.pattern} do?`,
          jp: lineText,
          // The example line is Japanese the user has to read, so it needs ruby
          // like everything else — a bare-kanji example teaches nothing.
          furigana: lineFurigana(tokens),
          romaji,
        },
        {
          answer: note.pattern,
          note: note.explanation,
        },
        { grammarId: g.id, lineId },
      );
      grammarPoints++;
    }

    // --- listening ----------------------------------------------------------
    // Only meaningful with both a timing and a video to play.
    const timeMs = input.lines[lineIdx].timeMs;
    const nextTime = input.lines[lineIdx + 1]?.timeMs ?? null;
    if (input.youtubeId && timeMs !== null) {
      const endMs = nextTime === null ? timeMs + 6000 : nextTime;
      addCard(
        'listening',
        `listening:${lineId}`,
        {
          // The question itself — four meanings to choose between — is assembled
          // in the review queue, since the translations it needs arrive with the
          // analysis pass rather than with the lesson.
          prompt: 'What is this line saying?',
          audio: { youtubeId: input.youtubeId, startMs: timeMs, endMs },
        },
        {
          answer: lineText,
          furigana: lineFurigana(tokens),
          reading: lineKana(tokens),
          romaji,
        },
        { lineId },
      );
    }
  });

  for (const wordId of refreshed) refreshRecallCard(wordId);
  return { wordsEnrolled, wordsSongOnly, grammarPoints, cardsCreated, keys, wordLinks };
}

/**
 * Takes cards out of the deck. One that was answered keeps its row, because its
 * reviews still count for the streak and the XP. It is cut loose from the song, so
 * that nothing takes it for a card in use and the same card can be made again.
 */
export function removeCards(db: Db, ids: number[]): void {
  const answered = db.query<{ n: number }, [number]>(
    'SELECT COUNT(*) AS n FROM reviews WHERE card_id = ?',
  );
  for (const id of ids) {
    if (answered.get(id)!.n === 0) {
      db.prepare('DELETE FROM cards WHERE id = ?').run(id);
      continue;
    }
    db.prepare('DELETE FROM srs WHERE card_id = ?').run(id);
    db.prepare(
      `UPDATE cards SET song_id = NULL, line_id = NULL, word_id = NULL, grammar_id = NULL,
         dedupe_key = 'retired:' || id WHERE id = ?`,
    ).run(id);
  }
}

/**
 * Clears the cards off a song's lines from `fromIdx` on, before those lines are
 * deleted: a deleted line takes its cards with it, answered or not. A word that is
 * still sung elsewhere takes its cards there, to its own song first. The rest is
 * removed. From 0 on it is the whole song, with every card that belongs to it.
 * Returns the other songs that received a card.
 */
function freeLines(db: Db, songId: number, fromIdx: number): Set<number> {
  const cards = db
    .query<{ id: number; kind: string; word_id: number | null; song_id: number | null }, [number, number, number, number]>(
      `SELECT c.id, c.kind, c.word_id, c.song_id FROM cards c LEFT JOIN lines l ON l.id = c.line_id
       WHERE (l.song_id = ? AND l.idx >= ?) OR (? = 0 AND c.song_id = ?)`,
    )
    .all(songId, fromIdx, fromIdx, songId);
  const nextLink = db.query<{ song_id: number; line_id: number }, [number, number, number, number | null]>(
    `SELECT ws.song_id, ws.line_id FROM word_songs ws JOIN lines l ON l.id = ws.line_id
     WHERE ws.word_id = ? AND NOT (l.song_id = ? AND l.idx >= ?)
     ORDER BY ws.song_id IS ? DESC, ws.line_id LIMIT 1`,
  );
  const move = db.prepare('UPDATE cards SET song_id = ?, line_id = ? WHERE id = ?');
  const movedTo = new Set<number>();
  for (const card of cards) {
    // An old fill-in-the-blank card is about its line, not only about its word.
    const next =
      card.word_id === null || card.kind === 'cloze'
        ? null
        : nextLink.get(card.word_id, songId, fromIdx, card.song_id);
    if (!next) {
      removeCards(db, [card.id]);
      continue;
    }
    move.run(next.song_id, next.line_id, card.id);
    if (next.song_id !== songId) movedTo.add(next.song_id);
  }
  return movedTo;
}

/**
 * Deletes a song with its lesson. Words that only this song has go with it. The
 * reviews stay, because they count for the streak and the XP.
 */
export async function deleteSong(songId: number): Promise<boolean> {
  const db = getDb();
  const movedTo = new Set<number>();
  let deleted = false;
  db.transaction(() => {
    const pruned = pruneStale(db, songId, { keys: new Set(), wordLinks: new Set() });
    for (const id of [...pruned.movedTo, ...freeLines(db, songId, 0)]) movedTo.add(id);
    deleted = db.prepare('DELETE FROM songs WHERE id = ?').run(songId).changes > 0;
  })();
  // A card that went to another song is written for that song: its line, its meaning.
  for (const id of movedTo) await rebuildLesson(id);
  return deleted;
}

interface StoredWord {
  id: number;
  lemma: string;
  reading: string;
  glosses: string;
}

/**
 * Makes one row of two that turn out to be the same word, and returns it: the one
 * answered more often, since only one card can stay. What the kana row holds may
 * also be a rarer word that only looks the same, from before such words went
 * without a card. That one is removed.
 */
function uniteWords(db: Db, inKana: StoredWord, inKanji: StoredWord, glosses: string[]): StoredWord {
  const stored = JSON.parse(inKana.glosses) as string[];
  if (!stored.some((gloss) => glosses.includes(gloss))) {
    removeWord(db, inKana.id);
    return inKanji;
  }
  const answers = db.query<{ n: number }, [number]>(
    'SELECT COUNT(*) AS n FROM reviews r JOIN cards c ON c.id = r.card_id WHERE c.word_id = ?',
  );
  const [kept, gone] =
    answers.get(inKanji.id)!.n > answers.get(inKana.id)!.n ? [inKanji, inKana] : [inKana, inKanji];
  db.prepare('UPDATE OR IGNORE word_songs SET word_id = ? WHERE word_id = ?').run(kept.id, gone.id);
  removeWord(db, gone.id);
  return kept;
}

/** Removes a word with its links and cards. Returns how many cards went. */
function removeWord(db: Db, wordId: number): number {
  const cards = db.query<{ id: number }, [number]>('SELECT id FROM cards WHERE word_id = ?').all(wordId);
  removeCards(db, cards.map((c) => c.id));
  db.prepare('DELETE FROM words WHERE id = ?').run(wordId);
  return cards.length;
}

/**
 * Removes what a fresh pass over the same lyrics no longer produces.
 *
 * A lesson is upserted, never replaced, so the user's review history survives a
 * re-import. The cost is that anything the old pass got wrong stays: when a
 * better dictionary lookup moved きいて off 菊 "chrysanthemum", the 菊 card and
 * its link to the song remained, and the queue kept asking about a flower that is
 * not in the song. Only rows this song owns are touched, and a word is dropped
 * solely when no song links it any more.
 */
function pruneStale(
  db: Db,
  songId: number,
  produced: { keys: Set<string>; wordLinks: Set<string> },
): { cardsPruned: number; linksPruned: number; movedTo: Set<number> } {
  // Vocabulary cards are exempt: a word below the enrolment bar gets no card
  // here, and the user can add one by hand from the song page. Judging those by
  // "did this pass produce the key" would delete every card they chose to study.
  // Their cleanup runs through the word links below instead. Old cloze cards are
  // kept too: they are no longer studied, but they hold review history.
  const cards = db
    .query<{ id: number; dedupe_key: string }, [number]>(
      `SELECT id, dedupe_key FROM cards
       WHERE song_id = ? AND kind IN ('grammar', 'listening')`,
    )
    .all(songId);
  const stale = cards.filter((c) => !produced.keys.has(c.dedupe_key));

  removeCards(db, stale.map((c) => c.id));
  let cardsPruned = stale.length;

  const links = db
    .query<{ word_id: number; line_id: number }, [number]>(
      'SELECT word_id, line_id FROM word_songs WHERE song_id = ?',
    )
    .all(songId);
  const staleLinks = links.filter((l) => !produced.wordLinks.has(`${l.word_id}:${l.line_id}`));

  const delLink = db.prepare('DELETE FROM word_songs WHERE word_id = ? AND line_id = ?');
  for (const link of staleLinks) delLink.run(link.word_id, link.line_id);
  // Words this song was the last to mention, and the cards that hung off them.
  // Scoped to the links just removed: a word orphaned by something else is not
  // this pass's business, and deleting one costs its review history.
  // A word that lives on in another song moves there with its cards, which would
  // otherwise keep coming up under this one.
  const nextLink = db.query<{ song_id: number; line_id: number }, [number, number]>(
    'SELECT song_id, line_id FROM word_songs WHERE word_id = ? ORDER BY song_id = ? DESC, line_id LIMIT 1',
  );
  const moveCards = db.prepare('UPDATE cards SET song_id = ?, line_id = ? WHERE word_id = ? AND song_id = ?');
  const movedTo = new Set<number>();
  for (const wordId of new Set(staleLinks.map((l) => l.word_id))) {
    const next = nextLink.get(wordId, songId);
    if (!next) cardsPruned += removeWord(db, wordId);
    else if (next.song_id !== songId && moveCards.run(next.song_id, next.line_id, wordId, songId).changes > 0) {
      movedTo.add(next.song_id);
    }
  }

  return { cardsPruned, linksPruned: staleLinks.length, movedTo };
}
