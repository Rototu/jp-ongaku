import type { CardKind, CardReasonKind } from '../../../../shared/types';

export function ordinal(n: number): string {
  if (n % 10 === 1 && n % 100 !== 11) return 'st';
  if (n % 10 === 2 && n % 100 !== 12) return 'nd';
  if (n % 10 === 3 && n % 100 !== 13) return 'rd';
  return 'th';
}

const REASONS: { key: CardReasonKind; label: string }[] = [
  { key: 'looks-like-another', label: 'Looks like another word' },
  { key: 'cannot-hear', label: 'Can’t hear the difference' },
  { key: 'meaning', label: 'Meaning won’t stick' },
  { key: 'reading', label: 'Reading won’t stick' },
];

/** A single kana has no meaning to forget and nothing to hear. */
const KANA_REASONS: { key: CardReasonKind; label: string }[] = [
  { key: 'looks-like-another', label: 'Mix it up with a look-alike' },
  { key: 'reading', label: 'Can’t recall the sound' },
];

/** Vocabulary asks for the meaning; its reading is shown, not tested. */
const VOCAB_REASONS: { key: CardReasonKind; label: string }[] = [
  { key: 'meaning', label: 'Meaning won’t stick' },
  { key: 'looks-like-another', label: 'Mix it up with a similar word' },
];

/** The "what's going wrong?" presets that make sense for this kind of card. */
export function reasonsFor(kind: CardKind): { key: CardReasonKind; label: string }[] {
  if (kind === 'kana') return KANA_REASONS;
  if (kind === 'vocab') return VOCAB_REASONS;
  return REASONS;
}
