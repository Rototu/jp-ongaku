import { api } from "../../lib/api";
import type { Card, CardReasonKind } from "../../../../shared/types";
import { ordinal, reasonsFor } from "./labels";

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
            onClick={() => {
              setReason(option.key);
              api.cardReason(card.id, option.key);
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
  retire: () => void;
}) {
  return (
    <div className="row ph-ghosts" style={{ justifyContent: "center" }}>
      {card.front.audio && card.kind !== "listening" && (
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
