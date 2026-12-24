import type { Card } from "../../../../shared/types";

const VOCAB_PROMPT = "What does this word mean?";
const LEGACY_VOCAB_PROMPT = "How do you read this word?";

/**
 * The question a review card asks.
 *
 * Vocabulary cards ask for the meaning, never the reading: the word is shown
 * with its furigana and the user picks an English meaning. Every other
 * kind keeps its own prompt.
 */
export function promptForCard(card: Card): string {
  if (card.kind === "vocab") {
    const stored = card.front.prompt?.trim();
    if (!stored || stored === LEGACY_VOCAB_PROMPT) return VOCAB_PROMPT;
    return stored;
  }
  return card.front.prompt;
}
