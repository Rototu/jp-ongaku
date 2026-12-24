import './booth.css';
import type { ReactNode } from 'react';
import type { JuiceStage } from '../../lib/juice';
import { Backdrop, Desk } from './Backdrop';
import { Crowd } from './Crowd';
import { Sloth, type Cue } from './Sloth';

/** Framing of the sloth, in CSS pixels, for the canvas size in booth.css. */
const AT_THE_DECKS = { x: 0, y: 1.66, scale: 61 };

const CROWD_ROWS: Readonly<Record<JuiceStage, number>> = { 0: 1, 1: 2, 2: 2, 3: 3, 4: 3 };
const CROWD_SIZE: Readonly<Record<JuiceStage, number>> = { 0: 30, 1: 29, 2: 27, 3: 25, 4: 24 };

interface BoothProps {
  stage: JuiceStage;
  /** Lights down after a miss. */
  resting?: boolean;
  cue?: Cue | null;
  /** How many of the crowd's light sticks are on, 0 to 1. */
  lit: number;
  className?: string;
  children?: ReactNode;
}

/** The painted set with the sloth at the decks. Children are drawn on top. */
export function Booth({ stage, resting = false, cue = null, lit, className = '', children }: BoothProps) {
  return (
    <div className={`ph-booth ${className}`}>
      <Backdrop stage={stage} resting={resting} />
      <Sloth className="ph-booth-sloth" stage={stage} role="dj" camera={AT_THE_DECKS} cue={cue} />
      <div className="ph-booth-desk">
        <Desk stage={stage} resting={resting} />
      </div>
      <Crowd
        className="ph-booth-crowd"
        stage={stage}
        rows={CROWD_ROWS[stage]}
        size={CROWD_SIZE[stage]}
        lit={lit}
        resting={resting}
      />
      {children}
    </div>
  );
}
