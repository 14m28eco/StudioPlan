/* StudioPlan + Pulse Unified Service Worker (sw.js)
 * Works with:
 *   - StudioPlan Main App (index.html)
 *   - Pulse Chat App (messages.html)
 * Firebase SDK: 10.14.1 (compat)
 */

const CACHE_NAME = "studioplan-shell-v4";
const REPLY_QUEUE_CACHE = "sp-reply-queue";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./messages.html",
  "./manifest.json",
  "./icon-192.png",
  "./badge-96.png",
  "./favicon-32.png"
];

/* --------------------------------------------------------------------------
 * 1. Firebase Cloud Messaging Setup (Background Push)
 * -------------------------------------------------------------------------- */
let messaging = null;
try {
  importScripts(
    "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js",
    "https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js"
  );

  const SP_FIREBASE_CONFIG = {
    apiKey: "AIzaSyCQvgAn10p8CZu5x4odpHkdFF_zFwnItlA",
    authDomain: "gen-lang-client-0554388181.firebaseapp.com",
    projectId: "gen-lang-client-0554388181",
    storageBucket: "gen-lang-client-0554388181.firebasestorage.app",
    messagingSenderId: "203193137344",
    appId: "1:203193137344:web:ce1fdae6534efa40899525"
  };

  if (!firebase.apps.length) {
    firebase.initializeApp(SP_FIREBASE_CONFIG);
  }
  messaging = firebase.messaging();
} catch (err) {
  console.warn("[sw.js] Firebase Messaging init skipped:", err);
}

/* --------------------------------------------------------------------------
 * 2. Helpers: Notification Builder + Reply Queue
 * -------------------------------------------------------------------------- */
function normalizeUrl(rawUrl, fallback) {
  const fb = fallback || "./index.html";
  if (!rawUrl || typeof rawUrl !== "string") return fb;
  const trimmed = rawUrl.trim();
  if (/^mailto:/i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("./") || trimmed.startsWith("/")) return trimmed;
  return "./" + trimmed.replace(/^\/+/, "");
}

function buildNotificationOptions(payloadData, notifObj) {
  const data = payloadData || {};
  const n = notifObj || {};
  const eventType = String(data.eventType || data.type || "general");
  const isMessage = eventType === "message" || !!data.chatKey;
  const defaultUrl = isMessage ? "./messages.html" : "./index.html";
  const targetUrl = normalizeUrl(data.mailto || data.url || data.click_action, defaultUrl);

  const title = String(n.title || data.title || (isMessage ? "Pulse — New Message" : "StudioPlan"));
  const body = String(n.body || data.body || data.message || "");

  const tag =
    data.tag ||
    (isMessage && data.chatKey ? "sp-msg-" + data.chatKey : undefined) ||
    ("sp-" + eventType + "-" + (data.uid || data.taskId || Date.now()));

  const options = {
    body: body,
    icon: n.icon || data.icon || "./icon-192.png",
    badge: n.badge || data.badge || "./badge-96.png",
    tag: tag,
    renotify: true,
    requireInteraction: eventType === "invite_blocked" || eventType === "invite_removed",
    data: {
      url: targetUrl,
      mailto: data.mailto || "",
      eventType: eventType,
      chatKey: data.chatKey || "",
      uid: data.uid || ""
    }
  };

  // Add inline reply box for Pulse chat notifications
  if (isMessage && data.chatKey) {
    options.actions = [
      {
        action: "reply",
        type: "text",
        title: "Reply",
        placeholder: "Type a reply..."
      }
    ];
  }

  return { title, options };
}

async function queuePulseReply(chatKey, text, uid) {
  if (!chatKey || !text) return;
  try {
    const cache = await caches.open(REPLY_QUEUE_CACHE);
    const key = new URL(
      "./__sp_reply_queue/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
      self.location.href
    ).href;
    const payload = JSON.stringify({
      chatKey: String(chatKey),
      text: String(text).trim(),
      uid: uid ? String(uid) : "",
      ts: Date.now()
    });
    await cache.put(key, new Response(payload, { headers: { "Content-Type": "application/json" } }));
  } catch (err) {
    console.warn("[sw.js] Could not queue reply:", err);
  }
}

async function focusOrOpenClient(targetUrl, shouldFlushReplies) {
  // mailto: links must be handed off directly
  if (/^mailto:/i.test(targetUrl)) {
    return self.clients.openWindow(targetUrl);
  }

  const resolvedTarget = new URL(targetUrl || "./index.html", self.location.href).href;
  const isPulseTarget = /messages\.html/i.test(resolvedTarget);

  const clientList = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true
  });

  // Prefer matching app window (Pulse vs StudioPlan)
  let match = clientList.find((c) => {
    try {
      return isPulseTarget ? /messages\.html/i.test(c.url) : !/messages\.html/i.test(c.url);
    } catch (_) {
      return false;
    }
  });

  if (!match && clientList.length > 0 && !isPulseTarget) {
    match = clientList[0];
  }

  if (match) {
    try {
      await match.focus();
      if (shouldFlushReplies) {
        match.postMessage({ type: "SP_FLUSH_REPLIES" });
      }
      if (resolvedTarget && match.url !== resolvedTarget) {
        if (isPulseTarget) {
          match.postMessage({ type: "SP_OPEN_CHAT", url: resolvedTarget });
        } else if ("navigate" in match) {
          await match.navigate(resolvedTarget).catch(() => {});
        }
      }
      return;
    } catch (_) {
      // Fall through to openWindow
    }
  }

  return self.clients.openWindow(resolvedTarget);
}

/* --------------------------------------------------------------------------
 * 3. FCM Background Message Handler
 * -------------------------------------------------------------------------- */
if (messaging) {
  messaging.onBackgroundMessage(function (payload) {
    const p = payload || {};
    const { title, options } = buildNotificationOptions(p.data, p.notification);
    return self.registration.showNotification(title, options);
  });
}

/* --------------------------------------------------------------------------
 * 4. Generic Web Push Fallback (if push arrives without FCM auto-handler)
 * -------------------------------------------------------------------------- */
self.addEventListener("push", function (event) {
  if (!event.data) return;

  let json = null;
  try {
    json = event.data.json();
  } catch (_) {
    json = { data: { body: event.data.text() } };
  }

  // Avoid duplicate notification if Firebase Messaging SDK already handles this payload
  if (json && (json.from || json.fcmMessageId) && messaging) {
    return;
  }

  const { title, options } = buildNotificationOptions(
    (json && (json.data || json)) || {},
    json && json.notification
  );

  event.waitUntil(self.registration.showNotification(title, options));
});

/* --------------------------------------------------------------------------
 * 5. Notification Click Handler (Inline Reply + Deep Link + Mailto)
 * -------------------------------------------------------------------------- */
self.addEventListener("notificationclick", function (event) {
  const notification = event.notification;
  const data = (notification && notification.data) || {};
  notification.close();

  // Inline Reply from Pulse notification bar
  if (event.action === "reply" && event.reply && data.chatKey) {
    const replyText = String(event.reply).trim();
    if (!replyText) return;
    const isGrp = data.chatKey.startsWith("grp:");
    const id = data.chatKey.replace(/^(dm|grp):/, "");
    const fallbackUrl = isGrp
      ? `./messages.html?group=${encodeURIComponent(id)}`
      : `./messages.html`;

    event.waitUntil(
      queuePulseReply(data.chatKey, replyText, data.uid || "").then(() =>
        focusOrOpenClient(data.url || fallbackUrl, true)
      )
    );
    return;
  }

  const targetUrl = data.mailto || data.url || (data.chatKey ? "./messages.html" : "./index.html");
  event.waitUntil(focusOrOpenClient(targetUrl, false));
});

/* --------------------------------------------------------------------------
 * 6. Lifecycle: Install & Activate
 * -------------------------------------------------------------------------- */
self.addEventListener("install", function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS).catch(function () {
        // Ignore individual missing optional icons so SW still installs cleanly
        return Promise.resolve();
      });
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys.map(function (key) {
            if (key !== CACHE_NAME && key !== REPLY_QUEUE_CACHE) {
              return caches.delete(key);
            }
            return Promise.resolve();
          })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

/* --------------------------------------------------------------------------
 * 7. Fetch Strategy (Network-First for HTML/APIs, Cache Fallback for Offline)
 * -------------------------------------------------------------------------- */
self.addEventListener("fetch", function (event) {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  // Never intercept Firebase, Firestore, Auth, FCM, AI APIs, or cross-origin requests
  if (
    url.origin !== self.location.origin ||
    url.pathname.includes("/__sp_reply_queue/") ||
    url.pathname.endsWith("/sw.js")
  ) {
    return;
  }

  // HTML / navigation requests: Network first so updates reflect immediately
  if (req.mode === "navigate" || req.headers.get("accept")?.includes("text/html")) {
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(function () {
          return caches.match(req).then((hit) => hit || caches.match(/messages\.html/i.test(url.pathname) ? "./messages.html" : "./index.html"));
        })
    );
    return;
  }

  // Static local assets (icons, manifest, css/js): Cache first, update in background
  event.respondWith(
    caches.match(req).then(function (cached) {
      const networkFetch = fetch(req)
        .then(function (res) {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(function () {
          return cached;
        });
      return cached || networkFetch;
    })
  );
});

/* --------------------------------------------------------------------------
 * 8. Optional message channel from app pages
 * -------------------------------------------------------------------------- */
self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
