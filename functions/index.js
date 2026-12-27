const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();
const db = getFirestore();
const messaging = getMessaging();

const SITE_BASE = "https://14m28eco.github.io/StudioPlan";
const SILENT_KINDS = ["alien_notice", "call_log"];
const KIND_LABELS = { image: "Photo", video: "Video", voice: "Voice message", file: "File", location: "Location", code: "Code snippet" };

function cleanSenderName(raw) {
  const s = String(raw || "").trim();
  if (!s) return "New message";
  if (s.includes("@")) {
    return s.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim() || "New message";
  }
  return s;
}

// View-once and alien messages never show their content
function previewText(msg, max) {
  if (msg.ephemeral) return "New private message";
  return String(KIND_LABELS[msg.kind] || msg.text || "Sent an attachment").slice(0, max);
}

// Tokens live in users/{uid}/private/push; old fields are read until every device has moved
const userRef = (uid) => db.collection("users").doc(uid);
const pushRef = (uid) => userRef(uid).collection("private").doc("push");

async function collectUserTokens(uid) {
  const [pushSnap, userSnap] = await Promise.all([pushRef(uid).get(), userRef(uid).get()]);
  const push = pushSnap.data() || {};
  const old = userSnap.data() || {};
  const all = [...(push.tokens || []), ...(old.fcmTokens || []), old.fcmToken];
  return Array.from(new Set(all.filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim())));
}

async function pruneBadTokens(uid, tokens, responses) {
  const codes = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];
  const bad = tokens.filter((t, i) => codes.includes(responses[i].error?.code));
  if (!bad.length) return;
  await pushRef(uid).set({ tokens: FieldValue.arrayRemove(...bad) }, { merge: true }).catch(() => {});
  const old = (await userRef(uid).get()).data();
  if (!old || (!old.fcmToken && !old.fcmTokens)) return;
  const patch = { fcmTokens: FieldValue.arrayRemove(...bad) };
  if (bad.includes(old.fcmToken)) patch.fcmToken = FieldValue.delete();
  await userRef(uid).set(patch, { merge: true }).catch(() => {});
}

async function sendToUser(uid, p) {
  const tokens = await collectUserTokens(uid);
  if (!tokens.length) return;
  const resp = await messaging.sendEachForMulticast({
    tokens,
    data: {
      title: String(p.title || "StudioPlan"),
      body: String(p.body || ""),
      url: String(p.url || "./messages.html"),
      tag: String(p.tag || "sp-push"),
      renotify: "true",
      eventType: "message",
      chatKey: String(p.chatKey || ""),
      toUid: String(uid)
    },
    webpush: {
      headers: { Urgency: "high" },
      fcmOptions: { link: `${SITE_BASE}/${String(p.url || "messages.html").replace(/^\.\//, "")}` }
    },
    android: { priority: "high" }
  });
  await pruneBadTokens(uid, tokens, resp.responses);
}

// 1) Personal DM push notification trigger
exports.onNewDmMessage = onDocumentCreated("chats/{chatId}/messages/{msgId}", async (event) => {
  const msg = event.data?.data();
  if (!msg || !msg.senderUid || SILENT_KINDS.includes(msg.kind)) return;
  const senderUid = String(msg.senderUid);
  const chatId = event.params.chatId;
  const chat = (await db.collection("chats").doc(chatId).get()).data();
  if (!chat) return;
  const recipients = (chat.participants || []).filter((u) => u && u !== senderUid);
  const pm = (chat.participantMeta && chat.participantMeta[senderUid]) || {};
  const title = cleanSenderName(msg.senderName || pm.displayName || msg.senderEmail || pm.email);

  await Promise.all(recipients.map((uid) => sendToUser(uid, {
    title,
    body: previewText(msg, 180),
    url: `./messages.html?chat=${encodeURIComponent(senderUid)}`,
    tag: `sp-msg-dm:${chatId}`,
    chatKey: `dm:${chatId}`
  })));
});

// 2) Group chat push notification trigger
exports.onNewGroupMessage = onDocumentCreated("groups/{groupId}/messages/{msgId}", async (event) => {
  const msg = event.data?.data();
  if (!msg || !msg.senderUid || SILENT_KINDS.includes(msg.kind)) return;
  const groupId = event.params.groupId;
  const grp = (await db.collection("groups").doc(groupId).get()).data();
  if (!grp) return;
  const recipients = (grp.members || []).filter((u) => u && u !== msg.senderUid);
  const body = `${cleanSenderName(msg.senderName || msg.senderEmail)}: ${previewText(msg, 160)}`;

  await Promise.all(recipients.map((uid) => sendToUser(uid, {
    title: `#${grp.name || groupId}`,
    body,
    url: `./messages.html?group=${encodeURIComponent(groupId)}`,
    tag: `sp-msg-grp:${groupId}`,
    chatKey: `grp:${groupId}`
  })));
});
