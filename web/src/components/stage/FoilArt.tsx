import { memo } from 'react';
import type { JuiceStage } from '../../lib/juice';
import { Diamond, Flecks, Skyline } from './Backdrop';
import { INK, PAPER, STAGE_PALETTE } from './palette';
import { Sloth } from './Sloth';

const SKY = '#6abbb4';
const CAMERA = { x: 0, y: 1.96, scale: 79.5 };

const Night = memo(function Night({ stage }: { stage: JuiceStage }) {
  const { color, dark, ray } = STAGE_PALETTE[stage];
  return (
    <svg viewBox="0 0 360 330" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path fill={SKY} d="M0 0h360v330H0z" />
      <circle cx="210" cy="140" r="145" fill="#fff0ac" />
      <circle cx="210" cy="140" r="136" fill="none" stroke={SKY} strokeWidth="3" />
      <Skyline y={254} color={dark} windows={color} />
      <Skyline y={326} color={INK} windows={ray} />
      <path d="M-10 61Q153 141 379 4M-10 53Q170 136 379-9M42 0v244M18 42h49" fill="none" stroke={INK} strokeWidth="4" />
      <path d="M67 73Q157 121 325 59" fill="none" stroke={INK} strokeWidth="2" />
      <Flecks count={18} width={360} height={228} colors={[PAPER, color, INK]} />
      <Diamond x={35} y={123} r={18} />
      <Diamond x={315} y={66} r={14} />
      <Diamond x={280} y={241} r={13} />
    </svg>
  );
});

/** The picture on a foil print: the sloth in tonight's outfit, over the city. Drawn for 375 by 287 pixels. */
export function FoilArt({ stage }: { stage: JuiceStage }) {
  return (
    <>
      <Night stage={stage} />
      <Sloth stage={stage} role="portrait" camera={CAMERA} />
    </>
  );
}
