import { Furigana } from "../../components/Furigana";
import type { Card } from "../../../../shared/types";

const VOCAB_PROMPT = "What does this word mean?";
const LEGACY_VOCAB_PROMPT = "How do you read this word?";

/**
 * The question a review card asks.
 *
 * Vocabulary cards ask for the meaning, never the reading: the word is shown
 * with its furigana and the user picks an English meaning. A cloze card without
 * a visible word is answered by typing the missing word, so its question says
 * so rather than asking for a reading. Recall keeps its own prompt.
 */
export function promptForCard(card: Card, isTypedCard: boolean): string {
  if (card.kind === "vocab") {
    const stored = card.front.prompt?.trim();
    if (!stored || stored === LEGACY_VOCAB_PROMPT) return VOCAB_PROMPT;
    return stored;
  }
  if (isTypedCard && card.kind === "cloze") {
    return "Which word fills the blank? Type it.";
  }
  return card.front.prompt;
}

/**
 * The card's front: prompt, meaning (recall), Japanese with furigana, romaji.
 *
 * Furigana is always shown whenever the front has ruby — no card kind hides it,
 * because no question is allowed to test how the kanji are read.
 */
export function CardQuestion({
  card,
  prompt,
  phone,
}: {
  card: Card;
  prompt: string;
  phone: boolean;
}) {
  const jpLength = card.front.jp ? Array.from(card.front.jp).length : 0;
  let jpPhoneClass = "";
  if (phone) {
    if (jpLength <= 2) jpPhoneClass = " ph-solo";
    else if (jpLength <= 4) jpPhoneClass = " ph-short";
  }

  return (
    <>
      <div className="prompt">{prompt}</div>

      {card.front.meaning && (
        <div className="big-meaning">{card.front.meaning}</div>
      )}

      {card.front.jp && (
        <div
          className={`big-jp${card.front.jp.length > 8 ? " line" : ""}${jpPhoneClass}`}
        >
          {card.front.furigana?.length ? (
            <Furigana segments={card.front.furigana} />
          ) : (
            card.front.jp
          )}
        </div>
      )}

      {card.front.romaji && card.kind !== "kana" && (
        <div className="romaji">{card.front.romaji}</div>
      )}
    </>
  );
}
