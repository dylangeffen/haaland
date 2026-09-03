// In-memory job registry with on-disk job folders and Server-Sent-Events fan-out.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const STAGES = ["upload", "extract", "inventory", "analyze", "generate", "scaffold", "compile", "package", "done"];

const jobs = new Map();
export const JOBS_DIR = process.env.JOBS_DIR || path.resolve("jobs");
fs.mkdirSync(JOBS_DIR, { recursive: true });

export function createJob(meta) {
  const id = crypto.randomUUID();
  const dir = path.join(JOBS_DIR, id);
  fs.mkdirSync(path.join(dir, "input"), { recursive: true });
  const job = {
    id, dir, meta,
    status: "queued",           // queued | running | done | failed
    stage: "upload",
    stages: Object.fromEntries(STAGES.map((s) => [s, "pending"])), // pending | running | done | skipped | failed
    log: [],
    result: {},
    error: null,
    createdAt: new Date().toISOString(),
    finishedAt: null,
    listeners: new Set(),
  };
  jobs.set(id, job);
  return job;
}

export function getJob(id) { return jobs.get(id) || null; }
export function listJobs() { return [...jobs.values()].map(publicView).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }

export function publicView(job) {
  const { listeners, dir, ...rest } = job;
  return { ...rest, log: rest.log.slice(-400) };
}

export function log(job, message, level = "info") {
  const entry = { t: Date.now(), stage: job.stage, level, message: String(message).slice(0, 4000) };
  job.log.push(entry);
  if (job.log.length > 5000) job.log.splice(0, job.log.length - 5000);
  broadcast(job, "log", entry);
}

export function setStage(job, stage, state) {
  if (stage) job.stage = stage;
  if (state) job.stages[job.stage] = state;
  broadcast(job, "stage", { stage: job.stage, stages: job.stages, status: job.status });
  persist(job);
}

export function finish(job, { error = null, result = {} } = {}) {
  job.result = { ...job.result, ...result };
  job.error = error;
  job.status = error ? "failed" : "done";
  job.finishedAt = new Date().toISOString();
  broadcast(job, "finished", publicView(job));
  persist(job);
}

export function subscribe(job, res) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.write(`event: snapshot\ndata: ${JSON.stringify(publicView(job))}\n\n`);
  job.listeners.add(res);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  res.on("close", () => { clearInterval(ping); job.listeners.delete(res); });
}

function broadcast(job, event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of job.listeners) { try { res.write(payload); } catch { job.listeners.delete(res); } }
}

function persist(job) {
  try { fs.writeFileSync(path.join(job.dir, "job.json"), JSON.stringify(publicView(job), null, 2)); } catch { /* best effort */ }
}
