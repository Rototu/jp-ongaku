import { Hono } from "hono";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import {
  getDb,
  getSetting,
  nowIso,
  setSetting,
  closeDb,
  userDbPath,
  SCHEMA_VERSION,
} from "../db";
import { snapshotDatabase, swapDatabase, validateDatabase } from "../backup";
import { DATA_DIR, USER_DB, remoteDbConfig } from "../paths";
import { dict } from "../dict";
import * as providers from "../lyrics/providers";
import { hasJapanese, NotFound, type FetchedLyrics, type LyricHit } from "../lyrics/rank";
import * as youtube from "../lyrics/youtube";
import { parseLrc, parsePlain } from "../lyrics/lrc";
import { buildLesson, lineFurigana } from "../lesson/build";
import { seedKatakanaDeck, katakanaDeckSize } from "../lesson/kana-deck";
import { kanaChoices } from "../lesson/kana-choices";
import { annotate, annotateWithReading } from "../lesson/titles";
import * as srs from "../srs/store";
import {
  askAboutWord,
  cachedExamples,
  cachedKanjiMnemonics,
  generateExamples,
  generateKanjiMnemonics,
  generateMnemonic,
  questionHistory,
  songReadings,
  type KanjiFacts,
  type WordRef,
} from "../llm/analyze";
import * as jobs from "../llm/jobs";
import { LlmUnavailable, status as llmStatus } from "../llm/provider";
import { annotateText, KNOWN_SCOPE } from "../nlp/annotate";
import { lineRomaji, tokenizeLine } from "../nlp/tokenize";
import { ENROLL_THRESHOLD } from "../nlp/priority";
import { exportSongToAnki } from "../anki/export";
import type { AnalyzedToken } from "../nlp/tokenize";
import type {
  AiChunk,
  Card,
  CardKind,
  ClozeChoice,
  FuriganaSegment,
  GrammarNote,
  JackpotLine,
  JackpotLinePart,
  JackpotWord,
  LineAnalysis,
  LyricSource,
  Song,
  SongDetail,
  SongLine,
  VerseProgress,
} from "../../shared/types";
import type { XpFacts } from "../../shared/xp";

export const api = new Hono();

/**
 * Extracts a YouTube video id from a raw id, a watch URL, or a youtu.be link.
 *
 * One implementation, in the YouTube client, so the field that accepts a pasted
 * link and the field that accepts one later cannot disagree about what a link is.
 */
export const parseYoutubeId = youtube.videoIdFrom;

/** m:ss for a millisecond length, for notices about a song's runtime. */
function clockSec(ms: number): string {
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

api.get("/health", (c) => {
  const d = dict().stats();
  return c.json({
    ok: true,
    dictionary: { available: dict().available, ...d },
    llm: llmStatus(),
    katakanaDeck: katakanaDeckSize(),
    enrollThreshold: ENROLL_THRESHOLD,
  });
});

// --- lyrics search & import -------------------------------------------------

/**
 * Adds ruby and romaji to search results.
 *
 * A list of bare-kanji titles is unreadable for someone who does not read kanji,
 * which is the whole audience — so this happens before they have to choose.
 */
async function annotateHits(hits: LyricHit[]) {
  return Promise.all(
    hits.map(async (hit) => {
      const [title, artistName] = await Promise.all([
        annotate(hit.trackName),
        annotate(hit.artistName),
      ]);
      return {
        ...hit,
        providerLabel: providers.providerLabel(hit.provider),
        titleFurigana: title?.furigana ?? null,
        titleRomaji: title?.romaji ?? null,
        artistFurigana: artistName?.furigana ?? null,
        artistRomaji: artistName?.romaji ?? null,
      };
    }),
  );
}

api.get("/search", async (c) => {
  const q = c.req.query("q")?.trim();
  const artist = c.req.query("artist")?.trim();
  const duration = Number(c.req.query("duration"));
  if (!q) return c.json({ error: "q is required" }, 400);
  try {
    const hits = await providers.search(
      q,
      artist || undefined,
      Number.isFinite(duration) && duration > 0 ? duration : null,
    );
    return c.json({ hits: await annotateHits(hits) });
  } catch (err) {
    return c.json(
      {
        hits: [],
        error: `Lyrics search unavailable: ${err instanceof Error ? err.message : "unknown error"}`,
      },
      502,
    );
  }
});

/**
 * A YouTube link, turned into a song to import.
 *
 * The user pastes what they are listening to. The video's own title and channel
 * name give the song and the performer, the Data API gives its length when a
 * key is configured, and the
 * lyric candidates come back ranked against that length — so the full song sorts
 * above the TV-size edit without the user having to know which is which.
 */
api.get("/youtube/resolve", async (c) => {
  const url = c.req.query("url")?.trim();
  if (!url) return c.json({ error: "url is required" }, 400);

  let video: youtube.YoutubeMeta;
  try {
    video = await youtube.resolve(url, { apiKey: youtubeApiKey() });
  } catch (err) {
    const status = err instanceof youtube.NotAVideo ? 400 : 502;
    return c.json(
      {
        error: err instanceof Error ? err.message : "Could not read that video",
      },
      status,
    );
  }

  // Widen the query only as far as needed: stop at the first candidate that
  // returns Japanese lyrics, since anything else is unusable for studying. One
  // candidate failing should not hide what the others find.
  let hits: LyricHit[] = [];
  let failure: unknown = null;
  let anySucceeded = false;
  for (const candidate of youtube.searchCandidates(video)) {
    let found: LyricHit[];
    try {
      found = await providers.search(
        candidate.q,
        candidate.artist,
        video.durationSec,
      );
    } catch (err) {
      failure = err;
      continue;
    }
    anySucceeded = true;
    if (found.some((h) => h.japanese)) {
      hits = found;
      break;
    }
    if (hits.length === 0) hits = found;
  }
  if (!anySucceeded && failure) {
    // The video resolved; only the lyric search failed. Hand back what we have
    // so the user can search by hand instead of starting over.
    return c.json({
      video,
      hits: [],
      error: `Lyrics search unavailable: ${failure instanceof Error ? failure.message : "unknown error"}`,
    });
  }
  return c.json({ video, hits: await annotateHits(hits) });
});

api.post("/songs/import", async (c) => {
  const body = await c.req.json<{
    /** A search hit to import, as the provider and its own id. */
    provider?: string;
    id?: number;
    title?: string;
    artist?: string;
    album?: string;
    lyrics?: string;
    youtubeId?: string;
    context?: string;
  }>();

  const youtubeId = parseYoutubeId(body.youtubeId);
  const context = body.context?.trim() || null;

  if (body.provider !== undefined || body.id !== undefined) {
    const { provider, id } = body;
    if (!providers.isProviderId(provider) || !Number.isInteger(id)) {
      return c.json({ error: "provider and id must name a search hit" }, 400);
    }
    const label = providers.providerLabel(provider);
    let fetched: FetchedLyrics;
    try {
      fetched = await providers.fetchLyrics(provider, id as number);
    } catch (err) {
      const msg =
        err instanceof NotFound ? `not found on ${label}` : String(err);
      return c.json({ error: `Could not fetch lyrics: ${msg}` }, 502);
    }
    if (!hasJapanese(fetched.raw)) {
      return c.json(
        {
          error:
            "Those lyrics contain no Japanese script — probably a romaji or translated transcription. Pick another result or paste the Japanese lyrics.",
        },
        422,
      );
    }
    const result = await buildLesson({
      title: fetched.title,
      artist: fetched.artist,
      album: fetched.album,
      source: fetched.provider,
      sourceId: fetched.id,
      durationMs: fetched.durationMs,
      youtubeId,
      context,
      lines: fetched.lines,
      raw: fetched.raw,
    });
    // Explain the song right away rather than waiting for the user to ask.
    const job = jobs.maybeAutoAnalyze(result.songId);
    // Provider lengths are crowdsourced and sometimes belong to a different cut of
    // the song. Say so rather than silently shipping a scrub bar that ends early.
    const notice =
      fetched.statedDurationMs !== null && fetched.durationMs !== null
        ? `${label} listed this entry as ${clockSec(fetched.statedDurationMs)}, but its timings run to ${clockSec(fetched.durationMs)} — the full lyrics were imported and the length corrected.`
        : null;
    return c.json({ ...result, analysis: job, notice });
  }

  const { title, artist, lyrics } = body;
  if (!title?.trim() || !artist?.trim() || !lyrics?.trim()) {
    return c.json(
      { error: "title, artist and lyrics are all required when pasting" },
      400,
    );
  }
  if (!hasJapanese(lyrics)) {
    return c.json({ error: "Those lyrics contain no Japanese script." }, 422);
  }

  // Pasted text may itself be an LRC file with timestamps.
  const looksLrc = /\[\d{1,3}:\d{1,2}/.test(lyrics);
  const lines = looksLrc ? parseLrc(lyrics).lines : parsePlain(lyrics);
  if (lines.length === 0) return c.json({ error: "No lyric lines found" }, 400);

  const result = await buildLesson({
    title: title.trim(),
    artist: artist.trim(),
    album: body.album?.trim() || null,
    source: "paste",
    youtubeId,
    context,
    lines,
    raw: lyrics,
  });
  const job = jobs.maybeAutoAnalyze(result.songId);
  return c.json({ ...result, analysis: job });
});

// --- library ----------------------------------------------------------------

interface SongRow {
  id: number;
  title: string;
  artist: string;
  album: string | null;
  source: string;
  context: string | null;
  youtube_id: string | null;
  duration_ms: number | null;
  favourite: number;
  synced: number;
  analyzed: number;
  created_at: string;
  title_furigana: string | null;
  title_romaji: string | null;
  artist_furigana: string | null;
  artist_romaji: string | null;
}

/** Stored as JSON; empty/absent means "no Japanese, nothing to annotate". */
function parseSegments(json: string | null): FuriganaSegment[] | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as FuriganaSegment[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function toSong(row: SongRow, lineCount: number, verseCount: number): Song {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    titleFurigana: parseSegments(row.title_furigana),
    titleRomaji: row.title_romaji || null,
    artistFurigana: parseSegments(row.artist_furigana),
    artistRomaji: row.artist_romaji || null,
    album: row.album,
    source: row.source as LyricSource,
    context: row.context,
    youtubeId: row.youtube_id,
    durationMs: row.duration_ms,
    favourite: row.favourite === 1,
    synced: row.synced === 1,
    analyzed: row.analyzed === 1,
    createdAt: row.created_at,
    lineCount,
    verseCount,
  };
}

api.get("/songs", (c) => {
  const db = getDb();
  const rows = db
    .query<
      SongRow & {
        line_count: number;
        verse_count: number;
        due: number;
        cards: number;
      },
      []
    >(
      `SELECT s.*,
              (SELECT COUNT(*) FROM lines l WHERE l.song_id = s.id) AS line_count,
              (SELECT COUNT(DISTINCT l.verse_idx) FROM lines l WHERE l.song_id = s.id) AS verse_count,
              (SELECT COUNT(*) FROM cards c JOIN srs r ON r.card_id = c.id
                 WHERE c.song_id = s.id AND r.suspended = 0 AND r.due_at <= datetime('now')) AS due,
              (SELECT COUNT(*) FROM cards c WHERE c.song_id = s.id) AS cards
       FROM songs s ORDER BY s.favourite DESC, s.created_at DESC`,
    )
    .all();

  return c.json({
    songs: rows.map((r) => ({
      ...toSong(r, r.line_count, r.verse_count),
      dueCards: r.due,
      totalCards: r.cards,
    })),
  });
});

api.get("/songs/:id", (c) => {
  const id = Number(c.req.param("id"));
  const db = getDb();
  const song = db
    .query<SongRow, [number]>("SELECT * FROM songs WHERE id = ?")
    .get(id);
  if (!song) return c.json({ error: "song not found" }, 404);

  const lineRows = db
    .query<
      {
        id: number;
        idx: number;
        text: string;
        time_ms: number | null;
        verse_idx: number;
        tokens: string;
        translation: string | null;
        literal: string | null;
        notes: string | null;
        chunks: string | null;
        provider: string | null;
      },
      [number]
    >(
      `SELECT l.id, l.idx, l.text, l.time_ms, l.verse_idx, l.tokens,
              a.translation, a.literal, a.notes, a.chunks, a.provider
       FROM lines l LEFT JOIN line_analysis a ON a.line_id = l.id
       WHERE l.song_id = ? ORDER BY l.idx`,
    )
    .all(id);

  const lines: SongLine[] = lineRows.map((r) => {
    const analysis: LineAnalysis | undefined =
      r.translation || r.notes || r.chunks
        ? {
            translation: r.translation,
            literal: r.literal,
            notes: r.notes ? parseCached<GrammarNote[]>(r.notes, []) : [],
            chunks: r.chunks ? parseCached<AiChunk[]>(r.chunks, []) : [],
            provider: r.provider,
          }
        : undefined;
    return {
      id: r.id,
      idx: r.idx,
      text: r.text,
      timeMs: r.time_ms,
      verseIdx: r.verse_idx,
      tokens: parseCached<AnalyzedToken[]>(r.tokens, []),
      analysis,
    };
  });

  const progressRows = db
    .query<{ verse_idx: number; state: string; lines_done: number }, [number]>(
      "SELECT verse_idx, state, lines_done FROM verse_progress WHERE song_id = ? ORDER BY verse_idx",
    )
    .all(id);

  const counts = new Map<number, number>();
  for (const l of lines)
    counts.set(l.verseIdx, (counts.get(l.verseIdx) ?? 0) + 1);

  const progress: VerseProgress[] = [...counts.keys()]
    .sort((a, b) => a - b)
    .map((verseIdx) => {
      const row = progressRows.find((p) => p.verse_idx === verseIdx);
      return {
        verseIdx,
        state: (row?.state ?? "new") as VerseProgress["state"],
        linesDone: row?.lines_done ?? 0,
        lineCount: counts.get(verseIdx) ?? 0,
      };
    });

  const detail: SongDetail = {
    ...toSong(song, lines.length, counts.size),
    lines,
    progress,
  };
  return c.json(detail);
});

api.delete("/songs/:id", (c) => {
  const id = Number(c.req.param("id"));
  const res = getDb().prepare("DELETE FROM songs WHERE id = ?").run(id);
  return c.json({ deleted: res.changes > 0 });
});

api.post("/songs/:id/anki-export", async (c) => {
  const id = Number(c.req.param("id"));
  const outcome = await exportSongToAnki(id);
  if (!outcome.ok) return c.json({ error: outcome.error }, outcome.status);
  return c.json(outcome.result);
});

/**
 * Literal SQL per reading-override field: identifiers are never interpolated.
 * `field` comes from the `as const` tuple below, so these are the only two.
 */
const READING_SELECT = {
  title: "SELECT title AS text FROM songs WHERE id = ?",
  artist: "SELECT artist AS text FROM songs WHERE id = ?",
} as const;

const READING_UPDATE = {
  title: "UPDATE songs SET title_furigana = ?, title_romaji = ? WHERE id = ?",
  artist:
    "UPDATE songs SET artist_furigana = ?, artist_romaji = ? WHERE id = ?",
} as const;

api.patch("/songs/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    youtubeId?: string | null;
    timings?: { idx: number; timeMs: number }[];
    shiftMs?: number;
    titleReading?: string;
    artistReading?: string;
    context?: string | null;
    favourite?: boolean;
  }>();
  const db = getDb();

  if (body.favourite !== undefined) {
    db.prepare("UPDATE songs SET favourite = ? WHERE id = ?").run(
      body.favourite ? 1 : 0,
      id,
    );
  }

  // Context can be edited after import: the user often finds the interview or
  // the plot summary after the lesson already exists, and re-explaining the
  // song then picks it up.
  if (body.context !== undefined) {
    db.prepare("UPDATE songs SET context = ? WHERE id = ?").run(
      body.context?.trim() || null,
      id,
    );
  }

  // Reading overrides: the automatic guess is wrong for most coined titles.
  // Identifiers are never interpolated: each field has its own literal SQL.
  for (const [field, value] of [
    ["title", body.titleReading],
    ["artist", body.artistReading],
  ] as const) {
    if (value === undefined) continue;
    const row = db
      .query<{ text: string }, [number]>(READING_SELECT[field])
      .get(id);
    if (!row) return c.json({ error: "song not found" }, 404);

    if (!value.trim()) {
      // Cleared: fall back to the automatic annotation.
      const auto = await annotate(row.text);
      db.prepare(READING_UPDATE[field]).run(
        auto ? JSON.stringify(auto.furigana) : null,
        auto ? auto.romaji : "",
        id,
      );
      continue;
    }

    const applied = annotateWithReading(row.text, value);
    if (!applied)
      return c.json({ error: `Could not read "${value}" as a reading` }, 400);
    db.prepare(READING_UPDATE[field]).run(
      JSON.stringify(applied.furigana),
      applied.romaji,
      id,
    );
  }

  if (body.youtubeId !== undefined) {
    const parsed = parseYoutubeId(body.youtubeId);
    if (body.youtubeId && !parsed) {
      return c.json(
        { error: "Could not read a YouTube video id from that" },
        400,
      );
    }
    db.prepare("UPDATE songs SET youtube_id = ? WHERE id = ?").run(parsed, id);
    // Listening cards carry the video id inside their audio clip, so a changed
    // video has to repoint them — otherwise every clip keeps playing the old
    // upload. The upsert keeps card ids, and with them the review history. A
    // cleared video leaves nothing to play, so those cards go instead.
    if (parsed) rebuildListeningCards(id);
    else removeListeningCards(id);
  }

  if (body.timings?.length) {
    const upd = db.prepare(
      "UPDATE lines SET time_ms = ? WHERE song_id = ? AND idx = ?",
    );
    db.transaction(() => {
      for (const t of body.timings!) upd.run(Math.round(t.timeMs), id, t.idx);
      db.prepare("UPDATE songs SET synced = 1 WHERE id = ?").run(id);
    })();
    // Timings unlock listening cards, which need a video to play.
    rebuildListeningCards(id);
  }

  // Lyrics timed against a different cut of the song are right about the spacing
  // and wrong about the start — an edit that drops a 20-second intro puts every
  // line 20 seconds early. One offset fixes the whole song, which beats tapping
  // forty lines again to correct a constant.
  if (body.shiftMs) {
    const shift = Math.round(body.shiftMs);
    db.prepare(
      `UPDATE lines SET time_ms = MAX(0, time_ms + ?) WHERE song_id = ? AND time_ms IS NOT NULL`,
    ).run(shift, id);
    // A later start can push the last line past the stored length, which would
    // crop the scrub bar; the video is the authority on how long the track is.
    const last = db
      .query<{ t: number | null }, [number]>(
        "SELECT MAX(time_ms) AS t FROM lines WHERE song_id = ?",
      )
      .get(id);
    if (last?.t != null) {
      db.prepare(
        "UPDATE songs SET duration_ms = MAX(COALESCE(duration_ms, 0), ?) WHERE id = ?",
      ).run(last.t + 8000, id);
    }
    // Every clip's start and end moved with the lines.
    rebuildListeningCards(id);
  }

  return c.json({ ok: true });
});

/**
 * Creates or repoints listening cards once a song has both timings and a video.
 * Called after timing *and* video changes rather than at import, because either
 * can arrive later — and because a card built against the previous video would
 * otherwise keep playing a clip from it.
 */
export function rebuildListeningCards(songId: number) {
  const db = getDb();
  const song = db
    .query<{ youtube_id: string | null }, [number]>(
      "SELECT youtube_id FROM songs WHERE id = ?",
    )
    .get(songId);
  if (!song?.youtube_id) return;

  const lines = db
    .query<
      { id: number; idx: number; text: string; time_ms: number | null },
      [number]
    >("SELECT id, idx, text, time_ms FROM lines WHERE song_id = ? ORDER BY idx")
    .all(songId);

  const insCard = db.prepare(
    `INSERT INTO cards (kind, song_id, line_id, dedupe_key, front, back, created_at)
     VALUES ('listening', ?, ?, ?, ?, ?, ?)
     ON CONFLICT (dedupe_key) DO UPDATE SET front = excluded.front, back = excluded.back
     RETURNING id`,
  );
  const insSrs = db.prepare(
    "INSERT INTO srs (card_id, due_at) VALUES (?, ?) ON CONFLICT (card_id) DO NOTHING",
  );

  db.transaction(() => {
    lines.forEach((line, i) => {
      if (line.time_ms === null) return;
      const endMs = lines[i + 1]?.time_ms ?? line.time_ms + 6000;
      const row = insCard.get(
        songId,
        line.id,
        `listening:${line.id}`,
        JSON.stringify({
          prompt: "Listen, then read the line",
          audio: { youtubeId: song.youtube_id, startMs: line.time_ms, endMs },
        }),
        JSON.stringify({ answer: line.text }),
        nowIso(),
      ) as { id: number };
      insSrs.run(row.id, nowIso());
    });
  })();
}

/**
 * Drops a song's listening cards, for when its video is taken away. Their whole
 * prompt is a clip of that video, so without it there is nothing to answer; the
 * srs rows and review history go with them by foreign key.
 */
export function removeListeningCards(songId: number): number {
  const db = getDb();
  // Counted before the delete: `changes` also takes in the srs and review rows
  // that cascade, so it would report a multiple of the cards actually removed.
  const doomed =
    db
      .query<{ n: number }, [number]>(
        "SELECT COUNT(*) AS n FROM cards WHERE song_id = ? AND kind = 'listening'",
      )
      .get(songId)?.n ?? 0;
  db.prepare("DELETE FROM cards WHERE song_id = ? AND kind = 'listening'").run(
    songId,
  );
  return doomed;
}

api.get("/songs/:id/words", (c) => {
  const id = Number(c.req.param("id"));
  const rows = getDb()
    .query<
      {
        id: number;
        lemma: string;
        reading: string;
        romaji: string;
        furigana: string;
        glosses: string;
        jlpt: number | null;
        priority: number;
        loanword: number;
        enrolled: number;
        lapses: number | null;
        interval_days: number | null;
        reps: number | null;
        leech: number | null;
        retired: number | null;
        due_at: string | null;
        seen_as: string | null;
      },
      [number, number]
    >(
      // MIN over suspended, so a word only counts as retired once every card for
      // it is out of the rotation — one retired reading does not retire the word.
      `SELECT DISTINCT w.id, w.lemma, w.reading, w.romaji, w.furigana, w.glosses, w.jlpt,
              w.priority, w.loanword,
              (SELECT COUNT(*) FROM cards c WHERE c.word_id = w.id) AS enrolled,
              (SELECT MAX(r.lapses) FROM cards c JOIN srs r ON r.card_id = c.id WHERE c.word_id = w.id) AS lapses,
              (SELECT MAX(r.interval_days) FROM cards c JOIN srs r ON r.card_id = c.id WHERE c.word_id = w.id) AS interval_days,
              (SELECT SUM(r.reps) FROM cards c JOIN srs r ON r.card_id = c.id WHERE c.word_id = w.id) AS reps,
              (SELECT MAX(r.leech) FROM cards c JOIN srs r ON r.card_id = c.id WHERE c.word_id = w.id) AS leech,
              (SELECT MIN(r.suspended) FROM cards c JOIN srs r ON r.card_id = c.id WHERE c.word_id = w.id) AS retired,
              (SELECT MIN(r.due_at) FROM cards c JOIN srs r ON r.card_id = c.id
                 WHERE c.word_id = w.id AND r.suspended = 0) AS due_at,
              -- Every form the word wore in this song. One word can appear as
              -- several (探した, 探して), and none of them need equal the headword.
              (SELECT GROUP_CONCAT(DISTINCT ws2.seen_as) FROM word_songs ws2
                 WHERE ws2.word_id = w.id AND ws2.song_id = ?) AS seen_as
       FROM words w
       JOIN word_songs ws ON ws.word_id = w.id
       WHERE ws.song_id = ?
       ORDER BY w.priority DESC, w.lemma`,
    )
    .all(id, id);

  return c.json({
    words: rows.map((r) => ({
      id: r.id,
      lemma: r.lemma,
      reading: r.reading,
      romaji: r.romaji,
      furigana: parseCached(r.furigana, []),
      glosses: parseCached(r.glosses, []),
      jlpt: r.jlpt,
      priority: r.priority,
      loanword: r.loanword === 1,
      enrolled: r.enrolled > 0,
      lapses: r.lapses ?? 0,
      retired: r.retired === 1,
      seenAs: r.seen_as ? r.seen_as.split(",").filter(Boolean) : [],
      // The word garden shows a mastery ring rather than a table column, so the
      // word list carries the same SRS numbers a card does.
      mastery: srs.mastery({
        intervalDays: r.interval_days ?? 0,
        reps: r.reps ?? 0,
        lapses: r.lapses ?? 0,
        leech: r.leech === 1,
        suspended: r.retired === 1,
      }),
      dueAt: r.due_at,
    })),
  });
});

/**
 * Starts analysis in the background and returns immediately with a job status.
 * Careful analysis takes minutes on a full song, so the client polls
 * GET /songs/:id/analysis rather than holding a request open.
 */
api.post("/songs/:id/analyze", (c) => {
  const id = Number(c.req.param("id"));
  const force = c.req.query("force") === "1";

  if (jobs.isRunning(id)) return c.json(jobs.status(id));
  if (llmStatus().provider === "none") {
    return c.json(
      { error: "No AI provider configured", llm: llmStatus() },
      409,
    );
  }
  return c.json(jobs.start(id, { force }));
});

api.get("/songs/:id/analysis", (c) => {
  const id = Number(c.req.param("id"));
  const db = getDb();
  const counts = db
    .query<{ total: number; analyzed: number; segmented: number }, [number]>(
      `SELECT
         (SELECT COUNT(*) FROM lines WHERE song_id = ?1) AS total,
         (SELECT COUNT(*) FROM lines l JOIN line_analysis a ON a.line_id = l.id
           WHERE l.song_id = ?1 AND a.translation IS NOT NULL) AS analyzed,
         (SELECT COUNT(*) FROM lines l JOIN line_analysis a ON a.line_id = l.id
           WHERE l.song_id = ?1 AND a.chunks != '[]') AS segmented`,
    )
    .get(id);

  return c.json({
    job: jobs.status(id),
    lines: counts?.total ?? 0,
    linesAnalyzed: counts?.analyzed ?? 0,
    linesSegmented: counts?.segmented ?? 0,
    llm: llmStatus(),
  });
});

api.post("/songs/:id/progress", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    verseIdx: number;
    linesDone?: number;
    state?: string;
  }>();
  if (typeof body.verseIdx !== "number")
    return c.json({ error: "verseIdx required" }, 400);

  getDb()
    .prepare(
      `INSERT INTO verse_progress (song_id, verse_idx, state, lines_done, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (song_id, verse_idx) DO UPDATE SET
         state = excluded.state,
         lines_done = MAX(lines_done, excluded.lines_done),
         updated_at = excluded.updated_at`,
    )
    .run(
      id,
      body.verseIdx,
      body.state ?? "in_progress",
      body.linesDone ?? 0,
      nowIso(),
    );

  return c.json({ ok: true });
});

// --- review -----------------------------------------------------------------

api.get("/review/queue", (c) => {
  const limit = Number(c.req.query("limit") ?? 20);
  const songId = c.req.query("songId")
    ? Number(c.req.query("songId"))
    : undefined;
  const kinds = c.req.query("kinds")?.split(",").filter(Boolean) as
    | CardKind[]
    | undefined;
  const cards = srs.queue({
    limit,
    songId,
    kinds,
    leechesOnly: c.req.query("leeches") === "1",
    includeAhead: c.req.query("ahead") === "1",
  });
  // Each grade button says what it will do ("6 days"), so the schedule is
  // visible before the user commits to an answer rather than after.
  const previews: Record<number, ReturnType<typeof srs.previewIntervals>> = {};
  for (const card of cards) previews[card.id] = srs.previewIntervals(card.id);

  return c.json({
    cards,
    cloze: buildClozeChoices(cards),
    listening: buildListeningChoices(cards),
    kana: buildKanaChoices(cards),
    previews,
    jackpots: buildJackpots(cards),
  });
});

const KANJI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々]/u;

interface JackpotWordRow {
  id: number;
  lemma: string;
  reading: string;
  romaji: string;
  furigana: string;
  glosses: string;
}

interface JackpotLinkRow {
  word_id: number;
  song_id: number;
  line_id: number;
  seen_as: string | null;
}

interface JackpotLineRow {
  id: number;
  song_id: number;
  text: string;
  tokens: string;
  translation: string | null;
  title: string | null;
  title_furigana: string | null;
}

function wordFurigana(row: JackpotWordRow): FuriganaSegment[] {
  const parsed = parseCached<FuriganaSegment[]>(row.furigana, []);
  if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  return [
    {
      text: row.lemma,
      ruby: KANJI_RE.test(row.lemma) ? row.reading : "",
    },
  ];
}

function wordGlosses(row: JackpotWordRow): string[] {
  const parsed = parseCached<string[]>(row.glosses, []);
  return Array.isArray(parsed)
    ? parsed.filter((gloss) => typeof gloss === "string")
    : [];
}

function chooseHighlight(
  seenAs: string | null,
  tokens: AnalyzedToken[],
  word: JackpotWordRow,
  lineText: string,
): string {
  const seen = seenAs?.trim();
  if (seen && lineText.includes(seen)) return seen;
  for (const token of tokens) {
    if (
      token.surface === word.lemma ||
      token.baseForm === word.lemma ||
      token.surface === seen ||
      token.baseForm === seen
    ) {
      return token.surface;
    }
  }
  return seen || word.lemma;
}

function sliceFurigana(
  segments: FuriganaSegment[],
  start: number,
  end: number,
): FuriganaSegment[] {
  const out: FuriganaSegment[] = [];
  let offset = 0;
  for (const segment of segments) {
    const segStart = offset;
    const segEnd = offset + segment.text.length;
    offset = segEnd;
    if (segEnd <= start || segStart >= end) continue;
    const from = Math.max(0, start - segStart);
    const to = Math.min(segment.text.length, end - segStart);
    const text = segment.text.slice(from, to);
    if (text) out.push({ text, ruby: segment.ruby });
  }
  return out;
}

function splitLineFurigana(
  segments: FuriganaSegment[],
  highlight: string,
): JackpotLinePart[] {
  if (!highlight) return [{ furigana: segments, highlight: false }];
  const full = segments.map((segment) => segment.text).join("");
  const start = full.indexOf(highlight);
  if (start < 0) return [{ furigana: segments, highlight: false }];
  const end = start + highlight.length;
  const parts: JackpotLinePart[] = [];
  const before = sliceFurigana(segments, 0, start);
  const hit = sliceFurigana(segments, start, end);
  const after = sliceFurigana(segments, end, full.length);
  if (before.length > 0) parts.push({ furigana: before, highlight: false });
  if (hit.length > 0) parts.push({ furigana: hit, highlight: true });
  if (after.length > 0) parts.push({ furigana: after, highlight: false });
  return parts;
}

/**
 * Word cards for the 大当たり reward, resolved at queue time from the
 * database only. Three batched reads at most — words, word-song links, and
 * the chosen lyric lines with their analyses and song titles — so no card
 * ever triggers a per-card query or a model call.
 */
function buildJackpots(cards: Card[]): Record<number, JackpotWord> {
  const db = getDb();
  const candidates = cards.filter(
    (card): card is Card & { wordId: number } =>
      typeof card.wordId === "number",
  );
  if (candidates.length === 0) return {};

  const wordIds = [...new Set(candidates.map((card) => card.wordId))];
  const wordJson = JSON.stringify(wordIds);
  const words = db
    .query<JackpotWordRow, [string]>(
      `SELECT id, lemma, reading, romaji, furigana, glosses
         FROM words WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .all(wordJson);
  const wordById = new Map(words.map((word) => [word.id, word]));

  const links = db
    .query<JackpotLinkRow, [string]>(
      `SELECT word_id, song_id, line_id, seen_as
         FROM word_songs WHERE word_id IN (SELECT value FROM json_each(?))
        ORDER BY line_id ASC`,
    )
    .all(wordJson);
  const linksByWord = new Map<number, JackpotLinkRow[]>();
  const seenByWordLine = new Map<string, string | null>();
  for (const link of links) {
    const list = linksByWord.get(link.word_id) ?? [];
    list.push(link);
    linksByWord.set(link.word_id, list);
    seenByWordLine.set(`${link.word_id}:${link.line_id}`, link.seen_as);
  }

  const picked = new Map<
    number,
    { word: JackpotWordRow; lineId: number | null; seenAs: string | null }
  >();
  const lineIds = new Set<number>();
  for (const card of candidates) {
    const word = wordById.get(card.wordId);
    if (!word) continue;
    let lineId: number | null = null;
    let seenAs: string | null = null;
    if (typeof card.lineId === "number") {
      lineId = card.lineId;
      seenAs = seenByWordLine.get(`${card.wordId}:${lineId}`) ?? null;
    } else {
      const wordLinks = linksByWord.get(card.wordId) ?? [];
      const ownSong =
        typeof card.songId === "number"
          ? wordLinks.find((link) => link.song_id === card.songId)
          : undefined;
      const link = ownSong ?? wordLinks[0];
      if (link) {
        lineId = link.line_id;
        seenAs = link.seen_as;
      }
    }
    if (lineId !== null) lineIds.add(lineId);
    picked.set(card.id, { word, lineId, seenAs });
  }

  const lineById = new Map<number, JackpotLineRow>();
  if (lineIds.size > 0) {
    const ids = [...lineIds];
    const rows = db
      .query<JackpotLineRow, [string]>(
        `SELECT l.id, l.song_id, l.text, l.tokens, a.translation,
                s.title AS title, s.title_furigana AS title_furigana
           FROM lines l
           LEFT JOIN line_analysis a ON a.line_id = l.id
           LEFT JOIN songs s ON s.id = l.song_id
          WHERE l.id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(ids));
    for (const row of rows) lineById.set(row.id, row);
  }

  const out: Record<number, JackpotWord> = {};
  for (const card of candidates) {
    const choice = picked.get(card.id);
    if (!choice) continue;
    const { word, lineId, seenAs } = choice;
    let line: JackpotLine | null = null;
    if (lineId !== null) {
      const row = lineById.get(lineId);
      if (row) {
        const tokens = parseCached<AnalyzedToken[]>(row.tokens, []);
        const fromTokens = lineFurigana(tokens);
        const furigana =
          fromTokens.length > 0 ? fromTokens : [{ text: row.text, ruby: "" }];
        const highlight = chooseHighlight(seenAs, tokens, word, row.text);
        line = {
          text: row.text,
          furigana,
          parts: splitLineFurigana(furigana, highlight),
          highlight,
          translation: row.translation?.trim() ? row.translation.trim() : null,
          romaji: lineRomaji(tokens),
          songTitle: row.title ?? "",
          songTitleFurigana: parseSegments(row.title_furigana),
        };
      }
    }
    out[card.id] = {
      lemma: word.lemma,
      reading: word.reading,
      romaji: word.romaji,
      furigana: wordFurigana(word),
      glosses: wordGlosses(word),
      line,
    };
  }
  return out;
}

/**
 * Multiple-choice options for cloze cards.
 *
 * Distractors are drawn from other words in the library so they are plausible
 * rather than obviously wrong. Every option ships with its own furigana and
 * romaji: the options are the part of the card the user actually has to read,
 * and this user does not read kanji, so bare kanji buttons make the question
 * unanswerable instead of harder.
 */
function buildClozeChoices(
  cards: {
    id: number;
    kind: string;
    back: {
      answer: string;
      furigana?: FuriganaSegment[];
      romaji?: string;
      reading?: string;
    };
  }[],
): Record<number, ClozeChoice[]> {
  const db = getDb();
  const out: Record<number, ClozeChoice[]> = {};

  for (const card of cards) {
    if (card.kind !== "cloze") continue;
    const answer = card.back.answer;

    const rows = db
      .query<
        { lemma: string; furigana: string; romaji: string },
        [string, number]
      >(
        `SELECT lemma, furigana, romaji FROM words
         WHERE lemma != ? AND length(lemma) BETWEEN 1 AND 6
         ORDER BY abs(priority - 50), RANDOM() LIMIT ?`,
      )
      .all(answer, 3);

    const choices: ClozeChoice[] = [
      {
        text: answer,
        // The card's own stored ruby for the answer; fall back to a single
        // unannotated segment so a choice is never rendered without something.
        furigana: card.back.furigana?.length
          ? card.back.furigana
          : [{ text: answer, ruby: "" }],
        romaji: card.back.romaji ?? "",
      },
      ...rows.map((r) => ({
        text: r.lemma,
        furigana: parseSegments(r.furigana) ?? [{ text: r.lemma, ruby: "" }],
        romaji: r.romaji ?? "",
      })),
    ];

    // Shuffle so the answer isn't always first.
    for (let i = choices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [choices[i], choices[j]] = [choices[j], choices[i]];
    }
    out[card.id] = choices;
  }
  return out;
}

/**
 * What a listening card asks: which of four meanings the line just sung carries.
 *
 * The card used to play a clip and then show the line, with nothing in between —
 * the user could only report to themselves whether they had understood, and
 * "yes" was always available. Hearing a line and knowing what it means are the
 * same skill only if the second half is actually asked, so it is asked here, and
 * the answer is checkable.
 *
 * The question is assembled at queue time rather than baked into the card,
 * because translations come from the analysis pass, which runs after the cards
 * are built and can be re-run against a better model later. The card carries the
 * line; the meaning it is worth is read fresh.
 *
 * Distractors come from the same song first. Lines from elsewhere are too easy
 * to eliminate on subject alone — the point is to have heard *this* line, not to
 * recognise which album it belongs to.
 */
function buildListeningChoices(
  cards: { id: number; kind: string; back: { lineTranslation?: string } }[],
): Record<number, string[]> {
  const db = getDb();
  const out: Record<number, string[]> = {};

  const own = db.query<
    { line_id: number; song_id: number | null; translation: string | null },
    [number]
  >(
    `SELECT c.line_id, c.song_id, a.translation
       FROM cards c LEFT JOIN line_analysis a ON a.line_id = c.line_id
      WHERE c.id = ?`,
  );
  const others = db.query<{ translation: string }, [number, number]>(
    `SELECT a.translation
       FROM line_analysis a JOIN lines l ON l.id = a.line_id
      WHERE a.translation IS NOT NULL AND trim(a.translation) != '' AND l.id != ?
      ORDER BY (l.song_id = ?) DESC, RANDOM()
      LIMIT 40`,
  );

  for (const card of cards) {
    if (card.kind !== "listening") continue;
    const row = own.get(card.id);
    const answer = row?.translation?.trim();
    // No translation yet means no question worth asking. The card falls back to
    // the plain reveal rather than shipping three distractors and no answer.
    if (!row || !answer) continue;

    const picked: string[] = [];
    for (const candidate of others.all(row.line_id, row.song_id ?? -1)) {
      const text = candidate.translation.trim();
      if (!text) continue;
      if (tooAlike(text, answer) || picked.some((p) => tooAlike(text, p)))
        continue;
      picked.push(text);
      if (picked.length === 3) break;
    }
    if (picked.length === 0) continue;

    const choices = [answer, ...picked];
    for (let i = choices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [choices[i], choices[j]] = [choices[j], choices[i]];
    }
    out[card.id] = choices;
    // The client compares the pick against this, so it has to be the same string
    // the option was built from.
    card.back.lineTranslation = answer;
  }
  return out;
}

/**
 * Multiple-choice options for kana cards: romaji look-alikes of the character.
 *
 * A kana card used to be self-graded; the pick gives it a checked answer. An
 * older session without options simply gets no entry and falls back to reveal.
 */
function buildKanaChoices(
  cards: { id: number; kind: string; front: { jp?: string } }[],
): Record<number, string[]> {
  const out: Record<number, string[]> = {};
  for (const card of cards) {
    if (card.kind !== "kana" || !card.front.jp) continue;
    const choices = kanaChoices(card.front.jp);
    if (choices.length === 4) out[card.id] = choices;
  }
  return out;
}

/**
 * Whether two translations are close enough that offering both is unfair.
 *
 * Songs repeat themselves, and a chorus line translated twice comes back as "I
 * can't see it" and "I cannot see it" — two options that are both right, on a
 * card that only accepts one.
 */
function tooAlike(a: string, b: string): boolean {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter(Boolean),
    );
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return true;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  return shared / Math.min(x.size, y.size) > 0.6;
}

api.post("/review/grade", async (c) => {
  const body = await c.req.json<{
    cardId: number;
    quality: number;
    ms?: number;
    given?: string;
    juice?: XpFacts;
  }>();
  if (typeof body.cardId !== "number" || typeof body.quality !== "number") {
    return c.json({ error: "cardId and quality are required" }, 400);
  }
  try {
    const result = srs.grade(
      body.cardId,
      body.quality,
      body.ms ?? 0,
      body.given,
      body.juice,
    );
    return c.json(result);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "grade failed" },
      400,
    );
  }
});

api.get("/stats", (c) => c.json(srs.stats()));

api.get("/trouble", (c) => {
  const songId = c.req.query("songId")
    ? Number(c.req.query("songId"))
    : undefined;
  return c.json({
    lines: srs.troubleLines(songId),
    leeches: srs.queue({ leechesOnly: true, includeAhead: true, limit: 50 }),
    clusters: srs.troubleClusters(),
  });
});

api.get("/mistakes", (c) => c.json({ patterns: srs.mistakePatterns() }));

/** Every line of every song, shaded by how well it is known. The song map. */
api.get("/songmap", (c) => c.json({ songs: srs.songMap() }));

/**
 * Why a card keeps failing, in the user's own words or from a preset.
 *
 * Asked after the third miss, when a plain "again" has clearly stopped being
 * useful, and read back on Today so the answer visibly changes something.
 */
api.post("/cards/:id/reason", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req
    .json<{ reason?: string; note?: string }>()
    .catch(() => ({}) as { reason?: string; note?: string });
  if (!body.reason) return c.json({ error: "reason is required" }, 400);
  srs.setCardReason(id, body.reason, body.note);
  return c.json({ ok: true });
});

/** Coarse playback accounting, so "listening this week" is real rather than a guess. */
api.post("/listening", async (c) => {
  const body = await c.req
    .json<{ seconds?: number }>()
    .catch(() => ({}) as { seconds?: number });
  srs.logListening(body.seconds ?? 0);
  return c.json({ ok: true });
});

api.post("/cards/:id/mnemonic", async (c) => {
  const id = Number(c.req.param("id"));
  try {
    const mnemonic = await generateMnemonic(id);
    if (!mnemonic)
      return c.json(
        { error: "No AI provider configured", llm: llmStatus() },
        409,
      );
    return c.json({ mnemonic });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "failed" },
      500,
    );
  }
});

api.post("/cards/:id/suspend", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req
    .json<{ suspended?: boolean }>()
    .catch(() => ({ suspended: true }));
  srs.setSuspended(id, body.suspended ?? true);
  return c.json({ ok: true });
});

api.post("/cards/:id/clear-leech", (c) => {
  srs.clearLeech(Number(c.req.param("id")));
  return c.json({ ok: true });
});

// --- word examples & questions ---------------------------------------------
//
// Keyed by the text of the word, not by a word id: the user taps AI chunks and
// set expressions that have no dictionary entry. Both caches are read without
// touching a model, so the GET routes work with no API key at all.

/** Reads the word being asked about from a request body. */
function readWordRef(body: {
  term?: string;
  reading?: string;
  meaning?: string;
  lineText?: string;
  songId?: number;
}): WordRef | null {
  const term = body.term?.trim();
  if (!term) return null;
  return {
    term,
    reading: body.reading?.trim() || undefined,
    meaning: body.meaning?.trim() || undefined,
    lineText: body.lineText?.trim() || undefined,
    songId: typeof body.songId === "number" ? body.songId : undefined,
  };
}

api.get("/words/examples", (c) => {
  const term = c.req.query("term")?.trim();
  if (!term) return c.json({ error: "term is required" }, 400);
  return c.json({
    examples: cachedExamples(term, c.req.query("reading") ?? ""),
  });
});

api.post("/words/examples", async (c) => {
  const body = await c.req.json<
    Parameters<typeof readWordRef>[0] & { force?: boolean }
  >();
  const ref = readWordRef(body);
  if (!ref) return c.json({ error: "term is required" }, 400);

  try {
    const result = await generateExamples(ref, { force: body.force === true });
    return c.json(result);
  } catch (err) {
    if (err instanceof LlmUnavailable) {
      return c.json(
        { error: "No AI provider configured", llm: llmStatus() },
        409,
      );
    }
    return c.json(
      { error: err instanceof Error ? err.message : "failed" },
      502,
    );
  }
});

api.get("/words/questions", (c) => {
  const term = c.req.query("term")?.trim();
  if (!term) return c.json({ error: "term is required" }, 400);
  return c.json({
    questions: questionHistory(term, c.req.query("reading") ?? ""),
  });
});

api.post("/words/ask", async (c) => {
  const body = await c.req.json<
    Parameters<typeof readWordRef>[0] & { question?: string }
  >();
  const ref = readWordRef(body);
  if (!ref) return c.json({ error: "term is required" }, 400);
  if (!body.question?.trim())
    return c.json({ error: "question is required" }, 400);

  try {
    const result = await askAboutWord(ref, body.question);
    return c.json(result);
  } catch (err) {
    if (err instanceof LlmUnavailable) {
      return c.json(
        { error: "No AI provider configured", llm: llmStatus() },
        409,
      );
    }
    return c.json(
      { error: err instanceof Error ? err.message : "failed" },
      502,
    );
  }
});

api.post("/words/:id/enroll", (c) => {
  const card = srs.enrollWord(Number(c.req.param("id")));
  if (!card) return c.json({ error: "word not found" }, 404);
  return c.json({ card });
});

// --- dictionary & kana ------------------------------------------------------

api.get("/lookup", async (c) => {
  const term = c.req.query("term")?.trim();
  if (!term) return c.json({ error: "term is required" }, 400);
  const entries = dict().entriesFor(term);
  const kanji = [...term]
    .map((ch) => dict().kanji(ch))
    .filter((k): k is NonNullable<typeof k> => !!k);
  // Whatever hooks exist already. Generating the missing ones costs a model
  // request, so that is its own endpoint and the caller's decision.
  const mnemonics = cachedKanjiMnemonics(kanji.map((k) => k.char));
  return c.json({
    entries,
    kanji: kanji.map((k) => ({ ...k, mnemonic: mnemonics[k.char] ?? null })),
  });
});

/**
 * Generates the memory hooks for the kanji of one word, and caches them.
 *
 * The characters are taken as given but their facts are read from KANJIDIC2
 * here, so a caller cannot have hooks written for meanings and readings the
 * character does not have.
 */
api.post("/kanji/mnemonics", async (c) => {
  const body = await c.req.json<{ chars?: string[]; force?: boolean }>();
  const chars = [
    ...new Set((body.chars ?? []).flatMap((s) => [...String(s)])),
  ].filter((ch) => /[一-龯]/.test(ch));
  if (chars.length === 0) return c.json({ error: "chars is required" }, 400);
  if (chars.length > 8)
    return c.json({ error: "too many characters in one request" }, 400);

  const facts: KanjiFacts[] = [];
  for (const char of chars) {
    const info = dict().kanji(char);
    if (info)
      facts.push({ char, meanings: info.meanings, on: info.on, kun: info.kun });
  }
  if (facts.length === 0)
    return c.json({ error: "no such kanji in the dictionary" }, 404);

  try {
    const mnemonics = await generateKanjiMnemonics(facts, {
      force: body.force === true,
    });
    return c.json({ mnemonics });
  } catch (err) {
    if (err instanceof LlmUnavailable) {
      return c.json(
        { error: "No AI provider configured", llm: llmStatus() },
        409,
      );
    }
    return c.json(
      { error: err instanceof Error ? err.message : "failed" },
      502,
    );
  }
});

/**
 * Ruby for Japanese quoted inside English prose — explanations, grammar notes,
 * model answers. The client asks for the strings it is about to show, in one
 * batch, and caches what comes back; the server caches the annotation itself,
 * so the same explanation is only ever parsed once.
 */
api.post("/furigana", async (c) => {
  const body = await c.req.json<{ texts?: unknown; songId?: number }>();
  const texts = Array.isArray(body.texts)
    ? body.texts.filter((t) => typeof t === "string")
    : null;
  if (!texts) return c.json({ error: "texts is required" }, 400);
  if (texts.length > 200)
    return c.json({ error: "too many texts in one request" }, 400);

  // Quoting the song's Japanese has to agree with the reading shown in the lyrics
  // above, so when the caller says which song it is reading, that song's own
  // readings outrank the dictionary.
  let known: Map<string, string> | undefined;
  if (typeof body.songId === "number" && Number.isFinite(body.songId)) {
    known = songReadings(body.songId);
    known.set(KNOWN_SCOPE, String(body.songId));
  }

  const segments: Record<string, FuriganaSegment[]> = {};
  for (const text of texts) {
    if (text.length > 2000) continue;
    segments[text] = await annotateText(text, known);
  }
  return c.json({ segments });
});

api.post("/analyze-line", async (c) => {
  const body = await c.req.json<{ text?: string }>();
  if (!body.text?.trim()) return c.json({ error: "text is required" }, 400);
  const tokens = await tokenizeLine(body.text.trim());
  return c.json({ tokens });
});

api.post("/kana/seed", (c) => c.json(seedKatakanaDeck()));

// --- settings ---------------------------------------------------------------

/** A cached JSON column this server wrote itself; a bad row degrades, not 500s. */
function parseCached<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/**
 * Data API key for video durations: the settings table first, the environment
 * as a bootstrap fallback. Null means imports run without length ranking.
 */
function youtubeApiKey(): string | null {
  return getSetting("youtube_api_key") ?? process.env.YOUTUBE_API_KEY ?? null;
}

const EXPOSED_SETTINGS = [
  "llm_provider",
  "gateway_model",
  "daily_new_limit",
  "reasoning_effort",
  "llm_concurrency",
  "auto_analyze",
  // 'ai' (default) shows no reading until the model has decided one; 'dictionary'
  // shows the offline guess in the meantime.
  "lyric_readings",
] as const;

api.get("/settings", (c) => {
  const out: Record<string, string | null> = {};
  for (const k of EXPOSED_SETTINGS) out[k] = getSetting(k);
  // Never send either key back to the client; report only whether one is set.
  out.gateway_api_key_set = getSetting("gateway_api_key") ? "yes" : "no";
  out.youtube_api_key_set = getSetting("youtube_api_key") ? "yes" : "no";
  return c.json({ settings: out, llm: llmStatus() });
});

api.put("/settings", async (c) => {
  const body = await c.req.json<Record<string, string | null>>();
  for (const [k, v] of Object.entries(body)) {
    if (
      ![...EXPOSED_SETTINGS, "gateway_api_key", "youtube_api_key"].includes(k)
    )
      continue;
    if (v === null || v === "") {
      getDb().prepare("DELETE FROM settings WHERE k = ?").run(k);
    } else {
      setSetting(k, v);
    }
  }
  return c.json({ ok: true, llm: llmStatus() });
});

// --- backup -----------------------------------------------------------------

/**
 * The whole user database as one file, checkpointed out of WAL. Designed to be
 * small — this is the file the README says you can copy by hand; the endpoint
 * exists so the browser can do it for you.
 */
api.get("/backup", (_c) => {
  const tmp = `${userDbPath()}.snapshot-${process.pid}`;
  snapshotDatabase(getDb(), userDbPath(), tmp);
  const bytes = readFileSync(tmp);
  try {
    unlinkSync(tmp);
  } catch {
    /* best effort cleanup */
  }
  const now = new Date().toISOString().replace(/[-:T]/g, "");
  const stamp = `${now.slice(0, 8)}-${now.slice(8, 14)}`; // YYYYMMDD-HHMMSS
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/x-sqlite3",
      "Content-Disposition": `attachment; filename="ongaku-${stamp}.db"`,
    },
  });
});

/**
 * Replaces the user database with an uploaded backup.
 *
 * Validated before anything is touched: a non-database or a schema from a
 * newer app is refused with 422 and the running database is unchanged. Older
 * schemas restore fine — migrations are idempotent and run at reopen.
 */
api.post("/backup/restore", async (c) => {
  // Swapping a file under a replica would not change the hosted database, and
  // the next sync would put the old data straight back.
  if (remoteDbConfig()) {
    return c.json(
      {
        error:
          "The database is online, so restoring a file here would be overwritten by the next sync. Restore it locally, then push it with `bun run db:push`.",
      },
      409,
    );
  }
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.byteLength === 0) return c.json({ error: "no file received" }, 400);
  if (bytes.byteLength > 1_000_000_000) {
    return c.json(
      { error: "that file is implausibly large for a backup" },
      400,
    );
  }

  // Staged next to the real file so the final swap is a same-filesystem rename.
  const staged = `${DATA_DIR}/ongaku-restore-${process.pid}-${Date.now()}.db`;
  writeFileSync(staged, bytes);

  const verdict = validateDatabase(staged, SCHEMA_VERSION);
  if (!verdict.ok) {
    try {
      unlinkSync(staged);
    } catch {
      /* best effort cleanup */
    }
    return c.json({ error: verdict.error }, 422);
  }

  try {
    swapDatabase({ src: staged, path: USER_DB, reset: closeDb, reopen: getDb });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "restore failed" },
      500,
    );
  }

  const counts = getDb()
    .query<{ songs: number; cards: number }, []>(
      "SELECT (SELECT COUNT(*) FROM songs) AS songs, (SELECT COUNT(*) FROM cards) AS cards",
    )
    .get();
  return c.json({ ok: true, version: verdict.version, ...counts });
});
