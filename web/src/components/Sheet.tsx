import './sheet.css';
import type { ReactNode } from 'react';
import { CrossIcon } from './icons';

/** A bottom sheet for the phone. It stays mounted while closed, so its content can be a portal target. */
export function Sheet({
  open,
  onClose,
  closeLabel,
  children,
}: {
  open: boolean;
  onClose: () => void;
  closeLabel: string;
  children: ReactNode;
}) {
  return (
    <>
      {open && <div className="ph-scrim" onClick={onClose} aria-hidden="true" />}
      <div className={`ph-sheet${open ? ' open' : ''}`} aria-hidden={!open}>
        <div className="ph-sheet-top">
          <span className="ph-grab" />
          <button className="ph-sheet-x" onClick={onClose} aria-label={closeLabel}>
            <CrossIcon />
          </button>
        </div>
        {children}
      </div>
    </>
  );
}
