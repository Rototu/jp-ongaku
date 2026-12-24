import type { ReactNode } from "react";
import type { AiChunk, Card, CardKind, JackpotLine, JackpotLinePart, ReviewLine } from "../../../../shared/types";
import { Furigana } from "../../components/Furigana";
import { RubyText } from "../../components/RubyText";
import { YouTubePlayer, type PlayerHandle } from "../../components/YouTubePlayer";
import { GroovesIcon, PlayIcon } from "../../components/icons";
import { LineNotes, WordLine, lineRomaji } from "./LineBreakdown";
import { shortMeaning } from "./meaning";

/** Shorter ways to ask what the stored prompts ask, so the question fits on one line. */
const ASKS: Partial<Record<CardKind, string>> = {
  vocab: "What does it mean?",
  recall: "How do you say it?",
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
function Lyric({ children, romaji, translation }: { children: ReactNode; romaji?: string | null; translation?: string | null }) {
  return (
    <div className="ph-lyric">
      {children && <div lang="ja">{children}</div>}
      {romaji && <p className="ph-romaji">{romaji}</p>}
      {translation && <p>{translation}</p>}
    </div>
  );
}

function MarkedLine({ parts }: { parts: JackpotLinePart[] }) {
  return parts.map((part, i) =>
    part.highlight ? (
      <mark key={i}>
        <Furigana segments={part.furigana} />
      </mark>
    ) : (
      <Furigana key={i} segments={part.furigana} />
    ),
  );
}

interface ReviewCardProps {
  card: Card;
  /** Which question of the session this is. A missed card comes back under the same id. */
  turn: number;
  prompt: string;
  line: JackpotLine | null;
  /** The same lyric word by word. Null until the model has read it. */
  breakdown: ReviewLine | null;
  onWord: (chunk: AiChunk) => void;
  revealed: boolean;
  /** A listening card's lyric, asked for before answering. Costs nothing: the clip can be mistimed or too quiet. */
  lyricShown: boolean;
  onShowLyric: () => void;
  /** Nothing was picked or typed, so the dock has no answer to show. */
  selfGraded: boolean;
  /** Romaji under the Japanese. Null hides the switch, on cards that have none. */
  peek: boolean | null;
  onPeek: () => void;
  onPlayer: (player: PlayerHandle) => void;
  playClip: () => void;
  mnemonic: string | null;
  glosses: string[];
  /** What matters for the grade: another right answer, or why it keeps failing. */
  grading: ReactNode;
  /** What to offer last: a memory hook, retiring the card. */
  children: ReactNode;
}

/** The question on paper. The top half never moves; the answer fills the space below it. */
export function ReviewCard({
  card,
  turn,
  prompt,
  line,
  breakdown,
  onWord,
  revealed,
  lyricShown,
  onShowLyric,
  selfGraded,
  peek,
  onPeek,
  onPlayer,
  playClip,
  mnemonic,
  glosses,
  grading,
  children,
}: ReviewCardProps) {
  const { front, back } = card;
  const word = front.meaning ? shortMeaning(front.meaning) : (front.jp ?? "");
  // On a recall card the lyric gives the answer away.
  const showLine = line !== null && (revealed || card.kind !== "recall");
  const words = breakdown && (
    <WordLine line={breakdown} highlight={line?.highlight} onWord={revealed ? onWord : null} />
  );
  // A grammar card asks about the lyric itself, so its words are already on top.
  const lineOnTop = card.kind === "grammar" && breakdown !== null;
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
          <YouTubePlayer
            videoId={front.audio.youtubeId}
            onReady={onPlayer}
            scrub={false}
            cover={revealed ? null : playClip}
          />
          <button type="button" className="ph-round ph-replay" onClick={playClip} aria-label="Replay clip">
            <PlayIcon />
          </button>
        </div>
      ) : (
        <div className={front.meaning ? "ph-target ph-target-en" : "ph-target"} data-size={sizeOf(word)}>
          <div lang={front.meaning ? undefined : "ja"}>
            {lineOnTop ? words : !front.meaning && front.furigana?.length ? <Furigana segments={front.furigana} /> : word}
          </div>
          {peek && front.romaji && card.kind !== "kana" && <span className="ph-romaji">{front.romaji}</span>}
        </div>
      )}

      <div className="ph-answer" key={turn}>
        {card.kind === "listening" &&
          !revealed &&
          (lyricShown ? (
            <Lyric>{words ?? <Furigana segments={back.furigana ?? [{ text: back.answer, ruby: "" }]} />}</Lyric>
          ) : (
            <div className="ph-ghosts">
              <button type="button" className="ghost small" onClick={onShowLyric}>
                Show the Japanese
              </button>
            </div>
          ))}
        {showLine && (
          <Lyric
            romaji={peek && revealed ? (breakdown ? lineRomaji(breakdown) : line.romaji) : null}
            translation={revealed ? line.translation : null}
          >
            {words ?? <MarkedLine parts={line.parts} />}
          </Lyric>
        )}
        {revealed && (
          <>
            {!line && (breakdown || back.furigana) && (
              <Lyric
                romaji={peek && !lineOnTop ? (breakdown ? lineRomaji(breakdown) : back.romaji) : null}
                translation={breakdown?.analysis.translation ?? back.lineTranslation}
              >
                {lineOnTop ? null : (words ?? <Furigana segments={back.furigana!} />)}
              </Lyric>
            )}
            {selfGraded && (card.kind === "vocab" || card.kind === "kana") && <p className="ph-gloss">{back.answer}</p>}
            {card.kind !== "vocab" && glosses.length > 0 && <p className="ph-gloss">{glosses.slice(0, 3).join(" · ")}</p>}
            {grading}
            {note && (
              <p className="ph-note">
                <RubyText text={note} />
              </p>
            )}
            {breakdown && <LineNotes line={breakdown} />}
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
