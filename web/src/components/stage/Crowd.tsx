import { useCallback } from 'react';
import type { JuiceStage } from '../../lib/juice';
import { drawCrowd } from './drawCrowd';
import { PIXEL_RATIO, type Paint } from './painter';
import { REST_PALETTE, STAGE_PALETTE } from './palette';
import { StageCanvas } from './StageCanvas';

interface CrowdProps {
  stage: JuiceStage;
  rows: number;
  size: number;
  lit: number;
  resting?: boolean;
  className?: string;
}

/** Rows of fans with light sticks, along the bottom of whatever holds it. */
export function Crowd({ stage, rows, size, lit, resting = false, className }: CrowdProps) {
  const paint = useCallback<Paint>(
    (canvas, { t, clock }) => {
      const pen = canvas.getContext('2d');
      if (!pen) return;
      const { lights } = resting ? REST_PALETTE : STAGE_PALETTE[stage];
      pen.setTransform(PIXEL_RATIO, 0, 0, PIXEL_RATIO, 0, 0);
      const [width, height] = [canvas.width / PIXEL_RATIO, canvas.height / PIXEL_RATIO];
      pen.clearRect(0, 0, width, height);
      drawCrowd(pen, width, height, { lights, rows, size, lit, halfTime: stage === 0, resting }, t, clock);
    },
    [stage, rows, size, lit, resting],
  );
  return <StageCanvas paint={paint} className={className} />;
}
