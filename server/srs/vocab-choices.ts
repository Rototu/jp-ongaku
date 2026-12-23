import { getDb } from '../db';
import type { Card } from '../../shared/types';

/**
 * Multiple-choice meanings for vocabulary cards.
 *
 * A vocabulary card asks what the word means, not how it is read: its word is
 * shown with furigana, and the answer is picked from four English meanings.
 * Options are assembled at queue time from the library's own words, with
 * distractors taken from the same song and part of speech first.
 */

export interface VocabCandidate {
  id: number;
  pos: string | null;
  glosses: string[];
  songIds: number[];
}

export interface VocabTarget {
  /** The right option, already capped to the same number of glosses. */
  answer: string;
  /** Every gloss of the target word, used to reject synonyms as distractors. */
  glosses: string[];
  pos?: string | null;
  songIds?: number[];
  wordId?: number | null;
}

export interface VocabCardMeta {
  id: number;
  wordId: number | null;
  songId: number | null;
}

/** How many glosses an option may show, for both the answer and distractors. */
const MAX_GLOSSES = 3;

/**
 * A gloss folded for comparison: lower case, trimmed, without parentheses or a
 * leading "to". Two words with the same folded gloss are the same answer.
 */
export function normalizeGloss(gloss: string): string {
  return gloss
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^to\s+/, '')
    .trim();
}

/** The shared option string for a word's glosses: at most three, joined. */
export function capGlossAnswer(glosses: string[]): string {
  return glosses
    .map((gloss) => gloss.trim())
    .filter(Boolean)
    .slice(0, MAX_GLOSSES)
    .join('; ');
}

/**
 * Whether two translations are close enough that offering both is unfair.
 *
 * Songs repeat themselves, and a chorus line translated twice comes back as "I
 * can't see it" and "I cannot see it" — two options that are both right, on a
 * card that only accepts one. Meanings are compared the same way.
 */
export function tooAlike(a: string, b: string): boolean {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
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

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function glossSet(glosses: string[]): Set<string> {
  return new Set(
    glosses
      .map(normalizeGloss)
      .filter((gloss) => gloss.length > 0),
  );
}

function sharesGloss(a: Set<string>, b: Set<string>): boolean {
  for (const gloss of a) if (b.has(gloss)) return true;
  return false;
}

function answerKey(answer: string): string {
  return answer.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The right meaning plus up to three safe distractors, shuffled.
 *
 * Returns an empty array when there is not even one safe distractor — the
 * client then falls back to the plain reveal rather than asking a question
 * with no wrong answers. The right answer is always present exactly once.
 */
export function vocabChoices(
  target: VocabTarget,
  candidates: VocabCandidate[],
  rand: () => number = Math.random,
): string[] {
  const answer = capGlossAnswer(target.glosses);
  const right = answer || target.answer.trim();
  if (!right) return [];

  const targetGlosses = glossSet(
    target.glosses.length > 0 ? target.glosses : target.answer.split(/;\s*/),
  );
  const targetKey = answerKey(right);
  const sameSong = new Set(target.songIds ?? []);

  const ranked = shuffle(candidates, rand)
    .map((candidate) => {
      const candidateAnswer = capGlossAnswer(candidate.glosses);
      const songMatch = candidate.songIds.some((id) => sameSong.has(id));
      const posMatch =
        !!target.pos && !!candidate.pos && target.pos === candidate.pos;
      // Same song first, then same part of speech, then anything else.
      const score = (songMatch ? 0 : 2) + (posMatch ? 0 : 1);
      return { candidate, candidateAnswer, score };
    })
    .sort((a, b) => a.score - b.score);

  const picked: string[] = [];
  const pickedKeys = new Set<string>([targetKey]);
  const pickedGlosses: Set<string>[] = [];

  for (const { candidate, candidateAnswer } of ranked) {
    if (picked.length >= 3) break;
    if (!candidateAnswer) continue;
    if (candidate.id === target.wordId) continue;

    const candidateKey = answerKey(candidateAnswer);
    if (pickedKeys.has(candidateKey)) continue;
    if (tooAlike(candidateAnswer, right)) continue;
    if (picked.some((option) => tooAlike(candidateAnswer, option))) continue;

    const candidateGlosses = glossSet(candidate.glosses);
    if (candidateGlosses.size === 0) continue;
    if (sharesGloss(candidateGlosses, targetGlosses)) continue;
    if (pickedGlosses.some((set) => sharesGloss(candidateGlosses, set)))
      continue;

    picked.push(candidateAnswer);
    pickedKeys.add(candidateKey);
    pickedGlosses.push(candidateGlosses);
  }

  if (picked.length === 0) return [];
  return shuffle([right, ...picked], rand);
}

function parseStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function parseSongIds(raw: string | null): number[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => Number(part))
    .filter((id) => Number.isFinite(id));
}

/**
 * Builds the `vocab` map for GET /review/queue in two batched reads.
 *
 * Every card's right answer is rewritten to the exact capped option string the
 * client compares against, so the stored answer and the painted option cannot
 * drift apart when a card has more than three glosses.
 */
export function buildVocabChoices(
  cards: Card[],
  rand: () => number = Math.random,
): Record<number, string[]> {
  const vocabCards = cards.filter((card) => card.kind === 'vocab');
  if (vocabCards.length === 0) return {};
  const db = getDb();

  const metaRows = db
    .query<
      { id: number; word_id: number | null; song_id: number | null },
      []
    >(
      `SELECT id, word_id, song_id FROM cards
       WHERE kind = 'vocab'`,
    )
    .all();
  const metaById = new Map<number, VocabCardMeta>();
  for (const row of metaRows) {
    metaById.set(row.id, {
      id: row.id,
      wordId: row.word_id,
      songId: row.song_id,
    });
  }

  const words = db
    .query<
      {
        id: number;
        pos: string | null;
        glosses: string;
        song_ids: string | null;
      },
      []
    >(
      `SELECT w.id, w.pos, w.glosses,
              (SELECT GROUP_CONCAT(ws.song_id)
                 FROM word_songs ws WHERE ws.word_id = w.id) AS song_ids
       FROM words w
       ORDER BY w.id`,
    )
    .all();

  const candidates: VocabCandidate[] = [];
  const wordById = new Map<number, VocabCandidate>();
  for (const row of words) {
    const candidate: VocabCandidate = {
      id: row.id,
      pos: row.pos,
      glosses: parseStringArray(row.glosses),
      songIds: parseSongIds(row.song_ids),
    };
    wordById.set(candidate.id, candidate);
    if (capGlossAnswer(candidate.glosses)) candidates.push(candidate);
  }

  const out: Record<number, string[]> = {};
  for (const card of vocabCards) {
    const meta = metaById.get(card.id);
    const wordId = meta?.wordId ?? null;
    const songId = meta?.songId ?? card.songId ?? null;
    const targetWord = wordId !== null ? wordById.get(wordId) : undefined;

    const targetGlosses =
      card.back.glosses && card.back.glosses.length > 0
        ? card.back.glosses
        : card.back.answer.split(/;\s*/).filter(Boolean);
    const right = capGlossAnswer(targetGlosses) || card.back.answer.trim();
    if (!right) continue;

    const options = vocabChoices(
      {
        answer: right,
        glosses: targetGlosses,
        pos: targetWord?.pos ?? null,
        songIds: songId !== null ? [songId] : [],
        wordId,
      },
      candidates,
      rand,
    );
    if (options.length === 0) continue;
    // The client's comparison is against back.answer, so it must be the exact
    // string the right option was built from.
    card.back.answer = right;
    out[card.id] = options;
  }
  return out;
}
