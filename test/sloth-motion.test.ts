import { describe, expect, test } from 'bun:test';
import { TEMPO } from '../web/src/lib/juice/beat';
import { buildBody, HEAD_RADII, type Skeleton } from '../web/src/lib/sloth/body';
import type { Stage } from '../web/src/lib/sloth/looks';
import { SlothActor, type Role } from '../web/src/lib/sloth/motion';
import { Parts } from '../web/src/lib/sloth/parts';
import { inverse, len, mix, sub, turn, type Vec3 } from '../web/src/lib/sloth/vec';

const STAGES: Stage[] = [0, 1, 2, 3, 4];
const ROLES: Role[] = ['dance', 'dj', 'lightsticks'];
const FPS = 60;

/** Plays one full loop of a routine and hands over every frame's joints. */
function perform(role: Role, stage: Stage, look: (body: Skeleton, beat: number) => void, act = (_: SlothActor, _beat: number) => {}) {
  const actor = new SlothActor(stage, role);
  const parts = new Parts();
  for (let i = 0; i < (16 * TEMPO[stage] + 1) * FPS; i++) {
    const beat = i / FPS / TEMPO[stage];
    act(actor, beat);
    const frame = actor.frame(i / FPS, beat);
    look(buildBody(parts, frame.values, frame.outfit, frame.springs), beat);
  }
}

/** How deep a ball sits inside the head, in sloth units. */
function depthInHead({ head, headTurn }: Skeleton, point: Vec3, radius: number): number {
  const local = turn(inverse(headTurn), sub(point, head));
  const inside = Math.hypot(...local.map((v, i) => v / (HEAD_RADII[i] + radius)));
  return inside >= 1 ? 0 : (1 - inside) * Math.min(...HEAD_RADII);
}

describe('the sloth in motion', () => {
  for (const role of ROLES) {
    test(`${role}: no arm goes through the head at any stage`, () => {
      for (const stage of STAGES) {
        let worst = 0;
        perform(role, stage, (body) => {
          for (const { elbow, hand } of body.arms) {
            for (const u of [0.1, 0.4, 0.7, 1]) worst = Math.max(worst, depthInHead(body, mix(elbow, hand, u), 0.14));
          }
        });
        expect(worst).toBeLessThan(0.05);
      }
    });
  }

  test('hands never teleport, even when a reaction cuts in', () => {
    for (const stage of STAGES) {
      let last: Skeleton | null = null;
      const cues = [['hit', 3.3], ['miss', 6.1], ['stage', 9.4], ['foil', 13.2]] as const;
      const done = new Set<string>();
      perform(
        'dj',
        stage,
        (body) => {
          body.arms.forEach(({ hand }, i) => {
            if (last) expect(len(sub(hand, last.arms[i].hand))).toBeLessThan(0.45);
          });
          last = body;
        },
        (actor, beat) => {
          for (const [name, at] of cues) {
            if (beat < at || done.has(name)) continue;
            done.add(name);
            actor.react(name, beat);
          }
        },
      );
    }
  });

  test('a miss holds until the next answer, and a hit wears off by itself', () => {
    const pose = (actor: SlothActor, beat: number) => [...actor.frame(beat * TEMPO[1], beat).values];
    const plain = new SlothActor(1, 'dj');
    const hit = new SlothActor(1, 'dj');
    const missed = new SlothActor(1, 'dj');
    for (const actor of [plain, hit, missed]) actor.frame(0, 0);
    hit.react('hit', 0);
    missed.react('miss', 0);
    let poses: number[][] = [];
    for (let beat = 0.05; beat < 8; beat += 0.05) poses = [plain, hit, missed].map((actor) => pose(actor, beat));
    const gap = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    expect(gap(poses[0], poses[1])).toBeLessThan(0.01);
    expect(gap(poses[0], poses[2])).toBeGreaterThan(0.3);
    missed.calm();
    for (let beat = 8; beat < 12; beat += 0.05) poses = [plain, missed].map((actor) => pose(actor, beat));
    expect(gap(poses[0], poses[1])).toBeLessThan(0.01);
  });

  test('a new outfit starts from the pose the old one was in', () => {
    const before = new SlothActor(1, 'dj');
    before.frame(5, 3.4);
    const shown = [...before.frame(5.01, 3.42).values];
    const after = new SlothActor(2, 'dj').continueFrom(before);
    const values = [...after.frame(5.01, 3.42).values];
    values.forEach((value, i) => expect(value).toBeCloseTo(shown[i], 4));
  });

  test('singing opens and shuts the mouth, but not after a miss', () => {
    const actor = new SlothActor(3, 'dance');
    const mouths = Array.from({ length: 60 }, (_, i) => actor.frame(i / FPS, i / FPS / TEMPO[3], true).mouth);
    expect(Math.max(...mouths)).toBeGreaterThanOrEqual(5);
    expect(Math.min(...mouths)).toBeLessThanOrEqual(2);
    actor.react('miss', 1 / TEMPO[3]);
    expect(actor.frame(1, 1 / TEMPO[3], true).mouth).toBe(0);
  });
});
