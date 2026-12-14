import { useCallback, useEffect, useRef } from 'react';

/**
 * Closes an open sheet on Android's system Back gesture.
 *
 * While `open` is true, a same-URL history entry is pushed so Back lands on it
 * instead of leaving the page. `close` goes back through that entry (the
 * traversal is async, so any follow-up work such as a command's navigation runs
 * from the `popstate` handler, after the back step) and falls back to closing
 * immediately when the entry is not on top.
 */
export function useBackToClose(
  open: boolean,
  onClose: () => void,
): { close: (after?: () => void) => void } {
  const onCloseRef = useRef(onClose);
  const afterRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    history.pushState({ phSheet: true }, '');
    let popped = false;
    const onPop = () => {
      popped = true;
      const after = afterRef.current;
      afterRef.current = null;
      onCloseRef.current();
      after?.();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed some other way (Play unpinning a word, say) with our entry still
      // on top: drop it, or the next Back lands on a step that does nothing.
      if (!popped && history.state?.phSheet) history.back();
    };
  }, [open]);

  const close = useCallback((after?: () => void) => {
    if (history.state?.phSheet) {
      afterRef.current = after ?? null;
      history.back();
    } else {
      onCloseRef.current();
      after?.();
    }
  }, []);

  return { close };
}
