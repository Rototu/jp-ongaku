import './progress/progress.css';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { useCommands } from '../lib/shell';
import { Furigana } from '../components/Furigana';
import { RubyText } from '../components/RubyText';
import { duration, knowledgeClass } from '../components/bits';
import type { ReviewOptions } from './Review';
import type { SongMapRow, TroubleCluster } from '../../../shared/types';

function weekClass(n: number): string {
  if (n === 0) return '';
  if (n < 20) return 'w1';
  if (n < 60) return 'w2';
  return 'w3';
}

/** Progress: four numbers, the week and the year, then every line of every song. */
export function Dashboard({
  onReview,
  onOpenSong,
}: {
  onReview: (options: ReviewOptions) => void;
  onOpenSong: (songId: number) => void;
}) {
  const stats = useAsync(() => api.stats(), []);
  const map = useAsync(() => api.songMap(), []);
  const trouble = useAsync(() => api.trouble(), []);
  const health = useAsync(() => api.health(), []);

  const s = stats.data;
  const weeks = s?.weeklyReviews ?? [];
  const touched = weeks.filter((n) => n > 0).length;

  const settled =
    (stats.data !== null || stats.error !== null) &&
    (map.data !== null || map.error !== null) &&
    (trouble.data !== null || trouble.error !== null) &&
    (health.data !== null || health.error !== null);
  useCommands([
    {
      id: 'progress-drill',
      label: 'Drill the trouble cards',
      where: 'Progress',
      run: () => onReview({ leeches: true, title: 'Trouble drill' }),
    },
  ]);

  if (!settled) return null;

  return (
    <>
      {stats.error && <div className="error">{stats.error}</div>}

      {health.data && !health.data.dictionary.available && (
        <div className="error">
          The dictionary database is missing, so words cannot be glossed. Run{' '}
          <code className="mono">bun run dict</code> and restart.
        </div>
      )}

      {s && (
        <>
          <div className="pg-numbers">
            <Figure value={s.wordsKnown} label="words met" />
            <Figure value={s.mature} label="cards memorised" />
            <Figure
              value={s.accuracy7d === null ? '–' : `${Math.round(s.accuracy7d * 100)}%`}
              label="right this week"
              note={accuracyTrend(s.accuracy7d, s.accuracyPrev7d)}
            />
            <Figure value={s.leeches} label="tricky cards" bad={s.leeches > 0} />
          </div>
          <div className="pg-time">
            <Listening days={s.dailyListenSec} />
            <section className="pg-panel">
              <h2>This year</h2>
              <div className="year-grid">
                {weeks.map((n, i) => (
                  <span key={i} className={weekClass(n)} title={`${n} review${n === 1 ? '' : 's'}`} />
                ))}
              </div>
              <p>
                {touched} of {weeks.length} weeks
              </p>
            </section>
          </div>
        </>
      )}

      <div className="songmap">
        <div className="legend">
          <h2>Song map</h2>
          <span className="spacer" />
          <small>new</small>
          {['k0', 'k1', 'k2', 'k3', 'k4', 'k5'].map((k) => (
            <span key={k} className={`sw ${k}`} />
          ))}
          <small>known</small>
        </div>

        {map.loading && <p className="muted">Reading the library…</p>}
        {map.data && map.data.songs.length === 0 && (
          <p className="muted">No songs yet.</p>
        )}

        <div className="stack" style={{ gap: 9 }}>
          {map.data?.songs.map((row) => (
            <SongMapRowView key={row.songId} row={row} onOpenSong={onOpenSong} />
          ))}
        </div>
      </div>

      <div className="two-col">
        <div className="stack">
          <header className="pg-head">
            <h2>Easy to mix up</h2>
            {!!trouble.data?.clusters?.length && (
              <button type="button" onClick={() => onReview({ leeches: true, title: 'Trouble drill' })}>
                Drill
              </button>
            )}
          </header>
          {trouble.data?.clusters?.length === 0 && <p className="muted">Nothing yet.</p>}
          <div className="pg-pairs">
            {trouble.data?.clusters?.map((cluster) => (
              <Pair key={cluster.key} cluster={cluster} />
            ))}
          </div>
        </div>

        <div className="stack">
          <header className="pg-head">
            <h2>Lines to replay</h2>
          </header>
          {trouble.data && trouble.data.lines.length === 0 && (
            <p className="muted">Nothing yet.</p>
          )}
          {trouble.data?.lines.slice(0, 6).map((line) => (
            <div className="replay" key={line.lineId}>
              <div className="who">
                <div className="jp-line">
                  <Furigana segments={line.furigana} />
                </div>
                {line.romaji && <div className="romaji">{line.romaji}</div>}
                <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 2 }}>
                  <RubyText className="jps" text={line.songTitle} /> · missed {line.lapses}×
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenSong(line.songId)}
              >
                Play
              </button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function SongMapRowView({
  row,
  onOpenSong,
}: {
  row: SongMapRow;
  onOpenSong: (songId: number) => void;
}) {
  return (
    <button
      type="button"
      className="row-song"
      aria-label={`Open ${row.title}`}
      onClick={() => onOpenSong(row.songId)}
    >
      <span className="who">
        <span className="t">
          {row.titleFurigana && row.titleFurigana.length > 0 ? (
            <Furigana segments={row.titleFurigana} />
          ) : (
            row.title
          )}
        </span>
      </span>
      <span className="cells">
        {row.cells.map((cell) => (
          <span
            key={cell.lineId}
            className={knowledgeClass(cell.mastery, cell.trouble)}
            title={
              cell.mastery < 0
                ? 'not studied yet'
                : `mastery ${cell.mastery}${cell.trouble ? ' · keeps failing' : ''}`
            }
          />
        ))}
      </span>
      <span className="pct">{row.percent}%</span>
    </button>
  );
}

function Pair({ cluster }: { cluster: TroubleCluster }) {
  return (
    <div className={cluster.items.join('').length > 10 ? 'pg-pair long' : 'pg-pair'}>
      <b>
        <RubyText text={cluster.items.join(' ・ ')} />
      </b>
      <span>missed {cluster.lapses}×</span>
      {cluster.reason && (
        <q>
          <RubyText text={cluster.reason} />
        </q>
      )}
    </div>
  );
}

function accuracyTrend(now: number | null, before: number | null): string | undefined {
  if (now === null || before === null) return undefined;
  const delta = Math.round((now - before) * 100);
  return delta === 0 ? undefined : `${delta > 0 ? '+' : '−'}${Math.abs(delta)}`;
}

function Figure({
  value,
  label,
  note,
  bad = false,
}: {
  value: number | string;
  label: string;
  note?: string;
  bad?: boolean;
}) {
  return (
    <div className={bad ? 'pg-number bad' : 'pg-number'}>
      <b>
        {value}
        {note && <small>{note}</small>}
      </b>
      <span>{label}</span>
    </div>
  );
}

/** Minutes of song played on each of the last seven days, today last. */
function Listening({ days }: { days: number[] }) {
  const peak = Math.max(1, ...days);
  return (
    <section className="pg-panel">
      <h2>Listening</h2>
      <div className="pg-bars">
        {days.map((sec, i) => (
          <i key={i} style={{ height: `${Math.max(5, (sec / peak) * 100)}%` }} title={duration(sec)} />
        ))}
      </div>
      <p>{duration(days.reduce((a, b) => a + b, 0))} this week</p>
    </section>
  );
}
