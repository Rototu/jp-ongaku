import { api, type GradePreview } from "../../lib/api";
import type {
  Card,
  CardReasonKind,
  ClozeChoice,
} from "../../../../shared/types";
import type { ReadingCheck } from "../../../../shared/kana";
import { usePhone } from "../../lib/usePhone";
import { GradeButton } from "./GradeButton";
import { ReadingDiff, TypedAnswer } from "./TypedAnswer";
import { ClozeChoices, MeaningChoices } from "./Choices";
import { ordinal, reasonsFor } from "./labels";

export function AnswerZone({
  card,
  preview,
  revealed,
  isMultipleChoice,
  isTypedCard,
  isRecall,
  missed,
  typedCheck,
  typedReading,
  given,
  mnemonic,
  mnemonicBusy,
  askReason,
  reason,
  setReason,
  grade,
  submitTyped,
  playClip,
  fetchMnemonic,
  retire,
  setRevealed,
  armed,
  busy,
  choices,
  heardChoices,
  kanaOptions,
  chosen,
  correctChoice,
  pick,
}: {
  card: Card;
  preview?: GradePreview;
  revealed: boolean;
  isMultipleChoice: boolean;
  isTypedCard: boolean;
  isRecall: boolean;
  missed: boolean;
  typedCheck: ReadingCheck | null;
  typedReading: string | null;
  given?: string;
  mnemonic: string | null;
  mnemonicBusy: boolean;
  askReason: boolean;
  reason: CardReasonKind | null;
  setReason: (reason: CardReasonKind) => void;
  grade: (quality: number, given?: string) => void | Promise<void>;
  submitTyped: (raw: string) => void;
  playClip: () => void;
  fetchMnemonic: () => Promise<void>;
  retire: () => Promise<void>;
  setRevealed: (revealed: boolean) => void;
  armed: boolean;
  busy: boolean;
  choices: ClozeChoice[];
  heardChoices: string[];
  kanaOptions: string[];
  chosen: string | null;
  correctChoice: string;
  pick: (option: string) => void;
}) {
  const phone = usePhone();
  const gradeClass =
    [armed ? "" : "ph-unarmed", busy ? "ph-busy" : ""]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <>
      {phone && card.kind === "listening" && card.front.audio && !revealed && (
        <button type="button" className="primary ph-play" onClick={playClip}>
          ▶ Play clip
        </button>
      )}
      {phone && card.kind === "cloze" && choices.length > 0 && !isTypedCard && (
        <ClozeChoices
          choices={choices}
          chosen={chosen}
          answer={card.back.answer}
          pick={pick}
        />
      )}
      {phone && card.kind === "listening" && heardChoices.length > 0 && (
        <MeaningChoices
          heardChoices={heardChoices}
          chosen={chosen}
          answer={correctChoice}
          pick={pick}
        />
      )}
      {/* Once picked, only the pick and the answer stay: the phone dock has no
          room for four rows plus the grades, and the card's look-alike note
          is what the miss is about. */}
      {phone && card.kind === "kana" && kanaOptions.length > 0 && (
        <MeaningChoices
          heardChoices={
            chosen === null
              ? kanaOptions
              : kanaOptions.filter((o) => o === chosen || o === correctChoice)
          }
          chosen={chosen}
          answer={correctChoice}
          pick={pick}
        />
      )}
      {revealed ? (
        <>
          {isTypedCard && typedCheck && (
            <ReadingDiff check={typedCheck} expectedReading={typedReading!} />
          )}
          {isRecall && typedCheck && !typedCheck.correct && (
            <p className="faint" style={{ textAlign: "center", margin: 0 }}>
              Another word with this meaning still counts — the check only
              knows the one from the song, so grade yourself.
            </p>
          )}
          {missed ? (
            <div className="grade-row locked">
              <p className="why">
                Wrong pick — this one comes back as <b>Again</b>.
              </p>
              <GradeButton
                tone="again"
                label="Again"
                days={preview?.again}
                n={1}
                onClick={() => void grade(0, given)}
                disabled={!armed}
                className={gradeClass}
              />
            </div>
          ) : (
            <div className="grade-row">
              <GradeButton
                tone="again"
                label="Again"
                days={preview?.again}
                n={1}
                onClick={() => void grade(0, given)}
                disabled={!armed}
                className={gradeClass}
              />
              <GradeButton
                tone="hard"
                label="Hard"
                days={preview?.hard}
                n={2}
                onClick={() => void grade(2, given)}
                disabled={!armed}
                className={gradeClass}
              />
              <GradeButton
                tone="good"
                label="Good"
                days={preview?.good}
                n={3}
                onClick={() => void grade(4, given)}
                disabled={!armed}
                className={gradeClass}
              />
              <GradeButton
                tone="easy"
                label="Easy"
                days={preview?.easy}
                n={4}
                onClick={() => void grade(5, given)}
                disabled={!armed}
                className={gradeClass}
              />
            </div>
          )}

          {askReason && (
            <div className="reason-row">
              <div style={{ minWidth: 190 }}>
                <div style={{ fontWeight: 800, fontSize: 14.5 }}>
                  {card.srs.lapses + 1}
                  {ordinal(card.srs.lapses + 1)} miss. What’s going wrong?
                </div>
                <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                  One tap. It changes how this card comes back.
                </div>
              </div>
              <div className="chips">
                {reasonsFor(card.kind).map((option) => (
                  <button
                    type="button"
                    key={option.key}
                    className={`chip${reason === option.key ? " on" : ""}`}
                    onClick={async () => {
                      setReason(option.key);
                      await api.cardReason(card.id, option.key).catch(() => {
                        /* a reason is a nicety, not a blocker */
                      });
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="row ph-ghosts" style={{ justifyContent: "center" }}>
            {card.front.audio && (
              <button
                type="button"
                className="ghost small"
                onClick={playClip}
              >
                🎧 Hear it in the song <span className="kbd">H</span>
              </button>
            )}
            {!(mnemonic ?? card.back.mnemonic) && (
              <button
                type="button"
                className="ghost small"
                onClick={fetchMnemonic}
                disabled={mnemonicBusy}
              >
                {mnemonicBusy ? "Thinking…" : "💡 Another memory hook"}
              </button>
            )}
            <button
              type="button"
              className="ghost small"
              onClick={() => void retire()}
            >
              Retire this card
            </button>
          </div>
        </>
      ) : // A multiple-choice card has no reveal button: the options are how it
      // is answered, and a peek followed by a self-awarded "Easy" is exactly
      // the grade the options exist to replace.
      isMultipleChoice ? (
        !phone && (
          <p className="muted" style={{ textAlign: "center" }}>
            Pick one — <span className="kbd">1</span>-
            <span className="kbd">4</span>.
          </p>
        )
      ) : isTypedCard ? (
        <TypedAnswer
          autoFocus
          onSubmit={submitTyped}
          disabled={false}
          placeholder={
            isRecall
              ? "say it — romaji ok"
              : "type the reading — romaji ok"
          }
        />
      ) : (
        <div className="row ph-show-row" style={{ justifyContent: "center" }}>
          <button
            type="button"
            className="primary ph-show"
            style={{ minWidth: 220 }}
            onClick={() => setRevealed(true)}
          >
            Show answer <span className="kbd">space</span>
          </button>
        </div>
      )}
    </>
  );
}
