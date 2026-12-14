import { Furigana } from "../../components/Furigana";
import type { ClozeChoice } from "../../../../shared/types";

function choiceClass(text: string, chosen: string | null, answer: string) {
  if (!chosen) return "";
  if (text === answer) return "correct";
  if (text === chosen) return "wrong";
  return "";
}

function clozeMark(text: string, chosen: string | null, answer: string) {
  if (!chosen) return "";
  if (text === answer) return "✓";
  if (text === chosen) return "✗";
  return "";
}

export function ClozeChoices({
  choices,
  chosen,
  answer,
  pick,
}: {
  choices: ClozeChoice[];
  chosen: string | null;
  answer: string;
  pick: (option: string) => void;
}) {
  return (
    <div className="choice-grid">
      {choices.map((choice, i) => (
        <button
          type="button"
          key={choice.text}
          className={choiceClass(choice.text, chosen, answer)}
          onClick={() => pick(choice.text)}
          disabled={!!chosen}
        >
          {!chosen && <span className="kbd">{i + 1}</span>}
          <span className="jp-line">
            <Furigana segments={choice.furigana} />
          </span>
          {(choice.romaji || clozeMark(choice.text, chosen, answer)) && (
            <span className="ph-choice-tail">
              {choice.romaji && (
                <small className="romaji">{choice.romaji}</small>
              )}
              {clozeMark(choice.text, chosen, answer) && (
                <span className="mark">
                  {clozeMark(choice.text, chosen, answer)}
                </span>
              )}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function MeaningChoices({
  heardChoices,
  chosen,
  answer,
  pick,
}: {
  heardChoices: string[];
  chosen: string | null;
  answer: string;
  pick: (option: string) => void;
}) {
  return (
    <div className="meaning-grid">
      {heardChoices.map((option, i) => (
        <button
          type="button"
          key={option}
          className={choiceClass(option, chosen, answer)}
          onClick={() => pick(option)}
          disabled={!!chosen}
        >
          {!chosen && <span className="kbd">{i + 1}</span>}
          {option}
          {chosen && option === answer && <span className="mark">✓</span>}
          {chosen && option === chosen && option !== answer && (
            <span className="mark">✗</span>
          )}
        </button>
      ))}
    </div>
  );
}
