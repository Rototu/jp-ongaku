import type { Pair } from './arms';
import { paint } from './looks';
import type { Parts } from './parts';
import { Pendulum, TurnLag } from './springs';
import { add, IDENTITY, mix, mul, norm, place, rotation, sub, turn, ZERO, type Mat3, type Vec3 } from './vec';

const VELVET = paint('#7a35d0', '#481a8c');
const ERMINE = paint('#fff6df', '#dcc79a');
const SPOT = paint('#071810');
/** Folds on each side of the middle one. */
const FOLDS = 8;

/** The upper cloth follows the body closely, the hem comes round late. */
export class CapeSprings {
  private readonly upper = new Pendulum(150, 11, 0.5);
  private readonly lower = new Pendulum(60, 6.5, 0.95);
  private readonly upperTurn = new TurnLag(190, 15, 0.8);
  private readonly lowerTurn = new TurnLag(70, 8, 1.7);

  follow(chest: Vec3, yaw: number, dt: number) {
    return {
      upper: this.upper.follow(chest, dt),
      lower: this.lower.follow(chest, dt),
      upperTurn: this.upperTurn.follow(yaw, dt),
      lowerTurn: this.lowerTurn.follow(yaw, dt),
    };
  }
}
export type CapeDrag = ReturnType<CapeSprings['follow']>;
export const STILL_CAPE: CapeDrag = { upper: ZERO, lower: ZERO, upperTurn: 0, lowerTurn: 0 };

interface Wearer {
  chest: Vec3;
  chestTurn: Mat3;
  hands: Pair<Vec3>;
  /** Where the cape is centred: it follows the hips, but not all the way. */
  centreX: number;
  yaw: number;
  jump: number;
}

/** God Mode's cape: floor length, lifted by the arms, late to every turn. */
export function drawCape(parts: Parts, wearer: Wearer, drag: CapeDrag, t: number): void {
  const { chest, chestTurn, hands, centreX, yaw, jump } = wearer;
  const upperTurn = rotation(yaw + drag.upperTurn, 0, 0);
  const lowerTurn = rotation(yaw + drag.lowerTurn, 0, 0);
  const lowest = Math.max(0.16, jump * 0.7 + 0.16);
  const centre: Vec3 = [centreX, 0, 0];
  const hems: { at: Vec3; along: Vec3 }[] = [];

  for (let i = -FOLDS; i <= FOLDS; i++) {
    const across = i / FOLDS;
    const out = Math.abs(across);
    const ridge = i % 2 !== 0 ? 0.1 : -0.06;
    const armLift = Math.max(-0.2, Math.min(0.6, hands[across < 0 ? 0 : 1][1] - chest[1])) * out;
    const phase = t * 4.2 - out * 3 + (across < 0 ? 0.6 : 0);
    const upperWind = Math.sin(phase);
    const lowerWind = Math.sin(phase - 1.3);
    const angle = Math.sin(across * 1.42);
    const width = 1.95 + 0.55 * out * out;

    const top = place(chest, chestTurn, [across * 0.46, 0.14 - out * out * 0.14, -0.3 + out * 0.08]);
    const hemShape: Vec3 = [
      angle * width * (1.02 + 0.03 * lowerWind),
      0,
      -1 + out * 0.35 + ridge * 1.5 + lowerWind * 0.1 * out,
    ];
    const [hemX, , hemZ] = add(add(centre, turn(lowerTurn, hemShape)), mul(drag.lower, 0.9));
    const hemY = lowest + out ** 3 * 0.62 + armLift * 0.75 + lowerWind * 0.1 * out + drag.lower[1] * 0.6;
    const hem: Vec3 = [hemX, Math.max(0.14, hemY), hemZ];

    const waistShape: Vec3 = [angle * width * 0.46, 0, -0.72 + out * 0.14 + ridge];
    const [waistX, , waistZ] = add(add(centre, turn(upperTurn, waistShape)), mul(drag.upper, 0.7));
    const waistY = top[1] + (hem[1] - top[1]) * 0.4 + 0.1 * out + armLift * 0.25 + upperWind * 0.05 * out;
    const waist: Vec3 = [waistX, waistY, waistZ];
    const knee = add(mix(waist, hem, 0.5), [0, -0.02 - 0.1 * out, -0.03]);

    parts.limb(top, waist, 0.1, 0.17, VELVET);
    parts.limb(waist, knee, 0.17, 0.22, VELVET);
    parts.limb(knee, hem, 0.22, 0.25, VELVET);
    hems.push({ at: hem, along: norm(sub(hem, knee)) });
  }

  const fur = hems.map(({ at, along }) => add(add(at, mul(along, 0.17)), [0, 0, 0.05]));
  for (let i = 1; i < fur.length; i++) {
    parts.limb(fur[i - 1], fur[i], 0.17, 0.17, ERMINE);
    if (i % 2) parts.blob(IDENTITY, add(mix(fur[i - 1], fur[i], 0.5), [0, 0, 0.15]), [0.035, 0.06, 0.03], SPOT, 0, 'flat');
  }
  for (let i = -3; i <= 3; i++) {
    const out = Math.abs(i);
    parts.blob(chestTurn, place(chest, chestTurn, [i * 0.19, 0.13 - out * 0.055, 0.2 - out * 0.06]), [0.17, 0.16, 0.17], ERMINE);
  }
}
