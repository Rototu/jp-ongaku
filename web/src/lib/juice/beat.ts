import type { Cut } from './cut';
import type { JuiceStage } from './stage';

/** Seconds per beat at each stage: 140, 146, 158, 168 and 178 BPM. */
export const TEMPO: Record<JuiceStage, number> = {
  0: 60 / 140,
  1: 60 / 146,
  2: 60 / 158,
  3: 60 / 168,
  4: 60 / 178,
};

/** Light-stick angle, front to back: positive leans to the stage, negative over the shoulder. */
const FRONT = 1.02;
const BACK = -1;
const BACK_QUIET = -0.45;

const smooth = (x: number): number => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};
const phase = (beat: number): number => beat - Math.floor(beat);

/** Seconds on the clock every animation shares. */
export const now = (): number => performance.now() / 1000;

/**
 * The one clock the idol, crowd and stage lights read, so they cannot drift
 * apart. Every method takes the time in seconds, which keeps it testable.
 */
export class BeatClock {
  private tempo = TEMPO[0];
  private origin: number;
  private base = 0;
  private pumpAt = Number.NEGATIVE_INFINITY;
  /** Angle the sticks still have to travel after a retime, so they never jump. */
  private settle = 0;

  constructor(start = 0) {
    this.origin = start;
  }

  beat(t: number): number {
    return this.base + (t - this.origin) / this.tempo;
  }

  /** A right answer lands on a beat, whenever the thumb arrives. */
  hit(stage: JuiceStage, t: number): void {
    this.retime(t, Math.round(this.beat(t)), TEMPO[stage]);
    this.pumpAt = t;
  }

  /** Beat 0 falls on `startsAt`, which can still be ahead of `t`. */
  startCut(cut: Cut, startsAt: number, t: number): void {
    this.retime(t, (t - startsAt) / cut.beat, cut.beat);
    this.pumpAt = startsAt;
  }

  drop(t: number): void {
    this.pumpAt = t;
  }

  /** 1 on a hit, gone about half a second later. */
  pump(t: number): number {
    return t < this.pumpAt ? 0 : Math.exp((this.pumpAt - t) * 7);
  }

  /** Stage beams: hold one side, then whip across to land on the beat. */
  sway(t: number): number {
    const beat = this.beat(t);
    const side = Math.floor(beat) % 2 === 0 ? -1 : 1;
    return side * (1 - 2 * smooth((phase(beat) - 0.62) / 0.38));
  }

  /** Light sticks: hold the front, cock back over the shoulder, slam forward onto the beat. */
  chop(t: number, halfTime = false): number {
    const back = halfTime ? BACK_QUIET : BACK;
    const u = phase(this.beat(t) / (halfTime ? 2 : 1));
    let angle: number;
    if (u < 0.22) angle = FRONT + 0.16 * Math.sin((Math.PI * u) / 0.22);
    else if (u < 0.6) angle = FRONT + (back - FRONT) * smooth((u - 0.22) / 0.38);
    else if (u < 0.74) angle = back - 0.1 * Math.sin((Math.PI * (u - 0.6)) / 0.14);
    else angle = back + (FRONT - back) * ((u - 0.74) / 0.26) ** 2.1;
    return angle + this.settle * Math.exp(-Math.max(0, t - this.origin) * 32);
  }

  private retime(t: number, beat: number, tempo: number): void {
    const before = this.chop(t);
    this.settle = 0;
    this.base = beat;
    this.origin = t;
    this.tempo = tempo;
    this.settle = before - this.chop(t);
  }
}

export const beatClock = new BeatClock();
