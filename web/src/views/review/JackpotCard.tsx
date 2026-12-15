import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import type {
  FuriganaSegment,
  JackpotLine,
  JackpotWord,
} from "../../../../shared/types";
import { JACKPOT_BONUS_XP } from "../../../../shared/xp";
import { Furigana } from "../../components/Furigana";
import { RubyText } from "../../components/RubyText";
import { haptic, sound } from "../../lib/juice";
import { useBackToClose } from "../../lib/useBackToClose";
import "./phone-jackpot.css";

const TITLE_SEGMENTS: FuriganaSegment[] = [
  { text: "大当", ruby: "おおあ" },
  { text: "たり", ruby: "" },
];

const BALLS = [
  { left: 6, duration: 1050, delay: 0 },
  { left: 14, duration: 1200, delay: 120 },
  { left: 23, duration: 1100, delay: 40 },
  { left: 31, duration: 1250, delay: 180 },
  { left: 40, duration: 1000, delay: 0 },
  { left: 49, duration: 1150, delay: 150 },
  { left: 58, duration: 1050, delay: 60 },
  { left: 67, duration: 1300, delay: 220 },
  { left: 76, duration: 1080, delay: 20 },
  { left: 84, duration: 1220, delay: 140 },
  { left: 91, duration: 1120, delay: 80 },
  { left: 96, duration: 1350, delay: 200 },
];

const SPARKS = [
  { left: 4, top: 4, kind: "gold", duration: 1000, delay: 0 },
  { left: 18, top: 6, kind: "lime", duration: 1200, delay: 80 },
  { left: 34, top: 3, kind: "gold", duration: 1100, delay: 30 },
  { left: 52, top: 7, kind: "lime", duration: 1300, delay: 110 },
  { left: 69, top: 3, kind: "gold", duration: 1050, delay: 50 },
  { left: 84, top: 8, kind: "lime", duration: 1150, delay: 90 },
  { left: 94, top: 5, kind: "gold", duration: 1250, delay: 20 },
  { left: 3, top: 42, kind: "lime", duration: 1150, delay: 120 },
  { left: 95, top: 38, kind: "gold", duration: 1200, delay: 70 },
];

export interface JackpotCardProps {
  data: JackpotWord;
  onDismiss: () => void;
}

function linePartsOf(line: JackpotLine) {
  return line.parts?.length
    ? line.parts
    : [{ furigana: line.furigana, highlight: false }];
}

/**
 * The phone 大当たり reward card: the word the answer earned, with furigana
 * and its lyric line, over a blurred/dimmed review page. Mounted after the
 * grade saves; dismissing advances to the next card.
 */
export function JackpotCard({ data, onDismiss }: JackpotCardProps) {
  const titleId = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  const openedAt = useRef(Date.now());
  const [showRomaji, setShowRomaji] = useState(false);
  const reducedMotion = useMemo(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );
  const [showFx, setShowFx] = useState(!reducedMotion);

  const { close } = useBackToClose(true, onDismiss);

  const wordSegments = data.furigana?.length
    ? data.furigana
    : [
        {
          text: data.lemma,
          ruby:
            data.reading && data.reading !== data.lemma ? data.reading : "",
        },
      ];
  const primaryGloss = data.glosses[0] ?? "";
  const restGlosses = data.glosses.slice(1, 3).join(" · ");
  const line = data.line;
  const wordLength = Array.from(
    wordSegments.map((segment) => segment.text).join(""),
  ).length;
  const wordLengthTier =
    wordLength >= 8 ? "long" : wordLength >= 5 ? "med" : "short";
  const wordHasRuby = wordSegments.some((segment) => !!segment.ruby);

  useEffect(() => {
    sound.jackpot();
    haptic("jackpot");
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const timer = setTimeout(() => setShowFx(false), 2000);
    return () => clearTimeout(timer);
  }, [reducedMotion]);

  // Focus starts on "Keep it" and returns to whatever opened the overlay.
  useEffect(() => {
    const opener =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
    keepRef.current?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (
          opener &&
          opener.isConnected &&
          !(opener instanceof HTMLButtonElement && opener.disabled)
        ) {
          opener.focus();
          return;
        }
        const fallback =
          document.querySelector<HTMLElement>(".review-page") ??
          document.querySelector<HTMLElement>(".done-card button") ??
          document.body;
        fallback.focus();
      });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  const dismissOnTap = () => {
    if (Date.now() - openedAt.current < 500) return;
    close();
  };

  const trapTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const focusables = e.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div className="ph-jackpot-root">
      <div
        className="ph-jackpot-scrim"
        onClick={dismissOnTap}
        aria-hidden="true"
      />
      {showFx && (
        <div className="ph-jackpot-fx" aria-hidden="true">
          <div className="ph-jackpot-flash" />
          {BALLS.map((ball, index) => (
            <span
              key={`b-${index}`}
              className="ph-jackpot-ball"
              style={{
                left: `${ball.left}%`,
                animationDuration: `${ball.duration}ms`,
                animationDelay: `${ball.delay}ms`,
              }}
            />
          ))}
          {SPARKS.map((spark, index) => (
            <span
              key={`s-${index}`}
              className={`ph-jackpot-spark ph-jackpot-spark-${spark.kind}`}
              style={{
                left: `${spark.left}%`,
                top: `${spark.top}%`,
                animationDuration: `${spark.duration}ms`,
                animationDelay: `${spark.delay}ms`,
              }}
            />
          ))}
        </div>
      )}

      <div className="ph-jackpot-wrap">
        <div
          className="ph-jackpot-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={trapTab}
        >
          <div className="ph-jackpot-head">
            <div className="ph-jackpot-title-wrap">
              <span className="ph-jackpot-jp" id={titleId}>
                <Furigana segments={TITLE_SEGMENTS} />
              </span>
              <span className="ph-jackpot-sub">· JACKPOT</span>
            </div>
            <div className="ph-jackpot-head-actions">
              <span className="ph-jackpot-xp">+{JACKPOT_BONUS_XP} XP</span>
              <button
                type="button"
                className="ph-jackpot-peek"
                aria-pressed={showRomaji}
                aria-label={showRomaji ? "Hide romaji" : "Show romaji"}
                onClick={() => {
                  const next = !showRomaji;
                  setShowRomaji(next);
                  sound.peek(next);
                }}
              >
                Aa
              </button>
            </div>
          </div>

          <div className="ph-jackpot-body">
            <div className="ph-jackpot-hero">
              <div
                className="ph-jackpot-word"
                data-len={wordLengthTier}
                data-ruby={wordHasRuby ? "true" : undefined}
                lang="ja"
              >
                <Furigana segments={wordSegments} />
              </div>
              {data.romaji && (
                <div className="ph-jackpot-word-romaji">{data.romaji}</div>
              )}
              {primaryGloss && (
                <div className="ph-jackpot-gloss-primary">{primaryGloss}</div>
              )}
              {restGlosses && (
                <div className="ph-jackpot-gloss-rest">{restGlosses}</div>
              )}
            </div>

            {line && (
              <div className="ph-jackpot-lyric">
                <div className="ph-jackpot-lyric-head">
                  <span className="ph-jackpot-eyebrow">FROM</span>
                  <span className="ph-jackpot-song">
                    {line.songTitleFurigana?.length ? (
                      <Furigana segments={line.songTitleFurigana} />
                    ) : (
                      <RubyText text={line.songTitle} />
                    )}
                  </span>
                </div>
                <p className="ph-jackpot-line" lang="ja">
                  {linePartsOf(line).map((part, index) => {
                    const content = <Furigana segments={part.furigana} />;
                    return part.highlight ? (
                      <mark className="ph-jackpot-hit" key={index}>
                        {content}
                      </mark>
                    ) : (
                      <Fragment key={index}>{content}</Fragment>
                    );
                  })}
                </p>
                {showRomaji && line.romaji && (
                  <p className="ph-jackpot-line-romaji">{line.romaji}</p>
                )}
                {line.translation && (
                  <p className="ph-jackpot-translation">
                    <RubyText text={line.translation} />
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="ph-jackpot-foot">
            <button
              type="button"
              ref={keepRef}
              className="ph-jackpot-keep"
              onClick={dismissOnTap}
            >
              Keep it
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
