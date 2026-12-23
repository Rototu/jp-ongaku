import "./review/phone-review.css";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { api } from "../lib/api";
import { usePhone } from "../lib/usePhone";
import { Furigana } from "../components/Furigana";
import { RubyText } from "../components/RubyText";
import { YouTubePlayer, type PlayerHandle } from "../components/YouTubePlayer";
import { Ring, masteryOf } from "../components/bits";
import type {
  CardKind,
  CardReasonKind,
  JackpotWord,
  ReviewQueue,
} from "../../../shared/types";
import { JackpotCard } from "./review/JackpotCard";
import { SessionComplete } from "./review/SessionComplete";
import {
  AnswerZone,
  PhoneAnswerDetails,
  PhoneChoiceResult,
} from "./review/AnswerZone";
import { ClozeChoices, MeaningChoices } from "./review/Choices";
import { sessionLabel, kindLabel } from "./review/labels";
import { useArmed } from "./review/useArmed";
import { checkReading, type ReadingCheck } from "../../../shared/kana";
import { CardQuestion, promptForCard } from "./review/question";
import type { XpFacts, XpGradeResult } from "../../../shared/xp";
import {
  haptic,
  initialJuice,
  isMilestone,
  JackpotRolls,
  setMuted,
  sound,
  STAGE_INFO,
  stageFor,
  useMuted,
  verdictFor,
  feverBonusFor,
  jackpotBonusFor,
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
  title?: string;
  /** How many cards the session may serve. Today derives it from the time asked for. */
  limit?: number;
}

/** Cards a session asks for when the caller has no opinion — about four minutes. */
const DEFAULT_LIMIT = 30;

interface MilestoneBurstState {
  id: number;
  combo: number;
  stage: JuiceStage;
}

/** Stage name with per-kanji furigana; ruby stays inside its own inline span. */
function StageRuby({ stage, className }: { stage: JuiceStage; className: string }) {
  const info = STAGE_INFO[stage];
  if (info.segments.length === 0) return null;
  return (
    <span className={className}>
      <ruby>
        {info.segments.map((segment, index) => (
          <Fragment key={index}>
            {segment.text}
            <rt>{segment.rt}</rt>
          </Fragment>
        ))}
      </ruby>
    </span>
  );
}

/** Brief phone-only milestone stamp in the existing .ph-fx overlay. */
function MilestoneBurst({ burst }: { burst: MilestoneBurstState }) {
  const info = STAGE_INFO[burst.stage];
  let angles = [0, 45, 90, 135, 180, 225, 270, 315];
  if (burst.stage === 1) angles = [0, 90, 180, 270];
  else if (burst.stage === 2) angles = [0, 60, 120, 180, 240, 300];
  return (
    <div className="ph-milestone" data-stage={burst.stage}>
      <span className="ph-milestone-ring ph-milestone-ring-1" />
      {burst.stage >= 2 && <span className="ph-milestone-ring ph-milestone-ring-2" />}
      <div className="ph-milestone-sparks">
        {angles.map((angle) => (
          <span
            key={angle}
            className="ph-milestone-spark"
            style={{ "--ph-angle": `${angle}deg` } as CSSProperties}
          />
        ))}
      </div>
      <div className="ph-milestone-card">
        <div className="ph-milestone-num">×{burst.combo}</div>
        <div className="ph-milestone-meta">
          <StageRuby stage={burst.stage} className="ph-milestone-jp" />
          <span className="ph-milestone-en">{info.en}</span>
        </div>
      </div>
    </div>
  );
}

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
  onChanged,
  onOpenSong,
}: {
  options: ReviewOptions;
  onDone: () => void;
  onChanged?: () => void;
  onOpenSong?: (songId: number) => void;
}) {
  const phone = usePhone();
  const muted = useMuted();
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
  const [busyState, setBusyState] = useState(false);
  const [juice, setJuice] = useState<JuiceState>(() => initialJuice());
  const [comboBrokenFrom, setComboBrokenFrom] = useState<number | null>(null);
  const [comboPop, setComboPop] = useState(0);
  const [milestone, setMilestone] = useState<MilestoneBurstState | null>(null);
  const [xpFloats, setXpFloats] = useState<
    { id: number; amount: number; fever: boolean }[]
  >([]);
  const [sessionXp, setSessionXp] = useState(0);
  const [endXp, setEndXp] = useState<XpGradeResult | null>(null);
  const [bestCombo, setBestCombo] = useState(0);
  const [jackpotCount, setJackpotCount] = useState(0);
  const [feverXp, setFeverXp] = useState(0);
  const [jackpotXp, setJackpotXp] = useState(0);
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
  const floatTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const floatSeq = useRef(0);
  const shownAt = useRef<number>(Date.now());
  // Set while a grade or a retire is in flight. Both advance the position when
  // they land, so letting a second one start would grade one card twice and step
  // past the next card without ever showing it.
  const busy = useRef(false);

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
          // A song-specific or leech drill should still run when nothing is
          // technically due — the user asked for those cards on purpose.
          ahead: !!options.songId || !!options.leeches,
        }),
        api
          .stats()
          .then((stats) => stats.bestCombo ?? 0)
          .catch(() => null),
      ]);
      setSession(res);
      setRecordBefore(baseline);
      setPos(0);
      setRevealed(false);
      setChosen(null);
      setAnswered({ correct: 0, total: 0 });
      setLearned(0);
      juiceRef.current = initialJuice();
      setJuice(initialJuice());
      peekedEver.current = false;
      pendingFacts.current = null;
      setComboBrokenFrom(null);
      if (milestoneTimer.current) {
        clearTimeout(milestoneTimer.current);
        milestoneTimer.current = null;
      }
      setMilestone(null);
      for (const timer of floatTimers.current.values()) clearTimeout(timer);
      floatTimers.current.clear();
      setXpFloats([]);
      setSessionXp(0);
      setEndXp(null);
      setBestCombo(0);
      setJackpotCount(0);
      setFeverXp(0);
      setJackpotXp(0);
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
    options.limit,
    JSON.stringify(options.kinds ?? []),
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  const card = session?.cards[pos] ?? null;
  const preview = card ? session?.previews[card.id] : undefined;
  const armed = useArmed(`${card?.id ?? "none"}:${revealed}`, phone);

  useEffect(() => {
    shownAt.current = Date.now();
    setMnemonic(null);
    setReason(null);
    setTypedRaw(null);
    setTypedCheck(null);
    setPeek(false);
    setJackpot(null);
    peekedEver.current = false;
    pendingFacts.current = null;
  }, [card?.id]);

  useEffect(() => {
    return () => {
      if (breakTimer.current) clearTimeout(breakTimer.current);
      if (milestoneTimer.current) clearTimeout(milestoneTimer.current);
      for (const timer of floatTimers.current.values()) clearTimeout(timer);
      floatTimers.current.clear();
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
      const won =
        cardId === undefined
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
          }, 1200);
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
      if (feedback) {
        const correct =
          source.kind === "self" ? source.quality >= 3 : source.correct;
        if (correct) {
          sound.correct(
            outcome.result.state.combo,
            outcome.result.state.fever,
          );
          haptic("correct", undefined, {
            combo: outcome.result.state.combo,
          });
        } else {
          sound.miss(stageFor(previousCombo));
          haptic("miss", undefined, { combo: previousCombo });
        }
      }
      return outcome;
    },
    [card, session],
  );

  // Listening cards play their clip as soon as they appear, but never under a
  // jackpot card that has taken over the screen.
  useEffect(() => {
    if (jackpot) return;
    if (card?.kind === "listening" && card.front.audio && player) {
      player.playClip(card.front.audio.startMs, card.front.audio.endMs);
    }
  }, [card?.id, card?.kind, player, jackpot]);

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
    setPos((p) => p + 1);
  }, []);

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

  const retire = useCallback(async () => {
    if (!card || busy.current) return;
    busy.current = true;
    setBusyState(true);
    try {
      await api.suspend(card.id, true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not retire that card",
      );
      return;
    } finally {
      busy.current = false;
      setBusyState(false);
    }
    onChanged?.();
    advance();
  }, [card, onChanged, advance]);

  const fetchMnemonic = async () => {
    if (!card) return;
    setMnemonicBusy(true);
    try {
      const res = await api.mnemonic(card.id);
      setMnemonic(res.mnemonic);
    } catch (err) {
      setMnemonic(
        err instanceof Error
          ? `Could not generate one: ${err.message}`
          : "Could not generate one",
      );
    } finally {
      setMnemonicBusy(false);
    }
  };

  const choices = useMemo(
    () => (card && session ? (session.cloze[card.id] ?? []) : []),
    [card, session],
  );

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
   * Cards whose answer is a reading, typed rather than picked.
   *
   * Cloze asks for the missing word and recall asks for the word itself; both
   * type the reading. A card without a reading on its back (an older cloze, say)
   * falls back to the old behaviour untouched.
   */
  const typedReading = card?.back.reading ?? null;
  const isRecall = card?.kind === "recall";
  const isTypedCard =
    (card?.kind === "cloze" || isRecall) && typedReading !== null;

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
    (card?.kind === "cloze" && choices.length > 0 && !isTypedCard) ||
    (card?.kind === "listening" && heardChoices.length > 0) ||
    (card?.kind === "kana" && kanaOptions.length > 0) ||
    (card?.kind === "vocab" && vocabOptions.length > 0);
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
    },
    [typedReading, typedCheck, isRecall, card, phone, recordVerdict],
  );

  /**
   * What this answer records in the review history: the typed reading on a
   * typed card, the picked option on a multiple-choice card.
   */
  const given = isTypedCard ? (typedRaw ?? undefined) : (chosen ?? undefined);

  const grade = useCallback(
    async (quality: number, given?: string) => {
      if (!card || busy.current || jackpot) return;
      busy.current = true;
      setBusyState(true);
      const ms = Date.now() - shownAt.current;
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
      if (quality >= 3 && card.srs.reps === 0) setLearned((n) => n + 1);
      let holdForJackpot = false;
      try {
        const result = await api.grade(card.id, quality, ms, given, facts);
        const xp = result.xp;
        if (xp) {
          setSessionXp((n) => n + (xp.gained ?? 0));
          setEndXp(xp);
        }
        if (facts) {
          setFeverXp((n) => n + feverBonusFor(facts));
          setJackpotXp((n) => n + jackpotBonusFor(facts));
        }
        if (phone) {
          const gained = xp?.gained ?? 0;
          if (gained > 0) {
            const id = ++floatSeq.current;
            const fever = juiceRef.current.fever;
            setXpFloats((list) => [...list, { id, amount: gained, fever }]);
            const timer = setTimeout(() => {
              setXpFloats((list) => list.filter((float) => float.id !== id));
              floatTimers.current.delete(id);
            }, 1100);
            floatTimers.current.set(id, timer);
          }
          // Only after the grade has saved: a failed save shows no jackpot.
          if (facts?.jackpot) {
            const reward = session?.jackpots?.[card.id];
            if (reward) {
              setJackpot(reward);
              setJackpotCount((n) => n + 1);
              holdForJackpot = true;
            }
          }
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not save that answer",
        );
        return;
      } finally {
        busy.current = false;
        setBusyState(false);
      }
      onChanged?.();
      if (!holdForJackpot) advance();
    },
    [
      card,
      phone,
      isMultipleChoice,
      isTypedCard,
      recordVerdict,
      onChanged,
      advance,
      jackpot,
      session,
    ],
  );

  // --- keyboard -------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || jackpot) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;

      // Accept both `code` and `key`: some input sources (and non-US layouts)
      // report only one of the two for the space bar.
      const isSpace =
        e.code === "Space" || e.key === " " || e.key === "Spacebar";

      // A multiple-choice card is answered, never revealed: 1-4 take the pick.
      // Space would otherwise open the answer with nothing staked on it, and the
      // full grade row then accepts "Easy" on a card that was never attempted.
      if (!revealed && isMultipleChoice) {
        let options = choices.map((c) => c.text);
        if (card.kind === "listening") options = heardChoices;
        else if (card.kind === "kana") options = kanaOptions;
        else if (card.kind === "vocab") options = vocabOptions;
        const idx = ["1", "2", "3", "4"].indexOf(e.key);
        if (idx >= 0 && options[idx] !== undefined) {
          e.preventDefault();
          pick(options[idx]);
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
          void grade(0, given);
        }
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        const quality = { "1": 0, "2": 2, "3": 4, "4": 5 }[e.key] as number;
        void grade(quality, given);
      }
      if (e.key.toLowerCase() === "h" || e.key === "r") playClip();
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
    choices,
    heardChoices,
    kanaOptions,
    vocabOptions,
    pick,
    given,
    jackpot,
  ]);

  /**
   * Meanings worth printing under the answer.
   *
   * A vocab card's answer already *is* its glosses joined together, so repeating
   * them is noise. A cloze card's answer is Japanese, so its meanings are the
   * only translation on the card — and dropping them when there is just one, as
   * this used to, left cards like 聞いて with no meaning shown at all.
   */
  const extraGlosses = useMemo(() => {
    const glosses = card?.back.glosses ?? [];
    const answer = card?.back.answer ?? "";
    return glosses.filter((g) => !answer.includes(g));
  }, [card]);

  if (loading) return <p className="muted">Shuffling cards…</p>;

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
        answered={answered}
        learned={learned}
        songId={options.songId}
        sessionXp={sessionXp}
        endXp={endXp}
        bestCombo={bestCombo}
        jackpots={jackpotCount}
        feverXp={feverXp}
        jackpotXp={jackpotXp}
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
  const stripStage: JuiceStage = displayStage === 0 ? 1 : displayStage;
  const stripInfo = STAGE_INFO[stripStage];
  const prompt = promptForCard(card, isTypedCard);
  const cardMastery = masteryOf(card.srs);
  // "What's going wrong?" follows a miss. A pick or typed answer the app just
  // marked right is not one, however often the card failed before.
  const answeredRight =
    (isMultipleChoice && chosen !== null && !missed) || !!typedCheck?.correct;
  const askReason = revealed && card.srs.lapses >= 2 && !answeredRight;
  const hasRomaji =
    (!!card.front.romaji && card.kind !== "kana") ||
    (card.kind === "cloze" &&
      choices.length > 0 &&
      !isTypedCard &&
      choices.some((choice) => !!choice.romaji)) ||
    (revealed && card.kind !== "kana" && !!card.back.romaji);

  const answerZone = (
    <AnswerZone
      card={card}
      preview={preview}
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
      armed={armed}
      busy={busyState}
      choices={choices}
      heardChoices={heardChoices}
      kanaOptions={kanaOptions}
      vocabOptions={vocabOptions}
      chosen={chosen}
      correctChoice={correctChoice}
      pick={pick}
    />
  );

  const questionBody = <CardQuestion card={card} prompt={prompt} phone={phone} />;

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
              <span className="ph-back-romaji">
                {" · "}
                <span className="mono">{card.back.romaji}</span>
              </span>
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
    <>
      <div
        ref={pageRef}
        className={`review-page${phone && peek ? " ph-peek-on" : ""}${
          phone && juice.fever ? " ph-fever-on" : ""
        }${phone && jackpot ? " ph-jackpot-open" : ""}`}
        data-stage={phone ? displayStage : undefined}
        data-session-xp={phone ? sessionXp : undefined}
        tabIndex={phone ? -1 : undefined}
      >
      <div className="review-head">
        {phone ? (
          <>
            <button
              type="button"
              className="ph-quit"
              onClick={onDone}
              aria-label="Quit review"
            >
              ✕
            </button>
            <div className="body">
              <div className="ph-count">
                {pos + 1} / {session.cards.length}
              </div>
              <div className="ph-meta">
                {card.songTitle ?? options.title ?? sessionLabel(options)} ·{" "}
                {kindLabel(card.kind)}
              </div>
            </div>
            <div className="ph-combo-slot" aria-live="polite">
              {(juice.combo >= 2 || comboBroken) && (
                <span
                  key={comboBroken ? `brk-${comboPop}` : `c-${comboPop}`}
                  className={`ph-combo${comboBroken ? " ph-combo-broken" : ""}${
                    !comboBroken && isMilestone(shownCombo)
                      ? " ph-combo-milestone"
                      : ""
                  }`}
                  data-stage={comboStage}
                  data-sub={comboStage === 0 ? shownCombo : undefined}
                  aria-label={
                    comboBroken ? "Combo broken" : `Combo ${shownCombo}`
                  }
                >
                  <span className="ph-combo-x" aria-hidden="true">
                    ×
                  </span>
                  {shownCombo}
                </span>
              )}
            </div>
            <button
              type="button"
              className="ph-mute"
              aria-pressed={muted}
              aria-label={muted ? "Unmute review sounds" : "Mute review sounds"}
              onClick={() => setMuted(!muted)}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M11 5 6 9H3v6h3l5 4V5Z" />
                {muted ? (
                  <path d="m16 9 5 6M21 9l-5 6" />
                ) : (
                  <>
                    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                    <path d="M18.5 6a9 9 0 0 1 0 12" />
                  </>
                )}
              </svg>
            </button>
            <div className="progress-bar">
              <span className="done" style={{ width: `${done}%` }} />
              <span className="now" style={{ width: `${step}%` }} />
            </div>
          </>
        ) : (
          <>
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
                {card.songTitle && (
                  <span className="tag jps">{card.songTitle}</span>
                )}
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
          </>
        )}
      </div>

      {phone && (
        <div
          className={`ph-fever-slot${juice.fever ? " ph-slot-on" : ""}`}
          aria-hidden={!juice.fever}
        >
          <div className="ph-fever-strip" role={juice.fever ? "status" : undefined}>
            <div className="ph-fever-track">
              {[0, 1].map((half) => (
                <div
                  className="ph-fever-group"
                  key={half}
                  aria-hidden={half === 1 || undefined}
                >
                  {[0, 1, 2, 3].map((idx) => (
                    <span className="ph-fever-item" key={idx}>
                      {stripStage >= 3 && (
                        <span className="ph-fever-sep" aria-hidden="true">
                          {stripStage >= 4 ? "★" : "✦"}
                        </span>
                      )}
                      <StageRuby stage={stripStage} className="ph-fever-jp" />
                      <span className="ph-fever-en">{stripInfo.en}</span>
                      <b className="ph-fever-mult">XP ×2</b>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="review-body">
        {card.kind === "listening" && card.front.audio && (
          <div
            className="card ph-clip"
            style={
              phone
                ? { width: "100%" }
                : { maxWidth: 420, margin: "0 auto", width: "100%" }
            }
          >
            <YouTubePlayer
              videoId={card.front.audio.youtubeId}
              onReady={setPlayer}
              scrub={false}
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
          </div>
        )}

        <div className="flashcard">
          <div className="flags">
            <span>{kindLabel(card.kind).toUpperCase()}</span>
            {card.srs.leech && <span className="bad">TROUBLE CARD</span>}
            {card.srs.reps === 0 && <span className="new">FIRST TIME</span>}
          </div>

          {phone && hasRomaji && (
            <button
              type="button"
              className="ph-peek"
              aria-pressed={peek}
              onClick={togglePeek}
            >
              Aa
            </button>
          )}

          {phone ? (
            <div className="ph-question">{questionBody}</div>
          ) : (
            questionBody
          )}

          {!phone &&
            card.kind === "cloze" &&
            choices.length > 0 &&
            !isTypedCard && (
              <ClozeChoices
                choices={choices}
                chosen={chosen}
                answer={card.back.answer}
                pick={pick}
              />
            )}

          {!phone &&
            card.kind === "listening" &&
            heardChoices.length > 0 && (
              <MeaningChoices
                heardChoices={heardChoices}
                chosen={chosen}
                answer={heardAnswer}
                pick={pick}
              />
            )}

          {!phone && card.kind === "kana" && kanaOptions.length > 0 && (
            <MeaningChoices
              heardChoices={kanaOptions}
              chosen={chosen}
              answer={correctChoice}
              pick={pick}
            />
          )}

          {!phone && card.kind === "vocab" && vocabOptions.length > 0 && (
            <MeaningChoices
              heardChoices={vocabOptions}
              chosen={chosen}
              answer={correctChoice}
              pick={pick}
            />
          )}

          {phone ? (
            <div className="ph-answer">
              {!revealed && card.kind === "listening" && (
                <div className="ph-listen-idle">
                  <span className="ph-listen-idle-icon">🎧</span>
                  <span>
                    {heardChoices.length > 0
                      ? "Listen above, then pick what the line means."
                      : "Listen above, then show the answer."}
                  </span>
                </div>
              )}
              {revealed && (
                <>
                  <div className="rule" />
                  <PhoneChoiceResult
                    card={card}
                    choices={choices}
                    chosen={chosen}
                    correctChoice={correctChoice}
                    missed={missed}
                  />
                  {answerRow}
                  <PhoneAnswerDetails
                    card={card}
                    isTypedCard={isTypedCard}
                    isRecall={isRecall}
                    typedCheck={typedCheck}
                    typedReading={typedReading}
                    askReason={askReason}
                    reason={reason}
                    setReason={setReason}
                    mnemonic={mnemonic}
                    mnemonicBusy={mnemonicBusy}
                    playClip={playClip}
                    fetchMnemonic={fetchMnemonic}
                    retire={retire}
                  />
                </>
              )}
            </div>
          ) : (
            revealed && revealedAnswer
          )}
        </div>

        {phone ? <div className="ph-dock">{answerZone}</div> : answerZone}
      </div>

      {phone && (
        <div className="ph-fx" aria-hidden="true">
          {milestone && <MilestoneBurst key={milestone.id} burst={milestone} />}
          {xpFloats.map((float) => (
            <span
              key={float.id}
              className={`ph-xp-float${float.fever ? " ph-xp-fever" : ""}${
                float.amount <= 1 ? " ph-xp-low" : ""
              }`}
            >
              +{float.amount} XP
            </span>
          ))}
        </div>
      )}
      </div>
      {phone && jackpot && (
        <JackpotCard data={jackpot} onDismiss={dismissJackpot} />
      )}
    </>
  );
}
