import { api, type GradePreview } from "../../lib/api";
import type {
  Card,
  CardReasonKind,
  ClozeChoice,
} from "../../../../shared/types";
import type { ReadingCheck } from "../../../../shared/kana";
import { Furigana } from "../../components/Furigana";
import { usePhone } from "../../lib/usePhone";
import { GradeButton } from "./GradeButton";
import { ReadingDiff, TypedAnswer } from "./TypedAnswer";
import { ClozeChoices, MeaningChoices } from "./Choices";
import { ordinal, reasonsFor } from "./labels";

function gradeClassOf(armed: boolean, busy: boolean): string | undefined {
  return (
    [armed ? "" : "ph-unarmed", busy ? "ph-busy" : ""]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

function GradeSet({
  preview,
  grade,
  given,
  armed,
  busy,
}: {
  preview?: GradePreview;
  grade: (quality: number, given?: string) => void | Promise<void>;
  given?: string;
  armed: boolean;
  busy: boolean;
}) {
  const gradeClass = gradeClassOf(armed, busy);
  return (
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
  );
}

function ReasonPanel({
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

function GhostActions({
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

function choiceLabel(
  card: Card,
  choices: ClozeChoice[],
  text: string,
) {
  if (card.kind === "cloze") {
    const picked = choices.find((choice) => choice.text === text);
    if (picked?.furigana?.length) {
      return <Furigana segments={picked.furigana} />;
    }
    if (text === card.back.answer && card.back.furigana?.length) {
      return <Furigana segments={card.back.furigana} />;
    }
  }
  return text;
}

/** Phone-only: what was picked and what the right answer was, in the card. */
export function PhoneChoiceResult({
  card,
  choices,
  chosen,
  correctChoice,
  missed,
}: {
  card: Card;
  choices: ClozeChoice[];
  chosen: string | null;
  correctChoice: string;
  missed: boolean;
}) {
  if (chosen === null) return null;
  const showRight = card.kind === "listening";
  if (!showRight && !missed) {
    return (
      <div className="ph-choice-picked">
        ✓ You picked {choiceLabel(card, choices, chosen)}
      </div>
    );
  }
  return (
    <div className={`ph-choice-result${missed ? " miss" : " right"}`}>
      {showRight && (
        <div className="ph-choice-row">
          <span className="ph-choice-cap">Answer</span>
          <span className="ph-choice-right">
            {choiceLabel(card, choices, correctChoice)}
          </span>
        </div>
      )}
      {missed && (
        <div className="ph-choice-row">
          <span className="ph-choice-cap">Picked</span>
          <span className="ph-choice-wrong">
            <s>{choiceLabel(card, choices, chosen)}</s>
          </span>
        </div>
      )}
    </div>
  );
}

/** Phone-only: the revealed details that scroll inside the card. */
export function PhoneAnswerDetails({
  card,
  isTypedCard,
  isRecall,
  typedCheck,
  typedReading,
  askReason,
  reason,
  setReason,
  mnemonic,
  mnemonicBusy,
  playClip,
  fetchMnemonic,
  retire,
}: {
  card: Card;
  isTypedCard: boolean;
  isRecall: boolean;
  typedCheck: ReadingCheck | null;
  typedReading: string | null;
  askReason: boolean;
  reason: CardReasonKind | null;
  setReason: (reason: CardReasonKind) => void;
  mnemonic: string | null;
  mnemonicBusy: boolean;
  playClip: () => void;
  fetchMnemonic: () => Promise<void>;
  retire: () => Promise<void>;
}) {
  return (
    <>
      {isTypedCard && typedCheck && (
        <ReadingDiff check={typedCheck} expectedReading={typedReading!} />
      )}
      {isRecall && typedCheck && !typedCheck.correct && (
        <p className="ph-recall-hint">
          Another word with this meaning still counts — the check only knows
          the one from the song, so grade yourself.
        </p>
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
  );
}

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
  const gradeClass = gradeClassOf(armed, busy);

  if (phone) {
    if (revealed) {
      let verdict: React.ReactNode = <>How well did you know it?</>;
      if (missed) {
        verdict = (
          <>
            <b className="miss">✗ Wrong pick</b> — comes back as{" "}
            <b className="miss">Again</b>
          </>
        );
      } else if (isMultipleChoice && chosen !== null) {
        verdict = (
          <>
            <b className="good">✓ Right pick</b> — how well did you know it?
          </>
        );
      } else if (isTypedCard && typedCheck) {
        verdict = typedCheck.correct ? (
          <>
            <b className="good">✓ Right reading</b> — how well did you know
            it?
          </>
        ) : isRecall ? (
          <>
            <b className="miss">✗ Different word</b> — grade how well you
            knew it.
          </>
        ) : (
          <>
            <b className="miss">✗ Not quite</b> — grade how well you knew it.
          </>
        );
      }
      return (
        <div className="ph-dock-body">
          <p className="ph-verdict">{verdict}</p>
          {missed ? (
            <div className="grade-row locked">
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
            <GradeSet
              preview={preview}
              grade={grade}
              given={given}
              armed={armed}
              busy={busy}
            />
          )}
        </div>
      );
    }
    return (
      <div className="ph-dock-body">
        {card.kind === "cloze" && choices.length > 0 && !isTypedCard && (
          <ClozeChoices
            choices={choices}
            chosen={chosen}
            answer={card.back.answer}
            pick={pick}
          />
        )}
        {card.kind === "listening" && heardChoices.length > 0 && (
          <MeaningChoices
            heardChoices={heardChoices}
            chosen={chosen}
            answer={correctChoice}
            pick={pick}
          />
        )}
        {card.kind === "kana" && kanaOptions.length > 0 && (
          <MeaningChoices
            heardChoices={kanaOptions}
            chosen={chosen}
            answer={correctChoice}
            pick={pick}
          />
        )}
        {!isMultipleChoice &&
          (isTypedCard ? (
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
          ))}
      </div>
    );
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
            <GradeSet
              preview={preview}
              grade={grade}
              given={given}
              armed={armed}
              busy={busy}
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
      ) : // A multiple-choice card has no reveal button: the options are how it
      // is answered, and a peek followed by a self-awarded "Easy" is exactly
      // the grade the options exist to replace.
      isMultipleChoice ? (
        <p className="muted" style={{ textAlign: "center" }}>
          Pick one — <span className="kbd">1</span>-
          <span className="kbd">4</span>.
        </p>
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
