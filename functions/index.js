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

async function collectUserTokens(uid) {
  const snap = await db.collection("users").doc(uid).get();
  if (!snap.exists) return [];
  const data = snap.data() || {};
  const all = [...(Array.isArray(data.fcmTokens) ? data.fcmTokens : []), data.fcmToken];
  return Array.from(new Set(all.filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim())));
}

async function pruneBadTokens(uid, tokens, responses) {
  const codes = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];
  const bad = tokens.filter((t, i) => codes.includes(responses[i].error?.code));
  if (!bad.length) return;
  const userRef = db.collection("users").doc(uid);
  const patch = { fcmTokens: FieldValue.arrayRemove(...bad) };
  const snap = await userRef.get();
  if (snap.exists && bad.includes((snap.data() || {}).fcmToken)) patch.fcmToken = FieldValue.delete();
  await userRef.set(patch, { merge: true }).catch(() => {});
}

async function sendToUser(uid, p) {
  const tokens = await collectUserTokens(uid);
  if (!tokens.length) return;
  const resp = await messaging.sendEachForMulticast({
    tokens,
