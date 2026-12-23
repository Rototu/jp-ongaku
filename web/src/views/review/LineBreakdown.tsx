import { useState, type ReactNode } from "react";
import type { AiChunk, LineAnalysis, ReviewLine } from "../../../../shared/types";
import { roleColorIdx } from "../../../../shared/roles";
import { ChunkDetail } from "../../components/ChunkedLine";
import { Furigana } from "../../components/Furigana";
import { KanjiRows, useKanji } from "../../components/KanjiRows";
import { RubyText } from "../../components/RubyText";
import { Sheet } from "../../components/Sheet";
import { useBackToClose } from "../../lib/useBackToClose";

/**
 * A lyric as separate words. Answering turns on their grammar colours and makes them tappable.
 * The boxes are the same before and after, so nothing moves.
 */
export function WordLine({
  line,
  highlight,
  onWord,
}: {
  line: ReviewLine;
  /** The word the card is about, as it is written in the lyric. */
  highlight?: string;
  /** Null until the card is answered. */
  onWord: ((chunk: AiChunk) => void) | null;
}) {
  const { chunks } = line.analysis;
  const from = highlight ? line.text.indexOf(highlight) : -1;
  const to = from + (highlight?.length ?? 0);

  let at = 0;
  const words: ReactNode[] = chunks.map((chunk, i) => {
    // The model's split sometimes drops the spaces of the lyric.
    const found = line.text.indexOf(chunk.text, at);
    const start = found < 0 ? at : found;
    const gap = /\s/.test(line.text.slice(at, start)) ? " " : "";
    at = start + chunk.text.length;

    const segments = chunk.furigana.length > 0 ? chunk.furigana : [{ text: chunk.text, ruby: "" }];
    if (chunk.colorIdx < 0) {
      return (
        <span key={i}>
          {gap}
          <Furigana segments={segments} />
        </span>
      );
    }
    const asked = from >= 0 && start < to && at > from;
    return (
      <span key={i} className={onWord ? `c${roleColorIdx(chunk.role)}` : undefined}>
        {gap}
        <button
          type="button"
          className={asked ? "ph-word ph-asked" : "ph-word"}
          disabled={!onWord}
          onClick={() => onWord?.(chunk)}
        >
          <Furigana segments={segments} />
        </button>
      </span>
    );
  });
  return <>{words}</>;
}

export function lineRomaji(line: ReviewLine): string {
  return line.analysis.chunks.map((chunk) => chunk.romaji).filter(Boolean).join(" ");
}

/** The word-for-word reading and the grammar at work in the line. */
export function LineNotes({ analysis }: { analysis: LineAnalysis }) {
  return (
    <>
      {analysis.literal && (
        <p className="ph-note">
          <b>Literally</b> <RubyText text={analysis.literal} />
        </p>
      )}
      {analysis.notes.map((note, i) => (
        <p className="ph-note" key={note.key || i}>
          <b>
            <RubyText text={note.pattern} />
          </b>{" "}
          <RubyText text={note.explanation} />
        </p>
      ))}
    </>
  );
}

/** The word tapped on the current card, and the sheet that explains it. */
export function useWordSheet(cardId: number | undefined, line: ReviewLine | null) {
  const [open, setOpen] = useState<{ cardId: number; chunk: AiChunk } | null>(null);
  const chunk = open && open.cardId === cardId ? open.chunk : null;
  const { close } = useBackToClose(chunk !== null, () => setOpen(null));
  const kanji = useKanji(chunk?.text ?? null);

  return {
    openWord: (next: AiChunk) => cardId !== undefined && setOpen({ cardId, chunk: next }),
    sheet: (
      <Sheet open={chunk !== null} onClose={() => close()} closeLabel="Close word details">
        <div className="ph-word-body" key={chunk?.text}>
          {chunk && line && (
            <ChunkDetail chunk={chunk} lineText={line.text} songId={line.songId}>
              {kanji.rows.length > 0 && (
                <div className="ph-word-kanji">
                  <KanjiRows rows={kanji.rows} writing={kanji.writing} />
                </div>
              )}
            </ChunkDetail>
          )}
        </div>
      </Sheet>
    ),
  };
}
