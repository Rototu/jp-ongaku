import { useEffect, useState } from "react";

/**
 * True once the current key has been in place for 350ms and a fresh press has
 * started after that, so the second half of a double tap never grades a card.
 */
export function useArmed(key: string): boolean {
  const [armedKey, setArmedKey] = useState<string | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    const timer = setTimeout(() => {
      for (const press of ["pointerdown", "keydown"]) {
        document.addEventListener(press, () => setArmedKey(key), { capture: true, once: true, signal: stop.signal });
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [key]);

  return armedKey === key;
}
