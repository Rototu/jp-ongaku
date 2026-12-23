import { useEffect, useLayoutEffect, useRef } from 'react';
import { paintEveryFrame, type Paint } from './painter';

/** A canvas on the shared paint loop. Size it with CSS. */
export function StageCanvas({ paint, className }: { paint: Paint; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(paint);
  useLayoutEffect(() => {
    latest.current = paint;
  });
  useEffect(() => {
    if (!canvas.current) return;
    return paintEveryFrame(canvas.current, (...args) => latest.current(...args));
  }, []);
  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}
