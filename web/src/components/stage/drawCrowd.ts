import type { StageClock } from './painter';

/** A repeatable random number from 0 to 1. */
export const scatter = (seed: number): number => {
  const x = Math.sin(seed * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

export interface CrowdLook {
  lights: readonly string[];
  rows: number;
  /** Head size of the front row, in CSS pixels. */
  size: number;
  /** Share of the fans who brought a light stick. */
  lit: number;
  /** Stage 0 swings every other beat. */
  halfTime: boolean;
  /** After a miss: sticks down and dim. */
  resting: boolean;
}

const DARK = '#04110b';
/** Rows further back are this much smaller. */
const RECEDE = 0.86;
/** The viewer stands behind the crowd and looks slightly down on it. */
const TILT = 0.38;
const FRONT = 1.02;
const LOWERED = 1.5;
/** Hair tufts, as steps from the head centre in head sizes. */
const HAIR = [[-0.17, -0.5], [-0.06, -0.38], [0.04, -0.56], [0.1, -0.38], [0.2, -0.46], [0.22, -0.2]] as const;

/** Fans seen from behind, slamming their light sticks towards the stage on the beat. */
export function drawCrowd(
  pen: CanvasRenderingContext2D,
  width: number,
  height: number,
  look: CrowdLook,
  t: number,
  clock: StageClock,
): void {
  const { lights, rows, size, lit, halfTime, resting } = look;
  const shade = pen.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, '#04150c00');
  shade.addColorStop(0.62, '#04150c70');
  shade.addColorStop(1, '#04150c');
  pen.fillStyle = shade;
  pen.fillRect(0, 0, width, height);
  pen.lineCap = pen.lineJoin = 'round';

  const beat = clock.beat(t);
  const color = lights[Math.floor(Math.max(0, beat) / 4) % lights.length];
  const swing = beat / (halfTime ? 2 : 1);
  const impact = resting ? 0 : Math.exp(-(swing - Math.floor(swing)) * 9);
  const jump = resting ? 0 : clock.pump(t);

  for (let row = rows - 1; row >= 0; row--) {
    const s = size * RECEDE ** row;
    const behind = (size * 0.62 * RECEDE * (1 - RECEDE ** row)) / (1 - RECEDE);
    const y = height - size * 0.34 - behind + impact * s * 0.16 - jump * s * 0.34;
    const gap = s * 1.7;
    const fans = Math.ceil(width / gap) + 1;
    for (let i = 0; i < fans; i++) {
      const id = row * 61 + i;
      const x = i * gap + (row % 2 ? gap / 2 : 0) - gap * 0.2 + (scatter(id) - 0.5) * s * 0.2;
      const reaction = (scatter(id + 7) - 0.5) * 0.014;
      const angle = resting ? LOWERED : clock.chop(t - reaction, halfTime);
      const before = resting ? LOWERED : clock.chop(t - reaction - 0.02, halfTime);
      const arm = () => {
        if (scatter(id + 20) >= lit) return;
        drawArm(pen, { x: x + s * 0.34, y: y + s * 0.12, s, lean: (scatter(id + 3) - 0.5) * 0.22 - 0.02 }, angle, before, color, impact, resting);
      };
      // A stick leaning to the stage is hidden behind its own fan's head, a cocked one is in front of it.
      const leaning = angle > 0.1;
      if (leaning) arm();
      drawFan(pen, x, y, s, row % 2 ? '#0a2015' : DARK);
      if (!leaning) arm();
    }
  }
}

function drawFan(pen: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  pen.fillStyle = color;
  pen.beginPath();
  pen.ellipse(x, y, s * 0.42, s * 0.36, 0, 0, Math.PI * 2);
  pen.fill();
  pen.beginPath();
  pen.moveTo(x - s * 0.2, y - s * 0.25);
  for (const [dx, dy] of HAIR) pen.lineTo(x + dx * s, y + dy * s);
  pen.fill();
  pen.beginPath();
  pen.roundRect(x - s * 0.5, y + s * 0.25, s, s * 1.6, s * 0.3);
  pen.fill();
}

interface Shoulder {
  x: number;
  y: number;
  s: number;
  lean: number;
}

function drawArm(
  pen: CanvasRenderingContext2D,
  { x, y, s, lean }: Shoulder,
  angle: number,
  before: number,
  color: string,
  impact: number,
  resting: boolean,
): void {
  /** A point along the arm, in perspective: back swings loom, front swings shorten. */
  const along = (at: number, distance: number) => {
    const near = 1 / (1 + (Math.sin(at) * distance) / 6);
    const reach = distance * s * near;
    return { x: x + (lean + (FRONT - at) * 0.17) * reach, y: y - Math.cos(at - TILT) * reach, near };
  };
  const line = (from: { x: number; y: number }, to: { x: number; y: number }, width: number, stroke: string, alpha = 1) => {
    pen.globalAlpha = Math.min(1, alpha);
    pen.strokeStyle = stroke;
    pen.lineWidth = width;
    pen.beginPath();
    pen.moveTo(from.x, from.y);
    pen.lineTo(to.x, to.y);
    pen.stroke();
    pen.globalAlpha = 1;
  };

  line({ x, y: y + s * 0.25 }, along(angle, 0.8), s * 0.26, DARK);
  if (Math.abs(angle - before) > 0.12) {
    pen.globalAlpha = 0.3;
    pen.fillStyle = color;
    pen.beginPath();
    for (let i = 0; i <= 6; i++) {
      const tip = along(before + ((angle - before) * i) / 6, 2.4);
      pen.lineTo(tip.x - s * 0.1, tip.y);
    }
    for (let i = 6; i >= 0; i--) {
      const base = along(before + ((angle - before) * i) / 6, 1.05);
      pen.lineTo(base.x + s * 0.1, base.y);
    }
    pen.fill();
    pen.globalAlpha = 1;
  }
  const base = along(angle, 1);
  const tip = along(angle, 2.35);
  const dim = resting ? 0.35 : 1;
  const glow = 1 + impact * 0.9;
  const stick = (width: number, stroke: string, alpha: number) => line(base, tip, width * s * tip.near, stroke, Math.min(1, alpha) * dim);
  stick(0.74 * (1 + impact * 0.35), color, 0.16 * glow);
  stick(0.46, color, 0.3 * glow);
  stick(0.27, color, 1);
  stick(0.1, '#fff', 0.95);
  line(along(angle, 0.72), base, s * 0.26, DARK);
}
