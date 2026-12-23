import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { XpGradeResult } from '../../../../shared/xp';
import { api } from '../../lib/api';
import { usePhone } from '../../lib/usePhone';
import {
  dareFor,
  endStageFor,
  feverShare,
  haptic,
  recordFor,
  sound,
  sessionLevelProgress,
  type SessionLevelProgress,
} from '../../lib/juice';
import { endActions, type EndActionId } from './endActions';

type BurstStyle = CSSProperties & {
  '--ph-px': string;
  '--ph-py': string;
  '--ph-pr': string;
  '--ph-pd': string;
  '--ph-ps': string;
  '--ph-pdur': string;
};

const MIN_NEXT_FILL = 0.08;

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

    const nextFill = progress.crossed
      ? Math.max(progress.endFraction, MIN_NEXT_FILL)
      : progress.endFraction;

    if (reducedMotion) {
      setShownLevel(progress.endLevel);
      setBeat(false);
      apply(nextFill);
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
            animate(0, nextFill, 650, () => {});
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
    reducedMotion || !progress.crossed
      ? progress.crossed
        ? Math.max(progress.endFraction, MIN_NEXT_FILL)
        : progress.endFraction
      : progress.startFraction;
  const showingStart = progress.crossed && shownLevel === progress.startLevel;
  const toNext = showingStart ? progress.startToNext : progress.toNext;
  const nextLevel = showingStart ? progress.startLevel + 1 : progress.endLevel + 1;
  const settledLevelUp =
    progress.crossed && !beat && shownLevel === progress.endLevel;

  return (
    <div
      className="ph-done-level"
      data-beat={beat ? 'true' : undefined}
      data-settled-levelup={settledLevelUp ? 'true' : undefined}
    >
      <div className="ph-done-level-head">
        {settledLevelUp ? (
          <>
            <div className="ph-done-level-title">
              <span className="ph-done-level-reached">
                LEVEL {progress.endLevel} REACHED
              </span>
            </div>
            <span className="ph-done-level-next">
              Next: {formatXp(progress.toNext)} XP to Lv.{progress.endLevel + 1}
            </span>
          </>
        ) : (
          <>
            <div className="ph-done-level-title">
              <span className="ph-done-level-num">Level {shownLevel}</span>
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
          </>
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
  feverXp = 0,
  jackpotXp = 0,
  recordBefore,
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
  feverXp?: number;
  jackpotXp?: number;
  /** All-time best combo before this session started (from /stats). */
  recordBefore?: number | null;
  onAgain: () => void;
  onDone: () => void;
  onOpenSong?: (songId: number) => void;
}) {
  const phone = usePhone();
  const reducedMotion = useMemo(prefersReducedMotion, []);
  const accuracy =
    answered.total > 0 ? Math.round((answered.correct / answered.total) * 100) : 0;
  const [streak, setStreak] = useState<number | null>(null);
  const [serverRecord, setServerRecord] = useState<number | null>(null);
  const progress = useMemo(
    () => sessionLevelProgress(endXp, sessionXp),
    [endXp, sessionXp],
  );
  const endStage = useMemo(() => endStageFor(bestCombo), [bestCombo]);
  const bestStage = endStage.stage;
  const bestInfo = endStage.info;
  const previousRecord = recordBefore ?? serverRecord;
  const record = useMemo(
    () =>
      previousRecord === null || previousRecord === undefined
        ? null
        : recordFor(bestCombo, previousRecord),
    [bestCombo, previousRecord],
  );
  const share = useMemo(
    () => feverShare(sessionXp, feverXp, jackpotXp),
    [sessionXp, feverXp, jackpotXp],
  );
  const dare = useMemo(
    () => dareFor({ bestCombo, record: previousRecord ?? 0 }),
    [bestCombo, previousRecord],
  );
  const [burst, setBurst] = useState(!reducedMotion);
  const [shaking, setShaking] = useState(endStage.shake && !reducedMotion);
  const [flashing, setFlashing] = useState(endStage.flash && !reducedMotion);

  useEffect(() => {
    void api
      .stats()
      .then((s) => {
        setStreak(s.streakDays);
        setServerRecord(s.bestCombo ?? 0);
      })
      .catch(() => setStreak(null));
  }, []);

  useEffect(() => {
    if (!phone || reducedMotion || endStage.particleCount === 0) return;
    setBurst(true);
    const timer = setTimeout(() => setBurst(false), 1500);
    return () => clearTimeout(timer);
  }, [phone, reducedMotion, endStage.particleCount]);

  useEffect(() => {
    if (!phone || reducedMotion || (!endStage.shake && !endStage.flash)) return;
    setShaking(endStage.shake);
    setFlashing(endStage.flash);
    const timer = setTimeout(() => {
      setShaking(false);
      setFlashing(false);
    }, 650);
    return () => clearTimeout(timer);
  }, [phone, reducedMotion, endStage.shake, endStage.flash]);

  // Play the stage fanfare once on entry; a new record gets an extra flourish.
  const played = useRef(false);
  useEffect(() => {
    if (!phone || played.current) return;
    played.current = true;
    const leveledUp = progress?.crossed ?? false;
    if (bestStage >= 1) {
      sound.stageFanfare(bestStage, bestCombo);
    } else {
      sound.complete(leveledUp);
    }
    if (reducedMotion) return;
    if (leveledUp || record?.kind === 'new') {
      haptic('jackpot');
    } else {
      haptic('correct', undefined, {
        combo: Math.max(1, bestCombo),
        milestone: bestStage >= 1,
      });
    }
  }, [phone, reducedMotion, progress, bestCombo, bestStage, record?.kind]);

  const recordPlayed = useRef(false);
  useEffect(() => {
    if (!phone || record?.kind !== 'new' || recordPlayed.current) return;
    recordPlayed.current = true;
    const timer = setTimeout(() => sound.record(), bestStage >= 1 ? 950 : 520);
    return () => clearTimeout(timer);
  }, [phone, record?.kind, bestStage]);

  const burstSpans = useMemo(() => {
    const count = endStage.particleCount;
    return Array.from({ length: count }, (_, i): BurstStyle => {
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + (i % 3) * 0.35;
      const radius = 18 + (i % 5) * 8;
      return {
        '--ph-px': `${Math.cos(angle) * radius}vmin`,
        '--ph-py': `${Math.sin(angle) * radius * 0.9}vmin`,
        '--ph-pr': `${(i % 2 === 0 ? 1 : -1) * (180 + (i % 7) * 40)}deg`,
        '--ph-pd': `${(i % 5) * 18}ms`,
        '--ph-ps': `${8 + (i % 4) * 3}px`,
        '--ph-pdur': `${900 + (i % 3) * 130}ms`,
      };
    });
  }, [endStage.particleCount]);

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

  const phoneSummary = (
    <p>
      {answered.total} card{answered.total === 1 ? '' : 's'} · {accuracy}% right
      {learned > 0 ? ` · +${learned} newly landed` : ''}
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

  const againLabel = phone ? dare.label : 'Another round';
  const againAria = phone
    ? `Another round: ${dare.label.replace(/ ▸$/, '')}`
    : 'Another round';
  const renderAction = (id: EndActionId) => {
    if (id === 'stage') {
      return (
        <button
          key={id}
          className="take"
          data-end-action="stage"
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
        <button
          key={id}
          className="take"
          data-end-action="again"
          aria-label={phone ? againAria : undefined}
          onClick={onAgain}
        >
          {phone ? againLabel : 'Another round ▸'}
        </button>
      );
    }
    return null;
  };

  const dareLine = phone ? (
    <div className="ph-done-dare" data-kind={dare.kind}>
      <span className="ph-done-dare-cap">NEXT ROUND</span>
      <span className="ph-done-dare-text">{dare.text}</span>
    </div>
  ) : null;
  const againButton = actions.secondary.includes('again') ? (
    <button
      className={`forest${phone ? ' ph-done-again' : ''}`}
      style={phone ? undefined : { flex: 1 }}
      data-end-action="again"
      aria-label={phone ? againAria : undefined}
      onClick={onAgain}
    >
      {againLabel}
    </button>
  ) : null;
  const doneButton = (
    <button className="forest quiet" style={{ flex: 1 }} onClick={onDone}>
      That’s enough
    </button>
  );
  const actionButtons = (
    <div className="actions">
      {phone && actions.primary === 'stage' ? (
        <>
          {renderAction(actions.primary)}
          <div className="ph-done-secondary-row">
            <div className="ph-done-secondary-again">
              {dareLine}
              {againButton}
            </div>
            {doneButton}
          </div>
        </>
      ) : (
        <>
          {dareLine}
          {renderAction(actions.primary)}
          <div className="row" style={{ gap: 9 }}>
            {againButton}
            {doneButton}
          </div>
        </>
      )}
    </div>
  );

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
        {record?.kind === 'existing' && (
          <div className="ph-done-best-record">
            Your record ×{record.record}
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
    const shake = shaking && !reducedMotion;
    return (
      <div
        className={`done-card ph-done-card${progress?.crossed ? ' ph-done-leveled' : ''}${bestStage >= 1 ? ` ph-done-stage${bestStage}` : ''}${shake ? ' ph-done-shake' : ''}`}
        data-stage={bestStage}
        data-record={record?.kind ?? 'none'}
        data-levelup={progress?.crossed ? 'true' : undefined}
      >
        <div className="glow" />
        {flashing && !reducedMotion && (
          <div className="ph-done-flash" aria-hidden="true" />
        )}
        {burst && !reducedMotion && endStage.particleCount > 0 && (
          <div className="ph-done-burst" aria-hidden="true">
            {burstSpans.map((style, index) => (
              <span key={index} style={style} />
            ))}
          </div>
        )}
        <div className="ph-done-main">
          {bestStage === 0 ? (
            <div className="leaf">🌿</div>
          ) : (
            <div className="ph-done-hero">
              <span className="ph-done-hero-badge">
                <span className="ph-done-hero-jp">
                  <ruby>
                    {bestInfo.segments.map((segment, index) => (
                      <Fragment key={index}>
                        {segment.text}
                        <rt>{segment.rt}</rt>
                      </Fragment>
                    ))}
                  </ruby>
                </span>
                <span className="ph-done-hero-en">{bestInfo.en}</span>
              </span>
            </div>
          )}
          <h2>{endStage.headline}</h2>
          {record?.kind === 'new' && (
            <div className="ph-done-record ph-done-record-new" role="status">
              NEW RECORD ×{record.record}
            </div>
          )}
          {phoneSummary}
          <SessionXpCount total={sessionXp} reducedMotion={reducedMotion} />
          {(share.feverXp > 0 || share.jackpotXp > 0) && (
            <div className="ph-done-fever-share">
              {share.feverXp > 0 && (
                <div className="ph-done-fever-line">
                  <span className="ph-done-fever-amt">
                    ⚡ +{formatXp(share.feverXp)} of {formatXp(share.totalXp)} XP
                  </span>{' '}
                  from fever ×2
                </div>
              )}
              {share.jackpotXp > 0 && (
                <div className="ph-done-fever-line ph-done-jackpot-line">
                  <span className="ph-done-fever-amt">
                    +{formatXp(share.jackpotXp)} XP
                  </span>{' '}
                  from jackpots
                </div>
              )}
            </div>
          )}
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
