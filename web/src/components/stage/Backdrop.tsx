import { memo } from 'react';
import type { JuiceStage } from '../../lib/juice';
import { INK, PAPER, REST_PALETTE, STAGE_PALETTE, type StagePalette } from './palette';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export function Diamond({ x, y, r, color = PAPER }: { x: number; y: number; r: number; color?: string }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${r / 10})`}
      d="M0-13Q1-2 9 0 1 2 0 13-1 2-9 0-1-2 0-13Z"
      fill={color}
    />
  );
}

export function Rays({ x, y, count, length, color }: { x: number; y: number; count: number; length: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`} fill={color}>
      {range(count).map((i) => {
        const from = 22 + ((i * 23) % 117);
        const spread = i % 3 === 0 ? 55 : 33;
        return <path key={i} transform={`rotate(${(360 * i) / count})`} d={`M${from} 0L${length} ${-spread}V${spread}Z`} />;
      })}
    </g>
  );
}

/** Paper confetti frozen in the air. */
export function Flecks({ count, width, height, colors }: { count: number; width: number; height: number; colors: readonly string[] }) {
  return (
    <>
      {range(count).map((i) => {
        const x = (17 + i * 67 + i * i * 3) % width;
        const y = (19 + i * 29 + i * i * 7) % height;
        const color = colors[i % colors.length];
        if (i % 5 === 2) return <Diamond key={i} x={x} y={y} r={5 + (i % 8)} color={color} />;
        return (
          <path key={i} transform={`translate(${x} ${y}) rotate(${i * 83})`} fill={color} d={`M0 0h${3 + (i % 4)}l3 ${6 + (i % 10)}H2Z`} />
        );
      })}
    </>
  );
}

export function Skyline({ y, color, windows }: { y: number; color: string; windows: string }) {
  return (
    <g transform={`translate(0 ${y})`} fill={color}>
      {range(25).map((i) => {
        const x = i * 21 - 10;
        const h = 24 + ((i * 41) % 67);
        return (
          <g key={i}>
            <path d={`M${x} 10v-${h}h5v-5h13v5h6v${h}Z`} />
            {i % 4 === 1 && <path d={`M${x + 10} ${11 - h}v-24`} stroke={color} strokeWidth="2" />}
            {range(5).filter((j) => (j + i) % 3 !== 1).map((j) => (
              <rect key={j} x={x + 4 + (j % 2) * 8} y={19 - h + Math.floor(j / 2) * 9} width="5" height="4" fill={windows} opacity=".65" />
            ))}
          </g>
        );
      })}
    </g>
  );
}

/** Stage 0 and the moment after a miss: a quiet night over the city. */
function Night({ sky }: { sky: StagePalette }) {
  return (
    <>
      <circle cx="371" cy="89" r="138" fill={sky.ray} opacity=".58" />
      <circle cx="384" cy="88" r="105" fill={sky.color} opacity=".7" />
      <Skyline y={241} color={sky.dark} windows={sky.ray} />
      <path d="M0 5Q184 104 405-14M0 14q147 91 321 0" fill="none" stroke={INK} strokeWidth="3" opacity=".62" />
      {range(16).map((i) => (
        <Diamond key={i} x={13 + ((i * 131) % 467)} y={13 + ((i * 43) % 213)} r={2 + (i % 5)} color={sky.color} />
      ))}
    </>
  );
}

/** Fever and up: rays burst from behind the sloth, with a torn dark edge for the combo to sit on. */
function Burst({ sky }: { sky: StagePalette }) {
  return (
    <>
      <Rays x={351} y={120} count={30} length={580} color={sky.ray} />
      <Flecks count={41} width={485} height={241} colors={[INK, PAPER, sky.shadow]} />
      <path
        fill={sky.dark}
        d="M0 0L178 17 136 23 255 56 188 69 275 94 221 107 274 124 210 137 254 155 177 184 248 197 143 216 208 241H0Z"
      />
      <path
        fill={INK}
        opacity=".68"
        d="M0 21L171 37 95 49 203 78 114 91 245 115 165 131 211 148 159 168 200 184 146 199 168 220 0 239Z"
      />
      <Diamond x={467} y={210} r={18} />
      <Diamond x={259} y={156} r={12} />
      <Diamond x={211} y={74} r={8} color={sky.color} />
    </>
  );
}

/** The painted set behind the DJ desk. */
export const Backdrop = memo(function Backdrop({ stage, resting = false }: { stage: JuiceStage; resting?: boolean }) {
  const sky = resting ? REST_PALETTE : STAGE_PALETTE[stage];
  return (
    <svg viewBox="0 0 485 241" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
      <path fill={sky.sky} d="M0 0h485v241H0z" />
      {stage === 0 || resting ? <Night sky={sky} /> : <Burst sky={sky} />}
      <Diamond x={460} y={42} r={11} color={INK} />
    </svg>
  );
});

/** The decks, drawn in front of the sloth. The origin is the middle of the desk. */
export const Desk = memo(function Desk({ stage, resting = false }: { stage: JuiceStage; resting?: boolean }) {
  const { shadow, color } = resting ? REST_PALETTE : STAGE_PALETTE[stage];
  return (
    <svg viewBox="-145 60 298 76" aria-hidden="true">
      <path d="M-140 100L-115 69H114L148 105V130H-140Z" fill={shadow} stroke={INK} strokeWidth="7" />
      <path d="M-126 94l14-19H111l20 19Z" fill={color} />
      <ellipse cx="-42" cy="86" rx="71" ry="13" fill={INK} />
      <ellipse cx="-42" cy="86" rx="54" ry="8" stroke="#47714e" fill="none" strokeWidth="2" />
      <ellipse cx="-42" cy="85" rx="26" ry="6" fill="#ff806a" />
      <path d="M44 79l-4 11m19-11-4 11m20-11-4 11" stroke={INK} strokeWidth="6" />
    </svg>
  );
});
