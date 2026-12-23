import type { CSSProperties } from 'react';
import type { JuiceStage } from '../../lib/juice';

/** Colours of the painted set at each combo stage. */
export interface StagePalette {
  sky: string;
  dark: string;
  color: string;
  shadow: string;
  ray: string;
  /** Light-stick colours. The whole room changes together, once a bar. */
  lights: readonly string[];
}

export const INK = '#071810';
export const PAPER = '#fff9dd';

export const STAGE_PALETTE: Readonly<Record<JuiceStage, StagePalette>> = {
  0: { sky: '#0a5235', dark: '#073821', color: '#87e6a9', shadow: '#136746', ray: '#2c9460', lights: ['#8dffb4'] },
  1: { sky: '#a7e63b', dark: '#183e20', color: '#c8f24a', shadow: '#128345', ray: '#ecff84', lights: ['#e2ff5c'] },
  2: { sky: '#ff6345', dark: '#621f1b', color: '#ff8564', shadow: '#c8361f', ray: '#ffac4d', lights: ['#ffb63d'] },
  3: { sky: '#d74786', dark: '#4d123c', color: '#ffa6d5', shadow: '#a71d61', ray: '#ff9fd7', lights: ['#ff8fd0'] },
  4: {
    sky: '#ffb02e', dark: '#5b300c', color: '#ffda56', shadow: '#ab5214', ray: '#fff5a2',
    lights: ['#ffe04d', '#ff8fd0', '#7df3ff', '#d8ff5a'],
  },
};

/** The lights drop to this after a miss. */
export const REST_PALETTE: StagePalette = {
  sky: '#19524c', dark: '#0a3330', color: '#b5e1d6', shadow: '#216f61', ray: '#80bfb1', lights: ['#8dffb4'],
};

/** The palette as CSS variables, for everything drawn around the set. */
export function stageTheme(stage: JuiceStage, resting = false): CSSProperties {
  const { color, dark, shadow, sky } = resting ? REST_PALETTE : STAGE_PALETTE[stage];
  return { '--show-color': color, '--show-dark': dark, '--show-shadow': shadow, '--show-sky': sky } as CSSProperties;
}
