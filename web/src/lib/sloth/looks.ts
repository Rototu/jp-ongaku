import type { Paint } from './parts';
import { hex } from './vec';

export type Stage = 0 | 1 | 2 | 3 | 4;

export interface Look {
  jacket: Paint;
  /** Headphones, and the star eyes painted on the face. */
  trim: Paint;
  trimColor: string;
  cuffs: Paint;
  cape: boolean;
}

export const paint = (lit: string, shade = lit): Paint => ({ lit: hex(lit), shade: hex(shade) });

const lime = ['#c8f24a', '#7fb01e'] as const;
const pine = paint('#2b6149', '#18402e');
const idol = ([lit, shade]: readonly [string, string], cape = false): Look => ({
  jacket: pine,
  trim: paint(lit, shade),
  trimColor: lit,
  cuffs: paint(lit, shade),
  cape,
});

/** One outfit per combo stage, from street clothes to the God Mode cape. */
export const LOOKS: Readonly<Record<Stage, Look>> = {
  0: { jacket: paint('#58c98a', '#2a8a58'), trim: paint(...lime), trimColor: lime[0], cuffs: paint('#2a8a58'), cape: false },
  1: idol(lime),
  2: idol(['#ff7a50', '#c8401f']),
  3: idol(['#ff8fd0', '#c94a93']),
  4: idol(['#ffd23f', '#d98a12'], true),
};
