import type { MouseEvent } from 'react';
import {
  useAnkiExport,
  type AnkiExportState,
  type AnkiExportStatus,
} from '../lib/useAnkiExport';

type AnkiExportButtonProps = {
  songId: number;
  /** Icon-only button for tight spaces such as library cards. */
  compact?: boolean;
  variant?: 'forest' | 'ghost';
  busy?: AnkiExportState['busy'];
  status?: AnkiExportState['status'];
  run?: AnkiExportState['run'];
};

type ViewProps = AnkiExportButtonProps & {
  busy: boolean;
  status: AnkiExportStatus | null;
  run: () => void;
  showStatus: boolean;
};

/**
 * Exports one song to Anki when pressed, and reports what changed.
 *
 * Anki is only contacted on an explicit press, never on mount. Re-exporting
 * updates existing notes in place, so the result says how many notes were
 * added versus updated. A parent that needs the status elsewhere (SongView)
 * can own the state with `useAnkiExport` and pass `busy`, `status` and `run`.
 */
export function AnkiExportButton(props: AnkiExportButtonProps) {
  if (props.run) {
    return (
      <AnkiExportButtonView
        {...props}
        busy={props.busy ?? false}
        status={props.status ?? null}
        run={props.run}
        showStatus={false}
      />
    );
  }
  return <SelfControlledAnkiExportButton {...props} />;
}

function SelfControlledAnkiExportButton(props: AnkiExportButtonProps) {
  const anki = useAnkiExport(props.songId);
  return (
    <AnkiExportButtonView
      {...props}
      busy={anki.busy}
      status={anki.status}
      run={anki.run}
      showStatus
    />
  );
}

function AnkiExportButtonView({
  compact = false,
  variant,
  busy,
  status,
  run,
  showStatus,
}: ViewProps) {
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    run();
  };

  const tone = variant ?? (compact ? 'ghost' : 'forest');
  let title: string | undefined;
  if (compact) title = busy ? 'Exporting to Anki…' : 'Export to Anki';

  return (
    <span
      className={`anki-export${compact ? ' compact' : ''}`}
      onClick={(event) => event.stopPropagation()}
      role="presentation"
    >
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
      {showStatus && status && (
        <span
          className={`anki-export-status ${status.kind === 'ok' ? 'notice' : 'error'}`}
          role="status"
          title={status.text}
        >
          {status.text}
        </span>
      )}
    </span>
  );
}
