import { useEffect, useSyncExternalStore } from 'react';
import { parseAppearance, type Appearance } from '@/domain/appearance';

const appearanceEvent = 'pary-appearance';
const initial = 'glass:standard';
const displayKey = 'pary:appearance-display';
const fallback = new Map<string, string>();
const key = (userId: string) => `pary:appearance:${userId}`;

function subscribe(listener: () => void) {
  window.addEventListener(appearanceEvent, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(appearanceEvent, listener);
    window.removeEventListener('storage', listener);
  };
}

function read(userId?: string) {
  if (!userId) return initial;
  if (fallback.has(userId)) return fallback.get(userId)!;
  try { return localStorage.getItem(key(userId)) ?? initial; } catch { return initial; }
}

export function useAppearance(userId?: string): Appearance {
  const value = useSyncExternalStore(subscribe, () => read(userId), () => initial);
  useEffect(() => {
    if (userId) applyDisplay(read(userId));
  }, [userId, value]);
  return parseAppearance(value);
}

function applyDisplay(value: string) {
  try { localStorage.setItem(displayKey, value); } catch { /* In-memory preferences still apply. */ }
  window.dispatchEvent(new CustomEvent('pary-display', { detail: value }));
}

export function setAppearance(userId: string, { theme, corners, mode }: Appearance) {
  const value = `${theme}:${corners}:${mode}`;
  try { localStorage.setItem(key(userId), value); fallback.delete(userId); }
  catch { fallback.set(userId, value); }
  applyDisplay(value);
  window.dispatchEvent(new Event(appearanceEvent));
}
