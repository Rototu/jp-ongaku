export type Vec3 = readonly [number, number, number];
/** Column-major 3×3 rotation. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

export const TAU = Math.PI * 2;
export const ZERO: Vec3 = [0, 0, 0];
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => mul(a, 1 / (len(a) || 1));
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, mul(sub(b, a), t));

export const turn = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];
export const compose = (a: Mat3, b: Mat3): Mat3 => [
  ...turn(a, [b[0], b[1], b[2]]),
  ...turn(a, [b[3], b[4], b[5]]),
  ...turn(a, [b[6], b[7], b[8]]),
];
/** A rotation's inverse is its transpose. */
export const inverse = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
/** A point given in a part's own space, placed in the world. */
export const place = (origin: Vec3, m: Mat3, local: Vec3): Vec3 => add(origin, turn(m, local));

export function rotation(yaw: number, pitch: number, roll: number): Mat3 {
  const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
  const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
  const [cr, sr] = [Math.cos(roll), Math.sin(roll)];
  return compose(
    [cy, 0, -sy, 0, 1, 0, sy, 0, cy],
    compose([1, 0, 0, 0, cp, sp, 0, -sp, cp], [cr, sr, 0, -sr, cr, 0, 0, 0, 1]),
  );
}

/** '#rrggbb' as 0…1 channels. */
export const hex = (color: string): Vec3 => [
  parseInt(color.slice(1, 3), 16) / 255,
  parseInt(color.slice(3, 5), 16) / 255,
  parseInt(color.slice(5, 7), 16) / 255,
];
