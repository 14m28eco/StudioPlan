/* StudioPlan + Pulse sw.js (v11) */
const CACHE_NAME = "studioplan-pwa-v11";
const CORE = ["./", "./index.html", "./messages.html", "./manifest.json", "./icon-192.png", "./badge-96.png", "./favicon-32.png"];

let messaging = null;
try {
  importScripts("https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js",
    "https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js");
  firebase.initializeApp({
    apiKey: "AIzaSyCQvgAn10p8CZu5x4odpHkdFF_zFwnItlA",
    authDomain: "gen-lang-client-0554388181.firebaseapp.com",
    projectId: "gen-lang-client-0554388181",
    storageBucket: "gen-lang-client-0554388181.firebasestorage.app",
    messagingSenderId: "203193137344",
    appId: "1:203193137344:web:ce1fdae6534efa40899525"
  });
  messaging = firebase.messaging();
} catch (err) { console.warn("[sw] messaging:", err); }

const C_KEY = "AIzaSyCQvgAn10p8CZu5x4odpHkdFF_zFwnItlA";
const C_DB = "https://firestore.googleapis.com/v1/projects/gen-lang-client-0554388181/databases/(default)/documents/";
const C_PUSH = "https://script.google.com/macros/s/AKfycbzl45BIq_UkfXXPdZNaUmICzJbsgHu-YdSyMJ8gNtk9rEQ7OzNugGTeGa-PnnU91F9z/exec";
const C_AUTH = () => new URL("./__sp_auth_state2", self.location.href).href;

self.addEventListener("message", (e) => {
  if (!e.data || e.data.type !== "SP_SYNC_AUTH2") return;
  e.waitUntil(caches.open("sp-auth-state").then((c) => e.data.auth
    ? c.put(C_AUTH(), new Response(JSON.stringify(e.data.auth)))
    : c.delete(C_AUTH())));
});

async function cAuth() {
  const hit = await (await caches.open("sp-auth-state")).match(C_AUTH());
  if (!hit) throw new Error("no auth");
  const a = await hit.json();
  const r = await fetch("https://securetoken.googleapis.com/v1/token?key=" + C_KEY, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: a.refreshToken })
  });
  if (!r.ok) throw new Error("token " + r.status);
  a.token = (await r.json()).id_token;
  return a;
}

const S = (v) => ({ stringValue: String(v) });
const N = (v) => ({ integerValue: String(v) });

async function cFs(a, path, method, fields) {
  let url = C_DB + path;
  if (method === "PATCH") url += "?currentDocument.exists=true&" + Object.keys(fields).map((k) => "updateMask.fieldPaths=" + k).join("&");
  const r = await fetch(url, {
    method: method || "GET",
    headers: { Authorization: "Bearer " + a.token, "Content-Type": "application/json" },
    body: fields ? JSON.stringify({ fields }) : undefined
  });
  if (!r.ok) throw new Error("firestore " + r.status);
  return r.json();
}

async function cReply(chatKey, text) {
  const a = await cAuth();
  const col = chatKey.startsWith("grp:") ? "groups" : "chats";
  const id = chatKey.replace(/^(dm|grp):/, "");
  const path = col + "/" + encodeURIComponent(id);
  const chat = (await cFs(a, path)).fields || {};
  const now = Date.now();
  const msg = {
    kind: S("text"), text: S(text), senderUid: S(a.uid), senderName: S(a.name), senderEmail: S(a.email),
    createdAt: N(now), reactions: { mapValue: {} }, seenBy: { arrayValue: { values: [S(a.uid)] } }
  };
  const alien = col === "chats" && chat.alienMode && chat.alienMode.booleanValue;
  if (alien) msg.ephemeral = { mapValue: { fields: {
    mode: S("message"), ttlSec: N(10), openedByPeer: { booleanValue: false }, consumed: { booleanValue: false }, expiresAtMs: N(0)
  } } };
  await cFs(a, path + "/messages", "POST", msg);
  /* message save ho gaya: aage fail ho to dobara na bheje */
  try {
    await cFs(a, path, "PATCH", {
      lastMessage: S(alien ? "New private message" : text.slice(0, 90)),
      lastSenderUid: S(a.uid), lastSenderName: S(a.name), lastMessageAt: N(now), updatedAt: N(now)
    });
    await fetch(C_PUSH, { method: "POST", mode: "no-cors", body: JSON.stringify({ idToken: a.token, col, id }) });
  } catch (err) { console.warn("[sw-call] push:", err); }
}

async function cReject(d) {
  if (d.isGroupCall || !d.callId) return;
  const a = await cAuth();
  const path = "calls/" + encodeURIComponent(d.callId);
  const f = (await cFs(a, path)).fields || {};
  if (f.status && f.status.stringValue === "ringing") await cFs(a, path, "PATCH", { status: S("ended"), endedAt: N(Date.now()) });
}

self.addEventListener("notificationclick", (e) => {
  const act = e.action;
  if (!["reply", "reject_call", "accept_call"].includes(act)) return;
  e.stopImmediatePropagation();
  const n = e.notification, d = n.data || {};
  n.close();
  const note = (title, body) => self.registration.showNotification(title, { body, icon: "./icon-192.png", tag: "sp-note-" + d.chatKey });

  if (act === "accept_call") {
    const u = new URL(d.url || "./messages.html", self.location.href);
    u.searchParams.set("acceptCall", "1");
    e.waitUntil(focusOrOpenClient(u.href));
  } else if (act === "reject_call") {
    e.waitUntil(cReject(d).catch(() => note("Call cut nahi hui", "Pulse khol kar dekhein.")));
  } else {
    const text = String(e.reply || "").trim();
    if (!text) { e.waitUntil(note("Reply khali aaya", "Message nahi gaya.")); return; }
    e.waitUntil(cReply(d.chatKey, text).catch(async () => {
      await queuePulseReply(d.chatKey, text, "");
      await notifyOpenPulseClients({ type: "SP_FLUSH_REPLIES" });
      await note("Reply save ho gaya", "Abhi nahi gaya. Pulse kholne par jayega.");
    }));
  }
});

/* Notification banana */
const MODE_KEY = () => new URL("./__sp_auth_state_mode", self.location.href).href;
self.addEventListener("message", (e) => {
  if (!e.data || e.data.type !== "SP_RING_MODE") return;
  e.waitUntil(caches.open("sp-auth-state").then((c) => c.put(MODE_KEY(), new Response(e.data.mode))));
});

/* app band ho tab bhi: push phone tak pahuncha = double tick */
async function cDelivered(chatKey) {
  const a = await cAuth();
  const path = (chatKey.startsWith("grp:") ? "groups/" : "chats/") + encodeURIComponent(chatKey.replace(/^(dm|grp):/, ""));
  const last = (await cFs(a, path)).fields?.lastMessageAt;
  if (!last) return;
  const r = await fetch(C_DB + path + "?currentDocument.exists=true&updateMask.fieldPaths=" + encodeURIComponent("deliveredAt.`" + a.uid + "`"), {
    method: "PATCH",
    headers: { Authorization: "Bearer " + a.token, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { deliveredAt: { mapValue: { fields: { [a.uid]: last } } } } })
  });
  if (!r.ok) throw new Error("delivered " + r.status);
}

async function show(data, n) {
  const d = data || {}; n = n || {};
  const type = String(d.eventType || d.type || "general");
  const isCall = ["call", "dm_call", "group_call", "incoming_call"].includes(type) || !!d.callId;
  const isGroupCall = type === "group_call";
  const isMsg = type === "message" && !!d.chatKey;
  const marked = isMsg && cDelivered(d.chatKey).catch((e) => console.warn("[sw] delivery:", e));
  const o = {
    body: String(n.body || d.body || d.message || ""),
    icon: d.icon || "./icon-192.png",
    badge: d.badge || "./badge-96.png",
    tag: d.tag || (d.chatKey ? "sp-msg-" + d.chatKey : "sp-" + type + "-" + Date.now()),
    renotify: true,
    requireInteraction: isCall || type === "invite_blocked" || type === "invite_removed",
    data: {
      url: d.url || d.click_action || (isMsg || isCall ? "./messages.html" : "./index.html"),
      mailto: d.mailto || "", chatKey: d.chatKey || "", callId: d.callId || "",
      groupId: d.groupId || "", isGroupCall
    }
  };
  const hit = await (await caches.open("sp-auth-state")).match(MODE_KEY());
  const mode = hit ? await hit.text() : "ring";
  /* ring mode: sound aur vibration phone ki setting se */
  if (mode === "silent") o.silent = true;
  if (isCall) {
    if (mode !== "silent") o.vibrate = [450, 200, 450, 200, 450];
    o.actions = [{ action: "accept_call", title: "Accept" }, { action: "reject_call", title: "Reject" }];
  } else if (isMsg) {
    o.actions = [{ action: "reply", type: "text", title: "Reply", placeholder: "Type a reply..." }];
  }
  const title = String(n.title || d.title || "StudioPlan");
  await self.registration.showNotification(title, o);
  await marked;
  if (!isCall || mode === "silent") return;
  /* notification hatne tak baar baar alert (lagbhag 30 second) */
  for (let i = 0; i < 7; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const open = await self.registration.getNotifications({ tag: o.tag });
    if (!open.some((x) => x.actions && x.actions.some((a) => a.action === "accept_call"))) return;
    await self.registration.showNotification(title, o);
  }
}

if (messaging) messaging.onBackgroundMessage((p) => show(p.data, p.notification));

self.addEventListener("push", (e) => {
  if (!e.data) return;
  let j;
  try { j = e.data.json(); } catch (_) { j = { data: { body: e.data.text() } }; }
  if (messaging && (j.from || j.fcmMessageId)) {
    /* StudioPlan khuli ho par Pulse nahi: Firebase call ki notification nahi dikhata, hum dikhayenge */
    const d = j.data || {};
    if (d.eventType !== "call" && d.eventType !== "group_call") return;
    e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const seen = list.filter((c) => c.visibilityState === "visible");
      if (seen.length && !seen.some((c) => /messages\.html/i.test(c.url))) return show(d);
    }));
    return;
  }
  e.waitUntil(show(j.data || j, j.notification));
});

async function queuePulseReply(chatKey, text, uid) {
  const c = await caches.open("sp-reply-queue");
  const key = new URL("./__sp_reply_queue/" + Date.now(), self.location.href).href;
  await c.put(key, new Response(JSON.stringify({ chatKey, text, uid, ts: Date.now() })));
}

async function notifyOpenPulseClients(msg) {
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  list.filter((c) => /messages\.html/i.test(c.url)).forEach((c) => c.postMessage(msg));
}

async function focusOrOpenClient(target) {
  if (/^mailto:/i.test(target)) return self.clients.openWindow(target);
  const url = new URL(target, self.location.href).href;
  const pulse = /messages\.html/i.test(url);
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const m = list.find((c) => /messages\.html/i.test(c.url) === pulse);
  if (m) {
    try {
      await m.focus();
      if (m.url !== url) {
        if (pulse) m.postMessage({ type: "SP_OPEN_CHAT", url });
        else await m.navigate(url).catch(() => {});
      }
      return;
    } catch (_) {}
  }
  return self.clients.openWindow(url);
}

/* Notification par seedha tap */
self.addEventListener("notificationclick", (e) => {
  if (e.action) return;
  e.notification.close();
  const d = e.notification.data || {};
  e.waitUntil(focusOrOpenClient(d.mailto || d.url || "./index.html"));
});

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(CORE).catch(() => {})));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => ![CACHE_NAME, "sp-reply-queue", "sp-auth-state"].includes(k)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin ||
      /__sp_reply_queue|__sp_auth_state|\/sw\.js$/.test(url.pathname)) return;
  const net = () => fetch(req).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  });
  if (req.mode === "navigate" || (req.headers.get("accept") || "").includes("text/html")) {
    e.respondWith(net().catch(() => caches.match(req).then((hit) =>
      hit || caches.match(/messages\.html/i.test(url.pathname) ? "./messages.html" : "./index.html"))));
  } else {
    e.respondWith(caches.match(req).then((hit) => {
      const fresh = net().catch(() => hit);
      return hit || fresh;
    }));
  }
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});
