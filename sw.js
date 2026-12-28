/* StudioPlan + Pulse Unified Service Worker (sw.js)
 * Works with:
 *   - StudioPlan Main App (index.html)
 *   - Pulse Chat App (messages.html)
 * Firebase SDK: 10.14.1 (compat)
 *
 * Updates (v7):
 *   - Inline reply sends silently via Firestore REST API (no forced app open)
 *   - Incoming DM & Group call notifications with Accept / Reject actions
 *   - Background Reject cuts call via Firestore REST API without opening the app
 *   - Respects silent / vibrate / sound mode flags
 */

const CACHE_NAME = "studioplan-pwa-v7";
const REPLY_QUEUE_CACHE = "sp-reply-queue";
const AUTH_CACHE = "sp-auth-state";
const AUTH_CACHE_KEY = "./__sp_auth_state";

const FIREBASE_PROJECT_ID = "gen-lang-client-0554388181";
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./messages.html",
  "./manifest.json",
  "./icon-192.png",
  "./badge-96.png",
  "./favicon-32.png"
];

/* 1. Firebase Cloud Messaging Setup (Background Push) */
let messaging = null;
try {
  importScripts(
    "https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js",
    "https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js"
  );

  const SP_FIREBASE_CONFIG = {
    apiKey: "AIzaSyCQvgAn10p8CZu5x4odpHkdFF_zFwnItlA",
    authDomain: "gen-lang-client-0554388181.firebaseapp.com",
    projectId: FIREBASE_PROJECT_ID,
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

/* 2. Helpers: URL, Auth State Cache, Firestore REST & Notification Builder */
function normalizeUrl(rawUrl, fallback) {
  const fb = fallback || "./index.html";
  if (!rawUrl || typeof rawUrl !== "string") return fb;
  const trimmed = rawUrl.trim();
  if (/^mailto:/i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("./") || trimmed.startsWith("/")) return trimmed;
  return "./" + trimmed.replace(/^\/+/, "");
}

function isCallEvent(data) {
  const eventType = String((data && (data.eventType || data.type)) || "").toLowerCase();
  return (
    eventType === "call" ||
    eventType === "dm_call" ||
    eventType === "group_call" ||
    eventType === "incoming_call" ||
    data.isCall === true ||
    data.isCall === "true" ||
    !!data.callId
  );
}

function buildNotificationOptions(payloadData, notifObj) {
  const data = payloadData || {};
  const n = notifObj || {};
  const eventType = String(data.eventType || data.type || "general");
  const isCall = isCallEvent(data);
  const isGroupCall =
    eventType.toLowerCase() === "group_call" ||
    (isCall && typeof data.chatKey === "string" && data.chatKey.startsWith("grp:"));
  const isMessage = !isCall && (eventType === "message" || !!data.chatKey);
  const defaultUrl = isMessage || isCall ? "./messages.html" : "./index.html";
  const targetUrl = normalizeUrl(data.mailto || data.url || data.click_action, defaultUrl);

  const title = String(
    n.title ||
      data.title ||
      (isCall
        ? isGroupCall
          ? "Pulse — Group Call"
          : "Pulse — Incoming Call"
        : isMessage
          ? "Pulse — New Message"
          : "StudioPlan")
  );
  const body = String(n.body || data.body || data.message || (isCall ? "Tap Accept or Reject" : ""));

  const tag =
    data.tag ||
    (isCall && (data.callId || data.chatKey) ? "sp-call-" + (data.callId || data.chatKey) : undefined) ||
    (isMessage && data.chatKey ? "sp-msg-" + data.chatKey : undefined) ||
    ("sp-" + eventType + "-" + (data.uid || data.taskId || Date.now()));

  // Respect explicit sound mode if sent ("silent" | "vibrate" | "sound")
  const soundMode = String(data.soundMode || data.mode || "sound").toLowerCase();

  const options = {
    body: body,
    icon: n.icon || data.icon || "./icon-192.png",
    badge: n.badge || data.badge || "./badge-96.png",
    tag: tag,
    renotify: true,
    requireInteraction: isCall || eventType === "invite_blocked" || eventType === "invite_removed",
    data: {
      url: targetUrl,
      mailto: data.mailto || "",
      eventType: isCall ? (isGroupCall ? "group_call" : "call") : eventType,
      chatKey: data.chatKey || "",
      uid: data.uid || data.toUid || "",
      callId: data.callId || "",
      callCollection: data.callCollection || (isGroupCall ? "groups" : "calls"),
      groupId: data.groupId || "",
      isCall: isCall,
      isGroupCall: isGroupCall,
      soundMode: soundMode
    }
  };

  if (soundMode === "silent") {
    options.silent = true;
  } else if (soundMode === "vibrate") {
    options.silent = true;
    options.vibrate = isCall ? [350, 150, 350, 150, 350] : [180, 90, 180];
  } else if (isCall) {
    options.silent = false;
    options.vibrate = [450, 200, 450, 200, 450];
  }

  // Action buttons
  if (isCall) {
    options.actions = [
      { action: "accept_call", title: "Accept" },
      { action: "reject_call", title: "Reject" }
    ];
  } else if (isMessage && data.chatKey) {
    options.actions = [
      { action: "reply", type: "text", title: "Reply", placeholder: "Type a reply..." }
    ];
  }

  return { title, options };
}

async function saveAuthState(authObj) {
  if (!authObj || !authObj.idToken) return;
  try {
    const cache = await caches.open(AUTH_CACHE);
    const key = new URL(AUTH_CACHE_KEY, self.location.href).href;
    await cache.put(
      key,
      new Response(JSON.stringify(authObj), {
        headers: { "Content-Type": "application/json" }
      })
    );
  } catch (err) {
    console.warn("[sw.js] Could not cache auth state:", err);
  }
}

async function loadAuthState() {
  try {
    const cache = await caches.open(AUTH_CACHE);
    const key = new URL(AUTH_CACHE_KEY, self.location.href).href;
    const res = await cache.match(key);
    if (!res) return null;
    const auth = await res.json();
    if (!auth || !auth.idToken) return null;
    return auth;
  } catch (_) {
    return null;
  }
}

async function notifyOpenPulseClients(message) {
  try {
    const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    let notified = false;
    for (const c of clientList) {
      if (/messages\.html/i.test(c.url || "")) {
        c.postMessage(message);
        notified = true;
      }
    }
    return notified;
  } catch (_) {
    return false;
  }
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

/* Send reply directly via Firestore REST API without opening/focusing the app */
async function sendPulseReplyDirect(chatKey, replyText, fallbackUid) {
  const auth = await loadAuthState();
  const isTokenFresh = auth && auth.idToken && (!auth.expiresAt || auth.expiresAt > Date.now() + 15000);

  if (!isTokenFresh) {
    return false;
  }

  const isGrp = chatKey.startsWith("grp:");
  const docId = chatKey.replace(/^(dm|grp):/, "");
  if (!docId) return false;

  const col = isGrp ? "groups" : "chats";
  const senderUid = String(auth.uid || fallbackUid || "");
  const senderName = String(auth.name || auth.displayName || "User");
  const nowIso = new Date().toISOString();

  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + auth.idToken
  };

  // 1. Add message document
  const msgBody = {
    fields: {
      text: { stringValue: replyText },
      type: { stringValue: "text" },
      senderUid: { stringValue: senderUid },
      senderName: { stringValue: senderName },
      createdAt: { timestampValue: nowIso },
      viaNotification: { booleanValue: true }
    }
  };

  const msgRes = await fetch(
    `${FIRESTORE_BASE}/${col}/${encodeURIComponent(docId)}/messages`,
    {
      method: "POST",
      headers: headers,
      body: JSON.stringify(msgBody)
    }
  );

  if (!msgRes.ok) {
    throw new Error("Firestore message POST failed: " + msgRes.status);
  }

  // 2. Update parent chat/group summary fields
  const patchUrl =
    `${FIRESTORE_BASE}/${col}/${encodeURIComponent(docId)}` +
    `?updateMask.fieldPaths=lastMessage` +
    `&updateMask.fieldPaths=lastSenderUid` +
    `&updateMask.fieldPaths=lastSenderName` +
    `&updateMask.fieldPaths=lastMessageAt` +
    `&updateMask.fieldPaths=updatedAt`;

  const patchBody = {
    fields: {
      lastMessage: { stringValue: replyText },
      lastSenderUid: { stringValue: senderUid },
      lastSenderName: { stringValue: senderName },
      lastMessageAt: { timestampValue: nowIso },
      updatedAt: { timestampValue: nowIso }
    }
  };

  await fetch(patchUrl, {
    method: "PATCH",
    headers: headers,
    body: JSON.stringify(patchBody)
  }).catch(() => {});

  return true;
}

/* Reject incoming DM or Group call in background without opening the app */
async function rejectCallInBackground(data) {
  // Always inform any already-open Pulse tab silently (no focus/open)
  await notifyOpenPulseClients({
    type: "SP_CALL_ACTION",
    action: "reject",
    callId: data.callId || "",
    chatKey: data.chatKey || "",
    groupId: data.groupId || "",
    isGroupCall: !!data.isGroupCall
  });

  const auth = await loadAuthState();
  const isTokenFresh = auth && auth.idToken && (!auth.expiresAt || auth.expiresAt > Date.now() + 15000);
  if (!isTokenFresh) return false;

  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + auth.idToken
  };
  const nowIso = new Date().toISOString();

  // DM Call rejection (if callId provided)
  if (data.callId && !data.isGroupCall) {
    const col = data.callCollection || "calls";
    const patchUrl =
      `${FIRESTORE_BASE}/${encodeURIComponent(col)}/${encodeURIComponent(data.callId)}` +
      `?updateMask.fieldPaths=status` +
      `&updateMask.fieldPaths=endedAt` +
      `&updateMask.fieldPaths=rejectedBy`;

    const patchBody = {
      fields: {
        status: { stringValue: "rejected" },
        endedAt: { timestampValue: nowIso },
        rejectedBy: { stringValue: String(auth.uid || data.uid || "") }
      }
    };

    const res = await fetch(patchUrl, {
      method: "PATCH",
      headers: headers,
      body: JSON.stringify(patchBody)
    });
    return res.ok;
  }

  return true;
}

async function focusOrOpenClient(targetUrl, shouldFlushReplies) {
  if (/^mailto:/i.test(targetUrl)) {
    return self.clients.openWindow(targetUrl);
  }

  const resolvedTarget = new URL(targetUrl || "./index.html", self.location.href).href;
  const isPulseTarget = /messages\.html/i.test(resolvedTarget);

  const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });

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

/* 3. FCM Background Message Handler */
if (messaging) {
  messaging.onBackgroundMessage(function (payload) {
    const p = payload || {};
    const { title, options } = buildNotificationOptions(p.data, p.notification);
    return self.registration.showNotification(title, options);
  });
}

/* 4. Generic Web Push Fallback */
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

/* 5. Notification Click Handler (Silent Inline Reply + Call Accept/Reject + Deep Link) */
self.addEventListener("notificationclick", function (event) {
  const notification = event.notification;
  const data = (notification && notification.data) || {};
  notification.close();

  // A) Inline Reply — SEND SILENTLY IN BACKGROUND (DO NOT open/focus the app!)
  if (event.action === "reply" && event.reply && data.chatKey) {
    const replyText = String(event.reply).trim();
    if (!replyText) return;

    event.waitUntil(
      (async () => {
        try {
          const sentDirectly = await sendPulseReplyDirect(data.chatKey, replyText, data.uid || "");
          if (sentDirectly) {
            // Silently notify any already-open Pulse tab without focusing it
            await notifyOpenPulseClients({ type: "SP_REPLY_SENT", chatKey: data.chatKey });
            return;
          }
        } catch (err) {
          console.warn("[sw.js] Direct REST reply failed, queueing:", err);
        }

        // Fallback: queue reply and trigger open tab silently (still DO NOT open app)
        await queuePulseReply(data.chatKey, replyText, data.uid || "");
        const hadOpenTab = await notifyOpenPulseClients({ type: "SP_FLUSH_REPLIES" });
        if (!hadOpenTab) {
          await self.registration.showNotification("Reply saved", {
            body: "Offline/session expired — will send automatically when you open Pulse.",
            icon: "./icon-192.png",
            badge: "./badge-96.png",
            tag: "sp-reply-queued-" + data.chatKey,
            silent: true
          }).catch(() => {});
        }
      })()
    );
    return;
  }

  // B) Call Reject — CUT CALL IN BACKGROUND (DO NOT open/focus the app!)
  if (event.action === "reject_call") {
    event.waitUntil(rejectCallInBackground(data));
    return;
  }

  // C) Call Accept — WebRTC needs app window for microphone/audio
  if (event.action === "accept_call") {
    const base = new URL(data.url || "./messages.html", self.location.href);
    base.searchParams.set("acceptCall", "1");
    if (data.callId) base.searchParams.set("callId", data.callId);
    if (data.chatKey) base.searchParams.set("chatKey", data.chatKey);
    event.waitUntil(focusOrOpenClient(base.href, false));
    return;
  }

  // D) Normal notification tap -> open/focus target page
  const targetUrl = data.mailto || data.url || (data.chatKey ? "./messages.html" : "./index.html");
  event.waitUntil(focusOrOpenClient(targetUrl, false));
});

/* 6. Lifecycle: Install & Activate */
self.addEventListener("install", function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS).catch(function () {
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
            if (key !== CACHE_NAME && key !== REPLY_QUEUE_CACHE && key !== AUTH_CACHE) {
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

/* 7. Fetch Strategy (Network-First for HTML, Cache Fallback for Offline) */
self.addEventListener("fetch", function (event) {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  if (
    url.origin !== self.location.origin ||
    url.pathname.includes("/__sp_reply_queue/") ||
    url.pathname.includes("/__sp_auth_state") ||
    url.pathname.endsWith("/sw.js")
  ) {
    return;
  }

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
          return caches
            .match(req)
            .then((hit) => hit || caches.match(/messages\.html/i.test(url.pathname) ? "./messages.html" : "./index.html"));
        })
    );
    return;
  }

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

/* 8. Message Channel from App Pages */
self.addEventListener("message", function (event) {
  const msg = event.data || {};
  if (msg.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (msg.type === "SP_SYNC_AUTH" && msg.auth) {
    event.waitUntil(saveAuthState(msg.auth));
  }
});
