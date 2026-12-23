import type { AnalyzedToken } from './tokenize';

/**
 * Negation in the lyric. Tense and politeness do not change what a word means,
 * so the dictionary gloss is still true for 見えた; ない makes it false, and the
 * card has to say so.
 */

/** Does this chunk carry a negative auxiliary? */
export function isNegated(token: Pick<AnalyzedToken, 'grammar'>): boolean {
  return token.grammar.some((note) => note.key === 'negative');
}
