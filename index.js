const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
initializeApp();

async function push(event, isGroup) {
  const m = event.data.data();
  if (["alien_notice", "call_log"].includes(m.kind)) return;
  const db = getFirestore();
  const id = event.params.id;
  const chat = (await db.collection(isGroup ? "groups" : "chats").doc(id).get()).data() || {};
  const to = ((isGroup ? chat.members : chat.participants) || []).filter((u) => u !== m.senderUid);
  const labels = { image: "Photo", video: "Video", voice: "Voice message", file: "File", location: "Location" };
  const text = m.ephemeral ? "New private message" : (labels[m.kind] || String(m.text || "New message").slice(0, 120));

  await Promise.all(to.map(async (uid) => {
    const ref = db.collection("users").doc(uid);
    const tokens = ((await ref.get()).data() || {}).fcmTokens || [];
    if (!tokens.length) return;
    const res = await getMessaging().sendEachForMulticast({
      tokens,
      data: {
        eventType: "message",
        chatKey: (isGroup ? "grp:" : "dm:") + id,
        tag: "sp-msg-" + (isGroup ? "grp:" : "dm:") + id,
        title: isGroup ? "#" + (chat.name || "group") : (m.senderName || "New message"),
        body: isGroup ? (m.senderName || "Member") + ": " + text : text,
        url: "./messages.html?" + (isGroup ? "group=" + id : "chat=" + m.senderUid),
        toUid: uid
      },
      webpush: { headers: { Urgency: "high" } }
    });
    const dead = tokens.filter((t, i) => res.responses[i].error?.code === "messaging/registration-token-not-registered");
    if (dead.length) await ref.update({ fcmTokens: FieldValue.arrayRemove(...dead) });
  }));
}

exports.pushDm = onDocumentCreated("chats/{id}/messages/{mid}", (e) => push(e, false));
exports.pushGroup = onDocumentCreated("groups/{id}/messages/{mid}", (e) => push(e, true));
