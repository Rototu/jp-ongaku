import './today/today.css';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, outbox } from '../lib/api';
import { setDare, STAGE_INFO, type SetDare } from '../lib/juice';
import { useAsync, type AsyncState } from '../lib/useAsync';
import { useCommands } from '../lib/shell';
import { Booth, stageTheme, type Cue } from '../components/stage';
import { cardsInMinutes, duration, estimateMinutes } from '../components/bits';
import { TitleText } from '../components/RubyText';
import { RubyText } from '../components/RubyText';
import { PlayIcon } from '../components/icons';
import { SongTile } from '../components/SongTile';
import { Week } from './today/Week';
import type { ReviewOptions } from './Review';
import type { LibrarySong } from '../lib/api';

/** The stretches of time a session is offered in, in minutes. */
const SESSION_LENGTHS = [5, 15, 30, 60] as const;

const LENGTH_KEY = 'jp-ongaku:session-minutes';

/** How many songs Today offers. The rest are one tab away. */
const SONGS_SHOWN = 6;

/** Kept on this device: it says how much time you have, not anything about the deck. */
function useSessionLength(): [number, (minutes: number) => void] {
  const [minutes, setMinutes] = useState<number>(() => {
    const stored = Number(localStorage.getItem(LENGTH_KEY));
    return SESSION_LENGTHS.some((length) => length === stored) ? stored : 15;
  });
  useEffect(() => {
    localStorage.setItem(LENGTH_KEY, String(minutes));
  }, [minutes]);
  return [minutes, setMinutes];
}

const settled = (source: AsyncState<unknown>) => source.data !== null || source.error !== null;

/** Favourites first, then the most due, then the newest. */
function byInterest(a: LibrarySong, b: LibrarySong): number {
  return Number(b.favourite) - Number(a.favourite) || b.dueCards - a.dueCards || b.id - a.id;
}

/** Today: one set, ready to start. */
export function Today({
  onReview,
  onOpenSong,
  onNewSong,
}: {
  onReview: (options: ReviewOptions) => void;
  onOpenSong: (songId: number) => void;
  onNewSong: () => void;
}) {
  const stats = useAsync(() => api.stats(), []);
  const songs = useAsync(() => api.songs(), []);
  const trouble = useAsync(() => api.trouble(), []);
  const health = useAsync(() => api.health(), []);
  // Answers given without a connection can arrive while this page is up.
  useEffect(
    () =>
      outbox.onSent(() => {
        for (const source of [stats, songs, trouble]) source.reload();
      }),
    [stats.reload, songs.reload, trouble.reload],
  );

  const [length, setLength] = useSessionLength();
  /** For the next session only, so it is not remembered. */
  const [spelling, setSpelling] = useState(false);
  const [cue, setCue] = useState<Cue | null>(null);

  const library = useMemo(() => [...(songs.data?.songs ?? [])].sort(byInterest), [songs.data]);

  const s = stats.data;
  const typed = s?.dueByKind?.recall ?? 0;
  const due = (s?.dueNow ?? 0) + (spelling ? typed : 0);
  const limit = cardsInMinutes(length);
  const cards = Math.min(due, limit);
  const minutes = cards === 0 ? 0 : Math.min(length, estimateMinutes(cards));
  const next = library[0];
  const pair = trouble.data?.clusters?.[0];
  const behind = health.data?.onlineCopy?.behindMinutes;

  const start = () => onReview({ title: 'Today’s setlist', limit, spelling });
  const pickLength = useCallback(
    (minutes: number) => {
      setLength(minutes);
      setCue({ name: 'hit' });
    },
    [setLength],
  );

  useCommands([
    { id: 'today-start', label: 'Start today’s setlist', where: 'Today', run: start },
    ...SESSION_LENGTHS.map((len) => ({
      id: `today-length-${len}`,
      label: `Set the session to ${len} minutes`,
      where: 'Today',
      run: () => pickLength(len),
    })),
    {
      id: 'today-spelling',
      label: spelling ? 'Leave spelling cards out' : 'Add spelling cards to the session',
      where: 'Today',
      run: () => setSpelling((on) => !on),
    },
    { id: 'today-new-song', label: 'Add a song', where: 'Today', run: onNewSong },
  ]);

  // Everything arrives together, so nothing moves under a thumb.
  const [ready, setReady] = useState(false);
  const loaded = [stats, songs, trouble, health].every(settled);
  useEffect(() => {
    if (loaded) setReady(true);
  }, [loaded]);
  if (!ready) return null;

  return (
    <div className="td" style={stageTheme(0)}>
      <Booth stage={0} cue={cue} lit={0.3} className="ph-booth-floor td-set">
        <h1 className="td-time">
          {cards > 0 ? (
            <>
              <b>{minutes}</b>
              <span className="ph-slab">min</span>
            </>
          ) : (
            <span className="ph-slab">All clear</span>
          )}
        </h1>
      </Booth>

      <section className="td-setup" aria-label="Today’s set">
        {stats.error && <div className="error">{stats.error}</div>}
        {!!behind && (
          <div className="error">
            The online copy is {duration(behind * 60)} behind. Nothing is lost: it is all on the
            computer running the app.
          </div>
        )}

        {s && <Week days={s.dailyReviews} streak={s.streakDays} />}

        <div className="td-ticket on-paper">
          <p>
            <b>{cards}</b> card{cards === 1 ? '' : 's'}
            {due > cards && <small>of {due} due</small>}
          </p>
          <button
            type="button"
            role="switch"
            aria-checked={spelling}
            className="td-spelling"
            onClick={() => setSpelling((on) => !on)}
          >
            Spelling
            <small>{typed}</small>
            <i />
          </button>
        </div>

        <div className="td-lengths" role="group" aria-label="Minutes">
          {SESSION_LENGTHS.map((len) => (
            <button key={len} type="button" aria-pressed={length === len} onClick={() => pickLength(len)}>
              {len}
            </button>
          ))}
        </div>

        {cards > 0 ? (
          <GoButton label="Start" note={setNote(cards, s?.bestCombo ?? 0, s?.combo ?? 0)} onClick={start} />
        ) : next ? (
          <GoButton
            label="Learn"
            note={<TitleText text={next.title} furigana={next.titleFurigana} />}
            onClick={() => onOpenSong(next.id)}
          />
        ) : (
          <GoButton label="Add a song" onClick={onNewSong} />
        )}
      </section>

      <section className="td-songs">
        <header>
          <h2>Songs</h2>
          <button type="button" className="ghost" onClick={onNewSong}>
            Add a song
          </button>
        </header>
        <div className="song-tiles">
          {library.slice(0, SONGS_SHOWN).map((song) => (
            <SongTile
              key={song.id}
              song={song}
              onOpen={() => onOpenSong(song.id)}
              onToggleFavourite={async () => {
                await api.updateSong(song.id, { favourite: !song.favourite });
                songs.reload();
              }}
            />
          ))}
        </div>

        {pair && !!trouble.data?.leeches.length && (
          <Extra
            label={<RubyText text={pair.items.join(' ⇄ ')} />}
            note={`Missed ${pair.lapses} time${pair.lapses === 1 ? '' : 's'}`}
            action="Drill"
            onClick={() => onReview({ leeches: true, title: 'Trouble drill' })}
          />
        )}
        {health.data?.katakanaDeck === 0 && (
          <Extra
            label="カタカナ"
            note="Katakana cards are not in your deck yet"
            action="Add"
            onClick={async () => {
              await api.seedKana();
              health.reload();
              stats.reload();
            }}
          />
        )}
      </section>
    </div>
  );
}

/** What is at stake: the combo still running, and what this set could make of it. */
function setNote(cards: number, record: number, combo: number): string | undefined {
  const dare = setDare(cards, record, combo);
  if (combo < 2) return dare ? dareNote(dare) : undefined;
  return dare ? `×${combo} · ${dareNote(dare)}` : `Keep ×${combo} going`;
}

function dareNote(dare: SetDare): string {
  return dare.stage === null ? `Beat ×${dare.combo}` : `${STAGE_INFO[dare.stage].en} at ×${dare.combo}`;
}

function GoButton({ label, note, onClick }: { label: string; note?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="td-go" onClick={onClick}>
      <PlayIcon />
      <b>{label}</b>
      {note && <span>{note}</span>}
    </button>
  );
}

/** One line under the songs that offers one thing to do. */
function Extra({
  label,
  note,
  action,
  onClick,
}: {
  label: ReactNode;
  note: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <div className="td-extra">
      <b className="jp">{label}</b>
      <span>{note}</span>
      <button type="button" onClick={onClick}>
        {action}
      </button>
    </div>
  );
}
