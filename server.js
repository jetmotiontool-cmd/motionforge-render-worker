// MotionForge render worker — free Node.js web service for Render free tier.
// ---------------------------------------------------------------------------
// Endpoints:
//   GET  /health            -> { ok: true }            (Render health check / wake)
//   GET  /voices            -> voice list: 6 default Clean 100 roles +
//                              6 optional LibriTTS-R roles (opt-in only;
//                              copyright responsibility for the optional
//                              pool is the user's — see lib/voices.js),
//                              plus `namedVoices`: the 66 named tool
//                              voices, each with its own measured speaker.
//   POST /render            -> { topic, script, voiceId?, speaker?,
//                              durationMinutes?, images?, faceMode? }
//                              `speaker` is an optional per-name Clean 100
//                              id (0-244): when present and valid it
//                              replaces the role's speaker (same model +
//                              lengthScale); out-of-range / non-integer
//                              is rejected with 400 invalid_speaker.
//                              -> 202 { id, status: "queued", queuePosition, expiresAt }
//                              images = supplied photo URL(s) for Face / Character
//                              mode (replaces the Openverse search); faceMode
//                              (or mode: 'face') requests the slow zoom-in
//                              on a single face photo — gentle movement
//                              only, NOT lip-sync or talking-head animation.
//   GET  /sample?speaker=N | ?name=Elena | ?voiceId=warm-female
//                           -> one short sentence as a WAV (Piper, Clean
//                              100), for real-voice previews in the tool.
//                              Optional ?text= (max 200 chars). Protected
//                              by the API key like /render (it costs compute).
//   GET  /status/:id        -> job record (progress, attributions, expiry)
//   GET  /download/:id      -> the finished MP4 (404 until done; 410 after expiry)
//   GET  /download/:id/captions  -> captions.srt
//   GET  /download/:id/attributions -> attributions.json
//
// Free-tier rules enforced here:
//   * One render at a time (Render free is <1 CPU / 512 MB RAM).
//   * Script cap 5,000 words (25 min @ 150 wpm = 3,750).
//   * Files expire after 48 h, like JetMotion; no persistent disk.
//   * Optional API key: set RENDER_API_KEY in the Render dashboard and the
//     tool must send it as X-Api-Key. If it is NOT set the endpoints are
//     open to anyone who knows the URL — set the key at deploy time.
//   * No paid API, no key needed for Openverse or Piper voices.
// ---------------------------------------------------------------------------
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { listVoices, listVoicePools, getVoice, listNamedVoices, getNamedVoice, isValidSpeaker } from './lib/voices.js';
import { createJob, getJob, updateJob, listJobs, sweepExpired, startSweeper, failOrphanedJobs, jobPath, EXPIRY_MS } from './lib/jobs.js';
import { renderJob, MAX_WORDS, synthesizeSample, SAMPLE_TEXT } from './lib/render.js';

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
    speaker: job.speaker ?? null, // per-name Clean 100 override (null = role's own speaker); set to the effective speaker once narration starts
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
        namedVoices: listNamedVoices(),
        defaultPool: 'clean100',
        pools: listVoicePools(),
        license: 'CC BY 4.0 (Clean 100 dataset)',
      });
    }

    // Real-voice preview: one short sentence as a WAV. Resolve the
    // speaker from ?speaker=N first, then ?name=<tool name>, then
    // ?voiceId=<role id>; default is the documentary-male speaker.
    // The preview pace matches the render pace: when a voiceId is
    // given (the tool sends it with ?name=), the sample is synthesised
    // with that role's lengthScale (2026-12-06: roles are slowed to
    // ~150 wpm effective). A bare ?speaker= has no role, so it uses
    // 1.0. An unknown voiceId is ignored for pace (never fails a
    // preview whose speaker already resolved).
    // Protected by the API key like /render — synthesis costs compute.
    if (req.method === 'GET' && url.pathname === '/sample') {
      if (!requireKey(req, res)) return;
      let speaker = null;
      let name = null;
      let lengthScale = 1.0;
      if (url.searchParams.has('voiceId')) {
        const role = getVoice(url.searchParams.get('voiceId'));
        if (role) lengthScale = role.lengthScale;
      }
      if (url.searchParams.has('speaker')) {
        const n = Number(url.searchParams.get('speaker'));
        if (!isValidSpeaker(n)) return send(res, 400, { error: 'invalid_speaker', note: 'speaker must be an integer Clean 100 id, 0-244' });
        speaker = n;
      } else if (url.searchParams.has('name')) {
        const named = getNamedVoice(url.searchParams.get('name'));
        if (!named) return send(res, 404, { error: 'unknown_voice_name', name: url.searchParams.get('name') });
        speaker = named.speaker;
        name = named.name;
      } else if (url.searchParams.has('voiceId')) {
        const voice = getVoice(url.searchParams.get('voiceId'));
        if (!voice) return send(res, 400, { error: 'unknown_voice', voices: listVoices().map((v) => v.id) });
        speaker = voice.speaker;
        name = voice.id;
      } else {
        speaker = getVoice(null).speaker;
        name = 'documentary-male';
      }
      const text = (url.searchParams.get('text') || SAMPLE_TEXT).slice(0, 200);
      let wav;
      try { wav = await synthesizeSample(speaker, text, lengthScale); }
      catch (err) { return send(res, 500, { error: 'sample_failed', detail: String(err.message || err).slice(0, 300) }); }
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': wav.length,
        'X-Speaker': String(speaker),
        'X-Voice': name,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, X-Api-Key',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      });
      return res.end(wav);
    }

    if (req.method === 'POST' && url.pathname === '/render') {
      if (!requireKey(req, res)) return;
      let body;
      try { body = JSON.parse(await readBody(req)); }
      catch { return send(res, 400, { error: 'invalid_json' }); }
      const topic = String(body.topic || '').trim().slice(0, 200);
      const script = String(body.script || '').trim();
      const voiceId = String(body.voiceId || 'documentary-male');
      // Per-name speaker override: the tool sends the selected named
      // voice's Clean 100 speaker id. Must be an integer 0-244 when
      // present; anything else is a clear 400, never a silent fallback.
      let speaker = null;
      if (body.speaker !== undefined && body.speaker !== null && body.speaker !== '') {
        speaker = Number(body.speaker);
        if (!isValidSpeaker(speaker)) return send(res, 400, { error: 'invalid_speaker', note: 'speaker must be an integer Clean 100 id, 0-244' });
      }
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
      const job = createJob({ topic, script, voiceId, speaker, durationMinutes, images, faceMode });
      job.queuePosition = queue.length;
      queue.push(job.id);
      updateJob(job.id, { queuePosition: job.queuePosition });
      pumpQueue();
      return send(res, 202, { id: job.id, status: 'queued', queuePosition: job.queuePosition, expiresAt: job.expiresAt, speaker: job.speaker });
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

    return send(res, 404, { error: 'not_found', endpoints: ['GET /health', 'GET /voices', 'GET /sample', 'POST /render', 'GET /status/:id', 'GET /download/:id'] });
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
