import { useEffect, useMemo, useState } from 'react';
import { levelFor } from '../../../../shared/xp';
import { api, outbox } from '../../lib/api';
import { sessionLevelProgress } from '../../lib/juice';
import { EndShow } from './EndShow';

/**
 * The end of a session.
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
  /** The combo after each card, in order. 0 is a miss. */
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

  const canTakeStage = songId !== undefined && onOpenSong !== undefined && accuracy >= 70;

  return (
    <EndShow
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
      onStage={canTakeStage ? () => onOpenSong(songId) : null}
    />
  );
}
