import type { Vec3 } from './vec';

/** Everything that moves. Hands are relative to the chest, L is the viewer's left. */
export const CHANNELS = [
  'x', 'crouch', 'jump', 'yaw',
  'hipX', 'hipRoll', 'hipYaw',
  'chestRoll', 'chestYaw', 'chestPitch',
  'headYaw', 'headPitch', 'headRoll',
  'handLX', 'handLY', 'handLZ', 'handRX', 'handRY', 'handRZ',
  'elbowL', 'elbowR',
  'footLX', 'footLY', 'footRX', 'footRY',
  'shoulders', 'curlL', 'curlR',
] as const;
export type Channel = (typeof CHANNELS)[number];

export const CH = Object.fromEntries(CHANNELS.map((name, i) => [name, i])) as Record<Channel, number>;

export type Eye = 'open' | 'half' | 'sleep' | 'happy' | 'star' | 'shades' | 'wink' | 'winkL';
/** 0 is the closed "w", 6 is a full shout. */
export type Mouth = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface Pose {
  values: Float32Array;
  eye: Eye;
  mouth: Mouth;
  /** Full turns to make on the way into this pose. */
  spin: number;
}

type HandOrFoot = 'handLX' | 'handLY' | 'handLZ' | 'handRX' | 'handRY' | 'handRZ' | 'footLX' | 'footLY' | 'footRX' | 'footRY';
export interface PoseSpec extends Partial<Record<Exclude<Channel, HandOrFoot>, number>> {
  handL?: Vec3;
  handR?: Vec3;
  footL?: readonly [number, number];
  footR?: readonly [number, number];
  eye?: Eye;
  mouth?: Mouth;
  spin?: number;
}

const ARM_SCALE = 0.72;
const FOOT_SCALE = 0.74;

/** Short arms cannot reach over a big head, so high targets go up and out, beside the cheeks. */
function reach([x, y, z]: Vec3, side: -1 | 1): Vec3 {
  let out = side * x;
  if (y > 0.25 && z < 0.95) {
    if (out < -0.1) {
      out *= 0.8;
      y = 0.12;
      z = 1.05;
    } else {
      const lift = Math.min(1, (y - 0.25) / 1.5);
      out = Math.max(out, 1.45 + 0.2 * lift);
      y = 0.42 + 0.7 * lift;
      z = Math.max(z, 0.42);
    }
  }
  return [side * out * ARM_SCALE, y * ARM_SCALE, z * ARM_SCALE];
}

export function pose(spec: PoseSpec = {}): Pose {
  const {
    handL = [-0.95, -0.95, 0.4],
    handR = [0.95, -0.95, 0.4],
    footL = [-0.3, 0],
    footR = [0.3, 0],
    eye = 'open',
    mouth = 0,
    spin = 0,
    ...rest
  } = spec;
  const values = new Float32Array(CHANNELS.length);
  const set = (from: Channel, numbers: readonly number[]) => values.set(numbers, CH[from]);
  set('elbowL', [-0.5, -0.5]);
  set('curlL', [0.4, 0.4]);
  set('handLX', reach(handL, -1));
  set('handRX', reach(handR, 1));
  set('footLX', [footL[0] * FOOT_SCALE, footL[1]]);
  set('footRX', [footR[0] * FOOT_SCALE, footR[1]]);
  for (const [name, value] of Object.entries(rest)) values[CH[name as Channel]] = value;
  return { values, eye, mouth, spin };
}

const SWAPPED: readonly (readonly [Channel, Channel, 1 | -1])[] = [
  ['handLX', 'handRX', -1],
  ['handLY', 'handRY', 1],
  ['handLZ', 'handRZ', 1],
  ['elbowL', 'elbowR', 1],
  ['footLX', 'footRX', -1],
  ['footLY', 'footRY', 1],
  ['curlL', 'curlR', 1],
];
const NEGATED: readonly Channel[] = [
  'x', 'hipX', 'hipRoll', 'hipYaw', 'chestRoll', 'chestYaw', 'headYaw', 'headRoll', 'yaw',
];

export function mirror(from: Pose): Pose {
  const values = from.values.slice();
  for (const [left, right, sign] of SWAPPED) {
    values[CH[left]] = from.values[CH[right]] * sign;
    values[CH[right]] = from.values[CH[left]] * sign;
  }
  for (const name of NEGATED) values[CH[name]] *= -1;
  return { values, eye: from.eye === 'wink' ? 'winkL' : from.eye, mouth: from.mouth, spin: -from.spin };
}
