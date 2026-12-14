import { useEffect, useState } from "react";

/**
 * True once the current key has been in place for 350ms and a fresh pointerdown
 * has started after that. Always true when disabled, so desktop and keyboard
 * behaviour are unchanged.
 */
export function useArmed(key: string, enabled: boolean): boolean {
  const [armedKey, setArmedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    setArmedKey(null);
    let passed = false;
    let timer: ReturnType<typeof setTimeout>;
    const onPointerDown = () => {
      if (!passed) return;
      setArmedKey(key);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
    timer = setTimeout(() => {
      passed = true;
      document.addEventListener("pointerdown", onPointerDown, true);
    }, 350);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [key, enabled]);

  if (!enabled) return true;
  return armedKey === key;
}
