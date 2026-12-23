/** About three short lines on an answer tile. */
const TILE_LENGTH = 40;

/** The first senses of a dictionary meaning, as many as fit on a tile. A semicolon inside brackets does not split. */
export function shortMeaning(meaning: string): string {
  const [first, ...rest] = meaning.split(/;\s*(?![^(]*\))/);
  let short = first;
  for (const sense of rest) {
    if (short.length + sense.length + 2 > TILE_LENGTH) break;
    short += `; ${sense}`;
  }
  return short;
}

/** Short labels for a set of options. Two that would read the same keep their full text. */
export function tileLabels(options: readonly string[]): string[] {
  const short = options.map(shortMeaning);
  return short.map((label, i) => (short.indexOf(label) === short.lastIndexOf(label) ? label : options[i]));
}
