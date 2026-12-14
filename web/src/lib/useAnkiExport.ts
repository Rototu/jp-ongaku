import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { createAnkiExportGuard, type AnkiExportGuard } from './ankiExportGuard';

export interface AnkiExportStatus {
  kind: 'ok' | 'error';
  text: string;
}

export interface AnkiExportState {
  busy: boolean;
  status: AnkiExportStatus | null;
  run: () => void;
}

/**
 * Export state for one song. The actual Anki request only happens when `run`
 * is invoked — never on mount or when the song changes.
 */
export function useAnkiExport(songId: number): AnkiExportState {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AnkiExportStatus | null>(null);
  const guardRef = useRef<AnkiExportGuard | null>(null);
  if (!guardRef.current) guardRef.current = createAnkiExportGuard();
  const guard = guardRef.current;

  // A new song starts clean, and any export still in flight for the previous
  // song is invalidated so its result cannot touch this song's state.
  useEffect(() => {
    guard.reset();
    setBusy(false);
    setStatus(null);
    return () => {
      guard.reset();
    };
  }, [songId, guard]);

  const run = useCallback(() => {
    const token = guard.start();
    if (token === null) return;
    setBusy(true);
    setStatus(null);

    void api
      .exportSongToAnki(songId)
      .then((result) => {
        if (!guard.isCurrent(token)) return;
        setStatus({
          kind: 'ok',
          text: `Exported to Anki: ${result.added} added, ${result.updated} updated`,
        });
      })
      .catch((err: unknown) => {
        if (!guard.isCurrent(token)) return;
        setStatus({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Export to Anki failed',
        });
      })
      .finally(() => {
        if (!guard.isCurrent(token)) return;
        guard.finish(token);
        setBusy(false);
      });
  }, [songId, guard]);

  return { busy, status, run };
}
