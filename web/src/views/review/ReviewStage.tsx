import "./phone-stage.css";
import { Fragment, type CSSProperties } from "react";
import { STAGE_INFO, type JuiceStage } from "../../lib/juice";
import { Backdrop, Crowd, Desk, Sloth, STAGE_PALETTE, REST_PALETTE, type Cue } from "../../components/stage";

/** Framing of each sloth, in CSS pixels, for the canvas sizes in phone-stage.css. */
const AT_THE_DECKS = { x: 0, y: 1.54, scale: 56 };
const CLOSE_UP = { x: 0, y: 2.1, scale: 41 };
const ON_THE_BANNER = { x: 0, y: 2.05, scale: 60 };

const CROWD_ROWS: Readonly<Record<JuiceStage, number>> = { 0: 1, 1: 2, 2: 2, 3: 3, 4: 3 };
const CROWD_SIZE: Readonly<Record<JuiceStage, number>> = { 0: 30, 1: 29, 2: 27, 3: 25, 4: 24 };

export interface Milestone {
  id: number;
  combo: number;
  stage: JuiceStage;
}

/** Steps lit out of five on the way to the next milestone. Past 20 they are ten answers apart. */
function stepsLit(combo: number): number {
  return combo >= 20 ? Math.floor((combo % 10) / 2) : combo % 5;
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
  stage: JuiceStage;
  broken: boolean;
  /** The last answer was wrong: lights down until the next card. */
  resting: boolean;
  cue: Cue | null;
  /** Cards with a keyboard or a player on screen get a close-up instead of the whole set. */
  compact: boolean;
  milestone: Milestone | null;
  /** Changes with every combo step, which replays the pop. */
  beat: number;
}

/** The show above the card: a sloth at the decks, and a room that fills up with the combo. */
export function ReviewStage({ combo, stage, broken, resting, cue, compact, milestone, beat }: ReviewStageProps) {
  const palette = resting ? REST_PALETTE : STAGE_PALETTE[stage];
  const { en } = STAGE_INFO[stage];
  return (
    <div
      className={`ph-stage${compact ? " ph-stage-compact" : ""}${milestone ? " ph-stage-banner-on" : ""}`}
      style={{ "--ph-stage-color": palette.color, "--ph-stage-dark": palette.dark, "--ph-stage-shadow": palette.shadow } as CSSProperties}
    >
      <div className="ph-stage-set">
        <Backdrop stage={stage} resting={resting} />
        <Sloth
          className="ph-stage-sloth"
          key={compact ? "close-up" : "decks"}
          stage={stage}
          role="dj"
          camera={compact ? CLOSE_UP : AT_THE_DECKS}
          cue={cue}
        />
        {!compact && (
          <>
            <div className="ph-stage-desk">
              <Desk stage={stage} resting={resting} />
            </div>
            <Crowd
              className="ph-stage-crowd"
              stage={stage}
              rows={CROWD_ROWS[stage]}
              size={CROWD_SIZE[stage]}
              lit={resting ? 0.9 : combo === 0 ? 0.3 : Math.min(1, 0.55 + 0.1 * stepsLit(combo) + 0.1 * stage)}
              resting={resting}
            />
          </>
        )}
        <div className="ph-stage-combo" aria-live="polite">
          {combo > 0 && (
            <div className={broken ? "ph-stage-count ph-stage-count-lost" : "ph-stage-count"} key={broken ? "lost" : beat}>
              <span className="ph-stage-said">{broken ? "Combo broken" : `Combo ${combo}`}</span>
              <span aria-hidden="true">
                <em>×</em>
                {combo}
              </span>
            </div>
          )}
          {stage > 0 && !broken && (
            <div className="ph-stage-tag">
              {en} <b>XP ×2</b>
            </div>
          )}
          <div className="ph-stage-steps" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((step) => (
              <i key={step} className={!broken && step < stepsLit(combo) ? "on" : undefined} />
            ))}
          </div>
        </div>
      </div>
      {milestone && <Banner key={milestone.id} {...milestone} />}
    </div>
  );
}

/** Every milestone stops the show for a second and a half: light sticks out, name in lights. */
function Banner({ stage, combo }: Milestone) {
  const { color } = STAGE_PALETTE[stage];
  return (
    <div className="ph-banner" data-stage={stage} style={{ "--ph-stage-color": color } as CSSProperties} aria-hidden="true">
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
          <small>{combo === 5 ? "Double XP" : `×${combo}`}</small>
        </span>
      </div>
    </div>
  );
}
