const CACHE_NAME = 'studioplan-pwa-v6';
const REPLY_QUEUE = 'sp-reply-queue';
const APP_SHELL = ['./', './index.html', './messages.html', './manifest.json', './favicon.svg', './favicon-32.png',
  './apple-touch-icon.png', './icon-192.png', './badge-96.png', './icon-512.png', './icon-512-maskable.png'];

/* Offline cache. One missing file no longer breaks the whole install. */
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((c) => Promise.allSettled(APP_SHELL.map((u) => c.add(u)))));
  self.skipWaiting();
});
/* Delete only our own old caches, never other apps on the same origin */
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('studioplan-pwa-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const fresh = fetch(req).then(async (res) => {
    if (res.status === 200) await (await caches.open(CACHE_NAME)).put(req, res.clone());
    return res;
  });
  event.waitUntil(fresh.catch(() => {}));
  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    // network first; offline: same page (any ?query), then home
    event.respondWith(fresh.catch(async () =>
      (await caches.match(req, { ignoreSearch: true })) || (await caches.match('./index.html')) || Response.error()));
  } else {
    // show cached copy at once, refresh it in the background
    event.respondWith(caches.match(req).then((hit) => hit || fresh));
  }
});

/* Notification tap + direct reply */
self.addEventListener('notificationclick', (event) => {
  const data = event.notification.data || {};
  const reply = String(event.reply || '').trim();
  const chatKey = String(data.chatKey || '');
  const url = new URL(data.url || (chatKey ? './messages.html' : './'), self.registration.scope).href;
  event.notification.close();

  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = all.filter((c) => c.url.startsWith(self.registration.scope));
    const chat = mine.find((c) => c.url.includes('messages.html'));

    if (event.action === 'reply') {
      if (!reply || !chatKey) return;
      // saved first, so the reply survives a closed app
