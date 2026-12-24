import { useEffect, useMemo, useState } from 'react';
import { levelFor } from '../../../../shared/xp';
import { api, outbox } from '../../lib/api';
import { sessionLevelProgress } from '../../lib/juice';
import { usePhone } from '../../lib/usePhone';
import { endActions } from './endActions';
import { PhoneEnd } from './PhoneEnd';

/**
 * The end of a session, and a reason to have got here.
 *
 * Stage mode unlocks for the song being studied once enough of it is known,
 * which is the point of the whole loop: the cards exist so the song becomes
 * singable.
 */
export function SessionComplete({
  title = 'Review',
  answered,
  learned,
  notes = [],
  songId,
  sessionXp = 0,
  xpBefore = null,
  bestCombo = 0,
  recordBefore = null,
  onAgain,
  onDone,
  onOpenSong,
}: {
  title?: string;
  answered: { correct: number; total: number };
  learned: number;
  /** The combo after each card, in order. 0 is a miss. Recorded on the phone only. */
  notes?: readonly number[];
  songId?: number;
  sessionXp?: number;
  /** All-time XP before this session started (from /stats). */
  xpBefore?: number | null;
  bestCombo?: number;
  /** All-time best combo before this session started (from /stats). */
  recordBefore?: number | null;
  onAgain: () => void;
  onDone: () => void;
  onOpenSong?: (songId: number) => void;
}) {
  const phone = usePhone();
  const accuracy =
    answered.total > 0 ? Math.round((answered.correct / answered.total) * 100) : 0;
  const [streak, setStreak] = useState<number | null>(null);
  const level = useMemo(() => {
    if (xpBefore === null) return null;
    const total = xpBefore + sessionXp;
    return sessionLevelProgress({ total, ...levelFor(total) }, sessionXp);
  }, [xpBefore, sessionXp]);

  useEffect(() => {
    const load = () =>
      void api
        .stats()
        .then((stats) => setStreak(stats.streakDays))
        .catch(() => setStreak(null));
    load();
    return outbox.onSent(load);
  }, []);

  const actions = endActions({ hasSong: !!songId, canOpenSong: !!onOpenSong, accuracy });
  const canTakeStage = actions.primary === 'stage';
  const takeStage = () => {
    if (songId && onOpenSong) onOpenSong(songId);
  };

  if (phone) {
    return (
      <PhoneEnd
        title={title}
        notes={notes}
        answered={answered}
        learned={learned}
        bestCombo={bestCombo}
        recordBefore={recordBefore}
        streakDays={streak}
        xp={sessionXp}
        level={level}
        onAgain={onAgain}
        onDone={onDone}
        onStage={canTakeStage ? takeStage : null}
      />
    );
  }

  return (
    <div className="done-card">
      <div className="glow" />
      <div className="leaf">🌿</div>
      <h2>Set finished.</h2>
      <p>
        {answered.total} card{answered.total === 1 ? '' : 's'}, {accuracy}% right
        {learned > 0 ? `, and ${learned} you had never answered before finally landed.` : '.'}
      </p>
      <div className="ph-done-xp-plain">+{Math.max(0, Math.trunc(sessionXp)).toLocaleString('en-US')} XP</div>
      <div className="tiles">
        <div>
          <div className="value">{streak ?? '—'}</div>
          <div className="label">DAY STREAK</div>
        </div>
        <div>
          <div className="value plain">+{learned}</div>
          <div className="label">NEWLY MEMORISED</div>
        </div>
      </div>
      {songId && accuracy >= 70 ? (
        <div className="unlocked">
          <div className="cap">Unlocked</div>
          <div className="row" style={{ gap: 12 }}>
            <span className="icon">🎤</span>
            <div>
              <div style={{ fontWeight: 700, color: 'var(--white)', fontSize: 15 }}>
                Stage mode for this song
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--sage)' }}>
                You know enough of it to sing it now.
              </div>
            </div>
          </div>
        </div>
      ) : null}
      <div className="actions">
        <button
          className="take"
          data-end-action={actions.primary}
          onClick={canTakeStage ? takeStage : onAgain}
        >
          {canTakeStage ? 'Take the stage ▸' : 'Another round ▸'}
        </button>
        <div className="row" style={{ gap: 9 }}>
          {canTakeStage && (
            <button className="forest" style={{ flex: 1 }} data-end-action="again" onClick={onAgain}>
              Another round
            </button>
          )}
          <button className="forest quiet" style={{ flex: 1 }} onClick={onDone}>
            That’s enough
          </button>
        </div>
      </div>
    </div>
  );
}
