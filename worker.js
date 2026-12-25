// #17 Background Job Queue Worker (BullMQ)
require("dotenv").config();
const { Worker } = require("bullmq");
const Redis = require("ioredis");
const pino = require("pino");

const logger = pino({ level: process.env.LOG_LEVEL || "info" });
const connection = new Redis(process.env.REDIS_URL || "redis://redis:6379", { maxRetriesPerRequest: null });

const worker = new Worker(
  "studioplan-jobs",
  async (job) => {
    logger.info({ jobId: job.id, type: job.name }, "job_started");
    // Handle heavy PDF/export/audit work asynchronously here
    await new Promise((r) => setTimeout(r, 150));
    logger.info({ jobId: job.id, type: job.name }, "job_completed");
    return { ok: true, processedAt: new Date().toISOString() };
  },
  { connection, concurrency: 4 }
);

worker.on("failed", (job, err) => {
  logger.error({ jobId: job && job.id, err: err.message }, "job_failed");
});
