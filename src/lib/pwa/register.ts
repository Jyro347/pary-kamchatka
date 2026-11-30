import { captureInstallEvents } from '@/lib/pwa/install';

export async function registerServiceWorker(): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  captureInstallEvents();
  if (process.env.NODE_ENV !== 'production') {
    // A worker left over from `next start` can serve yesterday's CSS to HMR.
    // Release only our worker/public assets; keep sessions and saved schedules.
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      const own = registrations.filter(registration => {
        const worker = registration.active || registration.waiting || registration.installing;
        return worker && new URL(worker.scriptURL).pathname === '/sw.js';
      });
      if (!own.length) return;
      const controlled = Boolean(navigator.serviceWorker.controller);
      await Promise.all(own.map(registration => registration.unregister()));
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith('pary-public-shell-')).map(key => caches.delete(key)));
      }
      if (controlled) window.location.reload();
    } catch { /* Development remains usable when worker cleanup is unavailable. */ }
    return;
  }
  try { await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }); } catch { /* The online app remains usable if installation is unavailable. */ }
}
