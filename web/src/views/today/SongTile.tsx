import { Furigana } from '../../components/Furigana';
import { Art } from '../../components/bits';
import { StarIcon } from '../../components/icons';
import type { LibrarySong } from '../../lib/api';

/** A song as a picture and a name. The whole tile opens it. */
export function SongTile({
  song,
  onOpen,
  onToggleFavourite,
}: {
  song: LibrarySong;
  onOpen: () => void;
  onToggleFavourite: () => void;
}) {
  return (
    <article className="td-tile">
      <button type="button" className="td-tile-open" onClick={onOpen}>
        <Art youtubeId={song.youtubeId} seed={song.title} />
        <span className="td-tile-name">
          {song.titleFurigana?.length ? <Furigana segments={song.titleFurigana} /> : song.title}
        </span>
      </button>
      {song.dueCards > 0 && <span className="td-due">{song.dueCards}</span>}
      <button
        type="button"
        className={`icon-star${song.favourite ? ' on' : ''}`}
        aria-label={`Favourite ${song.title}`}
        aria-pressed={song.favourite}
        onClick={onToggleFavourite}
      >
        <StarIcon />
      </button>
    </article>
  );
}
