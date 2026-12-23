import { ARM_SEGMENT, solveArms, twoBone, type Arm, type ArmMemory, type Pair, type Wall } from './arms';
import { CapeSprings, drawCape, STILL_CAPE } from './cape';
import { paint, type Look } from './looks';
import type { Paint, Parts } from './parts';
import { CH, type Channel } from './pose';
import { Pendulum } from './springs';
import {
  add, compose, cross, len, mix, mul, norm, place, rotation, sub, turn, ZERO, type Mat3, type Vec3,
} from './vec';

const FUR = paint('#b98558', '#8d5c39');
const CLAW = paint('#fff1cf', '#d9bd8c');
const STICK_GRIP = paint('#fffdf0', '#cfd6c4');
const STICK_CORE = paint('#fffdf0');
const CUPS = paint('#1b2a20');
const NOSE = paint('#2c1a12');
const TROUSERS = paint('#24493a', '#163026');
const INK = paint('#071810');

const LEG_SEGMENT = 0.31;
const HEAD_SCALE = 1.06;
/** Half width, height and depth of the drawn head. */
export const HEAD_RADII: Vec3 = [HEAD_SCALE, 0.87 * HEAD_SCALE, 0.82 * HEAD_SCALE];
const SIDES = [-1, 1] as const;

export interface Outfit extends Look {
  /** Colour of the light sticks, when holding them. */
  sticks?: Paint;
}

/** Everything that remembers the last frame: cloth, hair, and where the arms were. */
export class BodySprings {
  t = 0;
  dt = 0;
  private started = false;
  readonly arms: ArmMemory = { joints: null, dt: 0 };
  readonly tuft = new Pendulum(260, 11, 0.42);
  readonly cape = new CapeSprings();

  /** Call once per frame. If time runs backwards, everything restarts at rest. */
  advance(t: number): void {
    const dt = this.started ? t - this.t : 0;
    this.started = true;
    this.t = t;
    this.dt = this.arms.dt = dt < 0 ? Number.POSITIVE_INFINITY : dt;
  }
}

export interface Skeleton {
  hip: Vec3;
  chest: Vec3;
  head: Vec3;
  headTurn: Mat3;
  arms: Pair<Arm>;
  ankles: Pair<Vec3>;
}

/** Turns pose channels into solid parts, and returns the joints it used. */
export function buildBody(parts: Parts, values: ArrayLike<number>, outfit: Outfit, springs?: BodySprings): Skeleton {
  parts.clear();
  const get = (name: Channel) => values[CH[name]];
  const point = (x: Channel): Vec3 => [values[CH[x]], values[CH[x] + 1], values[CH[x] + 2]];

  const facing = rotation(get('yaw'), 0, 0);
  const root: Vec3 = [0, get('jump'), 0];
  const hip = place(root, facing, [get('hipX'), 0.66 + get('crouch') * 0.8, 0]);
  const hipTurn = compose(facing, rotation(0, 0, get('hipRoll')));
  const chestTurn = compose(facing, rotation(get('chestYaw'), get('chestPitch'), get('chestRoll')));
  const headTurn = compose(facing, rotation(get('headYaw'), get('headPitch'), get('headRoll')));
  const chest = place(place(hip, hipTurn, [0, 0.2, 0]), chestTurn, [0, 0.36, 0]);
  const head = place(place(chest, chestTurn, [0, 0.18, 0]), headTurn, [0, 0.84, 0.1]);
  const tuftTrail = springs?.tuft.follow(head, springs.dt) ?? ZERO;

  const leg = (side: -1 | 1, foot: 'footLX' | 'footRX'): Vec3 => {
    const target = place(root, facing, [values[CH[foot]], values[CH[foot] + 1] + 0.15, 0.06]);
    const socket = place(hip, hipTurn, [side * 0.2, -0.1, 0]);
    const [knee, ankle] = twoBone(socket, target, LEG_SEGMENT, turn(facing, [side * 0.55, 0.1, 1]));
    drawLeg(parts, socket, knee, ankle, compose(facing, rotation(side * 0.35, 0, 0)));
    return ankle;
  };
  const ankles: Pair<Vec3> = [leg(-1, 'footLX'), leg(1, 'footRX')];

  parts.blob(hipTurn, place(hip, hipTurn, [0, -0.1, 0]), [0.4, 0.22, 0.35], TROUSERS);
  parts.slab(hipTurn, place(hip, hipTurn, [0, 0.22, 0]), place(chest, chestTurn, [0, -0.05, 0]), 0.45, 0.37, 0.84, outfit.jacket);
  parts.blob(hipTurn, hip, [0.48, 0.11, 0.41], outfit.cuffs);
  parts.blob(chestTurn, place(chest, chestTurn, [0, 0.16, -0.1]), [0.5, 0.2, 0.38], outfit.cuffs);
  parts.blob(chestTurn, place(chest, chestTurn, [0, -0.2, 0.35]), [0.17, 0.17, 0.05], INK, 0.02);
  parts.blob(chestTurn, place(chest, chestTurn, [0, -0.2, 0.39]), [0.08, 0.08, 0.04], outfit.trim, 0.02, 'flat');

  const shoulder = (side: -1 | 1) => place(chest, chestTurn, [side * 0.38, -0.13 + get('shoulders'), 0.04]);
  const pole = (side: -1 | 1, swing: number) => turn(facing, [side * Math.cos(swing), Math.sin(swing), -0.3]);
  const ear = (side: -1 | 1): Wall => ({
    at: place(head, headTurn, mul([side * 1.1, -0.06, 0], HEAD_SCALE)),
    m: headTurn,
    radii: mul([0.2, 0.34, 0.32], HEAD_SCALE),
  });
  const walls: readonly Wall[] = [
    { at: head, m: headTurn, radii: HEAD_RADII, deep: true },
    ear(-1),
    ear(1),
    {
      at: mix(place(hip, hipTurn, [0, 0.2, 0]), place(chest, chestTurn, [0, -0.02, 0]), 0.5),
      m: chestTurn,
      radii: [0.4, 0.5, 0.35],
    },
  ];
  const arms = solveArms(
    [shoulder(-1), shoulder(1)],
    [place(chest, facing, point('handLX')), place(chest, facing, point('handRX'))],
    [pole(-1, get('elbowL')), pole(1, get('elbowR'))],
    walls,
    { sticks: Boolean(outfit.sticks), memory: springs?.arms, chest, body: facing },
  );

  if (outfit.cape) {
    drawCape(
      parts,
      {
        chest,
        chestTurn,
        hands: [arms[0].hand, arms[1].hand],
        centreX: hip[0] * 0.6,
        yaw: get('yaw'),
        jump: get('jump'),
      },
      springs?.cape.follow(chest, get('yaw'), springs.dt) ?? STILL_CAPE,
      springs?.t ?? 0,
    );
  }
  drawArm(parts, arms[0], -1, get('curlL'), facing, outfit);
  drawArm(parts, arms[1], 1, get('curlR'), facing, outfit);
  drawHead(parts, head, headTurn, tuftTrail, outfit.trim);
  return { hip, chest, head, headTurn, arms, ankles };
}

function drawLeg(parts: Parts, socket: Vec3, knee: Vec3, ankle: Vec3, footTurn: Mat3): void {
  parts.limb(socket, knee, 0.2, 0.19, TROUSERS);
  parts.limb(knee, ankle, 0.17, 0.16, FUR);
  parts.blob(footTurn, place(ankle, footTurn, [0, -0.02, 0.1]), [0.21, 0.15, 0.26], FUR);
  for (const toe of [-1, 0, 1]) {
    const from = place(ankle, footTurn, [toe * 0.11, -0.05, 0.29]);
    parts.limb(from, place(ankle, footTurn, [toe * 0.12, -0.07, 0.37]), 0.055, 0.045, CLAW, 0.035);
  }
}

function drawArm(parts: Parts, arm: Arm, side: -1 | 1, curl: number, facing: Mat3, { jacket, cuffs, sticks }: Outfit): void {
  const { shoulder, elbow, hand } = arm;
  const along = norm(sub(hand, elbow));
  const cuff = add(elbow, mul(along, ARM_SEGMENT * 0.5));
  parts.limb(shoulder, elbow, 0.2, 0.19, jacket);
  parts.limb(add(elbow, mul(along, ARM_SEGMENT * 0.45)), hand, 0.15, 0.16, FUR);
  parts.limb(elbow, cuff, 0.19, 0.21, jacket);
  parts.limb(cuff, add(cuff, mul(along, 0.05)), 0.225, 0.225, cuffs);

  const front = turn(facing, [0, 0, 1]);
  const sideways = cross(along, front);
  const across = len(sideways) < 0.2 ? turn(facing, [1, 0, 0]) : norm(sideways);
  const palm = cross(across, along);
  const inwards = add(mul(palm, -0.75), mul(across, -side * 0.65));
  const tip = norm(add(mul(along, Math.cos(curl * 1.5)), mul(inwards, Math.sin(curl * 1.5))));
  const grip = add(hand, mul(along, 0.05));

  parts.limb(hand, add(hand, mul(along, 0.08)), 0.2, 0.2, FUR);
  for (const claw of [-1, 0, 1]) {
    const root = add(grip, add(mul(along, 0.1), mul(across, claw * 0.115)));
    const knuckle = add(root, add(mul(along, 0.13), mul(across, claw * 0.03)));
    parts.limb(root, knuckle, 0.065, 0.062, CLAW, 0.035);
    parts.limb(knuckle, add(knuckle, mul(tip, 0.09)), 0.062, 0.045, CLAW, 0.035);
  }
  if (!sticks) return;
  const base = add(grip, mul(along, 0.02));
  const on = (distance: number, lift = 0) => add(add(base, mul(along, distance)), mul(front, lift));
  parts.limb(on(-0.3), on(0.22), 0.085, 0.085, STICK_GRIP, 0.05);
  parts.limb(on(0.32), on(1.05), 0.12, 0.12, sticks, undefined, 'flat');
  parts.limb(on(0.36, 0.09), on(0.98, 0.09), 0.05, 0.05, STICK_CORE, 0, 'flat');
}

function drawHead(parts: Parts, head: Vec3, m: Mat3, tuftTrail: Vec3, trim: Paint): void {
  const S = HEAD_SCALE;
  const at = (x: number, y: number, z: number) => place(head, m, [x * S, y * S, z * S]);
  const radii = (x: number, y: number, z: number): Vec3 => [x * S, y * S, z * S];

  const curl = at(0.02, 0.99, 0.24);
  parts.limb(at(-0.1, 0.78, 0.2), curl, 0.13 * S, 0.12 * S, FUR);
  parts.limb(curl, add(at(0.24, 1, 0.28), mul(tuftTrail, 0.8)), 0.12 * S, 0.05 * S, FUR);
  parts.blob(m, head, HEAD_RADII, FUR, undefined, 'face');
  parts.blob(m, at(0, -0.2, 0.785), radii(0.12, 0.08, 0.08), NOSE, 0.015, 'glossy');

  const band = Array.from({ length: 11 }, (_, i) => {
    const angle = 0.06 + (i / 10) * (Math.PI - 0.12);
    return at(Math.cos(angle) * 1.07, Math.sin(angle) - 0.02, -0.04);
  });
  for (let i = 1; i < band.length; i++) parts.limb(band[i - 1], band[i], 0.085 * S, 0.085 * S, trim, 0.05);
  const shaded: Paint = { lit: trim.shade, shade: trim.shade };
  for (const side of SIDES) {
    parts.blob(m, at(side * 0.99, -0.06, 0), radii(0.14, 0.33, 0.31), CUPS);
    parts.blob(m, at(side * 1.1, -0.06, 0), radii(0.13, 0.3, 0.28), trim, undefined, 'glossy');
    parts.blob(m, at(side * 1.21, -0.06, 0.02), radii(0.05, 0.15, 0.14), shaded, 0.02);
  }
}
