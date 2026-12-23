import { memo } from 'react';
import type { JuiceStage } from '../../lib/juice';
import { Diamond, Flecks, Rays, Skyline } from './Backdrop';
import { scatter } from './drawCrowd';
import { PIXEL_RATIO, type Paint } from './painter';
import { INK, PAPER, STAGE_PALETTE, type StagePalette } from './palette';
import { StageCanvas } from './StageCanvas';

/** The venue is painted for this size, then cropped from the top and sides to fit. */
const WIDTH = 485;
const HEIGHT = 445;

function Street() {
  return (
    <>
      <path fill="#0a2c1d" d="M0 0h485v445H0z" />
      <circle cx="92" cy="172" r="34" fill="#dff6c5" opacity=".9" />
      <circle cx="106" cy="163" r="30" fill="#0a2c1d" />
      {Array.from({ length: 30 }, (_, i) => (
        <circle
          key={i}
          cx={scatter(i + 50) * WIDTH}
          cy={scatter(i + 90) * 210}
          r={1 + scatter(i) * 1.6}
          fill="#dff3d0"
          opacity={0.3 + scatter(i + 3) * 0.6}
        />
      ))}
      <g transform="translate(0 -150) scale(1 1.6)">
        <Skyline y={312} color="#04180d" windows="#e9f7a6" />
      </g>
      <path fill="#0d3b26" d="M0 352h485v93H0z" />
    </>
  );
}

/** Red Hot is a hall with heavy curtains. */
function Curtains() {
  const curtain = (
    <>
      <path d="M0 0H92Q84 190 44 300 32 350 40 400H0Z" fill="#8f1f12" stroke={INK} strokeWidth="6" />
      <path d="M30 0Q34 180 14 300M62 0Q60 170 30 290" stroke={INK} strokeWidth="5" fill="none" opacity=".6" />
      <path d="M22 300l26 8" stroke="#ffcf5a" strokeWidth="12" />
    </>
  );
  return (
    <>
      <g>{curtain}</g>
      <g transform="translate(485 0) scale(-1 1)">{curtain}</g>
    </>
  );
}

/** God Mode fills a stadium, seen from inside its roof. */
function Dome() {
  return (
    <g fill="none" stroke="#8a3f08" strokeWidth="4" opacity=".55">
      {[1, 2, 3].map((i) => (
        <ellipse key={i} cx="242" cy="392" rx={120 + i * 62} ry={120 + i * 72} />
      ))}
      {[-2, -1, 0, 1, 2].map((i) => (
        <path key={i} d={`M242 60Q${242 + i * 110} 130 ${242 + i * 150} 392`} />
      ))}
    </g>
  );
}

function Hall({ stage, sky }: { stage: JuiceStage; sky: StagePalette }) {
  return (
    <>
      <path fill={sky.sky} d="M0 0h485v445H0z" />
      <Rays x={242} y={258} count={34} length={570} color={stage === 4 ? '#ffe891' : sky.ray} />
      <g transform="translate(0 130)">
        <Flecks count={34} width={485} height={210} colors={[PAPER, INK, sky.shadow]} />
      </g>
      {stage === 2 && <Curtains />}
      {stage === 4 && <Dome />}
      <path fill={stage === 4 ? '#ffcf52' : sky.dark} d="M0-400h485V52L0 70Z" />
    </>
  );
}

/** Where the round ends: a street corner, or a room that grew with the best combo. */
export const Venue = memo(function Venue({ stage }: { stage: JuiceStage }) {
  const sky = STAGE_PALETTE[stage];
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      {stage === 0 ? <Street /> : <Hall stage={stage} sky={sky} />}
      <path d="M0 392H485V445H0Z" fill="#04150c" />
      <path d="M70 372H415L446 396H39Z" fill={INK} />
      <path d="M39 396H446" stroke={stage === 0 ? '#8dffb4' : sky.color} strokeWidth="5" />
      <Diamond x={74} y={250} r={15} />
      <Diamond x={424} y={196} r={12} />
      {stage === 0 ? <StreetLamp /> : <Diamond x={52} y={330} r={10} />}
    </svg>
  );
});

function StreetLamp() {
  return (
    <>
      <path d="M432 392V176Q432 148 402 148H262" fill="none" stroke="#020a05" strokeWidth="10" />
      <path d="M212 164h60l104 226H108Z" fill="#f3ffb0" opacity=".34" />
      <ellipse cx="242" cy="386" rx="142" ry="13" fill="#f3ffb0" opacity=".5" />
      <path d="M222 140h40l14 24h-68Z" fill="#020a05" />
      <path d="M212 165h60" stroke="#fbffd6" strokeWidth="7" />
    </>
  );
}

/** Position along the ceiling, resting angle in degrees, brightness. */
const BEAMS = [[60, -24, 0.24], [425, 24, 0.24], [170, -8, 0.16], [315, 8, 0.16]] as const;

const paintBeams = (count: number): Paint => (canvas, { t, clock }) => {
  const pen = canvas.getContext('2d');
  if (!pen) return;
  const [w, h] = [canvas.width / PIXEL_RATIO, canvas.height / PIXEL_RATIO];
  const fit = Math.max(w / WIDTH, h / HEIGHT);
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, canvas.width, canvas.height);
  const scale = fit * PIXEL_RATIO;
  pen.setTransform(scale, 0, 0, scale, ((w - WIDTH * fit) / 2) * PIXEL_RATIO, (h - HEIGHT * fit) * PIXEL_RATIO);
  pen.fillStyle = '#fffbd0';
  const swing = clock.sway(t) * 9;
  for (const [x, angle, brightness] of BEAMS.slice(0, count)) {
    pen.save();
    pen.translate(x, 40);
    pen.rotate(((angle + swing) * Math.PI) / 180);
    pen.globalAlpha = brightness;
    pen.beginPath();
    pen.moveTo(-7, 0);
    pen.lineTo(7, 0);
    pen.lineTo(74, 360);
    pen.lineTo(-74, 360);
    pen.fill();
    pen.restore();
  }
};
const TWO_BEAMS = paintBeams(2);
const FOUR_BEAMS = paintBeams(4);

/** Spotlights that whip from side to side on the beat. The street has none. */
export function Beams({ stage, className }: { stage: JuiceStage; className?: string }) {
  if (stage === 0) return null;
  return <StageCanvas paint={stage > 2 ? FOUR_BEAMS : TWO_BEAMS} className={className} />;
}
