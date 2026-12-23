import { rollJackpot } from '../../../../shared/xp';

/**
 * Conditions for a 大当たり roll. Kept separate from `verdictFor` so the
 * verdict stays pure: the caller decides whether a roll may happen and passes
 * the outcome in, while `verdictFor` still forces an ineligible jackpot false.
 */
export interface JackpotRollConditions {
  /** The app judged the answer (a pick or typed check), not a self-grade. */
  checked: boolean;
  correct: boolean;
  /** Romaji was shown on this card at any point before the verdict. */
  peeked: boolean;
  /** The queue supplied reward data for this card. */
  hasJackpot: boolean;
}

export function shouldRollJackpot(conditions: JackpotRollConditions): boolean {
  return (
    conditions.checked &&
    conditions.correct &&
    !conditions.peeked &&
    conditions.hasJackpot
  );
}

export interface JackpotRollOptions {
  /** Injected RNG so tests and the dev override are deterministic. */
  rand?: () => number;
  /** Dev-only forced win (`?jackpot=1`); must be false in production. */
  force?: boolean;
}

/**
 * Once-per-card roll guard.
 *
 * A card gets at most one decision for the whole session: a wrong, peeked or
 * self-graded verdict caches `false` too, so a retry can never re-roll the same
 * card. `rand` is only called when the card is actually eligible.
 */
export class JackpotRolls {
  private readonly decided = new Map<number, boolean>();

  reset(): void {
    this.decided.clear();
  }

  roll(
    cardId: number,
    conditions: JackpotRollConditions,
    options: JackpotRollOptions = {},
  ): boolean {
    const previous = this.decided.get(cardId);
    if (previous !== undefined) return previous;
    const eligible = shouldRollJackpot(conditions);
    const won =
      eligible &&
      (options.force === true || rollJackpot(options.rand ?? Math.random));
    this.decided.set(cardId, won);
    return won;
  }

  decidedFor(cardId: number): boolean {
    return this.decided.has(cardId);
  }
}
