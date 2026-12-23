function choiceClass(text: string, chosen: string | null, answer: string) {
  if (!chosen) return "";
  if (text === answer) return "correct";
  if (text === chosen) return "wrong";
  return "";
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
