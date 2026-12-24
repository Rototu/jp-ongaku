import "./review/review.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "../lib/api";
import { answered as afterAnswer, isRepeat, repeatLabel, shuffled, withRepeat } from "../lib/session";
import type { PlayerHandle } from "../components/YouTubePlayer";
import { cardsInMinutes } from "../components/bits";
import type {
  CardKind,
  CardReasonKind,
  JackpotWord,
  ReviewQueue,
} from "../../../shared/types";
import { JackpotCard } from "./review/JackpotCard";
import { SessionComplete } from "./review/SessionComplete";
import { GhostActions, ReasonPanel } from "./review/CardHelp";
import { ReviewCard } from "./review/ReviewCard";
import { Dock } from "./review/Dock";
import { useWordSheet } from "./review/LineBreakdown";
import { TopLine } from "./review/TopLine";
import { ReviewStage, type Milestone } from "./review/ReviewStage";
import { stageTheme, type Cue } from "../components/stage";
import { useArmed } from "./review/useArmed";
import { checkReading, type ReadingCheck } from "../../../shared/kana";
import { promptForCard } from "./review/prompt";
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
// Last, so it wins over the phone sizes in the files above.
import "./review/wide.css";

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
      const carried = initialJuice(res.combo);
      juiceRef.current = carried;
      setJuice(carried);
      peekedEver.current = false;
      pendingFacts.current = null;
      endMoments();
      if (carried.combo > 0) beatClock.hit(stageFor(carried.combo), now());
      else beatClock.rest(now());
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
  const armed = useArmed(`${pos}:${card?.id ?? "none"}:${revealed}`);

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

  // WebAudio needs a user gesture; unlock on the first tap or key in Review.
  useEffect(() => {
    const stop = new AbortController();
    const unlock = () => {
      sound.unlock();
      stop.abort();
    };
    for (const gesture of ["pointerdown", "keydown"]) {
      document.addEventListener(gesture, unlock, { capture: true, signal: stop.signal });
    }
    return () => stop.abort();
  }, []);

  const togglePeek = useCallback(() => {
    if (!peek) peekedEver.current = true;
    setPeek(!peek);
  }, [peek]);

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
    if (jackpot && player) player.pause();
  }, [jackpot, player]);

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
      haptic("pick");
      const outcome = recordVerdict(
        { kind: "pick", correct: option === correctChoice },
        true,
      );
      pendingFacts.current = outcome.facts;
      setVerdictXp(xpFor({ ...outcome.facts, jackpot: false }));
    },
    [chosen, correctChoice, recordVerdict],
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
      const outcome = recordVerdict(
        { kind: "typed", correct: check.correct },
        true,
      );
      pendingFacts.current = outcome.facts;
      setVerdictXp(xpFor({ ...outcome.facts, jackpot: false }));
    },
    [typedReading, typedCheck, isRecall, card, recordVerdict],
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
      if (isMultipleChoice || isTypedCard) {
        facts = pendingFacts.current ?? undefined;
        pendingFacts.current = null;
      } else {
        // Self-graded cards reduce when graded and play nothing special.
        facts = recordVerdict({ kind: "self", quality }, false).facts;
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
      const reward = facts?.jackpot ? session?.jackpots?.[card.id] : undefined;
      if (reward) setJackpot(reward);
      else advance();
    },
    [
      card,
      isMultipleChoice,
      isTypedCard,
      recordVerdict,
      advance,
      jackpot,
      session,
      pos,
    ],
  );

  // A wrong pick has only one grade, so leaving before "Again" still counts it.
  // Otherwise quitting would save the combo it just broke.
  const onLeave = useRef(() => {});
  onLeave.current = () => {
    if (missed) grade(0, given);
  };
  useEffect(() => () => onLeave.current(), []);

  const lineId = card && (session?.jackpots?.[card.id]?.line?.id ?? card.lineId);
  const breakdown = (lineId && session?.lines?.[lineId]) || null;
  const {
    openWord,
    sheetOpen,
    sheet: wordSheet,
  } = useWordSheet(breakdown, revealed && !jackpot);

  // While the jackpot or a word is open, the review behind it is inert, not just covered.
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    if (jackpot || sheetOpen) {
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
  }, [jackpot, sheetOpen]);

  // Whether focus got where it is with Tab. `:focus-visible` cannot tell: Chrome
  // also matches it on a clicked button once any key is pressed.
  const tabbed = useRef(false);
  useEffect(() => {
    const onTab = (e: KeyboardEvent) => {
      if (e.key === "Tab") tabbed.current = true;
    };
    const onPointer = () => {
      tabbed.current = false;
    };
    window.addEventListener("keydown", onTab, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onTab, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);

  // --- keyboard -------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A held key would answer a card and then grade it unread.
      if (!card || jackpot || sheetOpen || e.repeat) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;

      // Accept both `code` and `key`: some input sources (and non-US layouts)
      // report only one of the two for the space bar.
      const isSpace =
        e.code === "Space" || e.key === " " || e.key === "Spacebar";

      // On a word of the lyric, or a button reached with Tab, these keys press it.
      if (
        (isSpace || e.key === "Enter") &&
        tabbed.current &&
        e.target instanceof Element &&
        e.target.closest(".ph-word, button")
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
    return <Notice onLeave={onDone}>Shuffling cards…</Notice>;
  }

  if (error) {
    return (
      <Notice action="Try again" onAction={() => void load()} onLeave={onDone}>
        {error}
      </Notice>
    );
  }

  if (!session || session.cards.length === 0) {
    return (
      <Notice action="Back" onAction={onDone}>
        {options.leeches ? "Nothing keeps failing. No drill needed." : "Nothing due. Learn a song instead."}
      </Notice>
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

  const comboBroken = comboBrokenFrom !== null && juice.combo < 2;
  const shownCombo = comboBroken ? comboBrokenFrom : juice.combo;
  const stage = stageFor(juice.combo);
  const comboStage = stageFor(shownCombo);
  const displayStage: JuiceStage =
    comboBroken && comboStage >= 1 ? comboStage : stage;
  const againWhen = repeatLabel(pos, session.cards.length);
  const prompt = promptForCard(card);
  // "What's going wrong?" follows a miss. A pick or typed answer the app just
  // marked right is not one, however often the card failed before.
  const answeredRight =
    (isMultipleChoice && chosen !== null && !missed) || !!typedCheck?.correct;
  const askReason = revealed && card.srs.lapses >= 2 && !answeredRight;
  const hasRomaji =
    card.kind !== "kana" &&
    (!!card.front.romaji || (revealed && !!card.back.romaji));

  const word = session.jackpots?.[card.id];
  const resting = cue?.name === "miss";
  // The second half of a double tap on the last card's button. Nobody has read this card yet.
  const tooSoon = () => Date.now() - shownAt.current < 350;
  return (
    <>
      <div
        ref={pageRef}
        className="ph-review ph-game"
        style={stageTheme(displayStage, resting)}
        tabIndex={-1}
      >
        <TopLine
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
        <ReviewCard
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
        </ReviewCard>
        <Dock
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

/** What a session says when there is no card to show. */
function Notice({
  children,
  action,
  onAction,
  onLeave,
}: {
  children: ReactNode;
  action?: string;
  onAction?: () => void;
  onLeave?: () => void;
}) {
  return (
    <div className="ph-review ph-loading" role="status">
      <p>{children}</p>
      {action && (
        <button type="button" className="ph-lime" onClick={onAction}>
          {action}
        </button>
      )}
      {onLeave && (
        <button type="button" onClick={onLeave}>
          Back
        </button>
      )}
    </div>
  );
}
