import { useSyncExternalStore } from 'react';

const visibilityEvent = 'pary-cat-visibility';
const fallback = new Map<string, boolean>();

function keyFor(userId: string) { return `pary:cat-enabled:${userId}`; }

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(visibilityEvent, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(visibilityEvent, listener);
  };
}

function readVisibility(userId?: string): boolean {
  if (!userId) return false;
  const storedInMemory = fallback.get(userId);
  if (storedInMemory !== undefined) return storedInMemory;
  try { return window.localStorage.getItem(keyFor(userId)) !== 'off'; }
  catch { return true; }
}

export function useCatVisibility(userId?: string): boolean {
  return useSyncExternalStore(subscribe, () => readVisibility(userId), () => false);
}

export function setCatVisibility(userId: string, visible: boolean): void {
  try {
    window.localStorage.setItem(keyFor(userId), visible ? 'on' : 'off');
    fallback.delete(userId);
  } catch { fallback.set(userId, visible); }
  window.dispatchEvent(new Event(visibilityEvent));
}
