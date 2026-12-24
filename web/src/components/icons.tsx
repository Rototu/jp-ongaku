import "./icons.css";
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
export const BackIcon = icon(<path d="M20 12H4m7-7-7 7 7 7" />);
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
export const PauseIcon = icon(<path d="M6 4h4v16H6zm8 0h4v16h-4z" fill="currentColor" />);
export const PreviousIcon = icon(<path d="M11 6v12l-8-6zm10 0v12l-8-6z" fill="currentColor" />);
export const NextIcon = icon(<path d="M3 6v12l8-6zm10 0v12l8-6z" fill="currentColor" />);
export const StarIcon = icon(<path d="M12.0 3.3L14.5 9.5L21.1 9.9L16.0 14.2L17.6 20.7L12.0 17.1L6.4 20.7L8.0 14.2L2.9 9.9L9.5 9.5z" />);
export const StopIcon = icon(<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" />);
export const MicIcon = icon(
  <>
    <rect x="8" y="2" width="8" height="13" rx="4" />
    <path d="M5 11a7 7 0 0 0 14 0m-7 7v4m-4 0h8" />
  </>,
);
export const DiscIcon = icon(
  <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2" />
    <path d="M6 12a6 6 0 0 1 6-6m6 6a6 6 0 0 1-6 6" />
  </>,
);
export const CrownIcon = icon(<path d="M3 6l5 5 4-8 4 8 5-5-3 12H6zm4 15h10" />);
export const HomeIcon = icon(<path d="M3 11.5 12 4l9 7.5M6 9.5V20h12V9.5M10 20v-6h4v6" />);
export const CardsIcon = icon(<path d="M9 3h11v14H9zM5 7H4v14h11v-1" />);
export const ChartIcon = icon(<path d="M4 20v-6m5.3 6V9m5.4 11v-8M20 20V4" />);
export const GearIcon = icon(
  <>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M12 2.5v3m0 13v3M2.5 12h3m13 0h3M5.3 5.3l2.1 2.1m9.2 9.2 2.1 2.1m0-13.4-2.1 2.1m-9.2 9.2-2.1 2.1" />
  </>,
);
export const MenuIcon = icon(<path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="4.5" />);
