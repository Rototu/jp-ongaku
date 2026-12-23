import type { Stage } from './looks';
import { CH, mirror, pose, type Eye, type Pose, type PoseSpec } from './pose';
import { TAU, type Vec3 } from './vec';

/** One pose per beat, looped. */
export type Routine = readonly Pose[];
const STAGES: readonly Stage[] = [0, 1, 2, 3, 4];

/** Eight counts per stage. Counts 9 to 15 mirror them, and 16 is the finale. */
const EIGHTS: readonly (readonly Pose[])[] = [
  // Street: half asleep, small and shy
  [
    pose({ hipX: 0.14, hipRoll: 0.1, chestRoll: -0.08, headRoll: 0.2, handL: [-0.9, -1.1, 0.5], handR: [0.75, -0.55, 0.7], eye: 'half' }),
    pose({ hipX: -0.12, hipRoll: -0.08, chestRoll: 0.06, headRoll: -0.12, headYaw: 0.25, handL: [-1.35, -0.35, 0.4], handR: [1.05, -1.1, 0.3], eye: 'half', footL: [-0.4, 0] }),
    pose({ hipX: 0.05, headRoll: 0.32, headPitch: 0.12, handL: [-1, 0.45, 0.75], handR: [0.35, -0.3, 0.85], eye: 'sleep' }),
    pose({ chestPitch: -0.14, headPitch: -0.28, headRoll: -0.08, handL: [-0.75, 1.95, 0.1], handR: [0.45, 0.42, 1], eye: 'sleep', mouth: 6, elbowL: -0.1 }),
    pose({ hipX: -0.18, hipRoll: -0.12, chestRoll: 0.1, headYaw: -0.35, handL: [-1.5, 0.55, 0.3], handR: [0.95, -1.2, 0.3], footL: [-0.55, 0], eye: 'half' }),
    pose({ hipX: -0.1, chestRoll: 0.12, headRoll: 0.15, headYaw: -0.3, handL: [-1.3, 1.15, 0.4], handR: [0.55, -0.7, 0.7], footL: [-0.55, 0], eye: 'happy', mouth: 2 }),
    pose({ crouch: -0.14, chestPitch: 0.2, headPitch: 0.3, hipX: 0.1, chestRoll: 0.12, handL: [-1.45, -1.2, 0.4], handR: [1, -1.35, 0.4], eye: 'sleep' }),
    pose({ crouch: -0.05, headRoll: 0.34, headPitch: 0.1, chestRoll: 0.1, handL: [0.45, 1.75, 0.1], handR: [-0.35, -0.2, 0.85], eye: 'sleep', elbowL: 0.25, elbowR: -0.2 }),
  ],
  // Fever: big bright arm swings
  [
    pose({ hipX: 0.2, hipRoll: 0.14, chestRoll: -0.2, headRoll: -0.12, headYaw: 0.3, handL: [-1.7, 1.1, 0.1], handR: [-0.55, 1.95, 0.35], footR: [0.48, 0], eye: 'star', mouth: 3 }),
    pose({ hipX: -0.16, hipRoll: -0.12, chestRoll: 0.1, headRoll: 0.18, handL: [-0.55, -0.55, 0.65], handR: [1.45, 1.35, 0.2], footR: [0.48, 0], eye: 'open' }),
    pose({ crouch: -0.2, chestRoll: 0.16, hipX: -0.12, headRoll: -0.15, handL: [-1.3, 1, 0.5], handR: [1.35, -0.05, 0.6], footL: [-0.55, 0], footR: [0.48, 0], eye: 'open', shoulders: 0.05 }),
    pose({ jump: 0.34, chestPitch: -0.1, headPitch: -0.15, chestRoll: 0.12, hipRoll: -0.1, handL: [-1.45, 1.75, 0.1], handR: [1.05, 1.95, 0.1], footL: [-0.4, 0.02], footR: [0.85, 0.32], eye: 'happy', mouth: 5 }),
    pose({ hipX: -0.18, hipRoll: -0.14, chestRoll: 0.08, headYaw: 0.2, handL: [-0.78, -0.5, 0.35], handR: [1.75, 0.85, 1], eye: 'wink', mouth: 2, elbowL: 0, curlR: 0.05 }),
    pose({ hipX: 0.1, chestRoll: 0.16, headYaw: -0.45, headRoll: 0.1, handL: [-1.75, 0.15, 0.3], handR: [-0.35, 0, 0.95], footL: [-0.55, 0], eye: 'open' }),
    pose({ crouch: -0.12, hipX: -0.22, hipRoll: -0.14, chestRoll: -0.2, headYaw: 0.4, handL: [0.75, 1.35, 0.7], handR: [2, 0.75, 0.2], footL: [-0.6, 0], eye: 'star', mouth: 1, headRoll: -0.15 }),
    pose({ hipX: -0.22, hipRoll: -0.18, chestRoll: 0.24, chestYaw: -0.2, headYaw: -0.35, headRoll: 0.12, handL: [-1.5, 1.55, 0.2], handR: [1.45, -1.1, 0.3], footL: [-0.7, 0], footR: [0.4, 0], eye: 'star', mouth: 5, elbowL: 0.2 }),
  ],
  // Red hot: low, wide, punchy
  [
    pose({ crouch: -0.24, hipX: 0.16, chestYaw: 0.35, chestRoll: -0.12, handL: [-1.6, 0.35, 1.2], handR: [1.15, -0.15, -0.1], footL: [-0.6, 0], footR: [0.6, 0], eye: 'open', mouth: 3, curlL: 1, elbowR: 0.1 }),
    pose({ crouch: -0.1, hipX: -0.16, chestYaw: -0.4, chestRoll: 0.1, headYaw: 0.45, handL: [-0.6, -0.35, 0.6], handR: [1.95, 0.35, 0.5], footL: [-0.6, 0], footR: [0.6, 0], eye: 'star', curlR: 1 }),
    pose({ jump: 0.1, chestPitch: 0.05, chestRoll: 0.1, hipRoll: 0.12, hipX: 0.1, handL: [0.5, -0.05, 1.15], handR: [-0.5, 0.08, 1.35], footL: [-0.55, 0.42], footR: [0.3, 0], eye: 'star', mouth: 4, curlL: 0.6, curlR: 0.6, elbowL: -0.2, elbowR: -0.2 }),
    pose({ crouch: -0.06, hipX: 0.2, hipRoll: 0.2, chestRoll: -0.14, headPitch: 0.15, handL: [-1.35, -0.45, 0.3], handR: [1.3, -0.55, 0.3], footL: [-0.5, 0.42], footR: [0.35, 0], eye: 'open', mouth: 2 }),
    pose({ crouch: -0.14, chestRoll: 0.3, hipX: -0.2, headRoll: -0.12, handL: [-1.75, 1.05, 0.1], handR: [1.7, -0.85, 0.2], footL: [-0.75, 0], footR: [0.4, 0], eye: 'star', mouth: 4 }),
    pose({ hipX: 0.16, chestRoll: -0.14, handL: [-0.85, 2.05, 0.1], handR: [0.6, -0.55, 0.6], footL: [-0.4, 0], footR: [0.5, 0], eye: 'open', mouth: 6, curlL: 1, elbowL: -0.1 }),
    pose({ crouch: -0.36, chestPitch: 0.25, headPitch: -0.1, handL: [-1.25, -0.8, 0.6], handR: [0.5, -0.2, 1.1], footL: [-0.7, 0], footR: [0.7, 0], eye: 'half' }),
    pose({ crouch: -0.12, chestPitch: -0.1, headPitch: -0.08, chestRoll: -0.12, hipX: 0.12, headYaw: -0.35, handL: [-1.2, 1.1, 0.25], handR: [1.05, -0.35, 0.4], footL: [-0.6, 0], footR: [0.6, 0], eye: 'star', mouth: 4, elbowL: 0, elbowR: 0.25, curlL: 1, curlR: 1, shoulders: 0.08 }),
  ],
  // Hyper: cute, spinning, enormous heart
  [
    pose({ hipX: 0.14, hipRoll: 0.12, chestRoll: -0.08, headRoll: 0.25, handL: [-1.12, 0.55, 0.6], handR: [1.12, 0.45, 0.6], eye: 'shades', mouth: 1, elbowL: -1, elbowR: -1 }),
    pose({ crouch: -0.18, chestYaw: -0.5, headYaw: -0.3, handL: [-1.7, 0.25, 0.5], handR: [1.5, -0.2, -0.3], footL: [-0.45, 0], footR: [0.45, 0], eye: 'shades' }),
    pose({ jump: 0.3, spin: 1, chestRoll: -0.1, handL: [-0.78, -0.5, 0.4], handR: [0.55, 2, 0.1], footL: [-0.12, 0.05], footR: [0.2, 0.3], eye: 'shades', mouth: 4, elbowL: 0 }),
    pose({ hipRoll: 0.2, hipX: 0.12, chestRoll: 0.1, headRoll: 0.26, handL: [-0.78, 0.55, 1.35], handR: [0.78, 0.55, 1.35], footL: [-0.4, 0.36], footR: [0.25, 0], eye: 'shades', mouth: 2, elbowL: -0.7, elbowR: -0.7, curlL: 0.9, curlR: 0.9 }),
    pose({ hipX: -0.2, hipRoll: -0.2, chestRoll: 0.16, headRoll: -0.2, handL: [-1.45, 1.3, 0.3], handR: [0.6, -0.6, 0.6], footL: [-0.28, 0], footR: [0.45, 0], eye: 'shades', mouth: 2 }),
    pose({ hipX: 0.1, headRoll: 0.2, headYaw: 0.2, handL: [-1.2, 1.3, 0.65], handR: [1, 0.1, 0.95], footR: [0.45, 0.3], eye: 'shades', mouth: 1, elbowL: -0.6 }),
    pose({ crouch: -0.12, hipX: 0.3, hipRoll: 0.28, chestRoll: -0.22, headRoll: -0.1, handL: [-0.8, -0.55, 0.3], handR: [0.85, -0.45, 0.3], elbowL: 0.1, elbowR: 0.1, footL: [-0.3, 0], footR: [0.6, 0], eye: 'shades' }),
    pose({ chestRoll: -0.08, headYaw: 0.3, headRoll: -0.1, handL: [-0.55, -0.55, 0.6], handR: [1.45, 0.65, 1], footL: [-0.3, 0], footR: [0.5, 0], eye: 'shades', mouth: 3, curlR: 0 }),
  ],
  // God mode: slow majesty, then the hang
  [
    pose({ headPitch: -0.18, chestPitch: -0.08, chestRoll: 0.12, hipX: -0.1, handL: [-1.9, 1, 0.2], handR: [2, -0.05, 0.3], footL: [-0.55, 0], footR: [0.4, 0], eye: 'happy', mouth: 3, elbowL: -0.9, elbowR: -0.9 }),
    pose({ crouch: -0.1, hipX: 0.18, hipRoll: 0.12, chestRoll: -0.2, headYaw: 0.35, handL: [-1.2, 1.75, 0.2], handR: [1.7, -0.7, 0.3], footL: [-0.4, 0], footR: [0.65, 0], eye: 'star', mouth: 4 }),
    pose({ crouch: -0.12, headPitch: 0.3, chestPitch: 0.25, chestRoll: 0.18, hipX: 0.12, handL: [-1.75, 0.5, -0.3], handR: [-0.2, -0.3, 0.95], footL: [-0.3, 0], footR: [0.5, 0], eye: 'sleep', elbowR: 0.1 }),
    pose({ jump: 0.3, spin: 1, handL: [-0.45, 2.05, 0.1], handR: [0.4, 0, 0.9], footL: [-0.12, 0.05], footR: [0.12, 0.05], eye: 'star', mouth: 5 }),
    pose({ hipX: -0.22, hipRoll: -0.18, chestRoll: 0.12, headYaw: 0.2, handL: [-0.8, -0.5, 0.3], handR: [1, 1.8, 0.7], footL: [-0.4, 0], footR: [0.45, 0], eye: 'wink', mouth: 2, elbowL: 0.05, curlR: 0.05 }),
    pose({ crouch: -0.2, chestRoll: 0.32, hipX: -0.24, headRoll: -0.15, handL: [-1.7, 1.2, 0.2], handR: [1.75, -0.75, 0.2], footL: [-0.8, 0], footR: [0.4, 0], eye: 'star', mouth: 5 }),
    pose({ crouch: -0.44, chestPitch: 0.25, chestRoll: 0.2, headPitch: -0.1, headRoll: -0.1, handL: [-0.7, -1.1, 0.8], handR: [1.6, 0.95, -0.2], footL: [-0.85, 0], footR: [0.5, 0], eye: 'star', mouth: 2 }),
    pose({ jump: 1.12, hipRoll: 0.26, chestRoll: 0.2, headRoll: -0.3, hipX: 0.1, handL: [-1.55, 1.95, 0], handR: [1.75, 0.2, 0.5], footL: [-0.05, -0.03], footR: [0.6, 0.16], eye: 'star', mouth: 6, curlL: 1.1, elbowL: 0 }),
  ],
];

/** Count 16: a held pose that is bigger than count 8. */
const FINALES: readonly Pose[] = [
  pose({ crouch: -0.16, headRoll: -0.5, headPitch: 0.3, chestRoll: -0.18, hipX: -0.1, handL: [-0.55, -0.95, 0.7], handR: [1.05, 0.75, 0.7], eye: 'sleep', elbowR: -1 }),
  pose({ jump: 0.1, chestRoll: -0.26, hipX: 0.24, hipRoll: 0.2, headYaw: 0.4, handL: [-1.35, -1.15, 0.3], handR: [1.3, 1.8, 0.25], footL: [-0.4, 0], footR: [0.8, 0], eye: 'wink', mouth: 6, elbowR: 0.3 }),
  pose({ crouch: -0.42, chestPitch: 0.1, headPitch: -0.2, handL: [-0.7, 2, 0.2], handR: [1.2, -1, 0.6], footL: [-0.85, 0], footR: [0.6, 0], eye: 'star', mouth: 6, curlL: 1 }),
  pose({ jump: 0.3, hipRoll: -0.12, headRoll: -0.24, handL: [-1.55, 1.7, 0.3], handR: [0.8, 0.55, 1.35], footL: [-0.3, 0], footR: [0.6, 0.32], eye: 'shades', mouth: 6, curlR: 0.9 }),
  pose({ headPitch: -0.25, chestPitch: -0.14, handL: [-1.4, 1.7, 0.2], handR: [1.4, 1.7, 0.2], footL: [-0.6, 0], footR: [0.6, 0], eye: 'star', mouth: 6 }),
];

/** Turns each pose's spin into a yaw that keeps adding up over the routine. */
function withSpins(routine: Routine): Routine {
  let turned = 0;
  return routine.map((step) => {
    turned += step.spin * TAU;
    const values = step.values.slice();
    values[CH.yaw] += turned;
    return { ...step, values };
  });
}

export const DANCE: readonly Routine[] = STAGES.map((stage) => {
  const eight = EIGHTS[stage];
  return withSpins([...eight, ...eight.slice(0, 7).map(mirror), FINALES[stage]]);
});

const DECK_L: Vec3 = [-1, -0.12, 0.95];
const DECK_R: Vec3 = [1, -0.12, 0.95];
const atDecks = (spec: PoseSpec): Pose => pose({ handL: DECK_L, handR: DECK_R, curlL: 0.2, curlR: 0.2, ...spec });

/** Behind the decks: scratching, headphone checks, fist pumps. The quiet stage barely moves. */
export const DJ: readonly Routine[] = STAGES.map((stage) => {
  const asleep = stage === 0;
  const a = asleep ? 0.45 : 1;
  const resting: Eye = asleep ? 'half' : stage === 3 ? 'shades' : stage === 1 ? 'open' : 'star';
  const eye = (other: Eye): Eye => (stage === 3 ? 'shades' : other);
  const raised = (y: number) => (asleep ? -0.12 : y);
  const eight = [
    atDecks({ hipX: 0.12 * a, chestRoll: -0.1 * a, headRoll: 0.16 * a, eye: eye(asleep ? 'sleep' : 'happy') }),
    atDecks({ hipX: -0.1 * a, chestRoll: 0.06 * a, headYaw: 0.35 * a, eye: resting }),
    atDecks({ hipX: 0.1 * a, headRoll: 0.24 * a, handR: asleep ? [0.95, -0.12, 0.95] : [1.12, 0.62, 0.55], eye: eye('half'), elbowR: -1 }),
    atDecks({ crouch: 0.05 * a, chestPitch: -0.08 * a, headPitch: -0.16 * a, handL: [-1.25, raised(1.45), 0.4], eye: resting, mouth: asleep ? 0 : 4 }),
    atDecks({ hipX: -0.14 * a, chestRoll: 0.12 * a, headRoll: -0.14 * a, handL: [-0.8, -0.12, 0.95], handR: [1.05, -0.12, 0.95], eye: resting }),
    atDecks({ hipX: 0.12 * a, headYaw: -0.4 * a, headPitch: 0.1 * a, handR: [0.8, -0.12, 0.95], eye: resting }),
    atDecks({ crouch: -0.06 * a, headPitch: 0.24 * a, handL: [-0.9, -0.12, 0.95], handR: [0.9, -0.12, 0.95], eye: eye('happy') }),
    atDecks({ crouch: 0.05 * a, chestRoll: -0.12 * a, headYaw: 0.2 * a, handR: [1.35, raised(1.3), 0.5], eye: resting, mouth: asleep ? 0 : 5, curlR: asleep ? 0.2 : 1 }),
  ];
  return [...eight, ...eight.map(mirror)];
});

const UP_L: Vec3 = [-1.75, 1.25, 0.1];
const UP_R: Vec3 = [1.75, 1.25, 0.1];
const DOWN_L: Vec3 = [-0.95, 0.2, 1.45];
const DOWN_R: Vec3 = [0.95, 0.2, 1.45];

/** Light sticks, one pose per half beat: slammed forward on it, cocked back up between. */
export const LIGHT_STICKS: readonly Routine[] = STAGES.map((stage) => {
  const eye: Eye = stage === 3 ? 'shades' : 'star';
  const up = (spec: PoseSpec) =>
    pose({ jump: 0.1, chestPitch: -0.16, headPitch: -0.14, handL: UP_L, handR: UP_R, eye, mouth: 6, ...spec });
  const slam = (spec: PoseSpec) =>
    pose({ crouch: -0.14, chestPitch: 0.2, handL: DOWN_L, handR: DOWN_R, eye, mouth: 3, ...spec });
  const four = [
    slam({ headPitch: 0.14, headRoll: -0.1, hipX: 0.1 }),
    up({ headRoll: 0.06 }),
    slam({ headPitch: 0.12, chestRoll: 0.14, headRoll: 0.12, handR: UP_R }),
    up({ headRoll: -0.06, eye: stage === 3 ? eye : 'happy' }),
  ];
  return [...four, ...four.map(mirror)];
});

/** Posing for the foil print, one hand up, with a small bob so the print looks alive. */
export const PORTRAIT: readonly Routine[] = STAGES.map((stage) => {
  const still = (spec: PoseSpec) =>
    pose({
      handL: [-0.75, 0.05, 1], handR: [1.2, 1, 0.6], headRoll: -0.1, headYaw: 0.12, curlR: 0.1,
      eye: stage === 3 ? 'shades' : 'star', mouth: 5, ...spec,
    });
  return [still({}), still({ crouch: -0.05, headRoll: -0.03, chestRoll: 0.04 })];
});

export type ReactionName = 'hit' | 'miss' | 'foil' | 'stage';
export interface Reaction {
  name: ReactionName;
  pose: Pose;
  /** How long it is held. A miss stays down until the next answer. */
  beats: number;
}

const HIT = pose({ jump: 0.12, chestPitch: -0.1, headPitch: -0.16, handL: [-1.3, 1.5, 0.4], handR: [1.3, 1.5, 0.4], eye: 'happy', mouth: 5 });
const MISS = atDecks({ crouch: -0.22, chestPitch: 0.34, headPitch: 0.42, headRoll: 0.26, eye: 'sleep', curlL: 0.1, curlR: 0.1 });
const FOIL = pose({ jump: 0.1, headRoll: 0.18, headPitch: -0.08, handL: [-1.1, 0.45, 0.7], handR: [1.1, 0.45, 0.7], eye: 'star', mouth: 6, elbowL: -1, elbowR: -1 });
const ARRIVALS: Readonly<Record<Stage, Pose>> = {
  0: HIT,
  1: pose({ handL: [-1.45, 1.5, 0.3], handR: [1.4, 0.1, 0.5], chestRoll: 0.18, headYaw: -0.2, eye: 'star', mouth: 6 }),
  2: EIGHTS[2][2],
  3: EIGHTS[3][3],
  4: pose({ headPitch: -0.2, handL: [-1.5, 1.5, 0.3], handR: [1.5, 1.5, 0.3], eye: 'star', mouth: 6 }),
};

export function reactionFor(name: ReactionName, stage: Stage): Reaction {
  switch (name) {
    case 'hit':
      return { name, pose: HIT, beats: 1.1 };
    case 'miss':
      return { name, pose: MISS, beats: Number.POSITIVE_INFINITY };
    case 'foil':
      return { name, pose: FOIL, beats: 3 };
    case 'stage':
      return { name, pose: ARRIVALS[stage], beats: 3 };
  }
}
