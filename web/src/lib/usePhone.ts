import { useEffect, useSyncExternalStore } from 'react';

export const PHONE_QUERY = '(max-width: 720px)';

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const media = window.matchMedia(PHONE_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function getSnapshot(): boolean {
  return window.matchMedia(PHONE_QUERY).matches;
}

/** True while the viewport is phone-width. False during SSR. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

/** Applies the `phone` class to <html> so phone CSS can key off it. */
export function usePhoneClass(): void {
  const phone = usePhone();
  useEffect(() => {
    document.documentElement.classList.toggle('phone', phone);
  }, [phone]);
}
