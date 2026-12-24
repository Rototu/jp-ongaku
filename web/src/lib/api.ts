import type {
  Card,
  CardKind,
  CardReasonKind,
  DictEntryLite,
  FuriganaSegment,
  KanjiMnemonic,
  LlmStatus,
  LyricProviderId,
  MistakePattern,
  ReviewQueue,
  Song,
  SongDetail,
  SongMapRow,
  Stats,
  TroubleCluster,
  WordExample,
  WordQuestion,
} from '../../../shared/types';
import type { XpFacts } from '../../../shared/xp';
import { createOutbox, type Outcome, type Outgoing } from './outbox';

export interface ApiError extends Error {
  status: number;
  payload?: unknown;
}

const UNREACHABLE = 'Could not reach the server. Check the connection and try again.';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  }).catch(() => {
    throw new Error(UNREACHABLE);
  });
  const text = await res.text();
  const payload = text ? safeJson(text) : undefined;

  if (!res.ok) {
    const message =
      (payload as { error?: string })?.error ?? `Request failed with status ${res.status}`;
    const err = new Error(message) as ApiError;
    err.status = res.status;
    err.payload = payload;
    throw err;
  }
  return payload as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { error: text.slice(0, 300) };
  }
}

/** A sleeping server does not refuse a connection, it says nothing at all. */
const SEND_TIMEOUT_MS = 8_000;
const READ_TIMEOUT_MS = 20_000;

async function deliver({ id, at, path, body }: Outgoing): Promise<Outcome> {
  try {
    const res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, id, agoMs: Date.now() - at }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (res.status >= 500) return 'failed';
    // The server speaks JSON. Anything else came from something in between.
    await res.json();
    return res.ok ? 'sent' : 'refused';
  } catch {
    return 'unreachable';
  }
}

export const outbox = createOutbox(deliver);

/**
 * Reads something that answers change, once the ones on their way have arrived.
 * If they cannot get through, this fails too: the server may be back a moment
 * later, and would serve cards that were just answered.
 */
async function readAfterSending<T>(path: string): Promise<T> {
  if (!(await outbox.flush())) throw new Error(UNREACHABLE);
  return request<T>(path, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
}

export interface Health {
  ok: boolean;
  dictionary: { available: boolean; entries: number; kanji: number; builtAt: string | null };
  llm: LlmStatus;
  katakanaDeck: number;
  enrollThreshold: number;
  /** How long the hosted database has been missing changes, 0 for not at all. Null when there is none. */
  onlineCopy: { behindMinutes: number } | null;
}

export interface SearchHit {
  provider: LyricProviderId;
  /** The provider's own id, unique only together with `provider`. */
  id: number;
  providerLabel: string;
  trackName: string;
  artistName: string;
  albumName: string | null;
  duration: number | null;
  hasSynced: boolean;
  japanese: boolean;
  lineCount: number;
  /** Where the last timestamp falls — how much of the song the lyrics cover. */
  lyricSpanSec: number | null;
  /** Where the first line lands: the tell between a single and an intro-less edit. */
  lyricStartSec: number | null;
  /** The entry's stated length disagrees with its own timings; trust the timings. */
  durationMismatch: boolean;
  /** Other entries with byte-identical lyrics, folded into this one. */
  duplicates: number;
  titleFurigana: { text: string; ruby: string }[] | null;
  titleRomaji: string | null;
  artistFurigana: { text: string; ruby: string }[] | null;
  artistRomaji: string | null;
}

/** What a pasted YouTube link told us about the song it plays. */
export interface YoutubeMeta {
  videoId: string;
  rawTitle: string;
  channel: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
  title: string;
  artist: string;
  /** How the title was split, so the UI can admit when it guessed. */
  guessedBy: 'brackets' | 'separator' | 'channel' | 'ai';
}

export interface LibrarySong extends Song {
  dueCards: number;
  totalCards: number;
}

export interface AnalysisJob {
  songId: number;
  state: 'running' | 'done' | 'failed';
  /** Lines first, then the memory hooks for every kanji in the song. */
  phase: 'lines' | 'kanji';
  done: number;
  total: number;
  linesAnalyzed: number;
  /** Lines whose AI segmentation failed validation and kept the local parse. */
  rejected: number;
  kanjiDone: number;
  kanjiTotal: number;
  error: string | null;
  startedAt: string;
}

export interface ImportResult {
  songId: number;
  lineCount: number;
  verseCount: number;
  wordsEnrolled: number;
  wordsSongOnly: number;
  grammarPoints: number;
  cardsCreated: number;
  /** Present when analysis started automatically on import. */
  analysis: AnalysisJob | null;
  /** Set when the import had to correct the source metadata, e.g. a wrong length. */
  notice?: string | null;
}

export interface AnkiExportResult {
  added: number;
  updated: number;
  decks: string[];
}

export interface SongWord {
  id: number;
  lemma: string;
  reading: string;
  romaji: string;
  furigana: { text: string; ruby: string }[];
  glosses: string[];
  jlpt: number | null;
  priority: number;
  loanword: boolean;
  enrolled: boolean;
  lapses: number;
  /** Every card for this word has been retired, so it reads as fully known. */
  retired: boolean;
  /**
   * The forms this word actually wore in the song. The stored lemma is the
   * dictionary headword, which for kana particles is a kanji the lyrics never
   * show — の is filed under 乃 — so matching a word on the page needs these.
   */
  seenAs: string[];
  /** 0..100 — how well the word is stuck. 0 for anything never answered. */
  mastery: number;
  /** When the word's soonest unretired card comes back. Null when none is due. */
  dueAt: string | null;
}

export type { GradePreview } from '../../../shared/types';

export interface TroubleLine {
  lineId: number;
  songId: number;
  songTitle: string;
  text: string;
  furigana: FuriganaSegment[];
  romaji: string;
  timeMs: number | null;
  lapses: number;
  cardIds: number[];
}

/**
 * Identifies the word an examples or question request is about.
 *
 * `term` and `reading` are the cache key; the rest is context that sharpens the
 * answer — the sense already shown, the line it was tapped in, and the song, so
 * the user's own notes about that song are taken into account.
 */
export interface WordRefInput {
  term: string;
  reading?: string;
  meaning?: string;
  lineText?: string;
  songId?: number;
}

export interface KanjiInfo {
  char: string;
  meanings: string[];
  on: string[];
  kun: string[];
  grade: number | null;
  strokes: number | null;
  /** Memory hooks, once they have been generated for this character. */
  mnemonic?: KanjiMnemonic | null;
}

export const api = {
  health: () => request<Health>('/health'),

  search: (q: string, artist?: string, durationSec?: number | null) =>
    request<{ hits: SearchHit[]; error?: string }>(
      `/search?q=${encodeURIComponent(q)}${artist ? `&artist=${encodeURIComponent(artist)}` : ''}` +
        `${durationSec ? `&duration=${Math.round(durationSec)}` : ''}`,
    ),

  /** Reads a YouTube link and returns lyric candidates ranked against its length. */
  resolveYoutube: (url: string) =>
    request<{ video: YoutubeMeta; hits: SearchHit[]; error?: string }>(
      `/youtube/resolve?url=${encodeURIComponent(url)}`,
    ),

  importHit: (hit: Pick<SearchHit, 'provider' | 'id'>, youtubeId?: string, context?: string) =>
    request<ImportResult>('/songs/import', {
      method: 'POST',
      body: JSON.stringify({ provider: hit.provider, id: hit.id, youtubeId, context }),
    }),

  importPasted: (input: {
    title: string;
    artist: string;
    album?: string;
    lyrics: string;
    youtubeId?: string;
    context?: string;
  }) => request<ImportResult>('/songs/import', { method: 'POST', body: JSON.stringify(input) }),

  songs: () => readAfterSending<{ songs: LibrarySong[] }>('/songs'),
  song: (id: number) => request<SongDetail>(`/songs/${id}`),
  deleteSong: (id: number) => request<{ deleted: boolean }>(`/songs/${id}`, { method: 'DELETE' }),

  updateSong: (
    id: number,
    body: {
      youtubeId?: string | null;
      timings?: { idx: number; timeMs: number }[];
      /** Moves every timed line by this many ms, for lyrics timed to another cut. */
      shiftMs?: number;
      titleReading?: string;
      artistReading?: string;
      context?: string | null;
      favourite?: boolean;
    },
  ) => request<{ ok: true }>(`/songs/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  songWords: (id: number) => request<{ words: SongWord[] }>(`/songs/${id}/words`),

  /** Builds this song's Anki pack on the server and exports it on demand. */
  exportSongToAnki: (id: number) =>
    request<AnkiExportResult>(`/songs/${id}/anki-export`, { method: 'POST' }),

  /** Starts background analysis and returns the initial job status. */
  analyzeSong: (id: number, force = false) =>
    request<AnalysisJob>(`/songs/${id}/analyze${force ? '?force=1' : ''}`, { method: 'POST' }),

  analysisStatus: (id: number) =>
    request<{
      job: AnalysisJob | null;
      lines: number;
      linesAnalyzed: number;
      linesSegmented: number;
      llm: LlmStatus;
    }>(`/songs/${id}/analysis`),

  saveProgress: (id: number, verseIdx: number, linesDone: number, state: string) =>
    request<{ ok: true }>(`/songs/${id}/progress`, {
      method: 'POST',
      body: JSON.stringify({ verseIdx, linesDone, state }),
    }),

  queue: (opts: { limit?: number; songId?: number; kinds?: CardKind[]; leeches?: boolean; ahead?: boolean; spelling?: boolean } = {}) => {
    const p = new URLSearchParams();
    if (opts.limit) p.set('limit', String(opts.limit));
    if (opts.songId) p.set('songId', String(opts.songId));
    if (opts.kinds?.length) p.set('kinds', opts.kinds.join(','));
    if (opts.leeches) p.set('leeches', '1');
    if (opts.ahead) p.set('ahead', '1');
    if (opts.spelling) p.set('spelling', '1');
    return readAfterSending<ReviewQueue>(`/review/queue?${p}`);
  },

  /** Hands an answer to the outbox. `answered` in lib/session says what it does to the card. */
  grade: (cardId: number, quality: number, ms: number, given?: string, juice?: XpFacts) =>
    outbox.add(cardId, '/review/grade', { cardId, quality, ms, given, juice }),

  stats: () => readAfterSending<Stats>('/stats'),

  trouble: (songId?: number) =>
    readAfterSending<{ lines: TroubleLine[]; leeches: Card[]; clusters: TroubleCluster[] }>(
      `/trouble${songId ? `?songId=${songId}` : ''}`,
    ),

  songMap: () => readAfterSending<{ songs: SongMapRow[] }>('/songmap'),

  /** Records why a card keeps failing. Changes how the trouble list reads back. */
  cardReason: (cardId: number, reason: CardReasonKind, note?: string) =>
    outbox.add(cardId, `/cards/${cardId}/reason`, { reason, note }),

  /** Coarse playback accounting for "listening this week". Fire-and-forget. */
  logListening: (seconds: number) =>
    request<{ ok: true }>('/listening', {
      method: 'POST',
      body: JSON.stringify({ seconds }),
    }),

  mistakes: () => request<{ patterns: MistakePattern[] }>('/mistakes'),

  mnemonic: (cardId: number) =>
    request<{ mnemonic: string }>(`/cards/${cardId}/mnemonic`, { method: 'POST' }),

  /** Takes a card out of the rotation. */
  retire: (cardId: number) =>
    outbox.add(cardId, `/cards/${cardId}/suspend`, { suspended: true }),

  clearLeech: (cardId: number) =>
    request<{ ok: true }>(`/cards/${cardId}/clear-leech`, { method: 'POST' }),

  enrollWord: (wordId: number) =>
    request<{ card: Card }>(`/words/${wordId}/enroll`, { method: 'POST' }),

  /** Cached examples only — never calls a model, so it is safe on panel open. */
  wordExamples: (term: string, reading = '') =>
    request<{ examples: WordExample[] | null }>(
      `/words/examples?term=${encodeURIComponent(term)}&reading=${encodeURIComponent(reading)}`,
    ),

  generateExamples: (input: WordRefInput & { force?: boolean }) =>
    request<{ examples: WordExample[]; cached: boolean }>('/words/examples', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  wordQuestions: (term: string, reading = '') =>
    request<{ questions: WordQuestion[] }>(
      `/words/questions?term=${encodeURIComponent(term)}&reading=${encodeURIComponent(reading)}`,
    ),

  askWord: (input: WordRefInput & { question: string }) =>
    request<{ answer: string; cached: boolean }>('/words/ask', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  lookup: (term: string) =>
    request<{ entries: DictEntryLite[]; kanji: KanjiInfo[] }>(
      `/lookup?term=${encodeURIComponent(term)}`,
    ),

  /** Ruby for Japanese quoted inside prose, keyed by the string that was sent. */
  /** `songId` scopes the readings to that song's own, over the dictionary's. */
  furigana: (texts: string[], songId?: number) =>
    request<{ segments: Record<string, FuriganaSegment[]> }>('/furigana', {
      method: 'POST',
      body: JSON.stringify({ texts, songId }),
    }),

  kanjiMnemonics: (chars: string[]) =>
    request<{ mnemonics: Record<string, KanjiMnemonic> }>('/kanji/mnemonics', {
      method: 'POST',
      body: JSON.stringify({ chars }),
    }),

  seedKana: () => request<{ created: number; total: number }>('/kana/seed', { method: 'POST' }),

  settings: () =>
    request<{ settings: Record<string, string | null>; llm: LlmStatus }>('/settings'),

  saveSettings: (body: Record<string, string | null>) =>
    request<{ ok: true; llm: LlmStatus }>('/settings', { method: 'PUT', body: JSON.stringify(body) }),

  /** The whole user database as a download — an <a href>, not a fetch. */
  backupUrl: '/api/backup',

  /**
   * Replaces the user database with an uploaded backup. The server validates
   * before touching anything, so a wrong file is an error, not data loss.
   */
  restoreBackup: async (file: File): Promise<{ ok: true; version: number; songs: number; cards: number }> => {
    const res = await fetch('/api/backup/restore', { method: 'POST', body: file });
    const text = await res.text();
    const payload = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const message =
        (payload as { error?: string })?.error ?? `Restore failed with status ${res.status}`;
      const err = new Error(message) as ApiError;
      err.status = res.status;
      err.payload = payload;
      throw err;
    }
    return payload as { ok: true; version: number; songs: number; cards: number };
  },
};
