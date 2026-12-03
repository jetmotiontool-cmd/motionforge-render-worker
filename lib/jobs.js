// Job store — in-memory index + files on disk, 48-hour expiry like JetMotion.
// ---------------------------------------------------------------------------
// Render free tier has NO persistent disk: files live under os.tmpdir() and
// are lost when the service spins down / redeploys / restarts. That is an
// accepted limit of the free tier, not a bug: the tool must tell the user
// to download within 48 hours, and a re-render is free if the file is gone.
// Expiry sweep runs every 10 minutes and on startup; anything older than
// 48 h is deleted. A render that is still queued/running is never expired.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const EXPIRY_MS = 48 * 60 * 60 * 1000; // 48 hours, like JetMotion

export const JOB_DIR = process.env.JOB_DIR || path.join(os.tmpdir(), 'motionforge-jobs');

const jobs = new Map(); // id -> job record (also mirrored to job.json on disk)

export function jobPath(id) {
  return path.join(JOB_DIR, id);
}

export function createJob({ topic, script, voiceId, speaker, durationMinutes, images, faceMode, mode }) {
  const id = crypto.randomUUID();
  const now = Date.now();
  const job = {
    id,
    topic,
    voiceId,
    // Per-name speaker override from the tool (Clean 100 id 0-244), or
    // null = use the role's own speaker. Validated in server.js.
    speaker: Number.isInteger(speaker) ? speaker : null,
    durationMinutes,
    images: Array.isArray(images) ? images.slice(0, 20) : null, // supplied photo URLs (Face / Character mode); null = Openverse search
    faceMode: faceMode === true || mode === 'face', // explicit Face mode flag; a single supplied photo also counts (see isFaceMode in render.js)
    wordCount: script.trim().split(/\s+/).filter(Boolean).length,
    status: 'queued', // queued | rendering | done | failed
    queuePosition: 0,
    progress: 0,
    progressNote: 'Queued',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + EXPIRY_MS).toISOString(),
    error: null,
    attributions: [],
    imagesSource: null, // 'openverse' | 'supplied' | 'fallback'
    outputFile: null,
    outputBytes: null,
    durationSeconds: null,
  };
  fs.mkdirSync(jobPath(id), { recursive: true });
  fs.writeFileSync(path.join(jobPath(id), 'script.txt'), script, 'utf8');
  fs.writeFileSync(path.join(jobPath(id), 'job.json'), JSON.stringify(job, null, 2));
  jobs.set(id, job);
  return job;
}

export function getJob(id) {
  if (!/^[a-z0-9-]+$/i.test(id || '')) return null;
  if (jobs.has(id)) return jobs.get(id);
  // Recover from disk after a restart (within the same container lifetime).
  const file = path.join(jobPath(id), 'job.json');
  if (!fs.existsSync(file)) return null;
  try {
    const job = JSON.parse(fs.readFileSync(file, 'utf8'));
    jobs.set(id, job);
    return job;
  } catch {
    return null;
  }
}

export function updateJob(id, patch) {
  const job = jobs.get(id);
  if (!job) return null;
  Object.assign(job, patch);
  try {
    fs.writeFileSync(path.join(jobPath(id), 'job.json'), JSON.stringify(job, null, 2));
  } catch { /* disk may be gone on spin-down; in-memory record still stands */ }
  return job;
}

export function listJobs() {
  return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Delete jobs older than 48 h (unless still rendering). Returns count deleted. */
export function sweepExpired(now = Date.now()) {
  let deleted = 0;
  for (const [id, job] of jobs) {
    if (job.status === 'rendering' || job.status === 'queued') continue;
    if (now - new Date(job.createdAt).getTime() > EXPIRY_MS) {
      try { fs.rmSync(jobPath(id), { recursive: true, force: true }); } catch { /* ignore */ }
      jobs.delete(id);
      deleted += 1;
    }
  }
  // Also sweep orphaned directories with no in-memory record.
  if (fs.existsSync(JOB_DIR)) {
    for (const name of fs.readdirSync(JOB_DIR)) {
      const dir = path.join(JOB_DIR, name);
      const meta = path.join(dir, 'job.json');
      if (fs.existsSync(meta) && !jobs.has(name)) {
        try {
          const job = JSON.parse(fs.readFileSync(meta, 'utf8'));
          if (now - new Date(job.createdAt).getTime() > EXPIRY_MS) {
            fs.rmSync(dir, { recursive: true, force: true });
            deleted += 1;
          }
        } catch { /* ignore corrupt orphan */ }
      }
    }
  }
  return deleted;
}

export function startSweeper(intervalMs = 10 * 60 * 1000) {
  sweepExpired();
  const timer = setInterval(() => sweepExpired(), intervalMs);
  timer.unref();
  return timer;
}

/**
 * Startup recovery (2026-12-02, Render free tier): if the service restarts
 * mid-render (OOM / spin-down / crash), the in-memory `rendering` flag is
 * gone but the orphaned job.json on disk still says 'rendering' — and
 * getJob() would recover it as a job that will never finish or fail.
 * Mark every such orphaned job failed at startup so the user gets a real
 * answer ("service restarted mid-render — please re-render") instead of
 * a progress bar stuck forever. Only touches jobs left mid-flight.
 */
export function failOrphanedJobs() {
  let fixed = 0;
  if (!fs.existsSync(JOB_DIR)) return fixed;
  for (const name of fs.readdirSync(JOB_DIR)) {
    const meta = path.join(JOB_DIR, name, 'job.json');
    if (!fs.existsSync(meta)) continue;
    try {
      const job = JSON.parse(fs.readFileSync(meta, 'utf8'));
      if (job.status === 'rendering' || job.status === 'queued') {
        job.status = 'failed';
        job.progress = 0;
        job.progressNote = 'Failed';
        job.error = 'Service restarted mid-render — please re-render (free tier has no persistent disk).';
        fs.writeFileSync(meta, JSON.stringify(job, null, 2));
        fixed += 1;
      }
    } catch { /* ignore corrupt orphan */ }
  }
  return fixed;
}
