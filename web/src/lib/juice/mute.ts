import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'juice.muted';

const listeners = new Set<() => void>();
let fallbackMuted = false;

function readStorage(): boolean | null {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return null;
    const raw = storage.getItem(STORAGE_KEY);
    return raw === '1' || raw === 'true';
  } catch {
    return null;
  }
}

export function isMuted(): boolean {
  const stored = readStorage();
  return stored ?? fallbackMuted;
}

export function setMuted(value: boolean): void {
  fallbackMuted = value;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, value ? '1' : '0');
  } catch {
    // Storage can be unavailable (private mode, blocked cookies); the
    // in-memory fallback still silences sound and haptics for this session.
  }
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A subscriber must never break the mute setter.
    }
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  if (typeof window === 'undefined') {
    return () => {
      listeners.delete(onChange);
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) onChange();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** Reactive mute preference for a future mute button. */
export function useMuted(): boolean {
  return useSyncExternalStore(subscribe, isMuted, () => false);
}
