import { add, dot, inverse, len, mul, norm, sub, turn, type Mat3, type Vec3 } from './vec';

export const ARM_SEGMENT = 0.66;

/** Something solid the arms must stay out of. */
export interface Wall {
  at: Vec3;
  m: Mat3;
  radii: Vec3;
  /** The head: an arm caught deep inside is steered out through the front. */
  deep?: boolean;
}

export interface Arm {
  shoulder: Vec3;
  elbow: Vec3;
  hand: Vec3;
}
export type Pair<T> = readonly [T, T];

/** Where the arms were last frame, in body space, so no arm can teleport. */
export interface ArmMemory {
  joints: Pair<Pair<Vec3>> | null;
  dt: number;
}

/** Two equal bones from `from` to `to`, bending towards `pole`. */
export function twoBone(from: Vec3, to: Vec3, bone: number, pole: Vec3): Pair<Vec3> {
  let reach = sub(to, from);
  let distance = len(reach);
  const longest = bone * 1.996;
  if (distance > longest) {
    reach = mul(reach, longest / distance);
    distance = longest;
  }
  const along = norm(reach);
  const side = norm(sub(pole, mul(along, dot(pole, along))));
  const bend = Math.sqrt(Math.max(0, bone * bone - (distance * distance) / 4));
  return [add(add(from, mul(along, distance / 2)), mul(side, bend)), add(from, reach)];
}

/** Points tested along an arm: bone, position on it, radius. Past 1 are knuckles and claws. */
type Probe = readonly [bone: 'upper' | 'fore', u: number, radius: number];
const ARM_PROBES: readonly Probe[] = [
  ['upper', 0.6, 0.2],
  ['upper', 0.85, 0.21],
  ['fore', 0, 0.22],
  ['fore', 0.28, 0.22],
  ['fore', 0.52, 0.25],
  ['fore', 0.78, 0.2],
  ['fore', 1, 0.23],
  ['fore', 1.25, 0.22],
  ['fore', 1.42, 0.2],
  ['fore', 1.58, 0.17],
];
const STICK_PROBES: readonly Probe[] = [1.75, 2, 2.25, 2.5, 2.7].map((u) => ['fore', u, 0.15]);
const FOREARM_PROBES = [0.25, 0.6, 1, 1.4];
const FOREARM_GAP = 0.44;
const MAX_PASSES = 40;
const MAX_SPEED = 15;

interface Joints {
  elbow: number[];
  hand: number[];
}
const vec = (v: number[]): Vec3 => [v[0], v[1], v[2]];

/**
 * Bends both arms towards their targets, then pushes them out of every wall
 * and each other until nothing overlaps. Bone lengths always hold.
 */
export function solveArms(
  shoulders: Pair<Vec3>,
  targets: Pair<Vec3>,
  poles: Pair<Vec3>,
  walls: readonly Wall[],
  { sticks = false, memory, chest, body }: { sticks?: boolean; memory?: ArmMemory; chest: Vec3; body: Mat3 },
): Pair<Arm> {
  const toBody = inverse(body);
  const inBody = (v: number[]): Vec3 => turn(toBody, sub(vec(v), chest));
  const arms = shoulders.map((shoulder, i): Joints => {
    const [elbow, hand] = twoBone(shoulder, targets[i], ARM_SEGMENT, poles[i]);
    return { elbow: [...elbow], hand: [...hand] };
  });

  if (memory?.joints && memory.dt < 0.2) {
    const furthest = MAX_SPEED * memory.dt;
    memory.joints.forEach((before, i) => {
      [arms[i].elbow, arms[i].hand].forEach((joint, j) => {
        const move = sub(inBody(joint), before[j]);
        const distance = len(move);
        if (distance <= furthest) return;
        const capped = add(chest, turn(body, add(before[j], mul(move, furthest / distance))));
        joint.splice(0, 3, ...capped);
      });
    });
  }

  const shove = ({ elbow, hand }: Joints, bone: Probe[0], u: number, push: Vec3) => {
    const weight = 1 / ((1 - u) ** 2 + u ** 2);
    for (let c = 0; c < 3; c++) {
      if (bone === 'upper') {
        elbow[c] += push[c] / u;
      } else {
        elbow[c] += push[c] * (1 - u) * weight;
        hand[c] += push[c] * u * weight;
      }
    }
  };
  const stretchBack = ({ elbow, hand }: Joints, shoulder: Vec3) => {
    elbow.splice(0, 3, ...add(shoulder, mul(norm(sub(vec(elbow), shoulder)), ARM_SEGMENT)));
    hand.splice(0, 3, ...add(vec(elbow), mul(norm(sub(vec(hand), vec(elbow))), ARM_SEGMENT)));
  };

  const probes = sticks ? [...ARM_PROBES, ...STICK_PROBES] : ARM_PROBES;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let touching = false;
    arms.forEach((arm, i) => {
      for (const [bone, u, radius] of probes) {
        for (const wall of walls) {
          const from = bone === 'upper' ? shoulders[i] : arm.elbow;
          const to = bone === 'upper' ? arm.elbow : arm.hand;
          const push = pushOut(wall, from, to, u, radius, i === 0 ? -1 : 1);
          if (!push) continue;
          touching = true;
          shove(arm, bone, u, push);
        }
      }
    });
    for (const u of FOREARM_PROBES) {
      for (const w of FOREARM_PROBES) {
        const [left, right] = arms;
        const apart = [0, 1, 2].map(
          (c) => left.elbow[c] + (left.hand[c] - left.elbow[c]) * u - right.elbow[c] - (right.hand[c] - right.elbow[c]) * w,
        );
        const distance = Math.hypot(...apart);
        if (distance >= FOREARM_GAP) continue;
        const away: Vec3 = distance < 0.05 ? [0, 0, 1] : mul(vec(apart), 1 / distance);
        const push = mul(away, (FOREARM_GAP - distance) / 4);
        shove(left, 'fore', u, push);
        shove(right, 'fore', w, mul(push, -1));
        if (distance < FOREARM_GAP - 0.02) touching = true;
      }
    }
    arms.forEach((arm, i) => stretchBack(arm, shoulders[i]));
    if (!touching) break;
  }

  if (memory) {
    memory.joints = [
      [inBody(arms[0].elbow), inBody(arms[0].hand)],
      [inBody(arms[1].elbow), inBody(arms[1].hand)],
    ];
  }
  const finished = (i: 0 | 1): Arm => ({
    shoulder: shoulders[i],
    elbow: vec(arms[i].elbow),
    hand: vec(arms[i].hand),
  });
  return [finished(0), finished(1)];
}

/** How far a ball on the segment must move to leave the wall, or null when it is clear. */
function pushOut(
  { at, m, radii, deep }: Wall,
  from: ArrayLike<number>,
  to: ArrayLike<number>,
  u: number,
  radius: number,
  side: -1 | 1,
): Vec3 | null {
  const dx = from[0] + (to[0] - from[0]) * u - at[0];
  const dy = from[1] + (to[1] - from[1]) * u - at[1];
  const dz = from[2] + (to[2] - from[2]) * u - at[2];
  const [a, b, c] = [radii[0] + radius, radii[1] + radius, radii[2] + radius];
  let x = m[0] * dx + m[1] * dy + m[2] * dz;
  const y = m[3] * dx + m[4] * dy + m[5] * dz;
  let z = m[6] * dx + m[7] * dy + m[8] * dz;
  let inside = Math.hypot(x / a, y / b, z / c);
  if (inside >= 0.999) return null;
  if (inside < 0.75) {
    const steer = 0.75 - inside;
    z += steer * c * (deep ? 0.9 : 0.5);
    x += steer * a * 0.6 * side;
    inside = Math.max(0.2, Math.hypot(x / a, y / b, z / c));
  }
  const slope: Vec3 = [x / (a * a), y / (b * b), z / (c * c)];
  const steep = len(slope);
  const depth = Math.min(0.25, (Math.max(0, 1 - inside) * inside) / steep + 0.001);
  return turn(m, mul(slope, depth / steep));
}
