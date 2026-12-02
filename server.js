// MotionForge render worker — free Node.js web service for Render free tier.
// ---------------------------------------------------------------------------
// Endpoints:
//   GET  /health            -> { ok: true }            (Render health check / wake)
//   GET  /voices            -> voice list: 6 default Clean 100 roles +
//                              6 optional LibriTTS-R roles (opt-in only;
//                              copyright responsibility for the optional
//                              pool is the user's — see lib/voices.js)
//   POST /render            -> { topic, script, voiceId?, durationMinutes?, images?, faceMode? }
//                              -> 202 { id, status: "queued", queuePosition, expiresAt }
//                              images = supplied photo URL(s) for Face / Character
//                              mode (replaces the Openverse search); faceMode
//                              (or mode: 'face') requests the slow zoom-in
//                              on a single face photo — gentle movement
//                              only, NOT lip-sync or talking-head animation.
//   GET  /status/:id        -> job record (progress, attributions, expiry)
//   GET  /download/:id      -> the finished MP4 (404 until done; 410 after expiry)
//   GET  /download/:id/captions  -> captions.srt
//   GET  /download/:id/attributions -> attributions.json
//
// Free-tier rules enforced here:
//   * One render at a time (Render free is <1 CPU / 512 MB RAM).
//   * Script cap 4,000 words (25 min @ 150 wpm = 3,750).
//   * Files expire after 48 h, like JetMotion; no persistent disk.
//   * Optional API key: set RENDER_API_KEY in the Render dashboard and the
//     tool must send it as X-Api-Key. If it is NOT set the endpoints are
//     open to anyone who knows the URL — set the key at deploy time.
//   * No paid API, no key needed for Openverse or Piper voices.
// ---------------------------------------------------------------------------
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { listVoices, listVoicePools, getVoice } from './lib/voices.js';
import { createJob, getJob, updateJob, listJobs, sweepExpired, startSweeper, failOrphanedJobs, jobPath, EXPIRY_MS } from './lib/jobs.js';
import { renderJob, MAX_WORDS } from './lib/render.js';

const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.RENDER_API_KEY || '';

const queue = []; // job ids waiting for the single render slot
let rendering = null; // id currently rendering, or null

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Api-Key',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(body);
}

// CORS preflight: the tool page runs on another origin (Pantheon),
// so browsers send OPTIONS first and need these headers to proceed.
function corsPreflight(req, res) {
  if (req.method !== 'OPTIONS') return false;
  res.writeHead(204, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Api-Key',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
  });
  res.end();
  return true;
}

function readBody(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { reject(new Error('body_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function requireKey(req, res) {
  if (!API_KEY) return true;
  if (req.headers['x-api-key'] === API_KEY) return true;
  send(res, 401, { error: 'unauthorized' });
  return false;
}

function publicJob(job) {
  return {
    id: job.id,
    topic: job.topic,
    voiceId: job.voiceId,
    status: job.status,
    queuePosition: job.queuePosition,
    progress: job.progress,
    progressNote: job.progressNote,
    wordCount: job.wordCount,
    durationMinutes: job.durationMinutes,
    durationSeconds: job.durationSeconds,
    outputBytes: job.outputBytes,
    imagesSource: job.imagesSource,
    faceMode: job.faceMode === true,
    attributions: job.attributions,
    createdAt: job.createdAt,
    expiresAt: job.expiresAt,
    error: job.error,
  };
}

async function pumpQueue() {
  if (rendering || queue.length === 0) return;
  const id = queue.shift();
  const job = getJob(id);
  if (!job) { pumpQueue(); return; }
  rendering = id;
  listJobs().forEach((j, i) => { if (j.status === 'queued') updateJob(j.id, { queuePosition: i }); });
  try {
    const script = fs.readFileSync(path.join(jobPath(id), 'script.txt'), 'utf8');
    await renderJob(job, script);
  } catch (err) {
    updateJob(id, { status: 'failed', progress: 0, progressNote: 'Failed', error: String(err.message || err).slice(0, 500) });
  } finally {
    rendering = null;
    pumpQueue();
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (corsPreflight(req, res)) return;
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);

    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { ok: true, rendering: Boolean(rendering), queued: queue.length, jobs: listJobs().length });
    }
    if (req.method === 'GET' && url.pathname === '/voices') {
      return send(res, 200, {
        voices: listVoices(),
        defaultPool: 'clean100',
        pools: listVoicePools(),
        license: 'CC BY 4.0 (Clean 100 dataset)',
      });
    }

    if (req.method === 'POST' && url.pathname === '/render') {
      if (!requireKey(req, res)) return;
      let body;
      try { body = JSON.parse(await readBody(req)); }
      catch { return send(res, 400, { error: 'invalid_json' }); }
      const topic = String(body.topic || '').trim().slice(0, 200);
      const script = String(body.script || '').trim();
      const voiceId = String(body.voiceId || 'documentary-male');
      const durationMinutes = Number(body.durationMinutes) || null;
      // Face / Character mode: the tool passes the user's own photo URL(s);
      // the worker uses them instead of an Openverse search (see renderJob).
      // faceMode (or mode: 'face') requests the slow zoom-in on a single
      // face photo — gentle movement only, NOT lip-sync / talking-head.
      const images = Array.isArray(body.images) ? body.images : null;
      const faceMode = body.faceMode === true || body.mode === 'face';
      if (images && (images.length === 0 || images.length > 20 || images.some((u) => typeof u !== 'string' || !/^https?:\/\//.test(u) || u.length > 2000))) {
        return send(res, 400, { error: 'invalid_images' });
      }
      if (!topic) return send(res, 400, { error: 'topic_required' });
      if (!script) return send(res, 400, { error: 'script_required' });
      if (!getVoice(voiceId)) return send(res, 400, { error: 'unknown_voice', voices: listVoices().map((v) => v.id) });
      const words = script.split(/\s+/).filter(Boolean).length;
      if (words > MAX_WORDS) return send(res, 400, { error: 'script_too_long', words, maxWords: MAX_WORDS });
      if (words < 20) return send(res, 400, { error: 'script_too_short', words });
      const job = createJob({ topic, script, voiceId, durationMinutes, images, faceMode });
      job.queuePosition = queue.length;
      queue.push(job.id);
      updateJob(job.id, { queuePosition: job.queuePosition });
      pumpQueue();
      return send(res, 202, { id: job.id, status: 'queued', queuePosition: job.queuePosition, expiresAt: job.expiresAt });
    }

    if (req.method === 'GET' && parts[0] === 'status' && parts[1]) {
      const job = getJob(parts[1]);
      if (!job) return send(res, 404, { error: 'not_found' });
      return send(res, 200, publicJob(job));
    }

    if (req.method === 'GET' && parts[0] === 'download' && parts[1]) {
      const job = getJob(parts[1]);
      if (!job) return send(res, 404, { error: 'not_found' });
      if (Date.now() - new Date(job.createdAt).getTime() > EXPIRY_MS) {
        return send(res, 410, { error: 'expired', note: 'Files expire after 48 hours, like JetMotion. Re-render for free.' });
      }
      let file = 'video.mp4';
      if (parts[2] === 'captions') file = 'captions.srt';
      else if (parts[2] === 'attributions') file = 'attributions.json';
      else if (parts[2]) return send(res, 404, { error: 'not_found' });
      if (job.status !== 'done' && file === 'video.mp4') {
        return send(res, 409, { error: 'not_ready', status: job.status, progress: job.progress });
      }
      const filePath = path.join(jobPath(job.id), file);
      if (!fs.existsSync(filePath)) return send(res, 404, { error: 'not_found' });
      const type = file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.srt') ? 'text/plain' : 'application/json';
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': fs.statSync(filePath).size,
        'Content-Disposition': `attachment; filename="${job.id}-${file}"`,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, X-Api-Key',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      });
      return fs.createReadStream(filePath).pipe(res);
    }

    return send(res, 404, { error: 'not_found', endpoints: ['GET /health', 'GET /voices', 'POST /render', 'GET /status/:id', 'GET /download/:id'] });
  } catch (err) {
    return send(res, 500, { error: 'server_error', detail: String(err.message || err).slice(0, 300) });
  }
});

startSweeper();
const orphanedFailed = failOrphanedJobs();
if (orphanedFailed > 0) console.log(`startup: marked ${orphanedFailed} orphaned mid-render job(s) as failed`);
server.listen(PORT, () => {
  console.log(`motionforge-render-worker listening on :${PORT} (free tier: 1 render at a time, 48h expiry)`);
  if (!API_KEY) console.log('WARNING: RENDER_API_KEY is not set — /render is open to anyone with the URL. Set it in the Render dashboard.');
});
