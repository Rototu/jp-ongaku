import type { ReactNode } from "react";
import type { Card, ClozeChoice } from "../../../../shared/types";
import type { ReadingCheck } from "../../../../shared/kana";
import type { GradePreview } from "../../lib/api";
import { interval } from "../../components/bits";
import { Furigana } from "../../components/Furigana";
import { ArrowIcon, BoltIcon, CheckIcon, CrossIcon } from "./icons";
import { shortMeaning, tileLabels } from "./meaning";
import { TypedAnswer } from "./TypedAnswer";

const GRADES = [
  { name: "again", label: "Again", quality: 0 },
  { name: "hard", label: "Hard", quality: 2 },
  { name: "good", label: "Good", quality: 4 },
  { name: "easy", label: "Easy", quality: 5 },
] as const;

function tileSize(label: string): "l" | "m" | "s" {
  if (label.length <= 18) return "l";
  return label.length <= 30 ? "m" : "s";
}

interface PhoneDockProps {
  card: Card;
  /** The four picks. Empty on typed and self-graded cards. */
  options: string[];
  /** Readings for picks that are Japanese. */
  choices: ClozeChoice[];
  correctChoice: string;
  chosen: string | null;
  typedCheck: ReadingCheck | null;
  isTypedCard: boolean;
  revealed: boolean;
  /** A wrong pick can only come back as Again. */
  missed: boolean;
  xp: number | null;
  preview?: GradePreview;
  armed: boolean;
  busy: boolean;
  onPick: (option: string) => void;
  onSubmitTyped: (raw: string) => void;
  onReveal: () => void;
  onGrade: (quality: number) => void;
}

/** Everything the thumb touches: the answer first, then the verdict and the grades in the same place. */
export function PhoneDock(props: PhoneDockProps) {
  const { card, options, choices, isTypedCard, revealed, onPick, onSubmitTyped, onReveal } = props;
  if (revealed) {
    return (
      <div className="ph-dock">
        <Result {...props} />
        <Grades {...props} />
      </div>
    );
  }
  if (options.length > 0) {
    const labels = card.kind === "vocab" ? tileLabels(options) : options;
    return (
      <div className="ph-dock ph-picks">
        {options.map((option, i) => (
          <button type="button" key={option} data-size={tileSize(labels[i])} onClick={() => onPick(option)}>
            <PickText text={labels[i]} choice={choices.find((choice) => choice.text === option)} />
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className={isTypedCard ? "ph-dock ph-typing" : "ph-dock"}>
      {isTypedCard ? (
        <TypedAnswer
          autoFocus
          onSubmit={onSubmitTyped}
          disabled={false}
          placeholder={card.kind === "recall" ? "Say it, romaji is fine" : "Type it, romaji is fine"}
        />
      ) : (
        <button type="button" className="ph-lime ph-show" onClick={onReveal}>
          Show answer
        </button>
      )}
    </div>
  );
}

function PickText({ text, choice }: { text: string; choice?: ClozeChoice }) {
  return choice ? <Furigana segments={choice.furigana} /> : <span>{text}</span>;
}

/** The right answer with a tick or a cross, and what it was worth. */
function Result({ card, options, choices, correctChoice, chosen, typedCheck, isTypedCard, missed, xp }: PhoneDockProps) {
  if (chosen === null && !typedCheck) return <p className="ph-result ph-self">How well did you know it?</p>;
  const right = isTypedCard ? !!typedCheck?.correct : !missed;

  let answer: ReactNode = correctChoice;
  let given: ReactNode = chosen;
  if (typedCheck) {
    answer = card.back.furigana ? <Furigana segments={card.back.furigana} /> : card.back.answer;
    given = typedCheck.typed.map((part, i) => <span key={i} className={part.wrong ? "wrong" : ""}>{part.text}</span>);
  } else if (card.kind === "vocab") {
    const labels = tileLabels(options);
    const label = (option: string) => labels[options.indexOf(option)] ?? shortMeaning(option);
    answer = label(correctChoice);
    given = chosen && label(chosen);
  } else if (card.kind === "cloze") {
    answer = <PickText text={correctChoice} choice={choices.find((choice) => choice.text === correctChoice)} />;
    given = <PickText text={chosen ?? ""} choice={choices.find((choice) => choice.text === chosen)} />;
  }

  return (
    <div className={right ? "ph-result" : "ph-result ph-wrong"} role="status">
      <span className="ph-status">{right ? <CheckIcon /> : <CrossIcon />}</span>
      <div className="ph-said">
        <b data-size={tileSize(typedCheck ? card.back.answer : typeof answer === "string" ? answer : correctChoice)}>
          {answer}
        </b>
        {!right && <small>You said {isTypedCard ? given : <s>{given}</s>}</small>}
      </div>
      {right && xp !== null && (
        <span className="ph-xp">
          <BoltIcon />+{xp} XP
        </span>
      )}
    </div>
  );
}

function Grades({ missed, preview, armed, busy, onGrade }: PhoneDockProps) {
  const wait = `${armed ? "" : " ph-unarmed"}${busy ? " ph-busy" : ""}`;
  if (missed) {
    return (
      <button type="button" className={`ph-next${wait}`} disabled={!armed} onClick={() => onGrade(0)}>
        <span>Again{preview ? ` · ${interval(preview.again)}` : ""}</span>
        <span>
          Next <ArrowIcon />
        </span>
      </button>
    );
  }
  return (
    <div className="ph-grades">
      {GRADES.map(({ name, label, quality }) => (
        <button type="button" key={name} className={`ph-${name}${wait}`} disabled={!armed} onClick={() => onGrade(quality)}>
          {label}
          <small>{preview ? interval(preview[name]) : "–"}</small>
        </button>
      ))}
    </div>
  );
}
