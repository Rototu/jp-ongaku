import { describe, expect, test } from 'bun:test';
import { TEMPO } from '../web/src/lib/juice/beat';
import { buildBody, HEAD_RADII, type Skeleton } from '../web/src/lib/sloth/body';
import type { Stage } from '../web/src/lib/sloth/looks';
import { SlothActor, type Role } from '../web/src/lib/sloth/motion';
import { Parts } from '../web/src/lib/sloth/parts';
import { inverse, len, mix, sub, turn, type Vec3 } from '../web/src/lib/sloth/vec';

const STAGES: Stage[] = [0, 1, 2, 3, 4];
const ROLES: Role[] = ['dance', 'dj', 'lightsticks', 'portrait'];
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

/** Below 1 the point is inside a headphone cup. */
function cupDistance({ head, headTurn }: Skeleton, point: Vec3): number {
  const [x, y, z] = turn(inverse(headTurn), sub(point, head));
  return Math.hypot((Math.abs(x) - 1.17) / 0.21, (y + 0.06) / 0.36, z / 0.34);
}

/** How deep a ball sits inside the head, in sloth units. */
function depthInHead({ head, headTurn }: Skeleton, point: Vec3, radius: number): number {
  const local = turn(inverse(headTurn), sub(point, head));
  const inside = Math.hypot(...local.map((v, i) => v / (HEAD_RADII[i] + radius)));
  return inside >= 1 ? 0 : (1 - inside) * Math.min(...HEAD_RADII);
}

describe('the sloth in motion', () => {
  for (const role of ROLES) {
    test(`${role}: no arm goes through the head or headphones at any stage`, () => {
      for (const stage of STAGES) {
        let worst = 0;
        perform(role, stage, (body) => {
          for (const { elbow, hand } of body.arms) {
            for (const u of [0.1, 0.4, 0.7, 1]) worst = Math.max(worst, depthInHead(body, mix(elbow, hand, u), 0.14));
            for (const u of [0.5, 0.75, 1]) expect(cupDistance(body, mix(elbow, hand, u))).toBeGreaterThan(1);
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

  test('it dances: every routine moves on every beat, and light sticks slam on it', () => {
    for (const role of ROLES) {
      for (const stage of STAGES) {
        const actor = new SlothActor(stage, role);
        const at = (beat: number) => [...actor.frame(beat * TEMPO[stage], beat).values];
        let before = at(0);
        for (let beat = 1; beat < 16; beat++) {
          for (let part = 0.9; part > 0; part -= 0.1) at(beat - part);
          const now = at(beat);
          expect(Math.max(...now.map((v, i) => Math.abs(v - before[i])))).toBeGreaterThan(0.05);
          before = now;
        }
      }
    }
    const forward = new Set<boolean>();
    perform('lightsticks', 2, ({ arms, chest }, beat) => {
      if (beat > 1 && Math.abs(beat % 1) < 0.02) forward.add(Math.max(arms[0].hand[2], arms[1].hand[2]) - chest[2] > 0.6);
    });
    expect([...forward]).toEqual([true]);
  });

  test('a hit throws the hands up, a miss drops them, and foil lets go by itself', () => {
    const handHeight = (name: 'hit' | 'miss' | 'foil' | null, beats: number) => {
      const actor = new SlothActor(2, 'dj');
      const parts = new Parts();
      actor.frame(0, 0);
      if (name) actor.react(name, 0);
      let body: Skeleton | null = null;
      for (let beat = 0.05; beat <= beats; beat += 0.05) {
        const frame = actor.frame(beat * TEMPO[2], beat);
        body = buildBody(parts, frame.values, frame.outfit, frame.springs);
      }
      return body ? body.arms[0].hand[1] - body.hip[1] : 0;
    };
    expect(handHeight('hit', 1)).toBeGreaterThan(handHeight(null, 1) + 0.3);
    expect(handHeight('foil', 2)).toBeGreaterThan(handHeight(null, 2) + 0.2);
    expect(handHeight('foil', 8)).toBeCloseTo(handHeight(null, 8), 2);
    expect(handHeight('miss', 2)).toBeLessThan(handHeight(null, 2) + 0.05);
  });

  test('the beat can jump either way without a snap, and a held miss survives it', () => {
    for (const to of [40.4, 0.2]) {
      const actor = new SlothActor(4, 'dance');
      let t = 0;
      let last: number[] = [];
      for (let i = 0; i < 120; i++) last = [...actor.frame((t += 1 / FPS), 10 + i / FPS / TEMPO[4]).values];
      const next = [...actor.frame((t += 1 / FPS), to).values];
      // A whole turn is the same pose.
      next.forEach((v, i) => expect(Math.abs(Math.sin((v - last[i]) / 2))).toBeLessThan(0.15));
    }
    const missed = new SlothActor(1, 'dj');
    missed.frame(0, 20);
    missed.react('miss', 20);
    for (let i = 1; i < 60; i++) missed.frame(i / FPS, 20 + i / FPS / TEMPO[1]);
    const down = [...missed.frame(1, 22.4).values];
    let later: number[] = [];
    for (let i = 1; i < 90; i++) later = [...missed.frame(1 + i / FPS, i / FPS / TEMPO[1]).values];
    later.forEach((v, i) => expect(Math.abs(v - down[i])).toBeLessThan(0.1));
  });

  test('at five frames a second it still dances', () => {
    const actor = new SlothActor(1, 'dance');
    const poses = Array.from({ length: 30 }, (_, i) => [...actor.frame(i / 5, i / 5 / TEMPO[1]).values]);
    const travelled = poses.slice(10).map((p, i) => Math.max(...p.map((v, c) => Math.abs(v - poses[i + 9][c]))));
    expect(Math.min(...travelled)).toBeGreaterThan(0.02);
  });

  test('a new outfit takes over the pose and the reaction of the old one', () => {
    const before = new SlothActor(1, 'dance');
    before.frame(5, 3.4);
    before.react('miss', 3.4);
    for (let i = 1; i < 60; i++) before.frame(5 + i / FPS, 3.4 + i / FPS);
    const shown = [...before.frame(6, 4.4).values];
    const after = new SlothActor(2, 'dance').continueFrom(before);
    for (let i = 0; i < 60; i++) {
      const values = [...after.frame(6 + i / FPS, 4.4 + i / FPS).values];
      values.forEach((value, c) => expect(Math.abs(value - shown[c])).toBeLessThan(0.1));
    }
  });

  test("the hem of God Mode's cape stays off the floor through every jump", () => {
    const HEM_RADIUS = 0.25;
    const actor = new SlothActor(4, 'dance');
    const parts = new Parts();
    for (let i = 0; i < 16 * TEMPO[4] * FPS; i++) {
      const beat = i / FPS / TEMPO[4];
      const { values, outfit, springs } = actor.frame(i / FPS, beat);
      buildBody(parts, values, outfit, springs);
      for (let p = 0; p < parts.count; p++) {
        if (parts.data[p * 25 + 16] === HEM_RADIUS) expect(parts.data[p * 25 + 14]).toBeGreaterThan(0.1);
      }
    }
  });

  test('it blinks', () => {
    const actor = new SlothActor(1, 'dj');
    const eyes = Array.from({ length: 240 }, (_, i) => actor.frame(i / FPS, 1).eye);
    expect(new Set(eyes)).toEqual(new Set(['open', 'sleep']));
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
