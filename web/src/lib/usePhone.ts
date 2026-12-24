import { useEffect, useSyncExternalStore } from 'react';

/** A phone upright, or on its side: wide then, but short and without a mouse. */
export const PHONE_QUERY = '(max-width: 720px), (hover: none) and (pointer: coarse) and (max-height: 540px)';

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

/** True on a phone, either way up. False during SSR. */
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
