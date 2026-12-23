import { TEMPO } from './beat';
import { stageFor, type JuiceStage } from './stage';

/** A finished round as music: one note per card, then a drop. */
export interface Cut {
  /** Best stage the round reached. It picks the tempo and the size of the band. */
  stage: JuiceStage;
  /** The combo after each card, in order. 0 is a miss, which plays as a hole. */
  notes: readonly number[];
  notesPerBeat: 1 | 2;
  /** Seconds per beat. */
  beat: number;
  /** The beat the drop lands on, straight after the last card. */
  dropBeat: number;
  /** When the show is over. The last chord rings on a moment longer, so let it. */
  seconds: number;
}

/** From this many cards on, two share a beat, so a long round stays a short song. */
const DOUBLE_TIME_FROM = 12;

export function planCut(notes: readonly number[]): Cut {
  const stage = stageFor(Math.max(0, ...notes));
  const notesPerBeat = notes.length >= DOUBLE_TIME_FROM ? 2 : 1;
  const beat = TEMPO[stage];
  const dropBeat = Math.ceil(notes.length / notesPerBeat);
  const finish = stage === 0 ? 1.5 : 3;
  return { stage, notes, notesPerBeat, beat, dropBeat, seconds: (dropBeat + finish) * beat };
}

/** When a note plays, in seconds after the cut starts. */
export function noteTime(cut: Cut, index: number): number {
  return (index * cut.beat) / cut.notesPerBeat;
}
