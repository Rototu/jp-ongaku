import { getDb, nowIso } from '../db';
import { schedule, previewOf, daysUntil, LEECH_THRESHOLD, MATURE_DAYS, freshState } from '../../shared/sm2';
import { lineFurigana } from '../lesson/build';
import { unlockRecallCards } from './recall';
import { lineRomaji, type AnalyzedToken } from '../nlp/tokenize';
import type { FuriganaSegment } from '../../shared/types';
import type {
  Card,
  CardBack,
  CardFront,
  CardKind,
  MistakeExample,
  MistakePattern,
  SongMapRow,
  Stats,
  TroubleCluster,
  GradePreview,
} from '../../shared/types';
import { levelFor, selfFacts, xpFor, type XpFacts, type XpGradeResult } from '../../shared/xp';

/** A cached JSON column this server wrote itself; a bad row degrades, not 500s. */
function parseCached<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

interface CardRow {
  id: number;
  kind: string;
  song_id: number | null;
  line_id: number | null;
  word_id: number | null;
  grammar_id: number | null;
  front: string;
  back: string;
  song_title: string | null;
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: string;
  leech: number;
  suspended: number;
  mnemonic: string | null;
}

const CARD_COLUMNS = `
  c.id, c.kind, c.song_id, c.line_id, c.word_id, c.grammar_id, c.front, c.back,
  s.title AS song_title,
  r.ease, r.interval_days, r.reps, r.lapses, r.due_at, r.leech, r.suspended,
  m.text AS mnemonic
`;

const CARD_FROM = `
  FROM cards c
  JOIN srs r ON r.card_id = c.id
  LEFT JOIN songs s ON s.id = c.song_id
  LEFT JOIN mnemonics m ON m.card_id = c.id
`;

const SELECT_CARD = `SELECT ${CARD_COLUMNS} ${CARD_FROM}`;

function hydrate(row: CardRow): Card {
  const back = parseCached<CardBack>(row.back, {} as CardBack);
  return {
    id: row.id,
    kind: row.kind as CardKind,
    songId: row.song_id,
    songTitle: row.song_title,
    wordId: row.word_id,
    lineId: row.line_id,
    front: parseCached<CardFront>(row.front, {} as CardFront),
    back: { ...back, mnemonic: row.mnemonic },
    srs: {
      ease: row.ease,
      intervalDays: row.interval_days,
      reps: row.reps,
      lapses: row.lapses,
      dueAt: row.due_at,
      leech: row.leech === 1,
      suspended: row.suspended === 1,
    },
  };
}

export interface QueueOptions {
  limit?: number;
  songId?: number;
  kinds?: CardKind[];
  /** Only cards flagged as leeches. */
  leechesOnly?: boolean;
  /** Include cards not yet due, to keep a session going. */
  includeAhead?: boolean;
  /**
   * Include recall cards, where the word is typed. Off unless asked for: typing
   * is slow, and not every session has room for it. Asking for the kind by name,
   * or drilling trouble cards, serves them anyway.
   */
  spelling?: boolean;
}

/**
 * A card scheduled further out than this is treated as settled: it has earned
 * its rest, and padding a session with it teaches nothing. Below the mark the
 * card is still being learned, so bringing it forward is fair game.
 */
const AHEAD_HORIZON_DAYS = 3;

/**
 * Builds a review queue.
 *
 * Cards come in tiers, and a later tier is only reached once the ones before it
 * are exhausted:
 *
 *   0. leeches — the cards the user keeps missing
 *   1. genuinely due, most overdue first
 *   2. cards never answered, in the order the lines are sung
 *   3. only with `includeAhead`, cards pulled forward from the future
 *
 * The tiers exist because a song drill runs with `includeAhead` on, and a flat
 * `due_at` ordering served its oldest-scheduled cards first — the ones answered
 * correctly four times in a row — while the rest of the song sat behind them,
 * unseen. New material now outranks anything already known, and a card whose
 * next review is weeks out is only ever a last resort.
 *
 * Tier 3 also refuses anything already answered today, unless it is in relearning
 * (interval under a day, so same-day repetition is the point) or a leech. Without
 * that, two sessions back to back showed the same cards twice, which is the
 * opposite of what the interval the user just earned means.
 *
 * Order inside a tier is shuffled, and deliberately so. Dueness is compared by
 * the day rather than the second, because a finer comparison is a re-run of the
 * order the cards were last answered in — and for a deck seeded in one go, like
 * the katakana table, that is the order it was written in. Answering ギャ, ギュ,
 * ギョ back to back is not recall; the second and third are guessed from the
 * first. New cards keep their line order within a song, since learning a song
 * out of sequence is worse than the shuffle is good.
 */
export function queue(opts: QueueOptions = {}): Card[] {
  const db = getDb();
  const limit = Math.min(opts.limit ?? 20, 200);
  const now = nowIso();
  const dayStart = startOfLocalDay(new Date()).toISOString();

  const where: string[] = ['r.suspended = 0'];
  const params: Record<string, string | number> = { $now: now, $dayStart: dayStart };

  if (!opts.includeAhead) where.push('r.due_at <= $now');
  if (opts.songId) {
    where.push('c.song_id = $songId');
    params.$songId = opts.songId;
  }
  if (opts.kinds?.length) {
    const names = opts.kinds.map((_, i) => `$kind${i}`);
    where.push(`c.kind IN (${names.join(', ')})`);
    opts.kinds.forEach((kind, i) => {
      params[`$kind${i}`] = kind;
    });
  }
  if (opts.leechesOnly) where.push('r.leech = 1');
  if (!opts.spelling && !opts.leechesOnly && !opts.kinds?.length) where.push("c.kind <> 'recall'");

  if (opts.includeAhead && !opts.leechesOnly) {
    // Reviewed today and already settled: not this session's business.
    where.push(`(
      r.due_at <= $now
      OR r.leech = 1
      OR r.interval_days < 1
      OR NOT EXISTS (SELECT 1 FROM reviews v WHERE v.card_id = c.id AND v.ts >= $dayStart)
    )`);
  }

  const rows = db
    .query<CardRow & { tier: number; line_idx: number | null }, Record<string, string | number>>(
      `SELECT ${CARD_COLUMNS},
              l.idx AS line_idx,
              CASE
                WHEN r.leech = 1 THEN 0
                WHEN r.due_at <= $now AND r.reps > 0 THEN 1
                WHEN r.reps = 0 THEN 2
                ELSE 3
              END AS tier
       ${CARD_FROM}
       LEFT JOIN lines l ON l.id = c.line_id
       WHERE ${where.join(' AND ')}
       ORDER BY tier ASC,
                CASE WHEN tier = 2 THEN COALESCE(l.idx, 0) ELSE 0 END ASC,
                CASE WHEN tier = 2 THEN '' ELSE date(r.due_at) END ASC,
                RANDOM()
       LIMIT $limit`,
    )
    .all({ ...params, $limit: limit * 3 });

  // Tier 3 is padding: reach for it only where the card is still being learned.
  const near = rows.filter(
    (row) => row.tier < 3 || daysUntil(row.due_at, new Date()) <= AHEAD_HORIZON_DAYS,
  );
  // A song whose every card is settled would otherwise return nothing at all.
  // Falling back to the soonest-due of them keeps the drill usable, and the
  // reviewed-today filter above still stops it repeating this morning's work.
  const chosen = near.length > 0 ? near : rows;

  const byTier = new Map<number, Card[]>();
  for (const row of chosen) {
    const list = byTier.get(row.tier) ?? [];
    list.push(hydrate(row));
    byTier.set(row.tier, list);
  }
  // Kinds are interleaved inside a tier, never across one: mixing tiers here
  // would let a card pulled forward from next month outrank one due today.
  const out: Card[] = [];
  for (const tier of [...byTier.keys()].sort((a, b) => a - b)) {
    out.push(...interleave(byTier.get(tier)!));
  }
  return out.slice(0, limit);
}

/**
 * Spreads card kinds out so the user isn't served ten vocab cards in a row.
 * Preserves the relative order within each kind.
 */
function interleave(cards: Card[]): Card[] {
  const buckets = new Map<string, Card[]>();
  for (const c of cards) {
    const list = buckets.get(c.kind) ?? [];
    list.push(c);
    buckets.set(c.kind, list);
  }
  // Leeches keep their front-of-queue position regardless of kind.
  const leeches = cards.filter((c) => c.srs.leech);
  const leechIds = new Set(leeches.map((c) => c.id));
  for (const [k, list] of buckets) buckets.set(k, list.filter((c) => !leechIds.has(c.id)));

  const out: Card[] = [...leeches];
  let added = true;
  while (added) {
    added = false;
    for (const list of buckets.values()) {
      const next = list.shift();
      if (next) {
        out.push(next);
        added = true;
      }
    }
  }
  return out;
}

export interface GradeResult {
  card: Card;
  intervalDays: number;
  dueAt: string;
  leech: boolean;
  becameLeech: boolean;
  xp: XpGradeResult;
}

export class CardNotFoundError extends Error {
  constructor(cardId: number) {
    super(`card ${cardId} not found`);
  }
}

/** How an answer reached the server, when it may be late or a repeat of one already counted. */
export interface Delivery {
  /** The client's id for this answer. The same id is only ever counted once. */
  id?: string;
  /** When the card was answered. Schedules and streaks run from here. */
  at?: Date;
}

/**
 * Whether the card has a newer answer, from another device, than the one given at
 * `at`. The older one still counts as a review, but the schedule follows the newer.
 * Times inside a minute do not tell: `at` is off by however long the request took.
 */
function answeredSince(cardId: number, at: Date): boolean {
  return (
    getDb()
      .query('SELECT 1 FROM reviews WHERE card_id = ? AND ts > ? LIMIT 1')
      .get(cardId, new Date(at.getTime() + 60_000).toISOString()) !== null
  );
}

export function grade(
  cardId: number,
  quality: number,
  ms = 0,
  given?: string,
  juice?: XpFacts,
  { id: clientId, at = new Date() }: Delivery = {},
): GradeResult {
  const db = getDb();
  const read = () =>
    db.query<CardRow, [number]>(`${SELECT_CARD} WHERE c.id = ?`).get(cardId);

  const { wasLeech, gained } = db.transaction(() => {
    const row = read();
    if (!row) throw new CardNotFoundError(cardId);
    const wasLeech = row.leech === 1;

    const counted =
      clientId === undefined
        ? null
        : db
            .query<{ xp: number }, [string]>(
              `SELECT x.xp FROM reviews v JOIN xp_events x ON x.review_id = v.id
               WHERE v.client_id = ?`,
            )
            .get(clientId);
    if (counted) return { wasLeech, gained: counted.xp };

    if (!answeredSince(cardId, at)) {
      const next = schedule(
        {
          ease: row.ease,
          intervalDays: row.interval_days,
          reps: row.reps,
          lapses: row.lapses,
          dueAt: new Date(row.due_at),
        },
        quality,
        at,
      );
      db.prepare(
        `UPDATE srs SET ease = ?, interval_days = ?, reps = ?, lapses = ?, due_at = ?,
         last_quality = ?, leech = ? WHERE card_id = ?`,
      ).run(
        next.ease,
        next.intervalDays,
        next.reps,
        next.lapses,
        next.dueAt.toISOString(),
        quality,
        next.leech ? 1 : 0,
        cardId,
      );
    }

    // Desktop and old clients send no juice facts. They still earn flat XP so a
    // card graded anywhere counts, and the guardrail holds: self-grades never
    // build combo or drops.
    const facts = juice ?? selfFacts(quality);
    const ts = at.toISOString();
    const review = db
      .prepare(
        `INSERT INTO reviews (card_id, ts, quality, ms, given, client_id)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(cardId, ts, quality, Math.round(ms), given ?? null, clientId ?? null) as { id: number };
    const gained = xpFor(facts);
    db.prepare(
      `INSERT INTO xp_events
         (review_id, ts, xp, mode, correct, peeked, combo, fever, jackpot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      review.id,
      ts,
      gained,
      facts.mode,
      facts.correct ? 1 : 0,
      facts.peeked ? 1 : 0,
      facts.combo,
      facts.fever ? 1 : 0,
      facts.jackpot ? 1 : 0,
    );
    return { wasLeech, gained };
  })();

  const total =
    db.query<{ n: number }, []>('SELECT COALESCE(SUM(xp), 0) AS n FROM xp_events').get()?.n ?? 0;
  const row = read()!;

  // A vocabulary card that has just held long enough earns its recall card.
  if (row.kind === 'vocab' && row.word_id !== null) unlockRecallCards(row.word_id);

  const card = hydrate(row);
  return {
    card,
    intervalDays: card.srs.intervalDays,
    dueAt: card.srs.dueAt,
    leech: card.srs.leech,
    becameLeech: card.srs.leech && !wasLeech,
    xp: { gained, total, ...levelFor(total) },
  };
}

/** The combo as the last app-checked answer left it. It lasts until a miss, however long ago that answer was. */
export function currentCombo(): number {
  const last = getDb()
    .query<{ combo: number }, []>(
      `SELECT combo FROM xp_events WHERE mode = 'checked' ORDER BY ts DESC, id DESC LIMIT 1`,
    )
    .get();
  return last?.combo ?? 0;
}

export function stats(): Stats {
  const db = getDb();
  const now = nowIso();
  const one = <T>(sql: string, ...params: (string | number)[]) =>
    db.query<T, (string | number)[]>(sql).get(...params);

  const total = one<{ n: number }>('SELECT COUNT(*) AS n FROM srs')?.n ?? 0;
  const due =
    one<{ n: number }>(
      `SELECT COUNT(*) AS n FROM cards c JOIN srs r ON r.card_id = c.id
       WHERE r.suspended = 0 AND r.due_at <= ? AND c.kind <> 'recall'`,
      now,
    )?.n ?? 0;
  const fresh = one<{ n: number }>('SELECT COUNT(*) AS n FROM srs WHERE reps = 0')?.n ?? 0;
  const learned = one<{ n: number }>('SELECT COUNT(*) AS n FROM srs WHERE reps > 0')?.n ?? 0;
  const mature =
    one<{ n: number }>('SELECT COUNT(*) AS n FROM srs WHERE interval_days >= ?', MATURE_DAYS)?.n ??
    0;
  // Retired leeches are out of the rotation, so counting them would badge a
  // trouble drill that has nothing to drill — the queue already skips them.
  const leeches =
    one<{ n: number }>('SELECT COUNT(*) AS n FROM srs WHERE leech = 1 AND suspended = 0')?.n ?? 0;
  const songs = one<{ n: number }>('SELECT COUNT(*) AS n FROM songs')?.n ?? 0;

  const todayStart = startOfLocalDay(new Date()).toISOString();
  const reviewsToday =
    one<{ n: number }>('SELECT COUNT(*) AS n FROM reviews WHERE ts >= ?', todayStart)?.n ?? 0;

  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const acc = one<{ good: number; total: number }>(
    `SELECT SUM(CASE WHEN quality >= 3 THEN 1 ELSE 0 END) AS good, COUNT(*) AS total
     FROM reviews WHERE ts >= ?`,
    weekAgo,
  );
  const twoWeeksAgo = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const accPrev = one<{ good: number; total: number }>(
    `SELECT SUM(CASE WHEN quality >= 3 THEN 1 ELSE 0 END) AS good, COUNT(*) AS total
     FROM reviews WHERE ts >= ? AND ts < ?`,
    twoWeeksAgo,
    weekAgo,
  );

  // "Words you know" counts words, not cards: one word can carry a vocab
  // and a recall card, and the user thinks of that as one word. A
  // retired card counts too — retiring it was the user saying they know it.
  const wordsKnown =
    one<{ n: number }>(
      `SELECT COUNT(DISTINCT c.word_id) AS n
       FROM cards c JOIN srs r ON r.card_id = c.id
       WHERE c.word_id IS NOT NULL AND (r.reps > 0 OR r.suspended = 1)`,
    )?.n ?? 0;

  const totalXp =
    one<{ n: number }>('SELECT COALESCE(SUM(xp), 0) AS n FROM xp_events')?.n ?? 0;
  const bestCombo =
    one<{ n: number }>('SELECT COALESCE(MAX(combo), 0) AS n FROM xp_events')?.n ?? 0;

  return {
    totalCards: total,
    dueNow: due,
    newCards: fresh,
    learned,
    mature,
    leeches,
    streakDays: streak(),
    reviewsToday,
    accuracy7d: acc && acc.total > 0 ? acc.good / acc.total : null,
    accuracyPrev7d: accPrev && accPrev.total > 0 ? accPrev.good / accPrev.total : null,
    songs,
    wordsKnown,
    dueByKind: dueByKind(),
    dailyReviews: reviewsPerDay(7),
    weeklyReviews: reviewsPerWeek(52),
    dailyListenSec: listeningPerDay(7),
    bestCombo,
    combo: currentCombo(),
    xp: { total: totalXp, ...levelFor(totalXp) },
  };
}

/** Cards due right now, split by kind. Today's setlist is built from this. */
function dueByKind(): Partial<Record<CardKind, number>> {
  const rows = getDb()
    .query<{ kind: string; n: number }, [string]>(
      `SELECT c.kind, COUNT(*) AS n
       FROM cards c JOIN srs r ON r.card_id = c.id
       WHERE r.suspended = 0 AND r.due_at <= ?
       GROUP BY c.kind`,
    )
    .all(nowIso());
  const out: Partial<Record<CardKind, number>> = {};
  for (const r of rows) out[r.kind as CardKind] = r.n;
  return out;
}

/**
 * Reviews per local day, oldest first, ending today.
 *
 * Bucketed in JavaScript for the same reason `streak` is: SQLite's `localtime`
 * and the JS `TZ` can disagree, and a chart that files a review under the wrong
 * day is worse than no chart.
 */
function reviewsPerDay(days: number): number[] {
  const db = getDb();
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = db
    .query<{ ts: string }, [string]>('SELECT ts FROM reviews WHERE ts >= ?')
    .all(cutoff);

  const counts = new Map<string, number>();
  for (const r of rows) {
    const key = localDayKey(new Date(r.ts));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const out: number[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = localNoon(new Date(Date.now() - i * 86_400_000));
    out.push(counts.get(localDayKey(day)) ?? 0);
  }
  return out;
}

/** Reviews per 7-day bucket, oldest first, ending with the week containing today. */
function reviewsPerWeek(weeks: number): number[] {
  const db = getDb();
  const cutoff = new Date(Date.now() - weeks * 7 * 86_400_000).toISOString();
  const rows = db
    .query<{ ts: string }, [string]>('SELECT ts FROM reviews WHERE ts >= ?')
    .all(cutoff);

  const out = new Array<number>(weeks).fill(0);
  const now = Date.now();
  for (const r of rows) {
    const age = now - new Date(r.ts).getTime();
    const bucket = weeks - 1 - Math.floor(age / (7 * 86_400_000));
    if (bucket >= 0 && bucket < weeks) out[bucket] += 1;
  }
  return out;
}

/** Seconds listened per local day, oldest first, ending today. */
function listeningPerDay(days: number): number[] {
  const db = getDb();
  const rows = db
    .query<{ day: string; seconds: number }, []>('SELECT day, seconds FROM listening')
    .all();
  const byDay = new Map(rows.map((r) => [r.day, r.seconds]));

  const out: number[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = localNoon(new Date(Date.now() - i * 86_400_000));
    out.push(byDay.get(localDayKey(day)) ?? 0);
  }
  return out;
}

/** Adds playback time to today's bucket. Called by the player in coarse ticks. */
export function logListening(seconds: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const day = localDayKey(new Date());
  getDb()
    .prepare(
      `INSERT INTO listening (day, seconds) VALUES (?, ?)
       ON CONFLICT(day) DO UPDATE SET seconds = seconds + excluded.seconds`,
    )
    .run(day, Math.min(Math.round(seconds), 3600));
}

function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Local calendar day of an instant, as YYYY-MM-DD. */
function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Midday of the local day containing `d`.
 *
 * Day-to-day walking is anchored at noon, never midnight: subtracting 24 hours
 * from midnight lands in the previous day only when there is no DST shift, and
 * subtracting more to compensate overshoots into the day before that. From
 * noon, a 24-hour step always lands in the adjacent day whatever the offset
 * does.
 */
function localNoon(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
}

/**
 * Consecutive days (ending today or yesterday) with at least one review.
 *
 * Day bucketing happens in JavaScript, deliberately. SQLite's `localtime`
 * modifier resolves against the operating system's zone, while JS honours the
 * TZ environment variable — when those differ, timestamps get filed under one
 * date and compared against another, and the streak silently reads zero. Doing
 * both sides in JS keeps one definition of "day".
 */
function streak(): number {
  const db = getDb();
  // 400 days is well past any streak worth counting, and bounds the scan.
  const cutoff = new Date(Date.now() - 400 * 86_400_000).toISOString();
  const rows = db
    .query<{ ts: string }, [string]>('SELECT ts FROM reviews WHERE ts >= ? ORDER BY ts DESC')
    .all(cutoff);
  if (rows.length === 0) return 0;

  const days = new Set(rows.map((r) => localDayKey(new Date(r.ts))));

  const now = new Date();
  let cursor = localNoon(now);
  // A streak stays alive until the day after the last review ends, so a day
  // with no reviews yet falls back to yesterday before giving up.
  if (!days.has(localDayKey(cursor))) {
    cursor = localNoon(new Date(cursor.getTime() - 86_400_000));
    if (!days.has(localDayKey(cursor))) return 0;
  }

  let count = 0;
  while (days.has(localDayKey(cursor))) {
    count++;
    cursor = localNoon(new Date(cursor.getTime() - 86_400_000));
  }
  return count;
}

export interface TroubleLine {
  lineId: number;
  songId: number;
  songTitle: string;
  text: string;
  /** Ruby and romaji for `text`, so the list is readable without kanji. */
  furigana: FuriganaSegment[];
  romaji: string;
  timeMs: number | null;
  lapses: number;
  cardIds: number[];
}

/**
 * Lines the user keeps failing, ranked worst first — the "replay just these"
 * list. A line's pain is the total lapses across every card anchored to it, and
 * retired cards are left out: a card taken out of the rotation cannot be failed
 * again, so counting its history would keep flagging a line forever.
 */
export function troubleLines(songId?: number, limit = 20): TroubleLine[] {
  const db = getDb();
  const params: (string | number)[] = [];
  let filter = '';
  if (songId) {
    filter = 'AND c.song_id = ?';
    params.push(songId);
  }
  const rows = db
    .query<
      {
        line_id: number;
        song_id: number;
        song_title: string;
        text: string;
        tokens: string;
        time_ms: number | null;
        lapses: number;
        card_ids: string;
      },
      (string | number)[]
    >(
      `SELECT l.id AS line_id, l.song_id, s.title AS song_title, l.text, l.tokens, l.time_ms,
              SUM(r.lapses) AS lapses, GROUP_CONCAT(c.id) AS card_ids
       FROM cards c
       JOIN srs r ON r.card_id = c.id
       JOIN lines l ON l.id = c.line_id
       JOIN songs s ON s.id = l.song_id
       WHERE r.lapses > 0 AND r.suspended = 0 ${filter}
       GROUP BY l.id
       ORDER BY lapses DESC, l.song_id, l.idx
       LIMIT ?`,
    )
    .all(...params, limit);

  return rows.map((r) => {
    // The line's tokens are already stored, so its ruby and romaji come for
    // free rather than needing the tokenizer again.
    const tokens = parseCached<AnalyzedToken[]>(r.tokens, []);
    return {
      lineId: r.line_id,
      songId: r.song_id,
      songTitle: r.song_title,
      text: r.text,
      furigana: lineFurigana(tokens),
      romaji: lineRomaji(tokens),
      timeMs: r.time_ms,
      lapses: r.lapses,
      cardIds: r.card_ids.split(',').map(Number),
    };
  });
}

/**
 * Aggregates review failures into readable patterns.
 *
 * Three angles, because a learner's errors cluster differently depending on
 * what they're doing: which grammar points fail, which parts of speech fail,
 * and whether loanwords are the weak spot.
 */
export function mistakePatterns(): MistakePattern[] {
  const db = getDb();
  const out: MistakePattern[] = [];

  const ids = (concat: string | null): number[] =>
    (concat ?? '')
      .split(',')
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n));

  /** Example lines, with romaji taken from their stored tokens. */
  const lineExamples = (lineIds: number[], limit: number): MistakeExample[] => {
    if (lineIds.length === 0) return [];
    const slice = lineIds.slice(0, limit);
    const rows = db
      .query<{ text: string; tokens: string }, number[]>(
        `SELECT text, tokens FROM lines WHERE id IN (${slice.map(() => '?').join(',')})`,
      )
      .all(...slice);
    return rows.map((r) => ({
      text: r.text,
      romaji: lineRomaji(parseCached<AnalyzedToken[]>(r.tokens, [])),
    }));
  };

  /** Example words, with the romaji already stored alongside them. */
  const wordExamples = (wordIds: number[], limit: number): MistakeExample[] => {
    if (wordIds.length === 0) return [];
    const slice = wordIds.slice(0, limit);
    const rows = db
      .query<{ lemma: string; romaji: string }, number[]>(
        `SELECT lemma, romaji FROM words WHERE id IN (${slice.map(() => '?').join(',')})`,
      )
      .all(...slice);
    return rows.map((r) => ({ text: r.lemma, romaji: r.romaji ?? '' }));
  };

  const grammar = db
    .query<{ pattern: string; n: number; last: string; line_ids: string | null }, []>(
      `SELECT g.pattern, COUNT(*) AS n, MAX(rv.ts) AS last,
              GROUP_CONCAT(DISTINCT l.id) AS line_ids
       FROM reviews rv
       JOIN cards c ON c.id = rv.card_id
       JOIN grammar_items g ON g.id = c.grammar_id
       LEFT JOIN lines l ON l.id = c.line_id
       WHERE rv.quality < 3
       GROUP BY g.id
       HAVING n >= 2
       ORDER BY n DESC LIMIT 10`,
    )
    .all();
  for (const g of grammar) {
    out.push({
      kind: 'grammar',
      detail: `${g.pattern} keeps slipping`,
      count: g.n,
      lastSeen: g.last,
      examples: lineExamples(ids(g.line_ids), 3),
    });
  }

  const pos = db
    .query<{ pos: string; n: number; last: string; word_ids: string | null }, []>(
      `SELECT w.pos, COUNT(*) AS n, MAX(rv.ts) AS last, GROUP_CONCAT(DISTINCT w.id) AS word_ids
       FROM reviews rv
       JOIN cards c ON c.id = rv.card_id
       JOIN words w ON w.id = c.word_id
       WHERE rv.quality < 3 AND w.pos IS NOT NULL
       GROUP BY w.pos
       HAVING n >= 3
       ORDER BY n DESC LIMIT 5`,
    )
    .all();
  for (const p of pos) {
    out.push({
      kind: 'word-type',
      detail: `${posLabel(p.pos)} are your weakest word type`,
      count: p.n,
      lastSeen: p.last,
      examples: wordExamples(ids(p.word_ids), 5),
    });
  }

  const loan = db
    .query<{ n: number; last: string; word_ids: string | null }, []>(
      `SELECT COUNT(*) AS n, MAX(rv.ts) AS last, GROUP_CONCAT(DISTINCT w.id) AS word_ids
       FROM reviews rv
       JOIN cards c ON c.id = rv.card_id
       JOIN words w ON w.id = c.word_id
       WHERE rv.quality < 3 AND w.loanword = 1`,
    )
    .get();
  if (loan && loan.n >= 3) {
    out.push({
      kind: 'katakana',
      detail: 'Katakana loanwords trip you up more than kanji words',
      count: loan.n,
      lastSeen: loan.last,
      examples: wordExamples(ids(loan.word_ids), 5),
    });
  }

  return out.sort((a, b) => b.count - a.count);
}

function posLabel(pos: string): string {
  const map: Record<string, string> = {
    名詞: 'Nouns',
    動詞: 'Verbs',
    形容詞: 'Adjectives',
    副詞: 'Adverbs',
    連体詞: 'Pre-noun adjectivals',
    接続詞: 'Conjunctions',
    感動詞: 'Interjections',
  };
  return map[pos] ?? pos;
}

/** Suspends or unsuspends a card. */
export function setSuspended(cardId: number, suspended: boolean): void {
  getDb().prepare('UPDATE srs SET suspended = ? WHERE card_id = ?').run(suspended ? 1 : 0, cardId);
}

/** Clears a card's leech flag and resets its lapse counter after a drill. */
export function clearLeech(cardId: number): void {
  getDb().prepare('UPDATE srs SET leech = 0, lapses = 0 WHERE card_id = ?').run(cardId);
}

export function getCard(cardId: number): Card | null {
  const row = getDb().query<CardRow, [number]>(`${SELECT_CARD} WHERE c.id = ?`).get(cardId);
  return row ? hydrate(row) : null;
}

/** Enrolls a song-only word into the deck on demand. */
export function enrollWord(wordId: number): Card | null {
  const db = getDb();
  const word = db
    .query<
      { id: number; lemma: string; reading: string; romaji: string; furigana: string; glosses: string },
      [number]
    >('SELECT id, lemma, reading, romaji, furigana, glosses FROM words WHERE id = ?')
    .get(wordId);
  if (!word) return null;

  const glosses = parseCached<string[]>(word.glosses, []);
  const front: CardFront = {
    prompt: 'What does this word mean?',
    jp: word.lemma,
    furigana: parseCached<FuriganaSegment[]>(word.furigana, []),
    romaji: word.romaji,
  };
  const back: CardBack = {
    answer: glosses.slice(0, 3).join('; '),
    reading: word.reading,
    romaji: word.romaji,
    glosses,
  };
  const songId = db
    .query<{ song_id: number }, [number]>(
      'SELECT song_id FROM word_songs WHERE word_id = ? LIMIT 1',
    )
    .get(wordId)?.song_id;

  const row = db
    .prepare(
      `INSERT INTO cards (kind, song_id, line_id, word_id, grammar_id, dedupe_key, front, back, created_at)
       VALUES ('vocab', ?, NULL, ?, NULL, ?, ?, ?, ?)
       ON CONFLICT (dedupe_key) DO UPDATE SET front = excluded.front
       RETURNING id`,
    )
    .get(
      songId ?? null,
      wordId,
      `vocab:${wordId}`,
      JSON.stringify(front),
      JSON.stringify(back),
      nowIso(),
    ) as { id: number };

  const fresh = freshState();
  db.prepare(
    `INSERT INTO srs (card_id, due_at) VALUES (?, ?) ON CONFLICT (card_id) DO NOTHING`,
  ).run(row.id, fresh.dueAt);

  return getCard(row.id);
}

/**
 * How well a card is stuck, 0..100.
 *
 * The interval is the honest signal — SM-2 only stretches it when the answer
 * keeps coming back — so mastery is the interval measured against the point a
 * card counts as mature, with a ceiling for anything still lapsing so a leech
 * can never read as solid.
 *
 * Retiring a card ("Retire this card" in the review runner, `suspended` here) is
 * the user saying they know it and want it out of the rotation, so it reads as
 * fully known however short its interval got — including a retired leech, where
 * the decision to stop drilling outranks the lapse history.
 */
export function mastery(srs: {
  intervalDays: number;
  reps: number;
  lapses: number;
  leech: boolean;
  suspended?: boolean;
}): number {
  if (srs.suspended) return 100;
  if (srs.reps === 0) return 0;
  const raw = Math.min(1, srs.intervalDays / MATURE_DAYS);
  let score = Math.round(raw * 100);
  if (srs.leech) score = Math.min(score, 40);
  else if (srs.lapses > 0) score = Math.min(score, 88);
  return Math.max(1, score);
}

/** What each passing grade would do to a card, in days. Shown on the buttons. */
export function previewIntervals(cardId: number): GradePreview {
  const row = getDb()
    .query<
      { ease: number; interval_days: number; reps: number; lapses: number },
      [number]
    >('SELECT ease, interval_days, reps, lapses FROM srs WHERE card_id = ?')
    .get(cardId);
  const state = row
    ? { ease: row.ease, intervalDays: row.interval_days, reps: row.reps, lapses: row.lapses }
    : { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0 };

  return previewOf(state);
}

/**
 * The whole library as one grid: every line of every song, shaded by how well
 * its cards are known. This is the song map on Progress.
 */
export function songMap(): SongMapRow[] {
  const db = getDb();
  const songs = db
    .query<
      {
        id: number;
        title: string;
        title_furigana: string | null;
        artist: string;
      },
      []
    >('SELECT id, title, title_furigana, artist FROM songs ORDER BY favourite DESC, created_at DESC')
    .all();

  const lines = db
    .query<
      {
        id: number;
        song_id: number;
        time_ms: number | null;
        interval_days: number | null;
        reps: number | null;
        lapses: number | null;
        leech: number | null;
        retired: number | null;
        cards: number | null;
      },
      []
    >(
      `SELECT l.id, l.song_id, l.time_ms,
              AVG(r.interval_days) AS interval_days,
              SUM(r.reps)          AS reps,
              SUM(r.lapses)        AS lapses,
              MAX(r.leech)         AS leech,
              MIN(r.suspended)     AS retired,
              COUNT(r.card_id)     AS cards
       FROM lines l
       LEFT JOIN cards c ON c.line_id = l.id
       LEFT JOIN srs r   ON r.card_id = c.id
       GROUP BY l.id
       ORDER BY l.song_id, l.idx`,
    )
    .all();

  const bySong = new Map<number, SongMapRow['cells']>();
  for (const l of lines) {
    const cells = bySong.get(l.song_id) ?? [];
    const retired = l.retired === 1;
    // A line whose cards were all retired counts as studied even at zero reps:
    // retiring is an answer about it, so it should not read as untouched.
    const studied = (l.cards ?? 0) > 0 && ((l.reps ?? 0) > 0 || retired);
    cells.push({
      lineId: l.id,
      mastery: studied
        ? mastery({
            intervalDays: l.interval_days ?? 0,
            reps: l.reps ?? 0,
            lapses: l.lapses ?? 0,
            leech: l.leech === 1,
            suspended: retired,
          })
        : -1,
      trouble: !retired && (l.lapses ?? 0) >= LEECH_THRESHOLD,
      timeMs: l.time_ms,
    });
    bySong.set(l.song_id, cells);
  }

  return songs.map((s) => {
    const cells = bySong.get(s.id) ?? [];
    const known = cells.filter((c) => c.mastery >= 0);
    return {
      songId: s.id,
      title: s.title,
      titleFurigana: s.title_furigana
        ? parseCached<FuriganaSegment[]>(s.title_furigana, [])
        : null,
      artist: s.artist,
      lineCount: cells.length,
      cells,
      percent:
        cells.length === 0
          ? 0
          : Math.round(known.reduce((sum, c) => sum + c.mastery, 0) / cells.length),
    };
  });
}

/** Records why a card keeps failing, in the user's words or from a preset. */
export function setCardReason(cardId: number, reason: string, note?: string): void {
  const db = getDb();
  if (!db.query('SELECT 1 FROM cards WHERE id = ?').get(cardId)) throw new CardNotFoundError(cardId);
  db
    .prepare(
      `INSERT INTO card_reasons (card_id, reason, note, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (card_id) DO UPDATE SET reason = excluded.reason, note = excluded.note,
       created_at = excluded.created_at`,
    )
    .run(cardId, reason, note ?? null, nowIso());
}

const REASON_LABELS: Record<string, string> = {
  'looks-like-another': 'they look like the same word to me',
  'cannot-hear': 'I cannot hear the difference',
  meaning: 'the meaning will not stick',
  reading: 'the reading will not stick',
};

/**
 * Groups failing cards into named confusable sets.
 *
 * Two cards belong together when they are the same kind and the user has picked
 * the one as the answer to the other, or — for kana and short vocab —
 * when their answers are near-identical in length and script. The pair is what
 * the user experiences: シ is only hard *next to* ツ.
 */
export function troubleClusters(limit = 6): TroubleCluster[] {
  const db = getDb();
  const rows = db
    .query<
      {
        id: number;
        kind: string;
        front: string;
        back: string;
        lapses: number;
        reason: string | null;
        note: string | null;
      },
      [number]
    >(
      `SELECT c.id, c.kind, c.front, c.back, r.lapses, x.reason, x.note
       FROM cards c
       JOIN srs r ON r.card_id = c.id
       LEFT JOIN card_reasons x ON x.card_id = c.id
       WHERE r.lapses >= ?
       ORDER BY r.lapses DESC`,
    )
    .all(2);
  if (rows.length === 0) return [];

  // What the user actually typed or picked when they were wrong: the strongest
  // evidence for "these two get confused" the database has.
  const confusions = db
    .query<{ card_id: number; given: string; n: number }, []>(
      `SELECT card_id, given, COUNT(*) AS n
       FROM reviews
       WHERE quality < 3 AND given IS NOT NULL AND given <> ''
       GROUP BY card_id, given
       ORDER BY n DESC`,
    )
    .all();

  // What to *show* for a card. A katakana card's answer is its romaji, and "shi
  // vs tsu" is not the confusion — the glyphs are, so the front wins when it has
  // Japanese on it.
  const answerOf = new Map<number, string>();
  const shownOf = new Map<number, string>();
  for (const r of rows) {
    const answer = parseCached<CardBack>(r.back, {} as CardBack).answer;
    const front = parseCached<CardFront>(r.front, {} as CardFront);
    answerOf.set(r.id, answer);
    shownOf.set(r.id, front.jp && front.jp.length <= 12 ? front.jp : answer);
  }

  const used = new Set<number>();
  const clusters: TroubleCluster[] = [];

  for (const row of rows) {
    if (used.has(row.id) || clusters.length >= limit) continue;
    const answer = answerOf.get(row.id) ?? '';
    const wrong = confusions.find((c) => c.card_id === row.id)?.given;

    const partner = wrong
      ? rows.find(
          (o) =>
            o.id !== row.id &&
            !used.has(o.id) &&
            o.kind === row.kind &&
            answerOf.get(o.id) === wrong,
        )
      : undefined;

    const items = [shownOf.get(row.id) ?? answer];
    if (partner) items.push(shownOf.get(partner.id) ?? '');
    else if (wrong && row.kind !== 'vocab') items.push(wrong);
    const shownItems = items.filter(Boolean).slice(0, 2);

    const cardIds = [row.id, ...(partner ? [partner.id] : [])];
    for (const id of cardIds) used.add(id);

    const lapses = row.lapses + (partner?.lapses ?? 0);
    const reason = row.reason ?? partner?.reason ?? null;

    let label = 'Keeps slipping';
    if (shownItems.length > 1) {
      label = row.kind === 'kana' ? 'The mirrored pair' : 'These two swap places';
    }
    const detail =
      shownItems.length > 1
        ? `Failed ${lapses}× between them — you have answered one with the other.`
        : `Failed ${lapses}×.`;

    clusters.push({
      key: cardIds.join('-'),
      items: shownItems,
      label,
      detail,
      lapses,
      cardIds,
      reason: reason ? (REASON_LABELS[reason] ?? reason) : null,
    });
  }

  return clusters;
}
