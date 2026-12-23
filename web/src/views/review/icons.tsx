import type { ReactNode } from "react";

function icon(shape: ReactNode) {
  return function Icon() {
    return (
      <svg className="ph-icon" viewBox="0 0 24 24" aria-hidden="true">
        {shape}
      </svg>
    );
  };
}

export const CheckIcon = icon(<path d="M4 12l5 5L20 6" />);
export const CrossIcon = icon(<path d="M5 5l14 14M5 19L19 5" />);
export const ArrowIcon = icon(<path d="M4 12h16m-7-7 7 7-7 7" />);
export const PlayIcon = icon(<path d="M7 4l13 8-13 8z" fill="currentColor" />);
export const BoltIcon = icon(<path fill="currentColor" d="M13 2 4 14h7l-1 8 10-13h-8z" />);
export const GroovesIcon = icon(<path d="M2 10v4m4-9v14m4-12v10m4-14v18m4-14v10m4-7v4" />);
export const NoteIcon = icon(
  <>
    <path d="M7 17V6l13-3v12M7 10l13-3" />
    <ellipse cx="4.6" cy="17.5" rx="2.6" ry="2" fill="currentColor" />
    <ellipse cx="17.6" cy="15" rx="2.6" ry="2" fill="currentColor" />
  </>,
);
export const SoundIcon = icon(<path d="M3 9h4l5-5v16l-5-5H3zm13-1q4 4 0 8m3-11q7 7 0 14" />);
export const MutedIcon = icon(<path d="M3 9h4l5-5v16l-5-5H3zm13 1 5 5m-5 0 5-5" />);
