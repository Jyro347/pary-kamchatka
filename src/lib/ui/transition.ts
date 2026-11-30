'use client';

import { flushSync } from 'react-dom';

type PendingTransition = { native: ViewTransition; apply: () => void };
let active: PendingTransition | null = null;

/** Animate a synchronous UI change. Keep network requests outside this callback. */
export function transitionUI(action: () => void, options: { kind?: 'screen' | 'local' | 'dialog' } = {}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    action();
    return;
  }

  // Skipping an animation does not cancel its pending update callback. Apply that
  // update first so a rapid second tap cannot be overwritten by the first one.
  const previous = active;
  active = null;
  if (previous) {
    try { previous.native.skipTransition(); } catch { /* Animation is optional. */ }
    previous.apply();
  }

  // Calendars and sheets animate their own elements, leaving the header still.
  if (options.kind === 'local' || options.kind === 'dialog') {
    flushSync(action);
    return;
  }

  if (typeof document.startViewTransition !== 'function' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    action();
    return;
  }

  let applied = false;
  const apply = () => {
    if (applied) return;
    applied = true;
    flushSync(action);
  };

  let native: ViewTransition;
  try {
    native = document.startViewTransition(apply);
  } catch (error) {
    // Never retry an action that already ran (or hide an error it raised).
    if (applied) throw error;
    action();
    return;
  }
  const pending = { native, apply };
  active = pending;
  const clear = () => { if (active === pending) active = null; };
  // An interrupted/hidden-page animation may reject ready; the UI still updates.
  void native.ready.catch(() => {});
  void native.finished.then(clear, clear);
  void native.updateCallbackDone.catch(error => {
    // Preserve ordinary application error reporting without unhandled promises.
    if (typeof window.reportError === 'function') window.reportError(error);
    else queueMicrotask(() => { throw error; });
  });
}
