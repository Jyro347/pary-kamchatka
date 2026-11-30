export const PWA_REMINDER_INTERVAL = 7 * 24 * 60 * 60 * 1000;
export const PWA_REMINDER_DELAY = 20_000;
const OFFER_KEY = 'pary:pwa-install-offer:v1';
const INSTALLED_KEY = 'pary:pwa-installed:v1';
const reminderKey = (userId: string) => `pary:pwa-install-reminder:v1:${encodeURIComponent(userId)}`;

export type PwaReminderPreference = { disabled: boolean; lastShownAt: number };
const emptyPreference = (): PwaReminderPreference => ({ disabled: false, lastShownAt: 0 });

export function parsePwaReminderPreference(raw: string | null): PwaReminderPreference {
  if (!raw) return emptyPreference();
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return emptyPreference();
    const record = value as Record<string, unknown>;
    return {
      disabled: record.disabled === true,
      lastShownAt: typeof record.lastShownAt === 'number' && Number.isFinite(record.lastShownAt) && record.lastShownAt >= 0 ? record.lastShownAt : 0,
    };
  } catch { return emptyPreference(); }
}

export function shouldShowPwaReminder(preference: PwaReminderPreference, now: number, installed = false, onboardingShownAt = 0) {
  if (installed || preference.disabled || !Number.isFinite(now)) return false;
  const lastShownAt = Math.max(preference.lastShownAt, onboardingShownAt);
  return lastShownAt === 0 || now - lastShownAt >= PWA_REMINDER_INTERVAL;
}

export function readPwaReminderPreference(userId: string) {
  try { return parsePwaReminderPreference(window.localStorage.getItem(reminderKey(userId))); }
  catch { return emptyPreference(); }
}

export function savePwaReminderPreference(userId: string, preference: PwaReminderPreference) {
  try { window.localStorage.setItem(reminderKey(userId), JSON.stringify(preference)); }
  catch { /* A blocked storage must not prevent closing the reminder. */ }
}

export function readPwaInstallOfferTime() {
  try {
    const value = Number(window.localStorage.getItem(OFFER_KEY));
    return Number.isFinite(value) && value >= 0 ? value : 0;
  } catch { return 0; }
}

export function rememberPwaInstallOffer(now = Date.now()) {
  try { window.localStorage.setItem(OFFER_KEY, String(now)); }
  catch { /* The existing onboarding remains usable in private browsing. */ }
}

export function readPwaInstalledOnDevice() {
  try { return window.localStorage.getItem(INSTALLED_KEY) === 'true'; }
  catch { return false; }
}

/** Called only after an observed appinstalled event or standalone launch. */
export function rememberPwaInstalledOnDevice() {
  try { window.localStorage.setItem(INSTALLED_KEY, 'true'); }
  catch { /* Standalone detection still suppresses reminders without storage. */ }
}
