import { beatClock, now, type BeatClock } from '../../lib/juice';

/** Backing pixels per CSS pixel. Phones have two or three, but moving art looks the same at 1.5 for a quarter of the work. */
export const PIXEL_RATIO = 1.5;

export type StageClock = Pick<BeatClock, 'beat' | 'pump' | 'sway' | 'chop'>;
export interface Tick {
  t: number;
  clock: StageClock;
  /** The viewer asked for reduced motion, so the clock stands still. */
  still: boolean;
}
export type Paint = (canvas: HTMLCanvasElement, tick: Tick) => void;

const STILL_CLOCK: StageClock = { beat: () => 7, pump: () => 0, sway: () => 0.8, chop: () => -0.15 };
const STILL_REFRESH_MS = 400;

interface Entry {
  paint: Paint;
  visible: boolean;
}
const entries = new Map<Element, Entry>();
const reducedMotion = typeof window === 'undefined' ? null : window.matchMedia('(prefers-reduced-motion: reduce)');
let frame = 0;
let lastStill = 0;

const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((changes) => {
  for (const { target, contentRect } of changes) fit(target as HTMLCanvasElement, contentRect.width, contentRect.height);
});
const sightings = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((changes) => {
  for (const { target, isIntersecting } of changes) {
    const entry = entries.get(target);
    if (entry) entry.visible = isIntersecting;
  }
});

function fit(canvas: HTMLCanvasElement, width: number, height: number): void {
  const w = Math.round(width * PIXEL_RATIO);
  const h = Math.round(height * PIXEL_RATIO);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

function paintAll(ms: number): void {
  frame = requestAnimationFrame(paintAll);
  const still = !!reducedMotion?.matches;
  if (still && ms - lastStill < STILL_REFRESH_MS) return;
  lastStill = ms;
  const tick: Tick = still ? { t: 0, clock: STILL_CLOCK, still } : { t: now(), clock: beatClock, still };
  for (const [canvas, { paint, visible }] of entries) {
    if (visible) paint(canvas as HTMLCanvasElement, tick);
  }
}

/** Repaints a canvas on every frame while it is on screen. One loop drives them all. */
export function paintEveryFrame(canvas: HTMLCanvasElement, paint: Paint): () => void {
  fit(canvas, canvas.clientWidth, canvas.clientHeight);
  entries.set(canvas, { paint, visible: true });
  sizes?.observe(canvas);
  sightings?.observe(canvas);
  lastStill = 0;
  if (entries.size === 1) frame = requestAnimationFrame(paintAll);
  return () => {
    entries.delete(canvas);
    sizes?.unobserve(canvas);
    sightings?.unobserve(canvas);
    if (entries.size === 0) cancelAnimationFrame(frame);
  };
}
