import './sheet.css';
import { useEffect, useRef, type ReactNode } from 'react';
import { CrossIcon } from './icons';

/** A bottom sheet. It stays mounted while closed, so its content can be a portal target. */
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
  const closeButton = useRef<HTMLButtonElement>(null);

  // The keyboard goes into the sheet, and back to where it was afterwards.
  useEffect(() => {
    if (!open) return;
    const from = document.activeElement;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      // The page behind may stop being inert in the same commit, so wait for it.
      requestAnimationFrame(() => {
        if (from instanceof HTMLElement) from.focus({ preventScroll: true });
      });
    };
  }, [open]);

  return (
    <>
      {open && <div className="ph-scrim" onClick={onClose} aria-hidden="true" />}
      <div className={`ph-sheet on-paper${open ? ' open' : ''}`} aria-hidden={!open}>
        <div className="ph-sheet-top">
          <span className="ph-grab" />
          <button ref={closeButton} className="ph-sheet-x" onClick={onClose} aria-label={closeLabel}>
            <CrossIcon />
          </button>
        </div>
        {children}
      </div>
    </>
  );
}
