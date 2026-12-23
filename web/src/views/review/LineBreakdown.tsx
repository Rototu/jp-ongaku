import { useEffect, useState, type ReactNode } from "react";
import type { AiChunk, ReviewLine } from "../../../../shared/types";
import { roleColorIdx } from "../../../../shared/roles";
import { ChunkDetail } from "../../components/ChunkedLine";
import { Furigana } from "../../components/Furigana";
import { KanjiRows, useKanji } from "../../components/KanjiRows";
import { RubyText, SongReadings } from "../../components/RubyText";
import { Sheet } from "../../components/Sheet";
import { useBackToClose } from "../../lib/useBackToClose";

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

/** Where the lyric breaks, as positions in the text without its spaces. */
function breaksIn(text: string): number[] {
  return [...text.matchAll(/\s+/g)].map((gap) => withoutSpaces(text.slice(0, gap.index)).length);
}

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
  // The model's split can drop or add spaces, so positions are counted without them.
  const text = withoutSpaces(line.text);
  const from = highlight ? text.indexOf(withoutSpaces(highlight)) : -1;
  const to = from + withoutSpaces(highlight ?? "").length;
  const breaks = breaksIn(line.text);

  let at = 0;
  const chunks = line.analysis.chunks.filter((chunk) => chunk.text.trim() !== "");
  const words: ReactNode[] = chunks.map((chunk, i) => {
    const found = text.indexOf(withoutSpaces(chunk.text), at);
    const start = found < 0 ? at : found;
    const gap = i > 0 && breaks.some((b) => b >= at && b <= start) ? " " : "";
    at = start + withoutSpaces(chunk.text).length;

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
export function LineNotes({ line }: { line: ReviewLine }) {
  const { literal, notes } = line.analysis;
  return (
    <SongReadings songId={line.songId}>
      {literal && (
        <p className="ph-note">
          <b>Literally</b> <RubyText text={literal} />
        </p>
      )}
      {notes.map((note, i) => (
        <p className="ph-note" key={note.key || i}>
          <b>
            <RubyText text={note.pattern} />
          </b>{" "}
          <RubyText text={note.explanation} />
        </p>
      ))}
    </SongReadings>
  );
}

/**
 * The word tapped on the current card, and the sheet that explains it.
 * `ready` is false before the answer and while a grade is saving: the sheet
 * would give the next card away, or stay open over it.
 */
export function useWordSheet(line: ReviewLine | null, ready: boolean) {
  const [open, setOpen] = useState<AiChunk | null>(null);
  const chunk = ready ? open : null;
  const { close } = useBackToClose(chunk !== null, () => setOpen(null));
  const kanji = useKanji(chunk?.text ?? null);

  useEffect(() => {
    if (!ready) setOpen(null);
  }, [ready]);

  return {
    openWord: (next: AiChunk) => ready && setOpen(next),
    sheetOpen: chunk !== null,
    sheet: (
      <Sheet open={chunk !== null} onClose={() => close()} closeLabel="Close word details">
        <div className="ph-word-body" key={chunk?.text}>
          {chunk && line && (
            <SongReadings songId={line.songId}>
              <ChunkDetail chunk={chunk} lineText={line.text} songId={line.songId}>
                {kanji.rows.length > 0 && (
                  <div className="ph-word-kanji">
                    <KanjiRows rows={kanji.rows} writing={kanji.writing} />
                  </div>
                )}
              </ChunkDetail>
            </SongReadings>
          )}
        </div>
      </Sheet>
    ),
  };
}
