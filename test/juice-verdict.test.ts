import { describe, expect, test } from 'bun:test';
import { initialJuice, type JuiceState } from '../web/src/lib/juice/combo';
import { verdictFor } from '../web/src/lib/juice/verdict';
import {
  xpFor,
  CORRECT_XP,
  COMBO_BONUS_XP,
  PEEKED_XP,
  SELF_XP,
  WRONG_XP,
  FEVER_MULTIPLIER,
  JACKPOT_BONUS_XP,
} from '../shared/xp';

function state(combo: number, fever = false): JuiceState {
  return { combo, best: combo, fever, xp: 0 };
}

describe('juice verdict', () => {
  test('picked right is checked, builds combo and facts.combo is post-answer', () => {
    const out = verdictFor({ kind: 'pick', correct: true }, false, state(2));
    expect(out.facts.mode).toBe('checked');
    expect(out.facts.correct).toBe(true);
    expect(out.facts.peeked).toBe(false);
    expect(out.facts.combo).toBe(3);
    expect(out.facts.fever).toBe(false);
    expect(out.facts.jackpot).toBe(false);
    expect(out.result.state.combo).toBe(3);
    expect(out.event.xp).toBe(
      CORRECT_XP + COMBO_BONUS_XP * 3,
    );
    expect(out.event.xp).toBe(xpFor(out.facts));
  });

  test('picked wrong is checked, breaks combo and pays wrong XP', () => {
    const out = verdictFor({ kind: 'pick', correct: false }, false, state(4));
    expect(out.facts.mode).toBe('checked');
    expect(out.facts.correct).toBe(false);
    expect(out.facts.combo).toBe(0);
    expect(out.result.state.combo).toBe(0);
    expect(out.result.comboBroken).toBe(true);
    expect(out.event.xp).toBe(WRONG_XP);
  });

  test('typed right and wrong match the app verdict', () => {
    const right = verdictFor({ kind: 'typed', correct: true }, false, state(0));
    expect(right.facts.mode).toBe('checked');
    expect(right.facts.correct).toBe(true);
    expect(right.facts.combo).toBe(1);
    expect(right.result.state.combo).toBe(1);
    expect(right.event.xp).toBe(CORRECT_XP + COMBO_BONUS_XP);

    const wrong = verdictFor({ kind: 'typed', correct: false }, false, state(2));
    expect(wrong.facts.correct).toBe(false);
    expect(wrong.result.state.combo).toBe(0);
    expect(wrong.result.comboBroken).toBe(false);
    expect(wrong.event.xp).toBe(WRONG_XP);
  });

  test('peeked holds combo and pays 5, even after turning peek off', () => {
    const out = verdictFor({ kind: 'pick', correct: true }, true, state(4));
    expect(out.facts.mode).toBe('checked');
    expect(out.facts.peeked).toBe(true);
    expect(out.facts.combo).toBe(4);
    expect(out.facts.fever).toBe(false);
    expect(out.result.state.combo).toBe(4);
    expect(out.result.state.fever).toBe(false);
    expect(out.result.feverStarted).toBe(false);
    expect(out.event.xp).toBe(PEEKED_XP);
  });

  test('peeked wrong still breaks combo because the app checked it', () => {
    const out = verdictFor({ kind: 'typed', correct: false }, true, state(3));
    expect(out.facts.combo).toBe(0);
    expect(out.result.state.combo).toBe(0);
    expect(out.result.comboBroken).toBe(true);
    expect(out.event.xp).toBe(WRONG_XP);
  });

  test('self grades pay 5 and hold combo and fever', () => {
    const right = verdictFor({ kind: 'self', quality: 5 }, false, state(3));
    expect(right.facts.mode).toBe('self');
    expect(right.facts.correct).toBe(true);
    expect(right.facts.combo).toBe(3);
    expect(right.result.state.combo).toBe(3);
    expect(right.event.xp).toBe(SELF_XP);

    const wrong = verdictFor({ kind: 'self', quality: 0 }, false, state(3));
    expect(wrong.facts.mode).toBe('self');
    expect(wrong.facts.correct).toBe(false);
    expect(wrong.facts.combo).toBe(3);
    expect(wrong.result.state.combo).toBe(3);
    expect(wrong.result.comboBroken).toBe(false);
    expect(wrong.event.xp).toBe(SELF_XP);

    const inFever = verdictFor({ kind: 'self', quality: 4 }, true, state(5, true));
    expect(inFever.facts.fever).toBe(true);
    expect(inFever.result.state.fever).toBe(true);
    expect(inFever.result.state.combo).toBe(5);
    expect(inFever.event.xp).toBe(SELF_XP);
  });

  test('fever starts when the checked combo reaches 5', () => {
    const out = verdictFor({ kind: 'pick', correct: true }, false, state(4));
    expect(out.facts.combo).toBe(5);
    expect(out.facts.fever).toBe(true);
    expect(out.result.state.combo).toBe(5);
    expect(out.result.state.fever).toBe(true);
    expect(out.result.feverStarted).toBe(true);
    expect(out.event.xp).toBe((CORRECT_XP + COMBO_BONUS_XP * 5) * FEVER_MULTIPLIER);
  });

  test('facts.combo is post-answer when continuing inside fever', () => {
    const out = verdictFor({ kind: 'typed', correct: true }, false, state(7, true));
    expect(out.facts.combo).toBe(8);
    expect(out.facts.fever).toBe(true);
    expect(out.event.xp).toBe(
      (CORRECT_XP + COMBO_BONUS_XP * 8) * FEVER_MULTIPLIER,
    );
  });

  test('initial state through a verdict counts the answer', () => {
    const out = verdictFor({ kind: 'pick', correct: true }, false, initialJuice());
    expect(out.facts.combo).toBe(1);
    expect(out.result.state).toEqual({ combo: 1, best: 1, fever: false, xp: 12 });
  });

  test('jackpot pays +50 only for a checked, correct, unpeeked answer', () => {
    const pick = verdictFor({ kind: 'pick', correct: true }, false, state(2), true);
    expect(pick.facts.jackpot).toBe(true);
    expect(pick.event.jackpot).toBe(true);
    expect(pick.event.xp).toBe(
      CORRECT_XP + COMBO_BONUS_XP * 3 + JACKPOT_BONUS_XP,
    );
    expect(pick.event.xp).toBe(xpFor(pick.facts));

    const typed = verdictFor({ kind: 'typed', correct: true }, false, state(0), true);
    expect(typed.facts.jackpot).toBe(true);
    expect(typed.event.xp).toBe(
      CORRECT_XP + COMBO_BONUS_XP + JACKPOT_BONUS_XP,
    );

    const wanted = verdictFor({ kind: 'pick', correct: true }, false, state(4), false);
    expect(wanted.facts.jackpot).toBe(false);
    expect(wanted.event.xp).toBe(
      (CORRECT_XP + COMBO_BONUS_XP * 5) * FEVER_MULTIPLIER,
    );
  });

  test('jackpot is forced false for wrong, peeked and self answers', () => {
    const wrong = verdictFor({ kind: 'pick', correct: false }, false, state(2), true);
    expect(wrong.facts.jackpot).toBe(false);
    expect(wrong.event.jackpot).toBe(false);
    expect(wrong.event.xp).toBe(WRONG_XP);

    const wrongTyped = verdictFor({ kind: 'typed', correct: false }, false, state(2), true);
    expect(wrongTyped.facts.jackpot).toBe(false);
    expect(wrongTyped.event.xp).toBe(WRONG_XP);

    const peeked = verdictFor({ kind: 'pick', correct: true }, true, state(2), true);
    expect(peeked.facts.jackpot).toBe(false);
    expect(peeked.event.jackpot).toBe(false);
    expect(peeked.event.xp).toBe(PEEKED_XP);

    const self = verdictFor({ kind: 'self', quality: 5 }, false, state(2), true);
    expect(self.facts.jackpot).toBe(false);
    expect(self.event.jackpot).toBe(false);
    expect(self.event.xp).toBe(SELF_XP);
  });
});
