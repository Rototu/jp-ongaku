import './waiting-note.css';
import { useSyncExternalStore } from 'react';
import { outbox } from '../lib/api';

/** Says how much is kept here for now. It floats, so nothing moves when it comes or goes. */
export function WaitingNote() {
  const count = useSyncExternalStore(outbox.onWaiting, outbox.waiting);
  return (
    <div className="waiting-note" role="status">
      {count > 0 && (
        <span>
          {count} saved, not sent yet
        </span>
      )}
    </div>
  );
}
