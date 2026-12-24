import { useState } from 'react';
import { api, type LibrarySong } from '../../lib/api';
import { Pips } from '../../components/bits';
import { Furigana } from '../../components/Furigana';
import { CrossIcon } from '../../components/icons';
import { SongTile } from '../../components/SongTile';
import type { SongMapRow } from '../../../../shared/types';

/** A song in the library: its tile, how well its lines are known, and a way to delete it. */
export function SongCard({
  song,
  map,
  onOpen,
  onChanged,
}: {
  song: LibrarySong;
  map: SongMapRow | null;
  onOpen: () => void;
  onChanged: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  return (
    <SongTile
      song={song}
      onOpen={onOpen}
      onToggleFavourite={async () => {
        await api.updateSong(song.id, { favourite: !song.favourite });
        onChanged();
      }}
    >
      {map && <Pips cells={map.cells} slim buckets={Math.min(10, map.lineCount)} />}
      <div className="lib-foot">
        {confirming ? (
          <>
            <button
              type="button"
              className="coral"
              onClick={async () => {
                await api.deleteSong(song.id);
                onChanged();
              }}
            >
              Delete
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Keep
            </button>
          </>
        ) : (
          <>
            {song.analyzed ? (
              <span>{song.artistFurigana?.length ? <Furigana segments={song.artistFurigana} /> : song.artist}</span>
            ) : (
              <em>Not explained yet</em>
            )}
            <button type="button" aria-label={`Delete ${song.title}`} onClick={() => setConfirming(true)}>
              <CrossIcon />
            </button>
          </>
        )}
      </div>
    </SongTile>
  );
}
