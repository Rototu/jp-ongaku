import type { ReactNode } from "react";
import type { Card, CardKind, JackpotLine } from "../../../../shared/types";
import { Furigana } from "../../components/Furigana";
import { RubyText } from "../../components/RubyText";
import { YouTubePlayer, type PlayerHandle } from "../../components/YouTubePlayer";
import { GroovesIcon, PlayIcon } from "./icons";
import { shortMeaning } from "./meaning";

/** Shorter ways to ask what the stored prompts ask, so the question fits on one line. */
const ASKS: Partial<Record<CardKind, string>> = {
  vocab: "What does it mean?",
  recall: "How do you say it?",
  cloze: "Which word is missing?",
  listening: "What does it say?",
};

/** Text sizes for the big word: one or two characters fill the card, a whole lyric has to fit. */
function sizeOf(text: string): "xl" | "l" | "m" | "s" | "xs" {
  const length = Array.from(text).length;
  if (length <= 2) return "xl";
  if (length <= 4) return "l";
  if (length <= 6) return "m";
  if (length <= 11) return "s";
  return "xs";
}

/** The lyric the word was heard in, with the word marked. */
function Lyric({ line, translated, peek }: { line: JackpotLine; translated: boolean; peek: boolean }) {
  return (
    <div className="ph-lyric">
      <div lang="ja">
        {line.parts.map((part, i) =>
          part.highlight ? (
            <mark key={i}>
              <Furigana segments={part.furigana} />
            </mark>
          ) : (
            <Furigana key={i} segments={part.furigana} />
          ),
        )}
      </div>
      {peek && <p className="ph-romaji">{line.romaji}</p>}
      {translated && line.translation && <p>{line.translation}</p>}
    </div>
  );
}

interface PhoneCardProps {
  card: Card;
  prompt: string;
  line: JackpotLine | null;
  revealed: boolean;
  /** Nothing was picked or typed, so the dock has no answer to show. */
  selfGraded: boolean;
  /** Romaji under the Japanese. Null hides the switch, on cards that have none. */
  peek: boolean | null;
  onPeek: () => void;
  onPlayer: (player: PlayerHandle) => void;
  playClip: () => void;
  mnemonic: string | null;
  glosses: string[];
  /** What to offer under the answer: why it keeps failing, a memory hook, retiring it. */
  children: ReactNode;
}

/** The question on paper. The top half never moves; the answer fills the space below it. */
export function PhoneCard({
  card,
  prompt,
  line,
  revealed,
  selfGraded,
  peek,
  onPeek,
  onPlayer,
  playClip,
  mnemonic,
  glosses,
  children,
}: PhoneCardProps) {
  const { front, back } = card;
  const word = front.meaning ? shortMeaning(front.meaning) : (front.jp ?? "");
  // On these two the lyric gives the answer away.
  const lineIsAnswer = card.kind === "recall" || card.kind === "cloze";
  const showLine = line !== null && (revealed || !lineIsAnswer);
  // The lyric already shows how the song uses the word.
  const note = card.kind === "vocab" && line ? null : back.note;

  return (
    <section className="ph-card">
      <div className="ph-ask">
        <GroovesIcon />
        <span>{ASKS[card.kind] ?? <RubyText text={prompt} />}</span>
        {card.srs.leech ? (
          <em className="ph-tricky">Tricky</em>
        ) : (
          card.srs.reps === 0 && card.srs.lapses === 0 && <em>New</em>
        )}
        {peek !== null && (
          <button type="button" className="ph-peek" aria-pressed={peek} aria-label="Show romaji" onClick={onPeek}>
            Aa
          </button>
        )}
      </div>

      {front.audio && card.kind === "listening" ? (
        <div className="ph-target ph-clip">
          <YouTubePlayer videoId={front.audio.youtubeId} onReady={onPlayer} scrub={false} />
          <button type="button" className="ph-round ph-replay" onClick={playClip} aria-label="Replay clip">
            <PlayIcon />
          </button>
        </div>
      ) : (
        <div className={front.meaning ? "ph-target ph-target-en" : "ph-target"} data-size={sizeOf(word)}>
          <div lang={front.meaning ? undefined : "ja"}>
            {!front.meaning && front.furigana?.length ? <Furigana segments={front.furigana} /> : word}
          </div>
          {peek && front.romaji && card.kind !== "kana" && <span className="ph-romaji">{front.romaji}</span>}
        </div>
      )}

      <div className="ph-answer" key={card.id}>
        {showLine && <Lyric line={line} translated={revealed} peek={!!peek && revealed} />}
        {revealed && (
          <>
            {!line && back.furigana && (
              <div className="ph-lyric">
                <div lang="ja">
                  <Furigana segments={back.furigana} />
                </div>
                {peek && back.romaji && <p className="ph-romaji">{back.romaji}</p>}
                {back.lineTranslation && <p>{back.lineTranslation}</p>}
              </div>
            )}
            {selfGraded && (card.kind === "vocab" || card.kind === "kana") && <p className="ph-gloss">{back.answer}</p>}
            {card.kind !== "vocab" && glosses.length > 0 && <p className="ph-gloss">{glosses.slice(0, 3).join(" · ")}</p>}
            {note && (
              <p className="ph-note">
                <RubyText text={note} />
              </p>
            )}
            {mnemonic && (
              <p className="ph-note">
                💡 <RubyText text={mnemonic} />
              </p>
            )}
            {children}
          </>
        )}
      </div>
    </section>
  );
}
