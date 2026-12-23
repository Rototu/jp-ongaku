import { TAU, ZERO, type Vec3 } from './vec';

const STEP = 0.008;
/** After a gap this long the thing has settled, so it restarts at rest. */
const SETTLED = 0.2;

/** A soft weight on a spring. Reports how far it trails its anchor. */
export class Pendulum {
  private at: number[] | null = null;
  private speed = [0, 0, 0];

  constructor(
    private readonly stiffness: number,
    private readonly damping: number,
    private readonly limit: number,
  ) {}

  follow(anchor: Vec3, dt: number): Vec3 {
    if (!this.at || dt > SETTLED) {
      this.at = [...anchor];
      this.speed = [0, 0, 0];
      return ZERO;
    }
    const steps = Math.max(1, Math.ceil(dt / STEP));
    const h = dt / steps;
    const { at, speed, stiffness, damping, limit } = this;
    for (let n = 0; n < steps; n++) {
      for (let i = 0; i < 3; i++) {
        speed[i] += ((anchor[i] - at[i]) * stiffness - speed[i] * damping) * h;
        at[i] += speed[i] * h;
      }
    }
    const trail = (i: number) => Math.max(-limit, Math.min(limit, at[i] - anchor[i]));
    return [trail(0), trail(1), trail(2)];
  }
}

/** Cloth that turns late. Reports how far it is behind the body's yaw. */
export class TurnLag {
  private at: number | null = null;
  private speed = 0;

  constructor(
    private readonly stiffness: number,
    private readonly damping: number,
    private readonly limit: number,
  ) {}

  follow(yaw: number, dt: number): number {
    if (this.at === null || dt > SETTLED) {
      this.at = yaw;
      this.speed = 0;
      return 0;
    }
    // A finished spin resets the yaw by whole turns; the cloth must not unwind with it.
    this.at += Math.round((yaw - this.at) / TAU) * TAU;
    const steps = Math.max(1, Math.ceil(dt / STEP));
    const h = dt / steps;
    for (let n = 0; n < steps; n++) {
      this.speed += ((yaw - this.at) * this.stiffness - this.speed * this.damping) * h;
      this.at += this.speed * h;
    }
    return Math.max(-this.limit, Math.min(this.limit, this.at - yaw));
  }
}
