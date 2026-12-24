import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { JackpotLine, JackpotWord } from "../../../../shared/types";
import { JACKPOT_BONUS_XP } from "../../../../shared/xp";
import { Furigana } from "../../components/Furigana";
import { RubyText } from "../../components/RubyText";
import { FoilArt } from "../../components/stage";
import { haptic, sound, type JuiceStage } from "../../lib/juice";
import { useBackToClose } from "../../lib/useBackToClose";
import { ArrowIcon } from "../../components/icons";
import { shortMeaning } from "./meaning";
import "./phone-jackpot.css";

/** The lights go out, then the print drops. Taps before it lands were meant for the grades. */
const LANDED_MS = 900;

/** Text sizes that keep the word on one line and the lyric on three. */
const wordSize = (length: number) => (length <= 3 ? 58 : length <= 5 ? 46 : length <= 8 ? 34 : 26);
const lineSize = (length: number) => (length <= 24 ? 25 : length <= 40 ? 21 : 18);
const px = (size: number): CSSProperties => ({ fontSize: size });

export interface JackpotCardProps {
  data: JackpotWord;
  /** The combo stage it was won at, which sets the sloth's outfit. */
  stage: JuiceStage;
  onDismiss: () => void;
}

/** The rare prize for a clean answer: a foil print of the word and the lyric it came from. */
export function JackpotCard({ data, stage, onDismiss }: JackpotCardProps) {
  const titleId = useId();
  const keep = useRef<HTMLButtonElement>(null);
  const openedAt = useRef(Date.now());
  const [romaji, setRomaji] = useState(false);
  const { close } = useBackToClose(true, onDismiss);
  const { line } = data;

  useEffect(() => {
    sound.jackpot();
    haptic("jackpot");
  }, []);

  useEffect(() => {
    keep.current?.focus();
    return () => {
      // The review behind stops being inert in the same commit, so wait for it.
      requestAnimationFrame(() => document.querySelector<HTMLElement>(".ph-review")?.focus());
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

  const dismiss = () => {
    if (Date.now() - openedAt.current >= LANDED_MS) close();
  };

  const trapTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const buttons = e.currentTarget.querySelectorAll("button");
    const edge = e.shiftKey ? buttons[0] : buttons[buttons.length - 1];
    if (document.activeElement !== edge) return;
    e.preventDefault();
    buttons[e.shiftKey ? buttons.length - 1 : 0].focus();
  };

  return (
    <div
      className="ph-review ph-prize"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={trapTab}
    >
      <div className="ph-prize-dim" onClick={dismiss}>
        <div className="ph-print" onClick={(e) => e.stopPropagation()}>
          <div className="ph-print-inner">
            <div className="ph-print-art">
              <FoilArt stage={stage} />
              <strong className="ph-slab" id={titleId}>
                B-side!
              </strong>
              {line && <SongStrip line={line} />}
            </div>
            <div className="ph-print-text">
              <div className="ph-print-word">
                <span lang="ja" style={px(wordSize(Array.from(data.lemma).length))}>
                  <Furigana segments={wordSegments(data)} />
                </span>
                {data.glosses[0] && <b>{shortMeaning(data.glosses[0])}</b>}
              </div>
              {line && (
                <p className="ph-print-line" lang="ja" style={px(lineSize(Array.from(line.text).length))}>
                  <Furigana segments={line.furigana} />
                </p>
              )}
              {/* Both share one spot, so switching moves nothing. */}
              <div className="ph-print-help">
                <p aria-hidden={romaji}>{line?.translation && <RubyText text={line.translation} />}</p>
                <p aria-hidden={!romaji} className="ph-romaji">
                  {line?.romaji || data.romaji}
                </p>
              </div>
              <button
                type="button"
                className="ph-print-peek"
                aria-pressed={romaji}
                onClick={() => {
                  setRomaji(!romaji);
                  sound.peek(!romaji);
                }}
              >
                {romaji ? "Hide romaji" : "Show romaji"}
              </button>
            </div>
          </div>
        </div>
        <Glint />
        <Glint />
      </div>

      <div className="ph-dock">
        <p className="ph-prize-worth">
          <strong>+{JACKPOT_BONUS_XP} XP</strong>
          <span>You pulled a rare one.</span>
        </p>
        <button type="button" ref={keep} className="ph-lime ph-keep" onClick={dismiss}>
          Keep it <ArrowIcon />
        </button>
      </div>
      <div className="ph-prize-dark" aria-hidden="true" />
    </div>
  );
}

function wordSegments({ furigana, lemma, reading }: JackpotWord) {
  return furigana.length ? furigana : [{ text: lemma, ruby: reading === lemma ? "" : reading }];
}

function SongStrip({ line }: { line: JackpotLine }) {
  return (
    <div className="ph-print-song">
      {line.songTitleFurigana?.length ? (
        <Furigana segments={line.songTitleFurigana} />
      ) : (
        <RubyText text={line.songTitle} />
      )}
    </div>
  );
}

function Glint() {
  return (
    <svg className="ph-glint" viewBox="-10 -14 20 28" aria-hidden="true">
      <path fill="currentColor" d="M0-13Q1-2 9 0 1 2 0 13-1 2-9 0-1-2 0-13Z" />
    </svg>
  );
}
