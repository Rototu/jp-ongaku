import { xpFor } from '../../../../shared/xp';
import type { AnswerMode, XpFacts } from '../../../../shared/xp';
import { reduceJuice } from './combo';
import type { JuiceEvent, JuiceResult, JuiceState } from './combo';

/**
 * How the card was answered. A pick and a typed check are app-judged
 * (`checked`); "Show answer" self-grades are judged by the user.
 */
export type VerdictSource =
  | { kind: 'pick'; correct: boolean }
  | { kind: 'typed'; correct: boolean }
  | { kind: 'self'; quality: number };

export interface VerdictOutcome {
  event: JuiceEvent;
  facts: XpFacts;
  result: JuiceResult;
}

/**
 * Pure verdict for one answer: decides checked vs self, applies the sticky
 * peek flag, runs the combo/fever reducer and builds the XP facts the server
 * also reads. `facts.combo` and `facts.fever` are the values AFTER this answer.
 *
 * The reducer does not depend on XP to choose the next combo, so the facts are
 * built from a zero-XP pass first, priced with `xpFor`, then applied once.
 */
export function verdictFor(
  source: VerdictSource,
  peekedEver: boolean,
  juice: JuiceState,
  jackpotWon = false,
): VerdictOutcome {
  const mode: AnswerMode = source.kind === 'self' ? 'self' : 'checked';
  const correct =
    source.kind === 'self' ? source.quality >= 3 : source.correct;
  // Pure guardrail: a jackpot only ever counts for an app-checked, correct,
  // unpeeked answer, whatever the caller rolled.
  const jackpot = jackpotWon && mode === 'checked' && correct && !peekedEver;
  const base: JuiceEvent = {
    type: 'answer',
    mode,
    correct,
    peeked: peekedEver,
    jackpot,
    xp: 0,
  };
  const preview = reduceJuice(juice, base);
  const facts: XpFacts = {
    mode,
    correct,
    peeked: peekedEver,
    combo: preview.state.combo,
    fever: preview.state.fever,
    jackpot,
  };
  const event: JuiceEvent = { ...base, xp: xpFor(facts) };
  const result = reduceJuice(juice, event);
  return { event, facts, result };
}
