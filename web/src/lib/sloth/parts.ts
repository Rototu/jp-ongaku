import { cross, mul, norm, sub, type Mat3, type Vec3 } from './vec';

/** Lit and shaded colour of a part. */
export interface Paint {
  lit: Vec3;
  shade: Vec3;
}

export type Finish = 'matte' | 'face' | 'flat' | 'glossy';
const FINISHES: readonly Finish[] = ['matte', 'face', 'flat', 'glossy'];

export const OUTLINE = 0.055;
export const FLOATS_PER_PART = 25;
const MAX_PARTS = 260;

/**
 * The sloth as a list of stretched spheres, packed for one instanced draw.
 * Each part is a 3×3 shape matrix, two end points with their radii, two
 * colours, an outline width and a finish.
 */
export class Parts {
  readonly data = new Float32Array(MAX_PARTS * FLOATS_PER_PART);
  count = 0;

  clear(): void {
    this.count = 0;
  }

  /** A rounded segment between two points, tapering from one radius to the other. */
  limb(a: Vec3, b: Vec3, ra: number, rb: number, paint: Paint, outline = OUTLINE, finish: Finish = 'matte'): void {
    const y = norm(sub(b, a));
    const upright = Math.abs(y[2]) <= 0.95;
    const x = norm(upright ? cross(y, [0, 0, 1]) : cross([1, 0, 0], y));
    this.put([...x, ...y, ...cross(x, y)], a, ra, b, rb, paint, outline, finish);
  }

  /** An ellipsoid with the given radii. */
  blob(m: Mat3, at: Vec3, radii: Vec3, paint: Paint, outline = OUTLINE, finish: Finish = 'matte'): void {
    const [x, y, z] = radii;
    const shape: Mat3 = [m[0] * x, m[1] * x, m[2] * x, m[3] * y, m[4] * y, m[5] * y, m[6] * z, m[7] * z, m[8] * z];
    this.put(shape, at, 1, at, 1, paint, outline, finish);
  }

  /** A limb squashed front to back, for the torso. */
  slab(m: Mat3, a: Vec3, b: Vec3, ra: number, rb: number, depth: number, paint: Paint): void {
    const y = norm(sub(b, a));
    const x = norm(cross(y, [m[6], m[7], m[8]]));
    this.put([...x, ...y, ...mul(cross(x, y), depth)], a, ra, b, rb, paint, OUTLINE, 'matte');
  }

  private put(shape: Mat3, a: Vec3, ra: number, b: Vec3, rb: number, paint: Paint, outline: number, finish: Finish): void {
    if (this.count === MAX_PARTS) throw new Error('The sloth has more parts than its buffer holds');
    this.data.set(
      [...shape, ...a, ra, ...b, rb, ...paint.lit, ...paint.shade, outline, FINISHES.indexOf(finish)],
      this.count * FLOATS_PER_PART,
    );
    this.count++;
  }
}
