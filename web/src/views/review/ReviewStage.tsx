import "./phone-stage.css";
import { Fragment } from "react";
import { STAGE_INFO, stageFor, type JuiceStage } from "../../lib/juice";
import { Backdrop, Crowd, Desk, Sloth, type Cue } from "../../components/stage";
import { NoteIcon } from "./icons";

/** Framing of each sloth, in CSS pixels, for the canvas sizes in phone-stage.css. */
const AT_THE_DECKS = { x: 0, y: 1.66, scale: 61 };
const ON_THE_BANNER = { x: 0, y: 2.35, scale: 62 };

const CALLS: Readonly<Record<JuiceStage, string>> = { 0: "On beat", 1: "Fever!", 2: "Red hot", 3: "Hyper!", 4: "God mode" };
const BANNER_NOTES: Readonly<Record<JuiceStage, string>> = {
  0: "", 1: "Double XP", 2: "The hall is full", 3: "The arena is up", 4: "The whole dome",
};

const CROWD_ROWS: Readonly<Record<JuiceStage, number>> = { 0: 1, 1: 2, 2: 2, 3: 3, 4: 3 };
const CROWD_SIZE: Readonly<Record<JuiceStage, number>> = { 0: 30, 1: 29, 2: 27, 3: 25, 4: 24 };

export interface Milestone {
  id: number;
  combo: number;
  stage: JuiceStage;
}

/** The next milestone, and how many of its five lamps are lit. Past 20 they are ten answers apart. */
function climb(combo: number): { lit: number; label: string } {
  if (combo >= 20) {
    const left = 10 - (combo % 10);
    return { lit: Math.floor((combo % 10) / 2), label: `${left} to ×${combo + left}` };
  }
  const left = 5 - (combo % 5);
  const next = STAGE_INFO[stageFor(combo + left)].en;
  return { lit: combo % 5, label: `${left} to ${next.charAt(0)}${next.slice(1).toLowerCase()}` };
}

/** Stage name with per-kanji furigana; ruby stays inside its own inline span. */
function StageRuby({ stage }: { stage: JuiceStage }) {
  return (
    <ruby lang="ja">
      {STAGE_INFO[stage].segments.map((segment, index) => (
        <Fragment key={index}>
          {segment.text}
          <rt>{segment.rt}</rt>
        </Fragment>
      ))}
    </ruby>
  );
}

interface ReviewStageProps {
  /** The combo to show, which is the lost one while `broken`. */
  combo: number;
  /** Best combo of the round, shown as consolation after a miss. */
  best: number;
  stage: JuiceStage;
  broken: boolean;
  /** The last answer was wrong: lights down until the next card. */
  resting: boolean;
  cue: Cue | null;
  /** The card needs a keyboard, so the stage leaves it some room. */
  typing: boolean;
  milestone: Milestone | null;
  /** Changes with every combo step, which replays the pop. */
  beat: number;
}

/** The show above the card: a sloth at the decks, and a room that fills up with the combo. */
export function ReviewStage({ combo, best, stage, broken, resting, cue, typing, milestone, beat }: ReviewStageProps) {
  const { lit, label } = climb(combo);
  return (
    <div className={`ph-stage${typing ? " ph-stage-low" : ""}${milestone ? " ph-stage-banner-on" : ""}`}>
      <div className="ph-stage-set">
        <Backdrop stage={stage} resting={resting} />
        <Sloth className="ph-stage-sloth" stage={stage} role="dj" camera={AT_THE_DECKS} cue={cue} />
        <div className="ph-stage-desk">
          <Desk stage={stage} resting={resting} />
        </div>
        <Crowd
          className="ph-stage-crowd"
          stage={stage}
          rows={CROWD_ROWS[stage]}
          size={CROWD_SIZE[stage]}
          lit={resting ? 0.9 : combo === 0 ? 0.3 : Math.min(1, 0.55 + 0.1 * lit + 0.1 * stage)}
          resting={resting}
        />
        <div className="ph-stage-combo" aria-live="polite">
          <span className="ph-slab">{resting ? "One rest" : CALLS[stage]}</span>
          <div className={broken ? "ph-stage-count ph-stage-count-lost" : "ph-stage-count"} data-long={combo > 9} key={broken ? "lost" : beat}>
            <span className="ph-stage-said">{broken ? "Combo broken" : `Combo ${combo}`}</span>
            <span aria-hidden="true">
              <em>×</em>
              {combo}
            </span>
          </div>
        </div>
      </div>
      <div className="ph-meter" aria-hidden="true">
        <div className="ph-lamps">
          {[0, 1, 2, 3, 4].map((lamp) => (
            <i key={lamp} className={!broken && lamp < lit ? "on" : undefined} />
          ))}
        </div>
        <NoteIcon />
        {resting && best > 0 ? `Best ×${best}` : label}
      </div>
      {milestone && <Banner key={milestone.id} {...milestone} />}
    </div>
  );
}

/** Every milestone stops the show for a second and a half: light sticks out, name in lights. */
function Banner({ stage, combo }: Milestone) {
  return (
    <div className="ph-banner" data-stage={stage} aria-hidden="true">
      <div className="ph-banner-set">
        <Backdrop stage={stage} />
        <Sloth className="ph-banner-sloth" stage={stage} role="lightsticks" camera={ON_THE_BANNER} />
      </div>
      <div className="ph-banner-band">
        <span className="ph-banner-jp">
          <StageRuby stage={stage} />
        </span>
        <span className="ph-banner-en">
          {STAGE_INFO[stage].en}
          <small>{combo > 20 ? `×${combo}` : BANNER_NOTES[stage]}</small>
        </span>
      </div>
    </div>
  );
}
