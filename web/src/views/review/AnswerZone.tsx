import { api, type GradePreview } from "../../lib/api";
import type { Card, CardReasonKind } from "../../../../shared/types";
import type { ReadingCheck } from "../../../../shared/kana";
import { interval } from "../../components/bits";
import { usePhone } from "../../lib/usePhone";
import { GradeButton } from "./GradeButton";
import { ReadingDiff, TypedAnswer } from "./TypedAnswer";
import { ordinal, reasonsFor } from "./labels";

function GradeSet({
  preview,
  againWhen,
  grade,
  given,
}: {
  preview?: GradePreview;
  againWhen: string;
  grade: (quality: number, given?: string) => void | Promise<void>;
  given?: string;
}) {
  return (
    <div className="grade-row">
      <GradeButton
        tone="again"
        label="Again"
        when={againWhen}
        n={1}
        onClick={() => void grade(0, given)}
      />
      <GradeButton
        tone="hard"
        label="Hard"
        when={preview && interval(preview.hard)}
        n={2}
        onClick={() => void grade(3, given)}
      />
      <GradeButton
        tone="good"
        label="Good"
        when={preview && interval(preview.good)}
        n={3}
        onClick={() => void grade(4, given)}
      />
      <GradeButton
        tone="easy"
        label="Easy"
        when={preview && interval(preview.easy)}
        n={4}
        onClick={() => void grade(5, given)}
      />
    </div>
  );
}

export function ReasonPanel({
  card,
  askReason,
  reason,
  setReason,
}: {
  card: Card;
  askReason: boolean;
  reason: CardReasonKind | null;
  setReason: (reason: CardReasonKind) => void;
}) {
  if (!askReason) return null;
  return (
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
  );
}

export function GhostActions({
  card,
  mnemonic,
  mnemonicBusy,
  playClip,
  fetchMnemonic,
  retire,
}: {
  card: Card;
  mnemonic: string | null;
  mnemonicBusy: boolean;
  playClip: () => void;
  fetchMnemonic: () => Promise<void>;
  retire: () => Promise<void>;
}) {
  const phone = usePhone();
  return (
    <div className="row ph-ghosts" style={{ justifyContent: "center" }}>
      {card.front.audio && !(phone && card.kind === "listening") && (
        <button type="button" className="ghost small" onClick={playClip}>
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
      <button type="button" className="ghost small" onClick={() => void retire()}>
        Retire this card
      </button>
    </div>
  );
}

export function AnswerZone({
  card,
  preview,
  againWhen,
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
}: {
  card: Card;
  preview?: GradePreview;
  /** When Again asks this card again. */
  againWhen: string;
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
}) {
  const typedInput = (
    <TypedAnswer
      autoFocus
      onSubmit={submitTyped}
      disabled={false}
      placeholder={
        isRecall ? "say it — romaji ok" : "type the reading — romaji ok"
      }
    />
  );
  const revealButton = (
    <div className="row" style={{ justifyContent: "center" }}>
      <button
        type="button"
        className="primary"
        style={{ minWidth: 220 }}
        onClick={() => setRevealed(true)}
      >
        Show answer <span className="kbd">space</span>
      </button>
    </div>
  );
  let desktopAction: React.ReactNode;
  // A multiple-choice card has no reveal button: the options are how it is
  // answered, and a peek followed by a self-awarded "Easy" is exactly the
  // grade the options exist to replace.
  if (isMultipleChoice) {
    desktopAction = (
      <p className="muted" style={{ textAlign: "center" }}>
        Pick one — <span className="kbd">1</span>-<span className="kbd">4</span>.
      </p>
    );
  } else if (isTypedCard) {
    desktopAction = typedInput;
  } else {
    desktopAction = revealButton;
  }

  return (
    <>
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
                Wrong pick — you’ll see this one <b>again</b> soon.
              </p>
              <GradeButton
                tone="again"
                label="Again"
                when={againWhen}
                n={1}
                onClick={() => void grade(0, given)}
              />
            </div>
          ) : (
            <GradeSet
              preview={preview}
              againWhen={againWhen}
              grade={grade}
              given={given}
            />
          )}
          <ReasonPanel
            card={card}
            askReason={askReason}
            reason={reason}
            setReason={setReason}
          />
          <GhostActions
            card={card}
            mnemonic={mnemonic}
            mnemonicBusy={mnemonicBusy}
            playClip={playClip}
            fetchMnemonic={fetchMnemonic}
            retire={retire}
          />
        </>
      ) : (
        desktopAction
      )}
    </>
  );
}
