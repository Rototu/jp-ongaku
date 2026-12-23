import { useRef } from 'react';
import type { JuiceStage } from '../../lib/juice';
import { drawSloth, SlothActor, type Camera, type ReactionName, type Role } from '../../lib/sloth';
import { PIXEL_RATIO, type Paint } from './painter';
import { STAGE_PALETTE } from './palette';
import { StageCanvas } from './StageCanvas';

/** Something that just happened. Pass a new object for every event, and null to go back to dancing. */
export interface Cue {
  name: ReactionName;
}

interface SlothProps {
  stage: JuiceStage;
  role: Role;
  /** Framing in CSS pixels. Keep it constant, so the sloth never moves with the layout. */
  camera: Camera;
  cue?: Cue | null;
  singing?: boolean;
  className?: string;
}

/** The mascot on a canvas. It keeps its pose when the stage changes, so it changes outfit mid-dance. */
export function Sloth({ stage, role, camera, cue = null, singing = false, className }: SlothProps) {
  const actor = useRef<SlothActor | null>(null);
  const playedCue = useRef<Cue | null>(null);

  const paint: Paint = (canvas, { t, clock, still }) => {
    const beat = clock.beat(t);
    const newCue = playedCue.current !== cue;
    if (!actor.current || actor.current.stage !== stage || (still && newCue)) {
      const next = new SlothActor(stage, role, STAGE_PALETTE[stage].lights[0]);
      actor.current = actor.current && !still ? next.continueFrom(actor.current) : next;
      if (still && cue) actor.current.react(cue.name, beat);
    }
    if (newCue && !still) {
      if (cue) actor.current.react(cue.name, beat);
      else actor.current.calm();
    }
    playedCue.current = cue;
    drawSloth(canvas, actor.current.frame(t, beat, singing && !still), {
      x: camera.x,
      y: camera.y,
      scale: camera.scale * PIXEL_RATIO,
    });
  };
  return <StageCanvas paint={paint} className={className} />;
}
