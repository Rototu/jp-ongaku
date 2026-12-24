import "./phone-end.css";
import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { RubyText } from "../../components/RubyText";
import { Beams, Crowd, Sloth, stageTheme, Venue, type Cue } from "../../components/stage";
import {
  dareFor,
  haptic,
  recordFor,
  sound,
  stageFor,
  STAGE_INFO,
  type JuiceStage,
  type SessionLevelProgress,
} from "../../lib/juice";
import { ArrowIcon, CrownIcon, DiscIcon, MicIcon, PlayIcon, StopIcon } from "../../components/icons";
import { useCut } from "./useCut";

/** Framing of the sloth, in CSS pixels, on the 485 by 445 canvas in phone-end.css. */
const CENTRE_STAGE = { x: 0, y: 2.15, scale: 76 };

const PRESSINGS = ["Black vinyl", "Lime vinyl", "Red vinyl", "Pink marble", "Gold pressing"] as const;
const CROWD: Readonly<Record<JuiceStage, { rows: number; size: number; height: number }>> = {
  0: { rows: 1, size: 33, height: 118 },
  1: { rows: 2, size: 33, height: 138 },
  2: { rows: 3, size: 32, height: 150 },
  3: { rows: 3, size: 31, height: 155 },
  4: { rows: 4, size: 31, height: 168 },
};

/** Gold rings on the record, one for every five cards past God Mode, until the label is reached. */
const MOST_RINGS = 10;

const number = (value: number) => value.toLocaleString("en-US");

interface PhoneEndProps {
  title: string;
  /** The combo after each card, in order. 0 is a miss. */
  notes: readonly number[];
  answered: { correct: number; total: number };
  learned: number;
  bestCombo: number;
  /** All-time best before this round, or null while it is unknown. */
  recordBefore: number | null;
  streakDays: number | null;
  xp: number;
  level: SessionLevelProgress | null;
  onAgain: () => void;
  onDone: () => void;
  /** Null until the song is known well enough to sing. */
  onStage: (() => void) | null;
}

/** The end of a round: it becomes a record, the sloth takes centre stage, and the next one is a dare. */
export function PhoneEnd({
  title,
  notes,
  answered,
  learned,
  bestCombo,
  recordBefore,
  streakDays,
  xp,
  level,
  onAgain,
  onDone,
  onStage,
}: PhoneEndProps) {
  const stage = stageFor(bestCombo);
  const record = recordFor(bestCombo, recordBefore);
  const isRecord = recordBefore !== null && record.isNew;
  const dare = dareFor(bestCombo, record.previous);
  const levelUp = !!level?.crossed;
  const { step, toggle } = useCut(notes);
  const playing = step !== null;
  const dropped = step === notes.length;

  const cue = useMemo<Cue | null>(() => {
    if (step === null || step < 0) return null;
    if (step === notes.length) return { name: stage > 0 ? "stage" : "hit" };
    return notes[step] === 0 ? { name: "miss" } : null;
  }, [step, notes, stage]);

  // Once, on arrival. A record or a new level sounds one size bigger.
  const greeted = useRef(false);
  useEffect(() => {
    if (greeted.current) return;
    greeted.current = true;
    const triumph = isRecord || levelUp;
    sound.roundEnd();
    if (triumph) sound.stageUp(Math.min(4, stage + 1) as JuiceStage);
    else if (stage > 0) sound.stageUp(stage);
    if (triumph) haptic("jackpot");
    else haptic("correct", undefined, { combo: Math.max(1, bestCombo), milestone: stage > 0 });
  }, [isRecord, levelUp, stage, bestCombo]);

  // The second half of a double tap on the last grade must not leave before the show starts.
  const arrived = useRef(Date.now());
  const settled = (go: () => void) => () => {
    if (Date.now() - arrived.current >= 500) go();
  };

  const crowd = CROWD[stage];
  return (
    <div
      className={`ph-review ph-end${playing ? " ph-playing" : ""}${dropped ? " ph-dropped" : ""}`}
      data-stage={stage}
      style={stageTheme(stage)}
      tabIndex={-1}
    >
      <div className="ph-venue">
        <Venue stage={stage} />
        <div className="ph-act">
          <div className="ph-disc">
            {stage === 4 && Array.from({ length: Math.min(MOST_RINGS, Math.floor(bestCombo / 5) - 3) }, (_, i) => <i key={i} style={{ inset: 8 + i * 12 }} />)}
          </div>
        </div>
        <Beams className="ph-beams" stage={stage} />
        <div className="ph-act">
          <Sloth className="ph-idol" stage={stage} role="dance" camera={CENTRE_STAGE} cue={cue} singing={playing} />
        </div>
        <div className="ph-house" style={{ height: crowd.height }}>
          <Crowd stage={stage} rows={crowd.rows} size={crowd.size} lit={1} />
        </div>
        <div className="ph-overline">
          <span>
            {stage === 4 ? <CrownIcon /> : <DiscIcon />} <RubyText text={title} />
          </span>
          <span>
            {answered.total} card{answered.total === 1 ? "" : "s"}
          </span>
        </div>
        <h2>
          {stage === 0 ? "Street set" : STAGE_INFO[stage].en} {bestCombo > 0 && <em>×{bestCombo}</em>}
        </h2>
        <span className="ph-pressing">{isRecord ? "New record" : PRESSINGS[stage]}</span>
      </div>

      {notes.length > 0 && (
        <button type="button" className="ph-play" onClick={toggle}>
          <span className="ph-round">{playing ? <StopIcon /> : <PlayIcon />}</span>
          <b>{playing ? "Stop" : "Play cut"}</b>
          <span className="ph-wave" aria-hidden="true" style={{ gap: Math.min(3, 90 / notes.length) }}>
            {notes.map((note, i) => (
              <i
                key={i}
                className={playing && i < step ? "played" : playing && i === step ? "now" : undefined}
                style={{ height: note === 0 ? 5 : 12 + ((i * 13 + 9) % 21) + stageFor(note) * 3 }}
              />
            ))}
          </span>
        </button>
      )}

      <div className="ph-readout">
        <div className="ph-earned">
          <XpCount total={xp} />
          {level && (
            <span className={levelUp ? "up" : undefined}>
              {levelUp && "↑ "}Level {level.endLevel}
            </span>
          )}
        </div>
        {level && (
          <div
            className={levelUp ? "ph-level ph-level-up" : "ph-level"}
            style={{ "--from": level.startFraction, "--to": Math.max(0.03, level.endFraction) } as CSSProperties}
          >
            <i />
          </div>
        )}
        <dl>
          <Stat label="Right" value={`${answered.correct}/${answered.total}`} />
          <Stat label="New words" value={`+${learned}`} />
          <Stat label="Day streak" value={streakDays ?? "–"} />
          <Stat label={isRecord ? "Old record" : "Your record"} value={recordBefore === null ? "–" : `×${record.previous}`} />
        </dl>
      </div>

      <div className="ph-foot">
        <p>
          {dare.stage === null ? (
            <>
              Beat <strong>×{dare.combo}</strong> for a new record
            </>
          ) : (
            <>
              Hit <strong>×{dare.combo}</strong> next round for <strong>{STAGE_INFO[dare.stage].en}</strong>
            </>
          )}
        </p>
        <button type="button" className="ph-again" onClick={settled(onAgain)}>
          Another round <ArrowIcon />
        </button>
        <div className="ph-links">
          <button type="button" onClick={settled(onDone)}>
            That’s enough
          </button>
          {onStage && (
            <button type="button" className="ph-sing" onClick={settled(onStage)}>
              <MicIcon /> Take the stage
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dd>{value}</dd>
      <dt>{label}</dt>
    </div>
  );
}

const COUNT_MS = 850;

/** Counts up to the total, writing straight to the page so nothing re-renders. */
function XpCount({ total }: { total: number }) {
  const node = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = node.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const started = performance.now();
    const tick = (ms: number) => {
      const left = 1 - Math.min(1, Math.max(0, ms - started) / COUNT_MS);
      element.textContent = `+${number(Math.round(total * (1 - left ** 3)))} XP`;
      if (left > 0) frame = requestAnimationFrame(tick);
    };
    tick(started);
    return () => cancelAnimationFrame(frame);
  }, [total]);
  return <b ref={node}>{`+${number(total)} XP`}</b>;
}
