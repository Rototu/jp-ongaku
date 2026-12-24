import { previewOf, schedule } from '../../../shared/sm2';
import type { Card, GradePreview, ReviewQueue, SrsState } from '../../../shared/types';

/** A card's schedule after an answer, worked out with the server's own scheduler, so nothing waits for a reply. */
export function answered(srs: SrsState, quality: number): { srs: SrsState; preview: GradePreview } {
  const { dueAt, ...next } = schedule({ ...srs, dueAt: new Date(srs.dueAt) }, quality);
  return { srs: { ...srs, ...next, dueAt: dueAt.toISOString() }, preview: previewOf(next) };
}

/** How many cards later a missed card is asked again. Fewer when the session is nearly over. */
const REPEAT_AFTER = 10;

function repeatIndex(pos: number, total: number): number {
  return Math.min(pos + REPEAT_AFTER, total);
}

/** When Again brings the card at `pos` back, for its button. */
export function repeatLabel(pos: number, total: number): string {
  const cards = repeatIndex(pos, total) - pos;
  return cards === 1 ? 'next card' : `in ${cards} cards`;
}

/**
 * The session with the card at `pos` asked once more, on top of the cards it already had.
 *
 * It is the card as it was served, with only its schedule brought up to date. The
 * queue puts the right answer on the card to match its options, and a card read
 * anywhere else does not have it.
 */
export function withRepeat(session: ReviewQueue, pos: number, srs: SrsState, preview: GradePreview): ReviewQueue {
  const at = repeatIndex(pos, session.cards.length);
  const card = { ...session.cards[pos]!, srs };
  return {
    ...session,
    cards: [...session.cards.slice(0, at), card, ...session.cards.slice(at)],
    previews: { ...session.previews, [card.id]: preview },
  };
}

/** Whether the card at `pos` was already asked in this session. */
export function isRepeat(cards: Card[], pos: number): boolean {
  return cards.slice(0, pos).some((card) => card.id === cards[pos]?.id);
}

export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
