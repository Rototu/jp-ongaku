import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { XpGradeResult } from '../../../../shared/xp';
import { api } from '../../lib/api';
import { usePhone } from '../../lib/usePhone';
import {
  haptic,
  sound,
  stageFor,
  STAGE_INFO,
  sessionLevelProgress,
  type SessionLevelProgress,
} from '../../lib/juice';
import { endActions, type EndActionId } from './endActions';

function formatXp(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
  return safe.toLocaleString('en-US');
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Phone-only session XP: counts from zero to the total over 1.2s with
 * ease-out. The frame loop writes textContent directly so it causes no React
 * re-renders; reduced motion gets the final number immediately.
 */
function SessionXpCount({
  total,
  reducedMotion,
}: {
  total: number;
  reducedMotion: boolean;
}) {
  const valueRef = useRef<HTMLSpanElement>(null);
  const safeTotal = Math.max(0, Number.isFinite(total) ? Math.trunc(total) : 0);
  const finalText = `+${formatXp(safeTotal)} XP`;

  useEffect(() => {
    const node = valueRef.current;
    if (!node) return;
    node.classList.remove('ph-done-xp-landed');
    if (reducedMotion || safeTotal <= 0) {
      node.textContent = finalText;
      return;
    }
    node.textContent = '+0 XP';
    let raf = 0;
    const startedAt = performance.now();
    const duration = 1200;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - startedAt) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      const shown = Math.round(safeTotal * eased);
      node.textContent = `+${formatXp(shown)} XP`;
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        node.textContent = finalText;
        node.classList.add('ph-done-xp-landed');
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [safeTotal, finalText, reducedMotion]);

  return (
    <div
      className="ph-done-xp"
      role="status"
      aria-label={`${finalText} earned this session`}
    >
      <span className="ph-done-xp-value" ref={valueRef} aria-hidden="true" />
    </div>
  );
}

/**
 * Phone-only level bar. Same-level sessions fill from start to end; a session
 * that crossed a level fills to full, holds the "Level up! → L" beat, then
 * refills from zero to the new level's progress. The fill is written straight
 * to the DOM on animation frames; only the beat toggles React state twice.
 */
function PhoneLevelBar({
  progress,
  reducedMotion,
}: {
  progress: SessionLevelProgress;
  reducedMotion: boolean;
}) {
  const fillRef = useRef<HTMLSpanElement>(null);
  const [shownLevel, setShownLevel] = useState(
    progress.crossed && !reducedMotion ? progress.startLevel : progress.endLevel,
  );
  const [beat, setBeat] = useState(false);

  useEffect(() => {
    const fill = fillRef.current;
    if (!fill) return;
    let cancelled = false;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const apply = (fraction: number) => {
      const clamped = Number.isFinite(fraction)
        ? Math.min(1, Math.max(0, fraction))
        : 0;
      fill.style.width = `${clamped * 100}%`;
    };

    const animate = (
      from: number,
      to: number,
      duration: number,
      onDone: () => void,
    ) => {
      const startedAt = performance.now();
      const step = (now: number) => {
        if (cancelled) return;
        const t = Math.min(1, Math.max(0, (now - startedAt) / duration));
        const eased = 1 - Math.pow(1 - t, 3);
        apply(from + (to - from) * eased);
        if (t < 1) {
          raf = requestAnimationFrame(step);
        } else {
          apply(to);
          onDone();
        }
      };
      raf = requestAnimationFrame(step);
    };

    if (reducedMotion) {
      setShownLevel(progress.endLevel);
      setBeat(false);
      apply(progress.endFraction);
      return;
    }

    setBeat(false);
    if (!progress.crossed) {
      setShownLevel(progress.endLevel);
      apply(progress.startFraction);
      animate(progress.startFraction, progress.endFraction, 1200, () => {});
    } else {
      setShownLevel(progress.startLevel);
      apply(progress.startFraction);
      animate(progress.startFraction, 1, 650, () => {
        if (cancelled) return;
        setBeat(true);
        timer = setTimeout(() => {
          if (cancelled) return;
          setBeat(false);
          setShownLevel(progress.endLevel);
          apply(0);
          raf = requestAnimationFrame(() => {
            if (cancelled) return;
            animate(0, progress.endFraction, 650, () => {});
          });
        }, 650);
      });
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [progress, reducedMotion]);

  const initialWidth =
    reducedMotion || !progress.crossed ? progress.endFraction : progress.startFraction;
  const showingStart = progress.crossed && shownLevel === progress.startLevel;
  const toNext = showingStart ? progress.startToNext : progress.toNext;
  const nextLevel = showingStart ? progress.startLevel + 1 : progress.endLevel + 1;
  const settledLevelUp =
    progress.crossed && !beat && shownLevel === progress.endLevel;

  return (
    <div className="ph-done-level" data-beat={beat ? 'true' : undefined}>
      <div className="ph-done-level-head">
        <div className="ph-done-level-title">
          <span className="ph-done-level-num">Level {shownLevel}</span>
          {settledLevelUp && (
            <span className="ph-done-levelup ph-done-levelup-settled">
              Level up!
            </span>
          )}
        </div>
        {beat ? (
          <span className="ph-done-levelup" role="status">
            Level up! → {progress.endLevel}
          </span>
        ) : (
          <span className="ph-done-level-next">
            {formatXp(toNext)} XP to level {nextLevel}
          </span>
        )}
      </div>
      <div
        className="ph-done-bar"
        role="progressbar"
        aria-label={`Level ${progress.endLevel} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress.endFraction * 100)}
      >
        <span
          className="ph-done-bar-fill"
          ref={fillRef}
          style={{ width: `${initialWidth * 100}%` }}
        />
      </div>
    </div>
  );
}

/**
 * The end of a session, and a reason to have got here.
 *
 * Stage mode unlocks for the song being studied once enough of it is known,
 * which is the point of the whole loop: the cards exist so the song becomes
 * singable.
 */
export function SessionComplete({
  answered,
  learned,
  songId,
  sessionXp = 0,
  endXp = null,
  bestCombo = 0,
  jackpots = 0,
  onAgain,
  onDone,
  onOpenSong,
}: {
  answered: { correct: number; total: number };
  learned: number;
  songId?: number;
  sessionXp?: number;
  endXp?: XpGradeResult | null;
  bestCombo?: number;
  jackpots?: number;
  onAgain: () => void;
  onDone: () => void;
  onOpenSong?: (songId: number) => void;
}) {
  const phone = usePhone();
  const reducedMotion = useMemo(prefersReducedMotion, []);
  const accuracy =
    answered.total > 0 ? Math.round((answered.correct / answered.total) * 100) : 0;
  // Read back after the session so the streak reflects the reviews just done.
  const [streak, setStreak] = useState<number | null>(null);
  const progress = useMemo(
    () => sessionLevelProgress(endXp, sessionXp),
    [endXp, sessionXp],
  );

  useEffect(() => {
    void api
      .stats()
      .then((s) => setStreak(s.streakDays))
      .catch(() => setStreak(null));
  }, []);

  // Play the completion phrase once, never again when this view re-renders.
  const played = useRef(false);
  useEffect(() => {
    if (!phone || reducedMotion || played.current) return;
    played.current = true;
    const leveledUp = progress?.crossed ?? false;
    sound.complete(leveledUp);
    if (leveledUp) {
      haptic('jackpot');
    } else {
      haptic('correct', undefined, {
        combo: Math.max(1, bestCombo),
        milestone: false,
      });
    }
  }, [phone, reducedMotion, progress, bestCombo]);

  const actions = endActions({
    hasSong: !!songId,
    canOpenSong: !!onOpenSong,
    accuracy,
  });

  const summary = (
    <p>
      {answered.total} card{answered.total === 1 ? '' : 's'}, {accuracy}% right
      {learned > 0 ? `, and ${learned} you had never answered before finally landed.` : '.'}
    </p>
  );

  const unlocked =
    songId && accuracy >= 70 ? (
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
    ) : null;

  const renderAction = (id: EndActionId) => {
    if (id === 'stage') {
      return (
        <button
          key={id}
          className="take"
          onClick={() => {
            if (songId && onOpenSong) onOpenSong(songId);
          }}
        >
          Take the stage ▸
        </button>
      );
    }
    if (id === 'again') {
      return (
        <button key={id} className="take" onClick={onAgain}>
          Another round ▸
        </button>
      );
    }
    return null;
  };

  const actionButtons = (
    <div className="actions">
      {renderAction(actions.primary)}
      <div className="row" style={{ gap: 9 }}>
        {actions.secondary.includes('again') && (
          <button className="forest" style={{ flex: 1 }} onClick={onAgain}>
            Another round
          </button>
        )}
        <button className="forest quiet" style={{ flex: 1 }} onClick={onDone}>
          That’s enough
        </button>
      </div>
    </div>
  );

  const bestStage = stageFor(bestCombo);
  const bestInfo = STAGE_INFO[bestStage];

  const phoneTiles = (
    <div className="tiles">
      <div>
        <div className={`value${streak === null || streak === 0 ? ' is-zero' : ''}`}>
          {streak ?? '—'}
        </div>
        <div className="label">DAY STREAK</div>
      </div>
      <div>
        <div className={`value plain${learned === 0 ? ' is-zero' : ''}`}>
          +{learned}
        </div>
        <div className="label">NEWLY MEMORISED</div>
      </div>
      <div className="ph-done-best">
        <div className={`value${bestCombo === 0 ? ' is-zero' : ''}`}>
          ×{bestCombo}
        </div>
        <div className="label">BEST STREAK</div>
        {bestStage > 0 && (
          <div className="ph-done-best-stage">
            <span className="ph-done-stage-jp">
              <ruby>
                {bestInfo.segments.map((segment, index) => (
                  <Fragment key={index}>
                    {segment.text}
                    <rt>{segment.rt}</rt>
                  </Fragment>
                ))}
              </ruby>
            </span>
            <span className="ph-done-stage-en">{bestInfo.en}</span>
          </div>
        )}
      </div>
      {jackpots > 0 && (
        <div className="ph-done-jackpots">
          <div className="value">{jackpots}</div>
          <div className="label">JACKPOTS</div>
        </div>
      )}
    </div>
  );

  if (phone) {
    return (
      <div
        className={`done-card ph-done-card${progress?.crossed ? ' ph-done-leveled' : ''}`}
        data-levelup={progress?.crossed ? 'true' : undefined}
      >
        <div className="glow" />
        <div className="ph-done-main">
          <div className="leaf">🌿</div>
          <h2>Set finished.</h2>
          {summary}
          <SessionXpCount total={sessionXp} reducedMotion={reducedMotion} />
          {progress && (
            <PhoneLevelBar progress={progress} reducedMotion={reducedMotion} />
          )}
          {phoneTiles}
          {unlocked}
        </div>
        {actionButtons}
      </div>
    );
  }

  return (
    <div className="done-card">
      <div className="glow" />
      <div className="leaf">🌿</div>
      <h2>Set finished.</h2>
      {summary}
      <div className="ph-done-xp-plain">+{formatXp(sessionXp)} XP</div>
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
      {unlocked}
      {actionButtons}
    </div>
  );
}
