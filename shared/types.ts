// Shared between server and web. Keep it free of runtime imports.

import type { XpSummary } from './xp';

export type CardKind =
  | 'vocab'
  | 'recall'
  | 'grammar'
  | 'listening'
  | 'kana'
  | 'kanji';

export interface FuriganaSegment {
  /** Chunk of the surface form (may be kanji, kana, or punctuation). */
  text: string;
  /** Reading shown above `text`. Empty when `text` needs no annotation. */
  ruby: string;
}

export interface Token {
  idx: number;
  surface: string;
  /** Reading of the surface form, in hiragana. */
  reading: string;
  romaji: string;
  /** Dictionary form (辞書形). Equal to surface for non-inflecting words. */
  baseForm: string;
  baseReading: string;
  pos: string;
  posDetail: string;
  /** Inflection info from the tokenizer, when the token is conjugated. */
  conjugation?: string;
  furigana: FuriganaSegment[];
  /** True when the token is punctuation/whitespace and should not be studied. */
  filler: boolean;
  entry?: DictEntryLite;
  /** 0..100 — how worth memorising this word is for a learner. */
  priority: number;
}

export interface DictEntryLite {
  id: string;
  headword: string;
  reading: string;
  common: boolean;
  /** Lower is more frequent; null when unranked. */
  freqRank: number | null;
  senses: DictSense[];
  jlpt: number | null;
  /** The dictionary's kanji spelling, when `headword` is the kana the word is usually written in. */
  kanjiForm?: string;
}

export interface DictSense {
  pos: string[];
  glosses: string[];
  misc: string[];
  info: string[];
}

export interface SongLine {
  id: number;
  idx: number;
  text: string;
  /** Milliseconds into the track, or null when the song has no timings. */
  timeMs: number | null;
  verseIdx: number;
  tokens: Token[];
  analysis?: LineAnalysis;
}

export interface LineAnalysis {
  translation: string | null;
  literal: string | null;
  notes: GrammarNote[];
  provider: string | null;
  /** AI segmentation of the line. Empty when only the local parse exists. */
  chunks: AiChunk[];
}

/**
 * One coloured piece of a line: a word or set expression, with its own reading,
 * meaning and explanation. This is the unit the learner reads and taps.
 */
export interface AiChunk {
  text: string;
  /** Reading in hiragana. Empty for punctuation or latin text. */
  reading: string;
  romaji: string;
  furigana: FuriganaSegment[];
  /**
   * Palette slot for the grammar role, from ROLE_CATEGORIES in shared/roles.ts.
   * -1 = uncoloured, i.e. punctuation or latin text with nothing to study.
   *
   * Renderers derive the slot from `role` instead of reading this, so chunks
   * analysed before hue meant anything still colour correctly; the sign is what
   * they take from here.
   */
  colorIdx: number;
  /** Grammatical role in plain English, e.g. "noun (topic)", "verb, past". */
  role: string;
  /** Short meaning of this piece on its own. */
  meaning: string;
  /** Why it is in this form, what it does in the sentence, slang, contractions. */
  explanation: string;
  /**
   * Whether the reading matches a dictionary entry for this surface.
   * 'verified'   — a JMdict entry has exactly this reading.
   * 'unverified' — the surface is in the dictionary but with other readings.
   * 'unknown'    — not in the dictionary (name, coinage, inflected phrase).
   */
  readingCheck: 'verified' | 'unverified' | 'unknown';
}

export interface GrammarNote {
  /**
   * Stable key for the pattern. Cards are keyed by song *and* this, since the
   * card's example is one of that song's lines.
   */
  key: string;
  pattern: string;
  explanation: string;
  jlpt: number | null;
}

/** A lyric database the app can search and import from. */
export type LyricProviderId = 'lrclib' | 'netease';

/** Where a song's lyrics came from: a provider, or the user's own paste. */
export type LyricSource = LyricProviderId | 'paste';

export interface Song {
  id: number;
  title: string;
  artist: string;
  /** Ruby for the title, when it contains Japanese script. */
  titleFurigana: FuriganaSegment[] | null;
  titleRomaji: string | null;
  artistFurigana: FuriganaSegment[] | null;
  artistRomaji: string | null;
  album: string | null;
  source: LyricSource;
  /**
   * Anything the user pasted to help the model: an interview, a fan reading,
   * the plot of the anime it belongs to. Null when they gave none.
   */
  context: string | null;
  youtubeId: string | null;
  durationMs: number | null;
  /** Favourited songs lead the setlist and sort first in the library. */
  favourite: boolean;
  synced: boolean;
  analyzed: boolean;
  createdAt: string;
  lineCount: number;
  verseCount: number;
}

export interface SongDetail extends Song {
  lines: SongLine[];
  progress: VerseProgress[];
}

export interface VerseProgress {
  verseIdx: number;
  state: 'new' | 'in_progress' | 'done';
  linesDone: number;
  lineCount: number;
}

export interface Card {
  id: number;
  kind: CardKind;
  songId: number | null;
  songTitle: string | null;
  /** The words row this card studies; null for kana, listening and grammar. */
  wordId?: number | null;
  /** The lyric line this card was built from, when it has one. */
  lineId?: number | null;
  front: CardFront;
  back: CardBack;
  srs: SrsState;
}

export interface CardFront {
  prompt: string;
  /** Japanese text to display with furigana, when applicable. */
  jp?: string;
  furigana?: FuriganaSegment[];
  romaji?: string;
  /** Recall: the English meaning the user answers in Japanese. */
  meaning?: string;
  audio?: { youtubeId: string; startMs: number; endMs: number } | null;
}

export interface CardBack {
  answer: string;
  reading?: string;
  romaji?: string;
  /** Ruby for `answer`. Required whenever the answer contains kanji. */
  furigana?: FuriganaSegment[];
  glosses?: string[];
  note?: string;
  lineTranslation?: string;
  mnemonic?: string | null;
}

export interface SrsState {
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  dueAt: string;
  leech: boolean;
  suspended: boolean;
}

/** Interval in days each passing grade would set, shown on the buttons. Again repeats in the session. */
export interface GradePreview {
  hard: number;
  good: number;
  easy: number;
}

/**
 * What GET /review/queue answers with: the session's cards plus the multiple-
 * choice options they need. `kana` is optional so an older server or cached
 * session still works — those kana cards fall back to the plain reveal.
 */
/** The lyric a card is about, taken apart word by word for the answer side. */
export interface ReviewLine {
  songId: number;
  text: string;
  analysis: LineAnalysis;
}

export interface ReviewQueue {
  cards: Card[];
  /** The combo the last session ended on, which this one carries on. */
  combo?: number;
  listening: Record<number, string[]>;
  /** Kana: romaji look-alikes on offer, the right one among them. */
  kana?: Record<number, string[]>;
  /** Vocab: English meanings on offer, the right one (back.answer) among them. */
  vocab?: Record<number, string[]>;
  previews: Record<number, GradePreview>;
  /** Word-card reward data for cards that have a word_id. */
  jackpots: Record<number, JackpotWord>;
  /** By line id. Lines the model has not read yet are left out. */
  lines?: Record<number, ReviewLine>;
}

export interface ReviewGrade {
  cardId: number;
  /** SM-2 quality 0..5. <3 counts as a lapse. */
  quality: number;
  ms: number;
}

export interface Stats {
  totalCards: number;
  /** Due cards a plain session serves, so without recall cards. Those are in `dueByKind`. */
  dueNow: number;
  newCards: number;
  learned: number;
  mature: number;
  leeches: number;
  streakDays: number;
  reviewsToday: number;
  accuracy7d: number | null;
  /** Accuracy over the seven days before that, for a week-on-week comparison. */
  accuracyPrev7d: number | null;
  songs: number;
  /** Distinct vocabulary words answered correctly at least once. */
  wordsKnown: number;
  /** How many cards of each kind are due right now. Drives Today's setlist. */
  dueByKind: Partial<Record<CardKind, number>>;
  /** Reviews per day for the last seven local days, oldest first. */
  dailyReviews: number[];
  /** Reviews per week for the last 52 weeks, oldest first. */
  weeklyReviews: number[];
  /** Seconds of song playback logged this week, one entry per day, oldest first. */
  dailyListenSec: number[];
  /** Highest combo ever recorded in xp_events. */
  bestCombo: number;
  /** The combo still running, 0 after a miss. */
  combo: number;
  /** Cumulative XP and where it places the learner on the level curve. */
  xp: XpSummary;
}

/** A lyric line split around the highlighted word, ready to render with ruby. */
export interface JackpotLinePart {
  furigana: FuriganaSegment[];
  highlight: boolean;
}

/**
 * The lyric line a word came from. Optional translation: analysis may not have
 * reached the line yet. `highlight` is `word_songs.seen_as` when present — the
 * inflected or kana form the line actually wears — falling back to the lemma.
 */
export interface JackpotLine {
  id: number;
  text: string;
  furigana: FuriganaSegment[];
  parts: JackpotLinePart[];
  highlight: string;
  translation: string | null;
  romaji: string;
  songTitle: string;
  songTitleFurigana: FuriganaSegment[] | null;
}

/**
 * The 大当たり word reward: the word the learner just earned, its romaji and
 * first glosses, plus the lyric line it came from when one can be resolved.
 * Built at queue time from the database only — never from the model.
 */
export interface JackpotWord {
  lemma: string;
  reading: string;
  romaji: string;
  furigana: FuriganaSegment[];
  glosses: string[];
  line: JackpotLine | null;
}

/**
 * One song's line-by-line knowledge, for the song map on Progress.
 *
 * `cells` is one entry per line in order: -1 when nothing anchored to the line
 * has been studied, otherwise a 0..100 mastery, and `trouble` marks the lines
 * that keep failing whatever their mastery says.
 */
export interface SongMapRow {
  songId: number;
  title: string;
  titleFurigana: FuriganaSegment[] | null;
  artist: string;
  lineCount: number;
  cells: { lineId: number; mastery: number; trouble: boolean; timeMs: number | null }[];
  /** Mean mastery across the whole song, 0..100. */
  percent: number;
}

/** A named pair of things the user keeps confusing, with a one-tap drill. */
export interface TroubleCluster {
  key: string;
  /** The confusable items themselves, e.g. ["シ", "ツ"]. */
  items: string[];
  label: string;
  detail: string;
  lapses: number;
  cardIds: number[];
  /** What the user said was going wrong, when they told us. */
  reason: string | null;
}

/** Preset answers to "what's going wrong?", shown after a card keeps lapsing. */
export type CardReasonKind =
  | 'looks-like-another'
  | 'cannot-hear'
  | 'meaning'
  | 'reading'
  | 'other';

export interface MistakePattern {
  kind: string;
  detail: string;
  count: number;
  lastSeen: string;
  examples: MistakeExample[];
}

/** An example on the mistakes report, with its reading attached. */
export interface MistakeExample {
  text: string;
  romaji: string;
}

/**
 * One generated usage example for a word or phrase.
 *
 * Furigana and romaji are built locally from the sentence, the same way lyric
 * lines are, so an example is readable by someone who reads no kanji.
 */
export interface WordExample {
  jp: string;
  furigana: FuriganaSegment[];
  romaji: string;
  english: string;
  /** Register, nuance, or why this form was used. Optional. */
  note: string | null;
}

/**
 * Memory hooks for one kanji, in the WaniKani mould: one for what it means, one
 * for how it sounds. Generated once per character and cached, since 言 is the
 * same 言 in every word it appears in.
 */
export interface KanjiMnemonic {
  char: string;
  /** Hook for the meaning, built from the shape or the parts. */
  meaning: string;
  /** Hook for the reading, built around its actual sound. */
  reading: string;
  /** The reading the hook uses, so it is never shown as explaining all of them. */
  readingKey: string;
}

/** A question the user asked about a word, and the answer, both cached. */
export interface WordQuestion {
  question: string;
  answer: string;
  createdAt: string;
}

export interface LlmStatus {
  provider: 'gateway' | 'none';
  available: boolean;
  detail: string;
}
