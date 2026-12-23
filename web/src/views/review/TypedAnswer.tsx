import { useState } from "react";
import { typedToKana, type ReadingCheck } from "../../../../shared/kana";
import { usePhone } from "../../lib/usePhone";

/**
 * The typed-reading answer: an input that turns romaji into kana live, and —
 * once checked — the character-level diff against the real reading.
 *
 * The input and the diff are two halves of one interaction: type, press
 * Enter, see which characters you had right. The diff marks the shared
 * prefix and suffix as plain text and the differing middle in coral, so a
 * miss reads as "these two characters" rather than a red word.
 */
export function TypedAnswer({
  autoFocus,
  disabled,
  onSubmit,
  placeholder = "type the reading — romaji ok",
}: {
  autoFocus: boolean;
  disabled: boolean;
  onSubmit: (raw: string) => void;
  placeholder?: string;
}) {
  const phone = usePhone();
  const [value, setValue] = useState("");
  const kana = typedToKana(value);

  const submit = () => {
    if (!value.trim() || disabled) return;
    onSubmit(value);
  };

  return (
    <form
      className="typed-row"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        className="jp-line"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        disabled={disabled}
        onKeyDown={(e) => {
          // Confirming an IME conversion must not submit the form.
          if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) {
            e.preventDefault();
          }
        }}
      />
      {phone ? (
        <div className="typed-preview mono">{kana ? `→ ${kana}` : null}</div>
      ) : (
        <div className="typed-preview mono">
          {kana || <span className="faint">your answer in kana</span>}
        </div>
      )}
      <button className={phone ? undefined : "primary small"} disabled={!value.trim() || disabled}>
        Check <span className="kbd">⏎</span>
      </button>
    </form>
  );
}

/** The comparison after a check: what was typed against the real reading. */
export function ReadingDiff({
  check,
  expectedReading,
}: {
  check: ReadingCheck;
  expectedReading: string;
}) {
  const parts = (check: ReadingCheck, which: "typed" | "expected") =>
    check[which].map((p, i) => (
      <span key={i} className={p.wrong ? "wrong" : ""}>
        {p.text}
      </span>
    ));

  return (
    <div className="diff-strip">
      <div className="verdict">
        {check.correct ? (
          <span className="good">✓ correct reading</span>
        ) : (
          <span className="miss">✗ not quite — {expectedReading}</span>
        )}
      </div>
      {!check.correct && (
        <>
          <div className="diff">
            <span className="cap">you typed</span>
            <span className="jp-line">{parts(check, "typed")}</span>
          </div>
          <div className="diff">
            <span className="cap">reading</span>
            <span className="jp-line">{parts(check, "expected")}</span>
          </div>
        </>
      )}
    </div>
  );
}
