import './library/library.css';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { useCommands } from '../lib/shell';
import type { SongMapRow } from '../../../shared/types';
import { SongCard } from './library/SongCard';
import { ImportCard } from './library/ImportCard';

type Sort = 'favourites' | 'due' | 'recent' | 'easiest' | 'unfinished';

const SORTS: { key: Sort; label: string }[] = [
  { key: 'favourites', label: 'Favourites' },
  { key: 'due', label: 'Due' },
  { key: 'recent', label: 'Recent' },
  { key: 'easiest', label: 'Easiest' },
  { key: 'unfinished', label: 'Unfinished' },
];

/** Songs: one field to add anything, then the library as pictures. */
export function Library({
  onOpen,
  onChanged,
  onNotice,
}: {
  onOpen: (songId: number) => void;
  onChanged?: () => void;
  /** Something the import had to correct, carried onto the song page. */
  onNotice?: (message: string) => void;
}) {
  const songs = useAsync(() => api.songs(), []);
  const map = useAsync(() => api.songMap(), []);
  const [sort, setSort] = useState<Sort>('favourites');

  const cells = useMemo(() => {
    const byId = new Map<number, SongMapRow>();
    for (const row of map.data?.songs ?? []) byId.set(row.songId, row);
    return byId;
  }, [map.data]);

  const library = useMemo(() => {
    const list = [...(songs.data?.songs ?? [])];
    const percent = (id: number) => cells.get(id)?.percent ?? 0;
    switch (sort) {
      case 'due':
        return list.sort((a, b) => b.dueCards - a.dueCards);
      case 'recent':
        return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      case 'easiest':
        return list.sort((a, b) => percent(b.id) - percent(a.id));
      case 'unfinished':
        return list.sort((a, b) => percent(a.id) - percent(b.id));
      default:
        return list.sort(
          (a, b) => Number(b.favourite) - Number(a.favourite) || b.dueCards - a.dueCards,
        );
    }
  }, [songs.data, sort, cells]);

  const settled =
    (songs.data !== null || songs.error !== null) &&
    (map.data !== null || map.error !== null);

  useCommands(
    SORTS.map((option) => ({
      id: `sort-${option.key}`,
      label: `Sort library by ${option.label.toLowerCase()}`,
      where: 'Songs',
      run: () => setSort(option.key),
    })),
  );

  if (!settled) return null;

  return (
    <>
      <ImportCard
        onImported={(res) => {
          songs.reload();
          map.reload();
          onChanged?.();
          if (res.notice) onNotice?.(res.notice);
          onOpen(res.songId);
        }}
      />

      <div className="lib-sorts" role="group" aria-label="Sort by">
        {SORTS.map((option) => (
          <button
            key={option.key}
            type="button"
            aria-pressed={sort === option.key}
            onClick={() => setSort(option.key)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {songs.error && <div className="error">{songs.error}</div>}
      {songs.data && songs.data.songs.length === 0 && (
        <div className="empty">
          <div className="big">♪</div>
          <p>No songs yet. Type a title above and it becomes a full lesson.</p>
        </div>
      )}

      <div className="song-tiles">
        {library.map((song) => (
          <SongCard
            key={song.id}
            song={song}
            map={cells.get(song.id) ?? null}
            onOpen={() => onOpen(song.id)}
            onChanged={() => {
              songs.reload();
              onChanged?.();
            }}
          />
        ))}
      </div>
    </>
  );
}
