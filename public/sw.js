/* Only public shell resources and the public teacher catalog enter a cache. */
const CACHE_PREFIX = 'pary-public-shell-';
const CACHE_VERSION = 'v16-appearance';
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const SHELL = ['/offline.html', '/offline.js', '/offline.css', '/offline-appearance.css', '/appearance-init.js', '/teachers.json', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png', '/fonts/golos-text-cyrillic-wght-normal.woff2', '/fonts/golos-text-latin-wght-normal.woff2', '/fonts/unbounded-cyrillic-wght-normal.woff2', '/fonts/unbounded-latin-wght-normal.woff2'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map(name => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // Network navigation stays private. Even an online response is never stored.
    event.respondWith(fetch(request).catch(() => caches.open(CACHE_NAME).then(cache => cache.match('/offline.html')).then(response => response || new Response('Офлайн. Откройте приложение с сетью, чтобы сохранить расписание.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
    return;
  }
  // This catalog contains public names only. Never forward a session to it and
  // never extend this exception to profile, schedule, auth or admin API routes.
  if (url.pathname === '/api/teachers' && !url.search) {
    event.respondWith(caches.open(CACHE_NAME).then(async cache => {
      try {
        const response = await fetch(new Request(url.href, { credentials: 'omit', cache: 'no-store' }));
        if (response.ok && response.type === 'basic' && response.headers.get('Content-Type')?.includes('application/json')) {
          await cache.put('/api/teachers', response.clone());
          return response;
        }
        return (await cache.match('/api/teachers')) || response;
      } catch {
        return (await cache.match('/api/teachers')) || new Response('Каталог недоступен', { status: 503 });
      }
    }));
    return;
  }
  if (!SHELL.includes(url.pathname) && !url.pathname.startsWith('/_next/static/')) return;
  event.respondWith(caches.open(CACHE_NAME).then(async cache => {
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return response;
  }));
});

function notificationDestination(input){
  if(typeof input!=='string'||input.length>600)return '/';
  try{
    const url=new URL(input,self.location.origin);
    if(url.origin!==self.location.origin||url.pathname!=='/'||url.username||url.password||url.hash)return '/';
    const date=url.searchParams.get('date');
    if(!date||!/^20\d{2}-\d{2}-\d{2}$/.test(date)||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)return '/';
    const params=new URLSearchParams({date});
    for(const [key,max]of [['lesson',120],['group',64]]){
      const value=url.searchParams.get(key);
      if(value&&value.length<=max&&/^[A-Za-z0-9:_-]+$/.test(value))params.set(key,value);
    }
    return '/?'+params.toString();
  }catch{return '/';}
}
self.addEventListener('push', event => {
  let payload = {};
  try {
    const value = event.data?.json();
    if (value && typeof value === 'object' && !Array.isArray(value)) payload = value;
  } catch { /* A malformed message still produces a useful generic notification. */ }
  const text = (value, fallback, limit) => typeof value === 'string' && value.trim() ? value.slice(0, limit) : fallback;
  event.waitUntil(self.registration.showNotification(text(payload.title, 'Пары', 100), {
    body: text(payload.body, 'Проверьте актуальное расписание в приложении.', 400),
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: text(payload.tag, 'pary-schedule', 160),
    // Notification clicks always stay inside the application.
    data: { url: notificationDestination(payload.url) },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(notificationDestination(event.notification.data?.url), self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const current = windows.find(client => {
      try { return new URL(client.url).origin === self.location.origin; } catch { return false; }
    });
    if (current) {
      // Reuse the installed PWA when possible instead of opening another tab.
      if ((current.url !== target || new URL(target).search) && typeof current.navigate === 'function') await current.navigate(target);
      await current.focus();
    } else await self.clients.openWindow(target);
  })());
});
