import { BodySprings, type Outfit } from './body';
import { LOOKS, paint, type Stage } from './looks';
import { CH, CHANNELS, type Channel, type Eye, type Mouth } from './pose';
import { DANCE, DJ, LIGHT_STICKS, PORTRAIT, reactionFor, type Reaction, type ReactionName, type Routine } from './routines';
import { TAU } from './vec';

/** Beats each part runs ahead of the music: hips lead, claws trail. */
const LEADS: Partial<Record<Channel, number>> = {
  crouch: 0.27, hipX: 0.27, hipRoll: 0.27,
  chestRoll: 0.13, chestYaw: 0.13, chestPitch: 0.13, shoulders: 0.13,
  curlL: -0.1, curlR: -0.1, elbowL: -0.1, elbowR: -0.1,
  yaw: -0.12, jump: 0.06,
};
const LEAD = CHANNELS.map((name) => LEADS[name] ?? 0);
/** The part of each beat spent holding still. The rest is travel. */
const HOLD = 0.34;
const FEET = [CH.footLX, CH.footRX] as const;
const PLAIN = new Set<number>([CH.yaw, CH.footLX, CH.footLY, CH.footRX, CH.footRY]);

const smooth = (x: number) => x * x * x * (x * (6 * x - 15) + 10);
const travel = (u: number) => smooth(Math.max(0, (u - HOLD) / (1 - HOLD)));
const wrap = (i: number, n: number) => ((i % n) + n) % n;
const wholeTurns = (angle: number) => Math.round(angle / TAU) * TAU;

export interface Expression {
  eye: Eye;
  mouth: Mouth;
}

/** The routine at a beat: a lazy hold, then a snap that lands on the next one. */
export function sampleRoutine(routine: Routine, beat: number, out: Float32Array): Expression {
  const n = routine.length;
  for (let c = 0; c < CHANNELS.length; c++) {
    const at = beat + LEAD[c];
    const i = Math.floor(at);
    const u = at - i;
    const from = routine[wrap(i, n)].values[c];
    const to = routine[wrap(i + 1, n)].values[c];
    if (PLAIN.has(c)) {
      out[c] = from + (to - from) * travel(u);
      continue;
    }
    const before = routine[wrap(i - 1, n)].values[c];
    const windUp = u < 0.5 ? 0.07 * Math.sin(TAU * u) : 0;
    const wobble = (from - before) * 0.13 * Math.sin(TAU * 1.2 * u) * Math.exp(-4.5 * u) * (1 - u);
    const value = from + (to - from) * (travel(u) - windUp) + wobble;
    out[c] = c === CH.jump ? Math.max(0, value) : value;
  }
  const u = beat - Math.floor(beat);
  const now = routine[wrap(Math.floor(beat), n)];
  const next = routine[wrap(Math.floor(beat) + 1, n)];
  for (const foot of FEET) {
    const step = Math.abs(next.values[foot] - now.values[foot]);
    if (step > 0.01) out[foot + 1] += Math.sin(Math.PI * travel(u)) * Math.min(0.24, 0.1 + step * 0.6);
  }
  const { eye, mouth } = u > 0.72 ? next : now;
  return { eye, mouth };
}

export type Role = 'dance' | 'dj' | 'lightsticks' | 'portrait';
const ROUTINES: Record<Role, readonly Routine[]> = {
  dance: DANCE, dj: DJ, lightsticks: LIGHT_STICKS, portrait: PORTRAIT,
};

export interface SlothFrame extends Expression {
  values: Float32Array;
  outfit: Outfit;
  springs: BodySprings;
}

/** One sloth on screen. It dances its routine, and glides into and out of reactions. */
export class SlothActor {
  readonly stage: Stage;
  private readonly role: Role;
  private readonly outfit: Outfit;
  private readonly springs = new BodySprings();
  private readonly target = new Float32Array(CHANNELS.length);
  private readonly shown = new Float32Array(CHANNELS.length);
  /** What is left of the last pose while gliding to the next. */
  private readonly offset = new Float32Array(CHANNELS.length);
  private glideFrom = Number.NEGATIVE_INFINITY;
  private glideNext = false;
  private started = false;
  private lastBeat = 0;
  private leaping = false;
  private reaction: (Reaction & { from: number }) | null = null;

  constructor(stage: Stage, role: Role, stickColor = '#e2ff5c') {
    this.stage = stage;
    this.role = role;
    this.outfit = role === 'lightsticks' ? { ...LOOKS[stage], sticks: paint(stickColor) } : LOOKS[stage];
  }

  /** Take over from another sloth mid-move, reaction included, for a change of outfit. */
  continueFrom(other: SlothActor): this {
    this.shown.set(other.shown);
    this.started = this.glideNext = other.started;
    this.reaction = other.reaction && { ...reactionFor(other.reaction.name, this.stage), from: other.reaction.from };
    return this;
  }

  react(name: ReactionName, beat: number): void {
    this.reaction = { ...reactionFor(name, this.stage), from: beat };
    this.glideNext = true;
  }

  calm(): void {
    if (this.reaction) this.glideNext = true;
    this.reaction = null;
  }

  /**
   * The pose at time `t` in seconds. Call it once per frame and draw the result
   * once: drawing steps the cloth, and the next call reuses the same arrays.
   */
  frame(t: number, beat: number, singing = false): SlothFrame {
    const { reaction } = this;
    if (reaction && beat < reaction.from - 0.5) reaction.from = beat;
    if (reaction && beat >= reaction.from + reaction.beats) this.calm();

    const routine = ROUTINES[this.role][this.stage];
    const expression = sampleRoutine(routine, this.role === 'lightsticks' ? beat * 2 : beat, this.target);
    if (this.reaction) Object.assign(expression, this.holdReaction(this.reaction, t, beat));
    // The music jumped, so glide there. On a slow phone every frame is a leap, and only the first one counts.
    const leaping = Math.abs(beat - this.lastBeat) > 0.3;
    if (leaping && !this.leaping && !this.reaction) this.glideNext = true;
    this.leaping = leaping;
    this.lastBeat = beat;
    this.glide(t);

    const blink = (t * 0.31 + this.stage * 0.17) % 1 < 0.035;
    if (blink && (expression.eye === 'open' || expression.eye === 'half')) expression.eye = 'sleep';
    if (singing) expression.mouth = this.reaction?.name === 'miss' ? 0 : lyric(beat);

    this.springs.advance(t);
    return { ...expression, values: this.shown, outfit: this.outfit, springs: this.springs };
  }

  private holdReaction({ name, pose, from }: Reaction & { from: number }, t: number, beat: number): Expression {
    const { target } = this;
    const missed = name === 'miss';
    const eased = Math.min(1, beat - from);
    const breath = missed ? 0.015 * Math.sin(t * 1.7) : 0.05 * Math.sin((TAU * beat) / 2) * eased;
    target.set(pose.values);
    target[CH.headRoll] += breath * 2;
    target[CH.crouch] += missed ? breath : Math.abs(Math.sin(Math.PI * beat)) * 0.05 * eased;
    target[CH.hipX] += breath;
    return { eye: this.stage === 3 && !missed ? 'shades' : pose.eye, mouth: pose.mouth };
  }

  /** Follows the target. After a change of plan it covers the gap smoothly instead of cutting. */
  private glide(t: number): void {
    const { target, shown, offset } = this;
    if (!this.started) {
      this.started = true;
      this.glideNext = false;
      shown.set(target);
      return;
    }
    if (this.glideNext) {
      for (let c = 0; c < shown.length; c++) offset[c] = shown[c] - target[c];
      offset[CH.yaw] -= wholeTurns(offset[CH.yaw]);
      this.glideFrom = t;
      this.glideNext = false;
    }
    const since = t - this.glideFrom;
    const left = since < 1.2 ? Math.exp(-since * 15) * (1 + 15 * since) : 0;
    for (let c = 0; c < shown.length; c++) shown[c] = target[c] + offset[c] * left;
    if (left <= 0.02) return;
    for (const foot of FEET) {
      shown[foot + 1] += Math.min(0.18, Math.abs(offset[foot]) * 0.9) * Math.sin(Math.PI * (1 - left));
    }
  }
}

/** Mouth shape for singing: it opens on every half beat and closes again. */
function lyric(beat: number): Mouth {
  const u = wrap(beat * 2, 1);
  return Math.round(1 + 5 * Math.exp(-3.2 * u) * Math.min(1, u / 0.06)) as Mouth;
}
