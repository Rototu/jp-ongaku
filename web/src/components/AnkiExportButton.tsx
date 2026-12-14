import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { api } from '../lib/api';

export interface AnkiExportButtonHandle {
  run: () => void;
}

/**
 * Exports one song to Anki when pressed, and reports what changed.
 *
 * Anki is only contacted on an explicit press, never on mount. Re-exporting
 * updates existing notes in place, so the result says how many notes were
 * added versus updated.
 */
export const AnkiExportButton = forwardRef<
  AnkiExportButtonHandle,
  {
    songId: number;
    /** Icon-only button for tight spaces such as library cards. */
    compact?: boolean;
    variant?: 'forest' | 'ghost';
  }
>(function AnkiExportButton(
  { songId, compact = false, variant },
  ref,
) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const inFlight = useRef(false);

  const run = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const result = await api.exportSongToAnki(songId);
      setStatus({
        kind: 'ok',
        text: `Exported to Anki: ${result.added} added, ${result.updated} updated`,
      });
    } catch (err) {
      setStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Export to Anki failed',
      });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [songId]);

  useImperativeHandle(
    ref,
    () => ({
      run: () => {
        void run();
      },
    }),
    [run],
  );

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    void run();
  };

  const tone = variant ?? (compact ? 'ghost' : 'forest');
  let title: string | undefined;
  if (compact) title = busy ? 'Exporting to Anki…' : 'Export to Anki';

  return (
    <span className={`anki-export${compact ? ' compact' : ''}`}>
      <button
        type="button"
        className={`anki-export-button ${tone} small${compact ? ' compact' : ''}`}
        onClick={onClick}
        disabled={busy}
        aria-busy={busy}
        aria-label={compact ? 'Export to Anki' : undefined}
        title={title}
      >
        {busy ? <span className="spinner" /> : '⇩'}
        {!compact && (busy ? ' Exporting…' : ' Export to Anki')}
      </button>
      {status && (
        <span
          className={`anki-export-status ${status.kind === 'ok' ? 'notice' : 'error'}`}
          role="status"
        >
          {status.text}
        </span>
      )}
    </span>
  );
});
