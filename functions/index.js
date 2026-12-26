const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();
const db = getFirestore();
const messaging = getMessaging();

const SITE_BASE = "https://14m28eco.github.io/StudioPlan";

function cleanSenderName(raw) {
  const s = String(raw || "").trim();
  if (!s) return "New message";
  if (s.includes("@")) {
    return s
      .split("@")[0]
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || "New message";
  }
  return s;
}

async function collectUserTokens(uid) {
  const snap = await db.collection("users").doc(uid).get();
  if (!snap.exists) return [];
  const data = snap.data() || {};
  const set = new Set();
  if (Array.isArray(data.fcmTokens)) {
    data.fcmTokens.forEach((t) => {
      if (typeof t === "string" && t.trim()) set.add(t.trim());
    });
  }
  if (typeof data.fcmToken === "string" && data.fcmToken.trim()) {
    set.add(data.fcmToken.trim());
  }
  return Array.from(set);
}

async function pruneBadTokens(uid, tokens, responses) {
  const bad = [];
  responses.forEach((res, i) => {
    if (!res.success && res.error) {
      const code = res.error.code || "";
      if (
        code === "messaging/registration-token-not-registered" ||
        code === "messaging/invalid-registration-token"
      ) {
        bad.push(tokens[i]);
      }
    }
  });
  if (!bad.length) return;
  const userRef = db.collection("users").doc(uid);
  const patch = {
    fcmTokens: FieldValue.arrayRemove(...bad)
  };
  const snap = await userRef.get();
  if (snap.exists && bad.includes((snap.data() || {}).fcmToken)) {
    patch.fcmToken = FieldValue.delete();
  }
  await userRef.set(patch, { merge: true }).catch(() => {});
}

async function sendToUser(uid, payloadData) {
  const tokens = await collectUserTokens(uid);
  if (!tokens.length) return;

  const message = {
    tokens,
    data: {
      title: String(payloadData.title || "StudioPlan"),
      body: String(payloadData.body || ""),
      url: String(payloadData.url || "./messages.html"),
      tag: String(payloadData.tag || "sp-push"),
      renotify: "true",
      eventType: "message",
      chatKey: String(payloadData.chatKey || "")
    },
    webpush: {
      headers: { Urgency: "high" },
      fcmOptions: {
        link: `${SITE_BASE}/${String(payloadData.url || "messages.html").replace(/^\.\//, "")}`
      }
    },
    android: { priority: "high" }
  };

  const resp = await messaging.sendEachForMulticast(message);
  await pruneBadTokens(uid, tokens, resp.responses);
}

// 1) Personal DM push notification trigger
exports.onNewDmMessage = onDocumentCreated(
  "chats/{chatId}/messages/{msgId}",
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const msg = snap.data() || {};
    const senderUid = String(msg.senderUid || "");
    if (!senderUid) return;

    const chatId = event.params.chatId;
    const chatSnap = await db.collection("chats").doc(chatId).get();
    if (!chatSnap.exists) return;
    const chat = chatSnap.data() || {};
    const participants = Array.isArray(chat.participants) ? chat.participants : [];
    const recipients = participants.filter((u) => u && u !== senderUid);
    if (!recipients.length) return;

    const pm = (chat.participantMeta && chat.participantMeta[senderUid]) || {};
    const senderName = cleanSenderName(
      msg.senderName || pm.displayName || msg.senderEmail || pm.email
    );
    const body = String(msg.text || "Sent an attachment").slice(0, 180);

    await Promise.all(
      recipients.map((uid) =>
        sendToUser(uid, {
          title: senderName,
          body,
          url: `./messages.html?chat=${encodeURIComponent(senderUid)}`,
          tag: `dm:${chatId}`,
          chatKey: `dm:${chatId}`
        })
      )
    );
  }
);

// 2) Group chat push notification trigger
exports.onNewGroupMessage = onDocumentCreated(
  "groups/{groupId}/messages/{msgId}",
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const msg = snap.data() || {};
    const senderUid = String(msg.senderUid || "");
    if (!senderUid) return;

    const groupId = event.params.groupId;
    const grpSnap = await db.collection("groups").doc(groupId).get();
    if (!grpSnap.exists) return;
    const grp = grpSnap.data() || {};
    const members = Array.isArray(grp.members) ? grp.members : [];
    const recipients = members.filter((u) => u && u !== senderUid);
    if (!recipients.length) return;

    const senderName = cleanSenderName(msg.senderName || msg.senderEmail);
    const groupTitle = `#${grp.name || groupId}`;
    const body = `${senderName}: ${String(msg.text || "Sent an attachment").slice(0, 160)}`;

    await Promise.all(
      recipients.map((uid) =>
        sendToUser(uid, {
          title: groupTitle,
          body,
          url: `./messages.html?group=${encodeURIComponent(groupId)}`,
          tag: `grp:${groupId}`,
          chatKey: `grp:${groupId}`
        })
      )
    );
  }
);
