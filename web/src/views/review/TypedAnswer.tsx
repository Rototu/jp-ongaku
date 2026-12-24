import { useState } from "react";
import { typedToKana } from "../../../../shared/kana";

/** A typed answer: an input that shows romaji as kana while it is typed. */
export function TypedAnswer({
  autoFocus,
  disabled,
  onSubmit,
  placeholder,
}: {
  autoFocus: boolean;
  disabled: boolean;
  onSubmit: (raw: string) => void;
  placeholder: string;
}) {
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
      <div className="typed-preview mono">{kana ? `→ ${kana}` : null}</div>
      <button disabled={!value.trim() || disabled}>
        Check <span className="kbd">⏎</span>
      </button>
    </form>
  );
}
