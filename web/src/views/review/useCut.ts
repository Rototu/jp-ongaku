import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { beatClock, haptic, noteTime, now, planCut, sound } from "../../lib/juice";

/** Seconds between the tap and the first note, so the band can start together. */
const LEAD = 0.1;

/**
 * Plays a finished round back as music, one note per card.
 *
 * `step` is the card being played, `notes.length` once the drop has landed, and
 * null when nothing plays. Every step is scheduled from the same start as the
 * sound, so a late timer never makes the next one late.
 */
export function useCut(notes: readonly number[]) {
  const cut = useMemo(() => planCut(notes), [notes]);
  const [step, setStep] = useState<number | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const stop = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    sound.stopCut();
    setStep(null);
  }, []);
  useEffect(() => stop, [stop]);

  const play = () => {
    stop();
    sound.unlock();
    sound.playCut(cut, LEAD);
    const pressed = now();
    const start = pressed + LEAD + sound.latency;
    beatClock.startCut(cut, start, pressed);
    const at = (seconds: number, run: () => void) => {
      timers.current.push(setTimeout(run, (start + seconds - now()) * 1000));
    };
    setStep(-1);
    notes.forEach((_, i) => at(noteTime(cut, i), () => setStep(i)));
    at(cut.dropBeat * cut.beat, () => {
      beatClock.drop(now());
      haptic("correct", undefined, { combo: Math.max(1, ...notes), milestone: true });
      setStep(notes.length);
    });
    // Not stop(): the last chord is still ringing.
    at(cut.seconds, () => setStep(null));
  };

  return { step, toggle: step === null ? play : stop };
}
