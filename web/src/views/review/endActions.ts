export type EndActionId = 'stage' | 'again' | 'done';

export interface EndActionSet {
  primary: EndActionId;
  secondary: EndActionId[];
}

export interface EndActionInput {
  hasSong: boolean;
  canOpenSong?: boolean;
  accuracy: number;
}

/**
 * The button set for the end screen, independent of rendering.
 *
 * Exactly one "Another round" is always present. Stage mode gets the primary
 * slot only when there is a song to open and the session cleared 70%; otherwise
 * "Another round" is primary and the secondary row holds "That's enough" alone.
 */
export function endActions({ hasSong, canOpenSong = true, accuracy }: EndActionInput): EndActionSet {
  const canTakeStage = hasSong && canOpenSong && accuracy >= 70;
  return canTakeStage
    ? { primary: 'stage', secondary: ['again', 'done'] }
    : { primary: 'again', secondary: ['done'] };
}
