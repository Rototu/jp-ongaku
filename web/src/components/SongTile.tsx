import './song-tile.css';
import type { ReactNode } from 'react';
import { Furigana } from './Furigana';
import { Art } from './bits';
import { StarIcon } from './icons';
import type { LibrarySong } from '../lib/api';

/** A song as a picture and a name. The whole tile opens it. */
export function SongTile({
  song,
  onOpen,
  onToggleFavourite,
  children,
}: {
  song: LibrarySong;
  onOpen: () => void;
  onToggleFavourite: () => void;
  /** More about the song, under its name. */
  children?: ReactNode;
}) {
  return (
    <article className="song-tile">
      <button type="button" className="song-tile-open" onClick={onOpen}>
        <Art youtubeId={song.youtubeId} seed={song.title} />
        <span className="song-tile-name">
          {song.titleFurigana?.length ? <Furigana segments={song.titleFurigana} /> : song.title}
        </span>
      </button>
      {song.dueCards > 0 && <span className="song-tile-due">{song.dueCards}</span>}
      <button
        type="button"
        className={`icon-star${song.favourite ? ' on' : ''}`}
        aria-label={`Favourite ${song.title}`}
        aria-pressed={song.favourite}
        onClick={onToggleFavourite}
      >
        <StarIcon />
      </button>
      {children}
    </article>
  );
}
