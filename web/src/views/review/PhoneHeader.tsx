import type { FuriganaSegment } from "../../../../shared/types";
import { Furigana } from "../../components/Furigana";
import { RubyText } from "../../components/RubyText";
import { setMuted, useMuted } from "../../lib/juice";
import { CrossIcon, MutedIcon, SoundIcon } from "../../components/icons";

/** One dark line: the way out, what is playing, how far along, and the sound. */
export function PhoneHeader({
  title,
  titleFurigana,
  position,
  total,
  onQuit,
}: {
  title: string;
  /** Readings that came with the queue. Without them they are fetched. */
  titleFurigana?: FuriganaSegment[] | null;
  position: number;
  total: number;
  onQuit: () => void;
}) {
  const muted = useMuted();
  return (
    <header className="ph-topline">
      <button type="button" className="ph-round" onClick={onQuit} aria-label="Quit review">
        <CrossIcon />
      </button>
      <b>
        {titleFurigana?.length ? <Furigana segments={titleFurigana} /> : <RubyText text={title} />}
      </b>
      <div className="ph-progress">
        <i style={{ width: `${(position / total) * 100}%` }} />
      </div>
      <span className="ph-position">
        {position} / {total}
      </span>
      <button
        type="button"
        className="ph-round"
        aria-pressed={muted}
        aria-label={muted ? "Unmute review sounds" : "Mute review sounds"}
        onClick={() => setMuted(!muted)}
      >
        {muted ? <MutedIcon /> : <SoundIcon />}
      </button>
    </header>
  );
}
