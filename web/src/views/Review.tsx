import "./review/phone-review.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../lib/api";
import { answered as afterAnswer, isRepeat, repeatLabel, shuffled, withRepeat } from "../lib/session";
import { usePhone } from "../lib/usePhone";
import { Furigana } from "../components/Furigana";
import { RubyText } from "../components/RubyText";
import { YouTubePlayer, type PlayerHandle } from "../components/YouTubePlayer";
import { Ring, cardsInMinutes, masteryOf } from "../components/bits";
import type {
  CardKind,
  CardReasonKind,
  JackpotWord,
  ReviewQueue,
} from "../../../shared/types";
import { JackpotCard } from "./review/JackpotCard";
import { SessionComplete } from "./review/SessionComplete";
import { AnswerZone, GhostActions, ReasonPanel } from "./review/AnswerZone";
import { PhoneCard } from "./review/PhoneCard";
import { PhoneDock } from "./review/PhoneDock";
import { useWordSheet } from "./review/LineBreakdown";
import { PhoneHeader } from "./review/PhoneHeader";
import { ReviewStage, type Milestone } from "./review/ReviewStage";
import { stageTheme, type Cue } from "../components/stage";
import { MeaningChoices } from "./review/Choices";
import { sessionLabel, kindLabel } from "./review/labels";
import { useArmed } from "./review/useArmed";
import { checkReading, type ReadingCheck } from "../../../shared/kana";
import { CardQuestion, promptForCard } from "./review/question";
import { selfFacts, xpFor, type XpFacts } from "../../../shared/xp";
import {
  beatClock,
  haptic,
  initialJuice,
  isMilestone,
  JackpotRolls,
  now,
  sound,
  stageFor,
  verdictFor,
  type JuiceStage,
  type JuiceState,
  type VerdictOutcome,
  type VerdictSource,
} from "../lib/juice";

/**
 * The review runner: one card on screen, nothing else.
 *
 * Keyboard-first — space reveals, 1-4 grade — because a mouse trip per card is
 * what makes a session feel like a chore. Each grade button says what it will do
 * to the schedule, so the choice is informed. After a third miss the card stops
 * asking for an answer and asks what is going wrong instead; that answer shows
 * up on Today, next to the drill it changed.
 *
 * The card kinds' own rendering and the end-of-session screen live in ./review.
 */

type Session = ReviewQueue;

export interface ReviewOptions {
  songId?: number;
  kinds?: CardKind[];
  leeches?: boolean;
  /** Include the cards where the word is typed. */
  spelling?: boolean;
  title?: string;
  /** How many cards the session may serve. Today derives it from the time asked for. */
  limit?: number;
}

/** Cards a session asks for when the caller has no opinion. */
const DEFAULT_LIMIT = cardsInMinutes(15);

/** How long a milestone banner stays, its fade included. */
const BANNER_MS = 1700;

/** Dev-only deterministic jackpot override (`?jackpot=1`); folded away in builds. */
function devForcedJackpot(): boolean {
  return (
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("jackpot") === "1"
  );
}

export function Review({
  options,
  onDone,
  onOpenSong,
}: {
  options: ReviewOptions;
  onDone: () => void;
  onOpenSong?: (songId: number) => void;
}) {
  const phone = usePhone();
  const [session, setSession] = useState<Session | null>(null);
  const [pos, setPos] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answered, setAnswered] = useState({ correct: 0, total: 0 });
  const [learned, setLearned] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [mnemonicBusy, setMnemonicBusy] = useState(false);
  const [reason, setReason] = useState<CardReasonKind | null>(null);
  /** The reading typed on this card, and its comparison against the truth. */
  const [typedRaw, setTypedRaw] = useState<string | null>(null);
  const [typedCheck, setTypedCheck] = useState<ReadingCheck | null>(null);
  const [player, setPlayer] = useState<PlayerHandle | null>(null);
  const [peek, setPeek] = useState(false);
  /** A listening card's lyric, shown before the answer. Not a peek: it costs no XP and no combo. */
  const [lyricShown, setLyricShown] = useState(false);
  const [juice, setJuice] = useState<JuiceState>(() => initialJuice());
  const [comboBrokenFrom, setComboBrokenFrom] = useState<number | null>(null);
  const [comboPop, setComboPop] = useState(0);
  const [milestone, setMilestone] = useState<Milestone | null>(null);
  /** What the sloth reacts to. A miss holds until the next card. */
  const [cue, setCue] = useState<Cue | null>(null);
  /** What the answer on screen earned. A jackpot is left out, so it stays a surprise. */
  const [verdictXp, setVerdictXp] = useState<number | null>(null);
  const [sessionXp, setSessionXp] = useState(0);
  /** All-time XP when the round began. Null when it could not be read. */
  const [xpBefore, setXpBefore] = useState<number | null>(null);
  const [bestCombo, setBestCombo] = useState(0);
  /** The round as music, for the end screen: the combo after each card, 0 for a miss. */
  const [notes, setNotes] = useState<number[]>([]);
  const [recordBefore, setRecordBefore] = useState<number | null>(null);
  const [jackpot, setJackpot] = useState<JackpotWord | null>(null);
  const juiceRef = useRef<JuiceState>(initialJuice());
  const jackpotRolls = useRef(new JackpotRolls());
  const pageRef = useRef<HTMLDivElement>(null);
  // Sticky for the card: turning romaji on at any point before the verdict
  // marks this card peeked, even if it is toggled back off.
  const peekedEver = useRef(false);
  const pendingFacts = useRef<XpFacts | null>(null);
  const breakTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const milestoneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const milestoneSeq = useRef(0);
  const shownAt = useRef<number>(Date.now());
  // The position already graded or retired. A second tap can land before the next
  // card is drawn, and must not grade this one twice.
  const settledPos = useRef(-1);

  /** The banner and the falling combo belong to one answer, and must not cover the next question. */
  const endMoments = useCallback(() => {
    if (milestoneTimer.current) clearTimeout(milestoneTimer.current);
    if (breakTimer.current) clearTimeout(breakTimer.current);
    milestoneTimer.current = null;
    breakTimer.current = null;
    setMilestone(null);
    setComboBrokenFrom(null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, baseline] = await Promise.all([
        api.queue({
          limit: options.limit ?? DEFAULT_LIMIT,
          songId: options.songId,
          kinds: options.kinds,
          leeches: options.leeches,
          spelling: options.spelling,
          // A song-specific or leech drill should still run when nothing is
          // technically due — the user asked for those cards on purpose.
          ahead: !!options.songId || !!options.leeches,
        }),
        api.stats().catch(() => null),
      ]);
      setSession(res);
      setRecordBefore(baseline && (baseline.bestCombo ?? 0));
      setXpBefore(baseline && baseline.xp.total);
      setPos(0);
      settledPos.current = -1;
      setRevealed(false);
      setChosen(null);
      setAnswered({ correct: 0, total: 0 });
      setLearned(0);
      juiceRef.current = initialJuice();
      setJuice(initialJuice());
      peekedEver.current = false;
      pendingFacts.current = null;
      endMoments();
      beatClock.rest(now());
      setCue(null);
      setSessionXp(0);
      setBestCombo(0);
      setNotes([]);
      jackpotRolls.current.reset();
      setJackpot(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load cards");
    } finally {
      setLoading(false);
    }
  }, [
    options.songId,
    options.leeches,
    // The URL has no word for off, so false comes back as undefined.
    !!options.spelling,
    options.limit,
    JSON.stringify(options.kinds ?? []),
    endMoments,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  const card = session?.cards[pos] ?? null;
  const currentCardId = useRef(card?.id);
  currentCardId.current = card?.id;
  const preview = card ? session?.previews[card.id] : undefined;
  const armed = useArmed(`${pos}:${card?.id ?? "none"}:${revealed}`, phone);

  useEffect(() => {
    shownAt.current = Date.now();
    setMnemonic(null);
    setReason(null);
    setTypedRaw(null);
    setTypedCheck(null);
    setPeek(false);
    setLyricShown(false);
    setJackpot(null);
    setVerdictXp(null);
    peekedEver.current = false;
    pendingFacts.current = null;
  }, [card?.id, pos]);

  useEffect(() => {
    return () => {
      if (breakTimer.current) clearTimeout(breakTimer.current);
      if (milestoneTimer.current) clearTimeout(milestoneTimer.current);
    };
  }, []);

  // WebAudio needs a user gesture; unlock on the first pointerdown in Review.
  useEffect(() => {
    if (!phone) return;
    const unlock = () => {
      sound.unlock();
      document.removeEventListener("pointerdown", unlock, true);
    };
    document.addEventListener("pointerdown", unlock, true);
    return () => document.removeEventListener("pointerdown", unlock, true);
  }, [phone]);

  const togglePeek = useCallback(() => {
    if (!peek) peekedEver.current = true;
    setPeek(!peek);
  }, [peek]);

  // While the jackpot is open the review behind it is inert, not just covered.
  useEffect(() => {
    if (!phone) return;
    const page = pageRef.current;
    if (!page) return;
    if (jackpot) {
      page.setAttribute("inert", "");
      page.setAttribute("aria-hidden", "true");
    } else {
      page.removeAttribute("inert");
      page.removeAttribute("aria-hidden");
    }
    return () => {
      page.removeAttribute("inert");
      page.removeAttribute("aria-hidden");
    };
  }, [jackpot, phone]);

  const recordVerdict = useCallback(
    (source: VerdictSource, feedback: boolean): VerdictOutcome => {
      const previousCombo = juiceRef.current.combo;
      const checked = source.kind !== "self";
      const correct =
        source.kind === "self" ? source.quality >= 3 : source.correct;
      const cardId = card?.id;
      const reward = card && session ? session.jackpots?.[card.id] : undefined;
      // Roll once per card at the verdict; verdictFor still enforces the
      // checked + correct + unpeeked guardrail on its own.
      // A repeat never rolls: the card had its chance the first time.
      const won =
        cardId === undefined || (session && isRepeat(session.cards, pos))
          ? false
          : jackpotRolls.current.roll(
              cardId,
              {
                checked,
                correct,
                peeked: peekedEver.current,
                hasJackpot: reward !== undefined,
              },
              { rand: Math.random, force: devForcedJackpot() },
            );
      const outcome = verdictFor(
        source,
        peekedEver.current,
        juiceRef.current,
        won,
      );
      juiceRef.current = outcome.result.state;
      setJuice(outcome.result.state);
      setBestCombo((n) => Math.max(n, outcome.result.state.best));
      if (outcome.result.state.combo > previousCombo) {
        setComboPop((n) => n + 1);
        if (breakTimer.current) clearTimeout(breakTimer.current);
        breakTimer.current = null;
        setComboBrokenFrom(null);
        const combo = outcome.result.state.combo;
        if (isMilestone(combo)) {
          setMilestone({ id: ++milestoneSeq.current, combo, stage: stageFor(combo) });
          if (milestoneTimer.current) clearTimeout(milestoneTimer.current);
          milestoneTimer.current = setTimeout(() => {
            setMilestone(null);
            milestoneTimer.current = null;
          }, BANNER_MS);
        }
      }
      if (outcome.result.comboBroken) {
        if (breakTimer.current) clearTimeout(breakTimer.current);
        if (milestoneTimer.current) {
          clearTimeout(milestoneTimer.current);
          milestoneTimer.current = null;
        }
        setMilestone(null);
        setComboBrokenFrom(previousCombo);
        breakTimer.current = setTimeout(() => setComboBrokenFrom(null), 650);
      }
      if (correct) {
        const { combo } = outcome.result.state;
        const climbed = combo > previousCombo && isMilestone(combo);
        beatClock.hit(stageFor(combo), now());
        setCue({ name: climbed ? "stage" : "hit" });
      } else if (checked) {
        beatClock.rest(now());
        setCue({ name: "miss" });
      }
      if (feedback) {
        if (correct) {
          sound.correct(outcome.result.state.combo);
          haptic("correct", undefined, {
            combo: outcome.result.state.combo,
          });
        } else {
          sound.miss();
          haptic("miss", undefined, { combo: previousCombo });
        }
      }
      return outcome;
    },
    [card, session, pos],
  );

  // Listening cards play their clip as soon as they appear, but never under a
  // jackpot card that has taken over the screen.
  useEffect(() => {
    if (jackpot) return;
    if (card?.kind === "listening" && card.front.audio && player) {
      player.playClip(card.front.audio.startMs, card.front.audio.endMs);
    }
  }, [card?.id, pos, card?.kind, player, jackpot]);

  useEffect(() => {
    if (phone && jackpot && player) player.pause();
  }, [phone, jackpot, player]);

  /**
   * Moves to the next card. Every per-card piece of state resets here — a card
   * arriving with the previous one's `revealed` still set would show its answer
   * and the grade buttons before the user had a chance to think.
   */
  const advance = useCallback(() => {
    setRevealed(false);
    setChosen(null);
    setCue((last) => (last?.name === "miss" ? null : last));
    endMoments();
    setPos((p) => p + 1);
  }, [endMoments]);

  const dismissJackpot = useCallback(() => {
    setJackpot(null);
    advance();
  }, [advance]);

  // The jackpot card is phone-only. Rotating past the phone breakpoint while it
  // is open unmounts it, so close it the same way "Keep it" would rather than
  // leaving the review blocked behind a card that is no longer drawn.
  useEffect(() => {
    if (jackpot && !phone) dismissJackpot();
  }, [jackpot, phone, dismissJackpot]);

  const playClip = useCallback(() => {
    if (card?.front.audio && player) {
      player.playClip(card.front.audio.startMs, card.front.audio.endMs);
    }
  }, [card, player]);

  const retire = useCallback(() => {
    if (!card || settledPos.current === pos) return;
    settledPos.current = pos;
    api.retire(card.id);
    advance();
  }, [card, pos, advance]);

  const fetchMnemonic = async () => {
    if (!card) return;
    // It can take a while, and by then another card may be up.
    const show = (hook: string) => {
      if (currentCardId.current === card.id) setMnemonic(hook);
    };
    setMnemonicBusy(true);
    try {
      const res = await api.mnemonic(card.id);
      show(res.mnemonic);
    } catch (err) {
      show(
        err instanceof Error
          ? `Could not generate one: ${err.message}`
          : "Could not generate one",
      );
    } finally {
      setMnemonicBusy(false);
    }
  };

  /**
   * A listening card's four meanings, and which of them is right.
   *
   * The card asks what the line said, not whether the user feels they followed
   * it — so the answer here is the line's translation, and a pick is checkable
   * against it. Older sessions, and lines the analysis pass has not reached, come
   * back with no options; those fall through to a plain reveal.
   */
  const heardChoices = useMemo(
    () =>
      card?.kind === "listening" && session
        ? (session.listening[card.id] ?? [])
        : [],
    [card, session],
  );
  const heardAnswer = card?.back.lineTranslation ?? "";

  /**
   * A kana card's four romaji look-alikes, and the right reading.
   *
   * The pick turns a self-graded recognition card into a checked answer. An
   * older session with no options falls through to the plain reveal.
   */
  const kanaOptions = useMemo(
    () =>
      card?.kind === "kana" && session
        ? (session.kana?.[card.id] ?? [])
        : [],
    [card, session],
  );

  /**
   * A vocab card's four English meanings, and the right one (back.answer).
   *
   * The word is shown with furigana and the user picks what it means. Older
   * sessions with no options fall through to the plain reveal, never to a
   * reading question.
   */
  const vocabOptions = useMemo(
    () =>
      card?.kind === "vocab" && session
        ? (session.vocab?.[card.id] ?? [])
        : [],
    [card, session],
  );

  /**
   * Recall asks for the word itself, and its reading is typed rather than
   * picked. Without a reading on its back the card falls back to a plain reveal.
   */
  const typedReading = card?.back.reading ?? null;
  const isRecall = card?.kind === "recall";
  const isTypedCard = isRecall && typedReading !== null;

  /**
   * A multiple-choice card the user got wrong, which grades itself.
   *
   * Where an option was picked the card already knows the answer, so leaving all
   * four grade buttons up invites "Good" on a card that was just missed — and a
   * card graded Good is a card the schedule stops showing for weeks. Self-grading
   * is for cards where only the user can tell how close they were; it is not a
   * negotiation over an answer the card already marked wrong.
   */
  const isMultipleChoice =
    (card?.kind === "listening" && heardChoices.length > 0) ||
    (card?.kind === "kana" && kanaOptions.length > 0) ||
    (card?.kind === "vocab" && vocabOptions.length > 0);
  const repeated = session !== null && isRepeat(session.cards, pos);
  const picks = useMemo(() => {
    if (!isMultipleChoice) return [];
    let options = vocabOptions;
    if (card?.kind === "listening") options = heardChoices;
    else if (card?.kind === "kana") options = kanaOptions;
    // In a new order, so the answer is not remembered by its place.
    return repeated ? shuffled(options) : options;
  }, [card, pos, repeated, isMultipleChoice, heardChoices, kanaOptions, vocabOptions]);
  let correctChoice = card?.back.answer ?? "";
  if (card?.kind === "listening") correctChoice = heardAnswer;
  else if (card?.kind === "kana")
    correctChoice = card.back.romaji ?? card.back.answer ?? "";
  const missed =
    isMultipleChoice && chosen !== null && chosen !== correctChoice;

  /** Takes an answer on a multiple-choice card, which also reveals it. */
  const pick = useCallback(
    (option: string) => {
      if (chosen !== null) {
        setRevealed(true);
        return;
      }
      setChosen(option);
      setRevealed(true);
      if (!phone) return;
      haptic("pick");
      const outcome = recordVerdict(
        { kind: "pick", correct: option === correctChoice },
        true,
      );
      pendingFacts.current = outcome.facts;
      setVerdictXp(xpFor({ ...outcome.facts, jackpot: false }));
    },
    [chosen, phone, correctChoice, recordVerdict],
  );

  /** Checks a typed reading, which also reveals the card. */
  const submitTyped = useCallback(
    (raw: string) => {
      if (!typedReading || typedCheck) return;
      setTypedRaw(raw);
      // On a recall card the headword itself, typed through an IME, is the
      // best answer there is — it only fails a kana comparison for having kanji.
      const exact = isRecall && raw.trim() === card?.back.answer;
      const check = checkReading(typedReading, exact ? typedReading : raw);
      setTypedCheck(check);
      setRevealed(true);
      if (!phone) return;
      const outcome = recordVerdict(
        { kind: "typed", correct: check.correct },
        true,
      );
      pendingFacts.current = outcome.facts;
      setVerdictXp(xpFor({ ...outcome.facts, jackpot: false }));
    },
    [typedReading, typedCheck, isRecall, card, phone, recordVerdict],
  );

  /**
   * What this answer records in the review history: the typed reading on a
   * typed card, the picked option on a multiple-choice card.
   */
  const given = isTypedCard ? (typedRaw ?? undefined) : (chosen ?? undefined);

  const grade = useCallback(
    (quality: number, given?: string) => {
      if (!card || settledPos.current === pos || jackpot) return;
      settledPos.current = pos;
      const ms = Date.now() - shownAt.current;
      // A repeat carries its new schedule; whether it was new is the first one's to say.
      const firstAsked = session?.cards.find((c) => c.id === card.id);
      let facts: XpFacts | undefined;
      if (phone) {
        if (isMultipleChoice || isTypedCard) {
          facts = pendingFacts.current ?? undefined;
          pendingFacts.current = null;
        } else {
          // Self-graded cards reduce when graded and play nothing special.
          facts = recordVerdict({ kind: "self", quality }, false).facts;
        }
      }
      setAnswered((prev) => ({
        correct: prev.correct + (quality >= 3 ? 1 : 0),
        total: prev.total + 1,
      }));
      api.grade(card.id, quality, ms, given, facts);
      if (quality >= 3 && firstAsked?.srs.reps === 0) setLearned((n) => n + 1);
      if (quality < 3) {
        const next = afterAnswer(card.srs, quality);
        setSession((s) => s && withRepeat(s, pos, next.srs, next.preview));
      }
      setSessionXp((n) => n + xpFor(facts ?? selfFacts(quality)));
      if (facts) {
        const { combo, correct } = facts;
        setNotes((list) => [...list, correct ? Math.max(1, combo) : 0]);
      }
      const reward = phone && facts?.jackpot ? session?.jackpots?.[card.id] : undefined;
      if (reward) setJackpot(reward);
      else advance();
    },
    [
      card,
      phone,
      isMultipleChoice,
      isTypedCard,
      recordVerdict,
      advance,
      jackpot,
      session,
      pos,
    ],
  );

  const lineId = card && (session?.jackpots?.[card.id]?.line?.id ?? card.lineId);
  const breakdown = (lineId && session?.lines?.[lineId]) || null;
  const {
    openWord,
    sheetOpen,
    sheet: wordSheet,
  } = useWordSheet(breakdown, revealed && !jackpot);

  // --- keyboard -------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || jackpot || sheetOpen) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;

      // Accept both `code` and `key`: some input sources (and non-US layouts)
      // report only one of the two for the space bar.
      const isSpace =
        e.code === "Space" || e.key === " " || e.key === "Spacebar";

      // On a word of the lyric these keys open it.
      if (
        (isSpace || e.key === "Enter") &&
        e.target instanceof Element &&
        e.target.closest(".ph-word")
      )
        return;

      // A multiple-choice card is answered, never revealed: 1-4 take the pick.
      // Space would otherwise open the answer with nothing staked on it, and the
      // full grade row then accepts "Easy" on a card that was never attempted.
      if (!revealed && isMultipleChoice) {
        const idx = ["1", "2", "3", "4"].indexOf(e.key);
        if (idx >= 0 && picks[idx] !== undefined) {
          e.preventDefault();
          pick(picks[idx]);
          return;
        }
        if (isSpace || e.key === "Enter") {
          e.preventDefault();
          return;
        }
      }

      // A typed card is answered by typing: space and enter put the cursor in
      // the field rather than revealing the answer unchecked.
      if (!revealed && isTypedCard && (isSpace || e.key === "Enter")) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>(".typed-row input")?.focus();
        return;
      }

      if (!revealed && (isSpace || e.key === "Enter")) {
        e.preventDefault();
        setRevealed(true);
        return;
      }
      // A missed multiple-choice card has one button, so every key that means
      // "continue" lands on it — and 2, 3 and 4 grade nothing, rather than
      // quietly awarding a pass the card on screen contradicts.
      if (revealed && missed) {
        if (e.key === "1" || isSpace || e.key === "Enter") {
          e.preventDefault();
          grade(0, given);
        }
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        const quality = { "1": 0, "2": 3, "3": 4, "4": 5 }[e.key] as number;
        grade(quality, given);
      }
      if (e.key.toLowerCase() === "h" || e.key === "r") playClip();
      if (e.key.toLowerCase() === "l" && card.kind === "listening") setLyricShown(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    card,
    revealed,
    grade,
    chosen,
    playClip,
    missed,
    isMultipleChoice,
    isTypedCard,
    picks,
    pick,
    given,
    jackpot,
    sheetOpen,
  ]);

  /**
   * Meanings worth printing under the answer.
   *
   * A vocab card's answer already *is* its glosses joined together, so repeating
   * them is noise. A recall card's answer is Japanese, so its meanings belong
   * there even when there is just one.
   */
  const extraGlosses = useMemo(() => {
    const glosses = card?.back.glosses ?? [];
    const answer = card?.back.answer ?? "";
    return glosses.filter((g) => !answer.includes(g));
  }, [card]);

  if (loading) {
    return <p className={phone ? "ph-review ph-loading" : "muted"}>Shuffling cards…</p>;
  }

  if (error) {
    return (
      <div className="stack">
        <div className="error">{error}</div>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  if (!session || session.cards.length === 0) {
    return (
      <div className="empty">
        <div className="big">✓</div>
        <p>
          {options.leeches
            ? "No trouble cards right now — nothing has failed enough times to need drilling."
            : "Nothing due. Come back later, or open a song and study it directly."}
        </p>
        <button type="button" style={{ marginTop: 16 }} onClick={onDone}>
          Back
        </button>
      </div>
    );
  }

  if (!card) {
    return (
      <SessionComplete
        title={options.title}
        answered={answered}
        learned={learned}
        songId={options.songId}
        sessionXp={sessionXp}
        xpBefore={xpBefore}
        bestCombo={bestCombo}
        notes={notes}
        recordBefore={recordBefore}
        onAgain={() => void load()}
        onDone={onDone}
        onOpenSong={onOpenSong}
      />
    );
  }

  const done = (pos / session.cards.length) * 100;
  const step = (1 / session.cards.length) * 100;
  const comboBroken = comboBrokenFrom !== null && juice.combo < 2;
  const shownCombo = comboBroken ? comboBrokenFrom : juice.combo;
  const stage = stageFor(juice.combo);
  const comboStage = stageFor(shownCombo);
  const displayStage: JuiceStage =
    comboBroken && comboStage >= 1 ? comboStage : stage;
  const againWhen = repeatLabel(pos, session.cards.length);
  const prompt = promptForCard(card);
  const cardMastery = masteryOf(card.srs);
  // "What's going wrong?" follows a miss. A pick or typed answer the app just
  // marked right is not one, however often the card failed before.
  const answeredRight =
    (isMultipleChoice && chosen !== null && !missed) || !!typedCheck?.correct;
  const askReason = revealed && card.srs.lapses >= 2 && !answeredRight;
  const hasRomaji =
    card.kind !== "kana" &&
    (!!card.front.romaji || (revealed && !!card.back.romaji));

  if (phone) {
    const word = session.jackpots?.[card.id];
    const resting = cue?.name === "miss";
    // The second half of a double tap on the last card's button. Nobody has read this card yet.
    const tooSoon = () => Date.now() - shownAt.current < 350;
    return (
      <>
        <div
          ref={pageRef}
          className="ph-review"
          style={stageTheme(displayStage, resting)}
          tabIndex={-1}
        >
          <PhoneHeader
            title={card.songTitle ?? options.title ?? "Review"}
            titleFurigana={word?.line?.songTitle === card.songTitle ? word?.line?.songTitleFurigana : null}
            position={pos + 1}
            total={session.cards.length}
            onQuit={onDone}
          />
          <ReviewStage
            combo={shownCombo}
            best={bestCombo}
            stage={displayStage}
            broken={comboBroken}
            resting={resting}
            cue={cue}
            typing={isTypedCard}
            milestone={milestone}
            beat={comboPop}
          />
          <PhoneCard
            card={card}
            turn={pos}
            prompt={prompt}
            line={word?.line ?? null}
            breakdown={breakdown}
            onWord={openWord}
            revealed={revealed}
            lyricShown={lyricShown}
            onShowLyric={() => setLyricShown(true)}
            selfGraded={chosen === null && !typedCheck}
            peek={hasRomaji ? peek : null}
            onPeek={togglePeek}
            onPlayer={setPlayer}
            playClip={playClip}
            mnemonic={mnemonic ?? card.back.mnemonic ?? null}
            glosses={extraGlosses}
            grading={
              <>
                {isRecall && typedCheck && !typedCheck.correct && (
                  <p className="ph-note">
                    Another word with this meaning counts too. Grade yourself.
                  </p>
                )}
                <ReasonPanel
                  card={card}
                  askReason={askReason}
                  reason={reason}
                  setReason={setReason}
                />
              </>
            }
          >
            <GhostActions
              card={card}
              mnemonic={mnemonic}
              mnemonicBusy={mnemonicBusy}
              playClip={playClip}
              fetchMnemonic={fetchMnemonic}
              retire={retire}
            />
          </PhoneCard>
          <PhoneDock
            card={card}
            options={picks}
            correctChoice={correctChoice}
            chosen={chosen}
            typedCheck={typedCheck}
            isTypedCard={isTypedCard}
            revealed={revealed}
            missed={missed}
            xp={verdictXp}
            preview={preview}
            againWhen={againWhen}
            armed={armed}
            onPick={(option) => !tooSoon() && pick(option)}
            onSubmitTyped={submitTyped}
            onReveal={() => !tooSoon() && setRevealed(true)}
            onGrade={(quality) => grade(quality, given)}
          />
        </div>
        {wordSheet}
        {jackpot && <JackpotCard data={jackpot} stage={displayStage} onDismiss={dismissJackpot} />}
      </>
    );
  }

  const answerZone = (
    <AnswerZone
      card={card}
      preview={preview}
      againWhen={againWhen}
      revealed={revealed}
      isMultipleChoice={isMultipleChoice}
      isTypedCard={isTypedCard}
      isRecall={isRecall}
      missed={missed}
      typedCheck={typedCheck}
      typedReading={typedReading}
      given={given}
      mnemonic={mnemonic}
      mnemonicBusy={mnemonicBusy}
      askReason={askReason}
      reason={reason}
      setReason={setReason}
      grade={grade}
      submitTyped={submitTyped}
      playClip={playClip}
      fetchMnemonic={fetchMnemonic}
      retire={retire}
      setRevealed={setRevealed}
    />
  );

  const answerRow = (
    <div className="answer-row">
      <div className="who">
        {card.back.furigana?.length ? (
          <div className="answer jp-line">
            <Furigana segments={card.back.furigana} />
          </div>
        ) : (
          <div className="answer">{card.back.answer}</div>
        )}
        {(card.back.reading || card.back.romaji) && card.kind !== "kana" && (
          <div className="glosses">
            <span className="jp">{card.back.reading}</span>
            {card.back.romaji ? (
              <>
                {" · "}
                <span className="mono">{card.back.romaji}</span>
              </>
            ) : null}
          </div>
        )}
        {extraGlosses.length > 0 && (
          <div className="glosses">
            <RubyText text={extraGlosses.join(" · ")} />
          </div>
        )}
        {card.back.note && (
          <div className="note">
            <RubyText text={card.back.note} />
          </div>
        )}
        {/* Already on screen with a tick next to it when the card was
            the question about it. */}
        {card.back.lineTranslation && heardChoices.length === 0 && (
          <div className="note">
            <RubyText text={card.back.lineTranslation} />
          </div>
        )}
        {(mnemonic ?? card.back.mnemonic) && (
          <div className="mnemonic">
            💡 <RubyText text={mnemonic ?? card.back.mnemonic} />
          </div>
        )}
      </div>
      <div className="mastery-col">
        <Ring value={cardMastery} big />
        <span className="cap" style={{ textAlign: "center" }}>
          MASTERY
          <br />
          {card.srs.lapses > 0
            ? `${card.srs.lapses} LAPSE${card.srs.lapses === 1 ? "" : "S"}`
            : `${card.srs.reps} REP${card.srs.reps === 1 ? "" : "S"}`}
        </span>
      </div>
    </div>
  );

  const revealedAnswer = (
    <>
      <div className="rule" />
      {answerRow}
    </>
  );

  return (
    <div className="review-page">
      <div className="review-head">
        <span className="note">
          <img src="/icons/icon-64.png" alt="" />
        </span>
        <div className="body">
          <div className="row" style={{ gap: 9 }}>
            <span className="cap">
              {options.title ?? sessionLabel(options)}
            </span>
            <span className="mono">
              {pos + 1} / {session.cards.length}
            </span>
            {card.songTitle && <span className="tag jps">{card.songTitle}</span>}
            <span className="spacer" />
            <span className="mono">{kindLabel(card.kind)}</span>
          </div>
          <div className="progress-bar">
            <span className="done" style={{ width: `${done}%` }} />
            <span className="now" style={{ width: `${step}%` }} />
          </div>
        </div>
        <button type="button" className="forest quiet" onClick={onDone}>
          Quit
        </button>
      </div>

      <div className="review-body">
        {card.kind === "listening" && card.front.audio && (
          <div
            className="card"
            style={{ maxWidth: 420, margin: "0 auto", width: "100%" }}
          >
            <YouTubePlayer
              videoId={card.front.audio.youtubeId}
              onReady={setPlayer}
              scrub={false}
              cover={revealed ? null : playClip}
            />
            <div className="row" style={{ marginTop: 8 }}>
              <button type="button" className="small" onClick={playClip}>
                ▶ Replay clip <span className="kbd">H</span>
              </button>
              <span className="faint" style={{ fontSize: 13 }}>
                {heardChoices.length > 0
                  ? "Play it as often as you need, then pick what it means."
                  : "Listen first, then reveal the line."}
              </span>
            </div>
            {lyricShown ? (
              <div className="answer jp-line" style={{ marginTop: 10, textAlign: "center" }}>
                <Furigana segments={card.back.furigana ?? [{ text: card.back.answer, ruby: "" }]} />
              </div>
            ) : (
              // Kept in place once answered, so the card below does not move.
              <button
                type="button"
                className="ghost small"
                style={{ marginTop: 8, visibility: revealed ? "hidden" : undefined }}
                onClick={() => setLyricShown(true)}
              >
                Show the Japanese <span className="kbd">L</span>
              </button>
            )}
          </div>
        )}

        <div className="flashcard">
          <div className="flags">
            <span>{kindLabel(card.kind).toUpperCase()}</span>
            {card.srs.leech && <span className="bad">TROUBLE CARD</span>}
            {card.srs.reps === 0 && card.srs.lapses === 0 && <span className="new">FIRST TIME</span>}
          </div>

          <CardQuestion card={card} prompt={prompt} />

          {picks.length > 0 && (
            <MeaningChoices
              heardChoices={picks}
              chosen={chosen}
              answer={correctChoice}
              pick={pick}
            />
          )}

          {revealed && revealedAnswer}
        </div>

        {answerZone}
      </div>
    </div>
  );
}
