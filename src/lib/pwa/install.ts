export type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

// Shared between the shell registration component and the later profile panel.
// Browsers often dispatch beforeinstallprompt only once per navigation.
let pending: InstallPrompt | null = null;
let confirmed = false;
let captureWindow: Window | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(callback => callback());
function beforeInstall(event: Event) { event.preventDefault(); pending = event as InstallPrompt; confirmed = false; notify(); }
function installed() { pending = null; confirmed = true; notify(); }
export function captureInstallEvents() {
  if (typeof window === 'undefined' || captureWindow === window) return;
  captureWindow?.removeEventListener('beforeinstallprompt', beforeInstall);
  captureWindow?.removeEventListener('appinstalled', installed);
  captureWindow = window;
  // Keep these listeners for the document lifetime, including onboarding/shell handoff.
  window.addEventListener('beforeinstallprompt', beforeInstall);
  window.addEventListener('appinstalled', installed);
}
export function subscribeInstallPrompt(callback: () => void) {
  captureInstallEvents();
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}
export const getInstallPrompt = () => pending;
export const getServerInstallPrompt = () => null;
export function consumeInstallPrompt(prompt: InstallPrompt) { if (pending === prompt) { pending = null; notify(); } }
export const getInstallConfirmed = () => confirmed;
export const getServerInstallConfirmed = () => false;
export async function requestInstall(prompt: InstallPrompt): Promise<'accepted' | 'dismissed' | null> {
  // An event can be prompted only once, even when two views briefly overlap.
  if (pending !== prompt) return null;
  consumeInstallPrompt(prompt);
  await prompt.prompt();
  return (await prompt.userChoice).outcome;
}
