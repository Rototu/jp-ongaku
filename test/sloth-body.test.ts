import { describe, expect, test } from 'bun:test';
import { BodySprings, buildBody, HEAD_RADII, type Skeleton } from '../web/src/lib/sloth/body';
import { LOOKS } from '../web/src/lib/sloth/looks';
import { Parts } from '../web/src/lib/sloth/parts';
import { mirror, pose, type PoseSpec } from '../web/src/lib/sloth/pose';
import { Pendulum, TurnLag } from '../web/src/lib/sloth/springs';
import { inverse, len, mix, sub, TAU, turn, type Vec3 } from '../web/src/lib/sloth/vec';

const build = (spec: PoseSpec): Skeleton => buildBody(new Parts(), pose(spec).values, LOOKS[1]);

/** The lowest point of every limb end. The outline may touch the floor, but cloth must not sink into it. */
const undersides = ({ data, count }: Parts) =>
  Array.from({ length: count }, (_, i) => data[i * 25 + 14] - data[i * 25 + 16]).filter((_, i) => data[i * 25 + 16] < 1);

/** Below 1 the point is inside the head. */
function headDistance({ head, headTurn }: Skeleton, point: Vec3): number {
  const [x, y, z] = turn(inverse(headTurn), sub(point, head));
  return Math.hypot(x / HEAD_RADII[0], y / HEAD_RADII[1], z / HEAD_RADII[2]);
}

describe('the sloth body', () => {
  test('hands sent into the face or behind the head stay outside it', () => {
    const targets: Vec3[] = [[0, 0.9, 0], [0.2, 1.2, 0.1], [-0.3, 0.8, -0.4], [0, 2, 0], [0.5, 0.6, 0.2]];
    for (const [x, y, z] of targets) {
      const body = build({ handL: [-x, y, z], handR: [x, y, z] });
      for (const { elbow, hand } of body.arms) {
        for (const u of [0, 0.25, 0.5, 0.75, 1]) {
          expect(headDistance(body, mix(elbow, hand, u))).toBeGreaterThan(1);
        }
      }
    }
  });

  test('arms never stretch or come off the shoulder', () => {
    const bone = (body: Skeleton) => body.arms.flatMap(({ shoulder, elbow, hand }) => [len(sub(elbow, shoulder)), len(sub(hand, elbow))]);
    const relaxed = bone(build({}));
    const reaching = bone(build({ handL: [-3, 2, 1], handR: [0, 0.5, 0], headRoll: 0.5 }));
    reaching.forEach((length, i) => expect(length).toBeCloseTo(relaxed[i], 5));
  });

  test('crossed arms go round each other', () => {
    const { arms } = build({ handL: [0.6, -0.3, 0.9], handR: [-0.6, -0.3, 0.9] });
    const gaps = [0, 0.5, 1].flatMap((u) =>
      [0, 0.5, 1].map((w) => len(sub(mix(arms[0].elbow, arms[0].hand, u), mix(arms[1].elbow, arms[1].hand, w)))),
    );
    expect(Math.min(...gaps)).toBeGreaterThan(0.3);
  });

  test('hands keep clear of the headphones', () => {
    for (const x of [0.9, 1.1, 1.3, 1.5]) {
      const body = build({ handR: [x, 1.4, 0], handL: [-x, 1.4, 0] });
      const { head, headTurn, arms } = body;
      const [hx, hy, hz] = turn(inverse(headTurn), sub(arms[1].hand, head));
      expect(Math.hypot((hx - 1.17) / 0.21, hy / 0.36, hz / 0.34)).toBeGreaterThan(1);
    }
  });

  test('a step back in time starts the arms and cloth afresh, instead of breaking them', () => {
    const parts = new Parts();
    const springs = new BodySprings();
    for (const t of [1, 1.016, 1.0155, 1.032, 0, 0]) {
      springs.advance(t);
      buildBody(parts, pose({ handL: [-1.4, 1.2, 0.3] }).values, LOOKS[4], springs);
      expect(parts.data.subarray(0, parts.count * 25).every(Number.isFinite)).toBe(true);
    }
    const fresh = build({ handL: [-1.4, 1.2, 0.3] });
    const after = buildBody(parts, pose({ handL: [-1.4, 1.2, 0.3] }).values, LOOKS[1], springs);
    expect(len(sub(after.arms[0].hand, fresh.arms[0].hand))).toBeLessThan(0.01);
  });

  test('a mirrored pose is the same body seen in a mirror', () => {
    const original = pose({ handL: [-1.4, 1.2, 0.3], handR: [0.6, -0.4, 0.8], headRoll: 0.2, hipX: 0.1, footL: [-0.6, 0.1] });
    const a = buildBody(new Parts(), original.values, LOOKS[1]);
    const b = buildBody(new Parts(), mirror(original).values, LOOKS[1]);
    const flipped = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
    expect(len(sub(b.head, flipped(a.head)))).toBeLessThan(1e-5);
    expect(len(sub(b.arms[1].hand, flipped(a.arms[0].hand)))).toBeLessThan(0.02);
    expect(len(sub(b.ankles[1], flipped(a.ankles[0])))).toBeLessThan(1e-5);
  });

  test('light sticks are drawn only when held', () => {
    const bare = new Parts();
    const armed = new Parts();
    const { values } = pose({});
    buildBody(bare, values, LOOKS[1]);
    buildBody(armed, values, { ...LOOKS[1], sticks: LOOKS[1].trim });
    expect(armed.count).toBeGreaterThan(bare.count);
  });

  test('only God Mode wears the cape, and it never sinks through the floor', () => {
    const parts = new Parts();
    const values = pose({}).values;
    buildBody(parts, values, LOOKS[3]);
    const plain = parts.count;
    const springs = new BodySprings();
    const raised: PoseSpec = { handL: [-1.4, 1, 0.3], handR: [1.4, 1, 0.3], crouch: -0.2 };
    for (let frame = 0; frame < 120; frame++) {
      springs.advance(frame / 60);
      buildBody(parts, pose({ ...raised, yaw: frame / 10, jump: Math.abs(Math.sin(frame / 9)) }).values, LOOKS[4], springs);
      for (const low of undersides(parts)) expect(low).toBeGreaterThan(-0.2);
    }
    expect(parts.count).toBeGreaterThan(plain);
  });
});

describe('cloth and hair', () => {
  test('a pendulum trails its anchor, within its limit, and then settles', () => {
    const tuft = new Pendulum(260, 11, 0.42);
    tuft.follow([0, 0, 0], 0);
    expect(tuft.follow([1, 0, 0], 1 / 60)[0]).toBe(-0.42);
    for (let i = 0; i < 120; i++) tuft.follow([1, 0, 0], 1 / 60);
    expect(tuft.follow([1, 0, 0], 1 / 60)[0]).toBeCloseTo(0, 2);
  });

  test('a finished spin does not unwind the cape', () => {
    const lag = new TurnLag(70, 8, 1.7);
    for (let i = 0; i < 120; i++) lag.follow(TAU, 1 / 60);
    expect(lag.follow(0, 1 / 60)).toBeCloseTo(0, 5);
  });
});
