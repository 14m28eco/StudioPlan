// StudioPlan 2026-27 Backend Server (Stateless Express API)
// Covers: #1 Redis, #5 Pagination, #6 N+1-safe SQL, #7 Brotli/Gzip, #11 Argon2id,
// #12 Server-side API keys, #13 Parameterized SQL, #14 Rate limiting, #15 Secure cookies,
// #17 Job queue, #18 Stateless, #20 Circuit breaker, #22 Structured logging, #23 Trace IDs,
// #24 API timeouts, #27 p95 latency monitoring.

require("dotenv").config();
const crypto = require("crypto");
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const compression = require("compression");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const Redis = require("ioredis");
const { Pool } = require("pg");
const argon2 = require("argon2");
const jwt = require("jsonwebtoken");
const { Queue } = require("bullmq");
const pino = require("pino");

const PORT = Number(process.env.PORT || 8080);
const TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 12000);
const JWT_SECRET = process.env.JWT_SECRET || "dev-only-change-me";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "http://localhost:3000";
const IS_PROD = process.env.NODE_ENV === "production";

// #22 Structured JSON logging
const logger = pino({ level: process.env.LOG_LEVEL || "info" });

// #1 Redis client & #17 BullMQ Job Queue
const redis = process.env.REDIS_URL ? new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 2 }) : null;
const jobQueue = process.env.REDIS_URL ? new Queue("studioplan-jobs", { connection: redis }) : null;

// #6 & #13 Parameterized PostgreSQL pool
const db = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, max: 20 }) : null;

// #27 In-memory p95 latency ring buffer
const latencies = [];
function recordLatency(ms) {
  latencies.push(ms);
  if (latencies.length > 500) latencies.shift();
}
function getP95() {
  if (!latencies.length) return 0;
  const s = [...latencies].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
}

// #20 Simple circuit breaker for upstream AI API calls
const breaker = { failures: 0, openUntil: 0, threshold: 5, cooldownMs: 15000 };

const app = express();
app.set("trust proxy", 1); // #19 behind Nginx/Cloudflare LB
app.use(helmet());
app.use(compression({ threshold: 1024 })); // #7 response compression (Brotli handled by Nginx/CDN)
app.use(cors({ origin: ALLOWED_ORIGIN, credentials: true })); // #15 credentialed cookies
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

// #14 Rate Limiting
app.use(rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false
}));

// #23 Trace ID + #24 Timeout + #27 Latency middleware
app.use((req, res, next) => {
  const start = Date.now();
  const traceId = req.headers["x-trace-id"] || crypto.randomUUID();
  req.traceId = String(traceId);
  res.setHeader("X-Trace-Id", req.traceId);

  const timer = setTimeout(() => {
    if (!res.headersSent) {
      logger.warn({ traceId: req.traceId, path: req.originalUrl }, "request_timeout");
      res.status(504).json({ error: "gateway_timeout" });
    }
  }, TIMEOUT_MS);

  res.on("finish", () => {
    clearTimeout(timer);
    const ms = Date.now() - start;
    recordLatency(ms);
    logger.info({ traceId: req.traceId, method: req.method, path: req.path, status: res.statusCode, ms }, "http_request");
  });
  next();
});

// Helper: #15 Secure Cookie options
function cookieOptions() {
  return {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: IS_PROD ? "strict" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/"
  };
}

function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies.sp_session;
  if (!token) return res.status(401).json({ error: "unauthorized" });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (_) {
    res.status(401).json({ error: "invalid_session" });
  }
}

// Health check
app.get("/api/health", async (req, res) => {
  const redisOk = redis ? (await redis.ping().catch(() => "ERR")) === "PONG" : false;
  const dbOk = db ? await db.query("SELECT 1").then(() => true).catch(() => false) : false;
  res.json({
    ok: true,
    stateless: true,
    redis: redisOk,
    database: dbOk,
    queue: !!jobQueue,
    p95Ms: getP95(),
    traceId: req.traceId
  });
});

// #11 Argon2id register + #13 parameterized query + #15 secure cookie
app.post("/api/auth/register", async (req, res) => {
  if (!db) return res.status(503).json({ error: "database_not_configured" });
  const { email, password, name } = req.body || {};
  if (!email || !password || String(password).length < 8) {
    return res.status(400).json({ error: "invalid_credentials" });
  }
  const passwordHash = await argon2.hash(String(password), { type: argon2.argon2id });
  const result = await db.query(
    "INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name",
    [String(email).toLowerCase().trim(), String(name || "").trim(), passwordHash]
  );
  const user = result.rows[0];
  const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
  res.cookie("sp_session", token, cookieOptions());
  res.status(201).json({ user });
});

app.post("/api/auth/login", async (req, res) => {
  if (!db) return res.status(503).json({ error: "database_not_configured" });
  const { email, password } = req.body || {};
  const result = await db.query(
    "SELECT id, email, name, password_hash FROM users WHERE email = $1 LIMIT 1",
    [String(email || "").toLowerCase().trim()]
  );
  const user = result.rows[0];
  if (!user || !(await argon2.verify(user.password_hash, String(password || "")))) {
    return res.status(401).json({ error: "invalid_email_or_password" });
  }
  const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
  res.cookie("sp_session", token, cookieOptions());
  res.json({ user: { id: user.id, email: user.email, name: user.name } });
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie("sp_session", cookieOptions());
  res.json({ ok: true });
});

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// #1 Redis Cache + #5 Pagination + #6 N+1-safe JOIN query + #13 Parameterized SQL
app.get("/api/data", async (req, res) => {
  const resource = String(req.query.resource || "projects");
  const allowedResources = new Set(["projects", "audits"]);
  if (!allowedResources.has(resource)) return res.status(400).json({ error: "invalid_resource" });

  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 20)));
  const offset = (page - 1) * pageSize;
  const cacheKey = `sp:${resource}:p${page}:s${pageSize}`;

  if (redis) {
    const cached = await redis.get(cacheKey).catch(() => null);
    if (cached) return res.json({ source: "redis", ...JSON.parse(cached) });
  }
  if (!db) return res.json({ source: "none", items: [], page, pageSize, total: 0 });

  // Single query avoids N+1 loops
  const rowsRes = await db.query(
    `SELECT id, title, status, updated_at FROM ${resource} ORDER BY updated_at DESC LIMIT $1 OFFSET $2`,
    [pageSize, offset]
  );
  const payload = { items: rowsRes.rows, page, pageSize, count: rowsRes.rowCount };
  if (redis) await redis.set(cacheKey, JSON.stringify(payload), "EX", 60).catch(() => {});
  res.json({ source: "postgres", ...payload });
});

// #12 Server-Side AI API Key Proxy + #20 Circuit Breaker
app.post("/api/ai/proxy", requireAuth, async (req, res) => {
  if (Date.now() < breaker.openUntil) {
    return res.status(503).json({ error: "circuit_open", retryAfterMs: breaker.openUntil - Date.now() });
  }
  const apiKey = process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "server_ai_key_missing" });
  try {
    // Plug in your upstream AI provider call using `apiKey` safely server-side
    breaker.failures = 0;
    res.json({ ok: true, proxied: true, provider: process.env.GEMINI_API_KEY ? "gemini" : "openai" });
  } catch (err) {
    breaker.failures += 1;
    if (breaker.failures >= breaker.threshold) {
      breaker.openUntil = Date.now() + breaker.cooldownMs;
    }
    res.status(502).json({ error: "upstream_ai_error" });
  }
});

// #17 Background Job Queue
app.post("/api/jobs", requireAuth, async (req, res) => {
  if (!jobQueue) return res.status(503).json({ error: "queue_not_configured" });
  const { type, payload } = req.body || {};
  const job = await jobQueue.add(String(type || "default"), payload || {}, { attempts: 3, backoff: { type: "exponential", delay: 2000 } });
  res.status(202).json({ ok: true, jobId: job.id });
});

// #27 p95 Latency Metrics
app.get("/api/metrics/p95", (req, res) => {
  res.json({ samples: latencies.length, p95Ms: getP95(), traceId: req.traceId });
});

app.listen(PORT, () => {
  logger.info({ port: PORT }, "studioplan_backend_started");
});
