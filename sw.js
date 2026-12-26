const CACHE_NAME = 'studioplan-pwa-v5';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './favicon.svg',
  './favicon-32.png',
  './apple-touch-icon.png',
  './icon-192.png',
  './badge-96.png',
  './messages.html',
  './icon-512.png',
  './icon-512-maskable.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only handle same-origin requests; never touch AI API calls
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});

/* ===== StudioPlan Notifications: Direct Inline Reply + Click-to-Email + FCM Background Push ===== */
self.addEventListener('notificationclick', (event) => {
  const notif = event.notification;
  const data = (notif && notif.data) || {};
  const replyText = String(event.reply || '').trim();
  const chatKey = String(data.chatKey || '');
  const mailtoUrl = data.mailto || '';
  const targetUrl = mailtoUrl || data.url || './';
  notif.close();

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

    // 1) WhatsApp / Instagram-style Direct Inline Reply from Pulse message notifications
    if (event.action === 'reply' && replyText && chatKey) {
      const msgClient = windowClients.find((c) => c.url && c.url.includes('messages.html'));
      if (msgClient) {
        msgClient.postMessage({ type: 'SP_INLINE_REPLY', chatKey, text: replyText });
        return;
      }
      if (windowClients.length > 0) {
        windowClients[0].postMessage({ type: 'SP_INLINE_REPLY', chatKey, text: replyText });
        return;
      }
      if (self.clients && typeof self.clients.openWindow === 'function') {
        const sep = targetUrl.includes('?') ? '&' : '?';
        return self.clients.openWindow(
          `${targetUrl}${sep}autoReply=${encodeURIComponent(replyText)}&replyKey=${encodeURIComponent(chatKey)}`
        );
      }
      return;
    }

    // 2) Existing Click-to-Email (mailto) flow
    if (mailtoUrl && self.clients && typeof self.clients.openWindow === 'function') {
      try {
        await self.clients.openWindow(mailtoUrl);
        return;
      } catch (_) {}
    }

    // 3) Focus existing tab (prefer messages.html if this is a chat notification)
    if (chatKey) {
      const msgClient = windowClients.find((c) => c.url && c.url.includes('messages.html'));
      if (msgClient && 'focus' in msgClient) {
        msgClient.postMessage({ type: 'SP_OPEN_CHAT', chatKey });
        return msgClient.focus();
      }
    }

    for (const client of windowClients) {
      try {
        if ('focus' in client) {
          await client.focus();
          if (data.url && data.url !== './' && 'navigate' in client) {
            await client.navigate(data.url);
          }
          return;
        }
      } catch (_) {}
    }

    if (self.clients && typeof self.clients.openWindow === 'function') {
      try {
        await self.clients.openWindow(targetUrl);
      } catch (_) {}
    }
  })());
});

// Optional FCM closed-app background push (matches v10.14.1 in index.html)
try {
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

  const SP_FIREBASE_CONFIG = {
    apiKey: 'AIzaSyCQvgAn10p8CZu5x4odpHkdFF_zFwnItlA',
    authDomain: 'gen-lang-client-0554388181.firebaseapp.com',
    projectId: 'gen-lang-client-0554388181',
    storageBucket: 'gen-lang-client-0554388181.firebasestorage.app',
    messagingSenderId: '203193137344',
    appId: '1:203193137344:web:ce1fdae6534efa40899525'
  };

  if (typeof firebase !== 'undefined' && firebase.apps && !firebase.apps.length) {
    firebase.initializeApp(SP_FIREBASE_CONFIG);
  }

  if (typeof firebase !== 'undefined' && typeof firebase.messaging === 'function') {
    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      const notif = (payload && payload.notification) || {};
      const data = (payload && payload.data) || {};
      const title = notif.title || data.title || 'StudioPlan';
      const isMsgPush = data.eventType === 'message' && !!data.chatKey;
      const options = {
        body: notif.body || data.body || '',
        icon: notif.icon || './icon-192.png',
        badge: './badge-96.png',
        tag: data.tag || 'sp-push',
        renotify: data.renotify === 'true' || data.renotify === true,
        actions: isMsgPush
          ? [{ action: 'reply', type: 'text', title: 'Reply', placeholder: 'Type a reply...' }]
          : [],
        data: {
          url: data.url || './',
          mailto: data.mailto || '',
          eventType: data.eventType || 'push',
          chatKey: data.chatKey || ''
        }
      };
      return self.registration.showNotification(title, options);
    });
  }
} catch (_) {
  // Keep offline PWA caching working even if Firebase CDN is unreachable
}
