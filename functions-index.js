// Firebase Cloud Functions Adapter (optional bridge for StudioPlan's existing Firebase project)
const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");

exports.apiHealth = onRequest({ cors: true, timeoutSeconds: 12 }, (req, res) => {
  logger.info("studioplan_health_check", { path: req.path });
  res.json({ ok: true, runtime: "firebase-cloud-functions", stateless: true });
});

exports.aiProxy = onRequest({ cors: true, timeoutSeconds: 12, secrets: ["GEMINI_API_KEY"] }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  res.json({ ok: true, proxied: true, hasKey: !!process.env.GEMINI_API_KEY });
});
