import {
  AnkiError,
  AnkiOutdated,
  AnkiUnreachable,
  exportPack,
  type AnkiClientOptions,
} from './connect';
import { buildPack, loadPackInput } from './pack';
import type { AnkiExportResult } from './types';

export type AnkiExportOutcome =
  | { ok: true; result: AnkiExportResult }
  | { ok: false; status: 404 | 502 | 503; error: string };

export const ANKI_UNREACHABLE_MESSAGE =
  "Can't reach Anki. Open Anki desktop and make sure the AnkiConnect add-on is installed.";
export const ANKI_OUTDATED_MESSAGE = 'Update the AnkiConnect add-on';

/**
 * Loads one song, builds its pack and sends it to Anki.
 *
 * Kept out of the route so the transport can be injected in tests. Anki is
 * only ever contacted from here, on an explicit request — never on import or
 * page load.
 */
export async function exportSongToAnki(
  songId: number,
  opts: AnkiClientOptions = {},
): Promise<AnkiExportOutcome> {
  if (!Number.isInteger(songId) || songId <= 0) {
    return { ok: false, status: 404, error: 'song not found' };
  }
  const input = loadPackInput(songId);
  if (!input) return { ok: false, status: 404, error: 'song not found' };

  try {
    const result = await exportPack(buildPack(input), opts);
    return { ok: true, result };
  } catch (err) {
    if (err instanceof AnkiUnreachable) {
      return { ok: false, status: 503, error: ANKI_UNREACHABLE_MESSAGE };
    }
    if (err instanceof AnkiOutdated) {
      return { ok: false, status: 502, error: ANKI_OUTDATED_MESSAGE };
    }
    if (err instanceof AnkiError) {
      return { ok: false, status: 502, error: err.message };
    }
    throw err;
  }
}
