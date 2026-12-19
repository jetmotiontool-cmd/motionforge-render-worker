// Render pipeline: Piper narration + Openverse images + FFmpeg -> 1920x1080 MP4.
// ---------------------------------------------------------------------------
// Flow per job (runs strictly one at a time — Render free is <1 CPU / 512 MB):
//   1. Split the script into shots (~13 words each, ~5 s at 150 wpm —
//      JetMotion parity, 2026-12-06: images change every ~5 s there,
//      not every ~16 s. Was ~50 words / ~16 s at 185 wpm.)
//   2. One Openverse search for the topic (a second page when the shot
//      count needs more than 20 images); download up to 40 images,
//      IMAGE_DOWNLOAD_CONCURRENCY (3) at a time with the 5 s gap
//      between batch starts. Each still is downscaled to <=1920 px on
//      its long side (2026-12-06 — the OOM fix: a 6000x4000 source
//      decoded full-size inside the segment filter is what killed the
//      512 MB server) and measured for the brightness gate, all BEFORE
//      Piper starts (see step 3) — no FFmpeg image step ever runs
//      while Piper is alive, so peak memory stays at the narration-
//      stage level. Downloads run FIRST so a render with no photos
//      fails fast, before any narration work is spent.
//      If NO real photo can be obtained at all, the render FAILS loudly
//      instead of shipping a colour-slides video: 2026-12-04 a 2:34 video
//      shipped with no photos (Openverse unreachable from the free host)
//      and the user rightly called it a blunder. A loud failure tells
//      the tool to say so and the user can retry — a retry usually works
//      once the image service answers again. If SOME photos load, the
//      missing shots still use gradient slides (never a hard fail mid-way).
//      The job records imagesSource so the tool can say so honestly.
//      BRIGHTNESS GATE (2026-12-02, user complaint — the video opened on
//      a dark old B&W press-room photo, mean 67/255, while bright shots
//      were 130-160): every downloaded image is measured (mean luma,
//      0-255) and images below MIN_BRIGHTNESS (90) are REJECTED and
//      replaced with the next brightest on-topic image from the pool —
//      the search fetches 9 extra candidates for exactly this. Only if
//      the whole pool is dark are the brightest dark images used, with
//      a stronger gamma lift, and the job records that. Old B&W photos
//      are dark by nature; the gate keeps them out of the video.
//   3. Piper TTS: whole script -> one narration WAV (speaker = voice map).
//      Piper reads text from stdin:  piper --model <onnx> --speaker <id>
//      --length_scale <n> --output_file narration.wav
//      (Piper 1.2.0 CLI. Flag names are as documented; the exact binary is
//      verified by `piper --help` at deploy time — see README, "not yet tested".)
//      Started ONLY AFTER the image stage finishes (2026-12-06, second
//      OOM fix: the 22:43 PKT 3-min Mila render OOM'd in the image stage
//      on the new code — Piper ~276-307 MB running CONCURRENTLY with
//      image downloads peaked at ~458 MB locally, only ~55 MB under
//      the 512 MB line, so a transient spike tipped it over. Serialising
//      costs the overlap's wall-time saving but removes the spike;
//      the image stage takes minutes on the 0.1-CPU free tier either
//      way.) Piper is NOT chunked: its ~276-307 MB peak is the fixed
//      model + runtime load (measured: 120 words -> 276 MB, 720 words
//      -> 307 MB), so chunking would only shave the small audio-length
//      part while reloading the model per chunk. The whole script in
//      one Piper run is the right shape; the peak fits because Node
//      stays ~108 MB alongside it.
//   4. FFmpeg: each shot image -> a STATIC segment (1920x1080, 25 fps,
//      duration = shot words / 150 wpm; a mild brightness/contrast lift
//      so dark woodcuts/photos do not render murky). Segments are
//      concatenated, the narration is muxed in, and karaoke captions are
//      burned in with the subtitles filter (native .ass, libass) when it
//      is present; if that filter is missing the render retries without
//      burned captions and still ships the .srt. Captions are JetMotion's
//      verified documentary style (full timed check 2026-12-01, all 3
//      playable videos): bottom-centre, ONE line, 3-5 words visible at a
//      time, large bold sans-serif, base light grey/white, the spoken
//      word highlighted gold (#FFD700, Megalodon accent; red in Liz
//      Cheney), changing word-by-word every ~1-2 s (karaoke style).
//      Images: one full-frame still per narration paragraph, hard cut
//      every ~5 s (JetMotion parity, 2026-12-06 — was ~15-20 s).
//      JetMotion's own stills are COMPLETELY STATIC (verified
//      2026-12-06 on "The Only Animal That Can Kill a Killer Whale":
//      framing identical on repeat samples); the movement there is
//      real video footage mixed in (orcas swimming, waves, drone
//      aerials). The free tool cannot fetch stock video, so OUR
//      every 7th still gets a barely-there drift zoom instead
//      (docZoomFilter: 1.0x <-> 1.06x, alternating in/out across
//      the zoomed shots); the other stills stay completely static,
//      like JetMotion's own — the closest free equivalent, alive
//      without looking animated.
//      CORRECTION 2026-12-01: the earlier "bold white on a
//      semi-transparent black bar, phrase by phrase" caption style was
//      WRONG — that was never JetMotion's documentary style. Do not
//      reintroduce the black bar. Case Footage is a different template
//      (real moving clips, chapter cards, 911-call split screen) and
//      documentary captions must not be applied there.
//      EXCEPTION (2026-12-02, user complaint — the face video had NO
//      motion at all): Face / Character mode — a single supplied face
//      photo — gets a slow continuous zoom-in (see faceZoomFilter:
//      scale-based zoom 1.0x -> 1.3x over the WHOLE video, rendered as ONE
//      segment so the zoom never resets at a shot cut), plus a subtle
//      pulse; a supplied animated GIF plays its own animation too.
//      This is Ken Burns movement only — NOT lip-sync and NOT talking-head
//      animation; the free engine cannot do those (they need paid
//      services like HeyGen/D-ID). Every 7th documentary still gets
//      the subtle drift zoom (see docZoomFilter, 1.0x <-> 1.06x);
//      the rest stay completely static, like JetMotion's own stills.
//      Only face mode gets the stronger 1.0x -> 1.3x zoom.
//      v5 (2026-12-02, user complaint — the v4 face video had a yellow
//      dot moving on the face, worse quality, no background): the dot
//      was the v3/v4 TEST GIF's own gold sparkle, baked into that test
//      source — the code never adds any dot, overlay or sparkle. The
//      default face source is the original JPG portrait (1600x1600,
//      24-bit colour, no posterisation, no dot). A GIF is only used if
//      the user supplies one. The stand-in portrait itself has a plain
//      light-grey background by nature — there is no scenery behind the
//      face to restore; a user photo with a real background keeps it.
//   5. Output: <id>.mp4 + captions.srt + attributions.json in the job dir.
//
// Limits (free tier, stated plainly): a 25-minute render is ~25 minutes of
// FFmpeg work on <1 CPU and can take considerably longer than real time;
// the first request after 15 min idle waits ~1 min for the service to wake.
// Jobs are capped at 5,000 words (25 min @ 150 wpm = 3,750).
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolveRenderVoice, PIPER_MODEL, VOICE_SPEAKER_COUNT } from './voices.js';
import { searchImages, downloadImageWithRetry } from './openverse.js';
import { jobPath, updateJob } from './jobs.js';

// Planned speaking pace (2026-12-06: was 185, then 160). Piper's roles
// are lengthScale-slowed (see lib/voices.js); MEASURED on continuous
// text 2026-12-06 (83-word script, all six roles): documentary-male
// ~145 wpm, warm-female ~152, newsreader ~149, storyteller ~145,
// older-authoritative ~157, grandpa ~147 — so planning at 150 wpm
// makes a "3-minute" script actually render ~3 minutes (within ~4%
// for every role). Single-sentence measurements read faster (188 wpm
// on one sentence vs ~162 wpm on continuous text at lengthScale 1.0),
// which is why the first 160 wpm value overshot by ~8% in the local
// 30 s render (planned 31.1 s, narration 34.9 s). The captionScale
// mechanism still rescales timings to the real narration length, so
// small per-voice drift is absorbed.
export const WORDS_PER_MINUTE = 150;
// Words per shot (2026-12-06: was 50). ~13 words ≈ 5.2 s at 150 wpm —
// JetMotion changes its image every ~5 s (user complaint 2026-12-06:
// our images sat ~15 s each). A 3-min video now has ~35 shots, a
// 25-min video ~290 — more segment encodes, but the same total length.
export const WORDS_PER_SHOT = 13;
// Downscale cap for downloaded stills (see downscaleImageForRender,
// 2026-12-06): the video is 1920x1080, so a 6000x4000 source adds
// nothing but a full-size decode inside the segment filter — on a
// 512 MB server that is the OOM spike behind the 00:14 / 00:45 /
// 00:57 restarts of 2026-12-05. Animated GIFs are left alone
// (re-encoding would kill the animation; GIFs are small anyway).
export const MAX_IMAGE_WIDTH = 1920;
export const MAX_WORDS = 5000;
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const FPS = 25;
// Pause between image downloads: upload.wikimedia.org rate-limits (429)
// rapid sequential requests (2026-12-02: 4 of 11 images hit 429 in v9;
// retries recovered 2, 2 failed all 3 attempts; 2026-12-03: images 10-19
// of a Render 3-min render all hit 429 even after retries — the shared
// Render egress IP is throttled). 5 s costs ~1 min on a 12-shot render
// and ~6 min on a 74-shot one — negligible next to the ~3 min/scene
// build time on the free tier, and it keeps the downloads under the
// rate limit in the first place.
export const IMAGE_DOWNLOAD_GAP_MS = 5000;
// Parallel downloads (2026-12-06 speed): images download
// IMAGE_DOWNLOAD_CONCURRENCY at a time, with the 5 s gap between
// BATCH starts (not between single downloads). 3 keeps at most
// 3 x 5 MB of image buffers in flight (~15 MB) while cutting the
// gap-bound wall time ~3x; the 429 retry logic is the backstop if a
// batch still gets throttled.
export const IMAGE_DOWNLOAD_CONCURRENCY = 3;

const PIPER_BIN = process.env.PIPER_BIN
  || (fs.existsSync(path.join(process.cwd(), 'bin', 'piper')) ? path.join(process.cwd(), 'bin', 'piper') : 'piper');
// (2026-12-02: the worker was started once with PIPER_BIN=voices/piper and
// the render failed at once — spawn ENOENT. The download script installs
// piper to bin/piper, and voices/piper does not exist; default to bin/piper
// the same way FFMPEG_BIN defaults to bin/ffmpeg.)
// Piper memory env (2026-12-07, measured on the 450-word Mila script):
// Piper's ONNX Runtime retains ~55 MB of freed glibc heap, so its peak
// RSS is ~286 MB with default malloc. MALLOC_TRIM_THRESHOLD_=65536
// returns freed memory promptly: peak ~230-237 MB. Cost: Piper runs ~2x
// slower (28 s -> 55 s locally; ~4.5 min -> ~9 min on Render's 0.1 CPU
// for a 3-min script) — a slow render beats one OOM-killed mid-narration.
// MALLOC_ARENA_MAX=1 alone made it WORSE (299 MB); trim alone is the
// change. Applied ONLY to Piper spawns — the same knob on FFmpeg
// segments saved ~6 MB (331 -> 325 MB) and is not worth it there.
const PIPER_MEM_ENV = { MALLOC_TRIM_THRESHOLD_: '65536' };
const VOICE_DIR = process.env.VOICE_DIR || path.join(process.cwd(), 'voices');
// Prefer a static ffmpeg downloaded by scripts/download-voices.sh (bin/ffmpeg)
// — Render's native build has no root for apt-get. Fall back to system ffmpeg.
const FFMPEG_BIN = process.env.FFMPEG_BIN
  || (fs.existsSync(path.join(process.cwd(), 'bin', 'ffmpeg')) ? path.join(process.cwd(), 'bin', 'ffmpeg') : 'ffmpeg');

/** Flush a file's dirty pages to disk (fail-open: never break a render).
 *  On Render's 512 MB container, dirty page cache counts toward the
 *  cgroup limit and cannot be reclaimed until it is written back — so
 *  the image stage's writes would sit as unreclaimable pressure under
 *  Piper's ~290 MB. Flushing each downloaded/downscaled image before
 *  Piper starts turns those pages clean (instantly reclaimable). */
function fsyncFile(file) {
  try {
    const fd = fs.openSync(file, 'r');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
  } catch { /* fail open — an fsync problem must never break a render */ }
}

function run(cmd, args, { input = null, timeoutMs = 30 * 60 * 1000, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`${cmd} timed out`)); }, timeoutMs);
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stderr);
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-500)}`));
    });
    if (input != null) { child.stdin.write(input); child.stdin.end(); }
    else child.stdin.end();
  });
}

/** Split script text into shots of ~13 words, split on sentence boundaries. */
export function splitShots(script) {
  const sentences = script
    .replace(/\s+/g, ' ')
    .trim()
    .match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [];
  const shots = [];
  let current = '';
  for (const s of sentences) {
    const sentence = s.trim();
    if (!sentence) continue;
    if ((current + ' ' + sentence).trim().split(/\s+/).length > WORDS_PER_SHOT && current) {
      shots.push(current.trim());
      current = sentence;
    } else {
      current = (current + ' ' + sentence).trim();
    }
  }
  if (current) shots.push(current.trim());
  return shots;
}

export function shotDurationSeconds(shotText) {
  const words = shotText.split(/\s+/).filter(Boolean).length;
  return Math.max(3, (words / WORDS_PER_MINUTE) * 60);
}

const CAPTION_MAX_WORDS = 9;
const CAPTION_MIN_CLAUSE_WORDS = 4;
const CAPTION_MAX_CHARS_PER_LINE = 42;

/**
 * Split shot text into short caption phrases, JetMotion-style: 4-9 words
 * each, breaking at clause ends (comma / sentence end) when the phrase is
 * long enough, otherwise at the word cap. A clause shorter than 4 words is
 * carried into the next phrase; a trailing fragment shorter than 4 words
 * is merged into the previous phrase.
 */
export function splitPhrases(text) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const phrases = [];
  let cur = [];
  const clauseEnd = (w) => /[,;:.!?…—]$/.test(w);
  for (const w of words) {
    cur.push(w);
    if (cur.length >= CAPTION_MAX_WORDS) {
      phrases.push(cur.join(' '));
      cur = [];
    } else if (clauseEnd(w) && cur.length >= CAPTION_MIN_CLAUSE_WORDS) {
      phrases.push(cur.join(' '));
      cur = [];
    }
  }
  if (cur.length > 0) {
    if (phrases.length > 0 && cur.length < CAPTION_MIN_CLAUSE_WORDS) {
      phrases[phrases.length - 1] += ` ${cur.join(' ')}`;
    } else {
      phrases.push(cur.join(' '));
    }
  }
  return phrases;
}

/** Greedy word-wrap to at most 2 lines of <= 42 chars; null if it needs 3+. */
export function wrapPhrase(phrase, maxChars = CAPTION_MAX_CHARS_PER_LINE) {
  const words = String(phrase).split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > maxChars) {
      lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  return lines.length <= 2 ? lines.join('\n') : null;
}

/**
 * Phrase-level caption entries for a list of shots.
 * `scale` rescales all timings to the real narration length (Piper's
 * lengthScale-slowed pace is ~150 wpm — the scale is usually near 1
 * and corrects any per-voice drift).
 * Each phrase gets a share of its shot's duration proportional to its word
 * count, minimum 0.9 s. Text is wrapped to at most 2 lines;
 * a phrase that still needs 3 lines is split in half.
 */
export function buildCaptionEntries(shots, scale = 1) {
  const entries = [];
  let t = 0;
  for (const shot of shots) {
    const shotDur = shotDurationSeconds(shot) * scale;
    const totalWords = shot.split(/\s+/).filter(Boolean).length || 1;
    for (const phrase of splitPhrases(shot)) {
      const pw = phrase.split(/\s+/).filter(Boolean).length;
      const dur = Math.max(0.9, (shotDur * pw) / totalWords);
      const wrapped = wrapPhrase(phrase);
      if (wrapped) {
        entries.push({ text: wrapped, start: t, end: t + dur });
      } else {
        // Split an over-long phrase in half and caption each half.
        const ws = phrase.split(' ');
        const mid = Math.ceil(ws.length / 2);
        for (const half of [ws.slice(0, mid).join(' '), ws.slice(mid).join(' ')]) {
          entries.push({ text: wrapPhrase(half) || half, start: t, end: t + dur / 2 });
          t += dur / 2;
        }
        continue;
      }
      t += dur;
    }
  }
  return entries;
}

/** Build an .srt caption file from caption entries, one entry per phrase. */
export function srtFromEntries(entries) {
  const fmt = (sec) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.round((sec % 1) * 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  };
  let out = '';
  entries.forEach((e, i) => {
    out += `${i + 1}\n${fmt(e.start)} --> ${fmt(e.end)}\n${e.text}\n\n`;
  });
  return out;
}

/** Build an .srt caption file, one entry per phrase (JetMotion-style). */
export function buildSrt(shots, scale = 1) {
  return srtFromEntries(buildCaptionEntries(shots, scale));
}

// ---------------------------------------------------------------------------
// Karaoke captions — JetMotion's verified documentary style (2026-12-01):
// bottom-centre, ONE line, 3-5 words visible at a time, large bold
// sans-serif, base light grey/white, ONLY the currently spoken word
// highlighted in one accent colour per video (gold #FFD700 in Megalodon,
// red in Liz Cheney), changing word-by-word every ~1-2 s. Implemented as
// a native .ass file with one Dialogue line per word: each line shows its
// 4-word window with just the active word wrapped in a {\1c} accent
// override. (A plain {\k} karaoke sweep was tried first and rejected:
// it leaves every already-spoken word in the window gold, so by the end
// of a window all 4 words are gold — not JetMotion's one-word highlight.)
// Word timings are uniform within a shot (no per-word audio alignment
// exists from Piper) and rescaled by `scale` to the real narration
// length, same as the .srt timings.
// ---------------------------------------------------------------------------
export const KARAOKE_WINDOW_WORDS = 4;
export const KARAOKE_ACCENT_GOLD = '#FFD700';

/** Group shot words into karaoke windows of 4, with per-word timings. */
export function buildKaraokeWindows(shots, scale = 1) {
  const windows = [];
  let t = 0;
  for (const shot of shots) {
    const words = String(shot).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (words.length === 0) continue;
    const perWord = (shotDurationSeconds(shot) * scale) / words.length;
    for (let i = 0; i < words.length; i += KARAOKE_WINDOW_WORDS) {
      const ws = words.slice(i, i + KARAOKE_WINDOW_WORDS);
      const start = t;
      const end = t + perWord * ws.length;
      windows.push({ words: ws, durations: ws.map(() => perWord), start, end });
      t = end;
    }
  }
  return windows;
}

function assTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.round((sec % 1) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** Convert a #RRGGBB accent to ASS &HAABBGGRR& (opaque). */
export function assColour(hex) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!m) return '&H0000D7FF&'; // gold fallback
  const r = m[1].slice(0, 2);
  const g = m[1].slice(2, 4);
  const b = m[1].slice(4, 6);
  return `&H00${b}${g}${r}&`;
}

/**
 * Native .ass karaoke caption file for a list of shots. One Dialogue line
 * per word: the line shows its 4-word window, with ONLY the active word
 * in the accent colour ({\1c} override) and the rest in the style's
 * light-grey PrimaryColour. Base style is light grey on a black outline,
 * no background box — JetMotion documentaries have no black caption bar.
 * FontSize 54 / MarginV 82 / MarginL,R 180 are the 1080p (1.5x) scaling of
 * the verified 720p values (36 / 55 / 120), so the caption stays one
 * bottom-centre line of 3-5 words.
 */
export function karaokeAss(shots, scale = 1, accent = KARAOKE_ACCENT_GOLD) {
  const windows = buildKaraokeWindows(shots, scale);
  const esc = (s) => String(s).replace(/[\\{}]/g, '');
  const accentAss = assColour(accent);
  const baseAss = '&H00E8E8E8&';
  const head = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,DejaVu Sans,54,${baseAss},${baseAss},&H000000&,&H80000000&,-1,0,0,0,100,100,0,0,1,2,0,2,180,180,82,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const lines = [];
  for (const w of windows) {
    let t = w.start;
    w.words.forEach((word, i) => {
      const start = t;
      const end = t + w.durations[i];
      t = end;
      const text = w.words.map((wd, j) => (j === i
        ? `{\\1c${accentAss}}${esc(wd)}{\\1c${baseAss}}`
        : esc(wd))).join(' ');
      lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${text}`);
    });
  }
  return `${head.join('\n')}\n${lines.join('\n')}\n`;
}

/** Real duration (seconds) of an audio file via ffprobe; null on failure. */
async function probeDuration(file) {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => resolve(null));
    child.on('close', (code) => {
      const d = parseFloat(out.trim());
      resolve(code === 0 && Number.isFinite(d) && d > 0 ? d : null);
    });
  });
}

const FALLBACK_COLORS = ['#1e3a5f', '#0f766e', '#7c2d12', '#3b0764', '#14532d', '#78350f'];

/** Make one gradient slide image (fallback when Openverse gives nothing). */
async function makeFallbackSlide(dir, index, duration) {
  const out = path.join(dir, `slide-${index}.jpg`);
  const color = FALLBACK_COLORS[index % FALLBACK_COLORS.length];
  await run(FFMPEG_BIN, [
    '-f', 'lavfi', '-i', `color=c=${color}:s=${WIDTH}x${HEIGHT}:d=${duration}`,
    '-frames:v', '1', '-y', out,
  ], { timeoutMs: 60 * 1000 });
  return out;
}

/** Render one shot image into a silent segment. Every 7th
 *  documentary still gets the subtle drift zoom (docZoomFilter:
 *  1.0x <-> 1.06x across the shot, alternating in/out across the
 *  zoomed shots — barely-there life, the closest free equivalent
 *  of the real footage JetMotion mixes in at some places; see the
 *  header comment and docShotZooms). The other stills stay
 *  completely static (docStaticFilter), like JetMotion's own
 *  stills. A GIF in a documentary segment keeps the static
 *  scale/crop (its own frames already animate; a zoom
 *  would fight them).
 *  `eq` is the brightness lift for this image (see brightnessEq):
 *  kept images get the medium lift, dark fallback images the gamma lift.
 *  `opts.face` switches the segment to Face / Character mode (see
 *  faceZoomFilter): a slow zoom-in instead of a static frame. */
async function makeSegment(imageFile, duration, outFile, eq = EQ_BRIGHT, opts = {}) {
  const animated = isGifFile(imageFile);
  // A GIF in a non-face (documentary) segment: same static scale/crop as
  // a still, but with fps=25 so the GIF's own frames advance instead of
  // freezing on the first one, and avgblur=1 for the dither shimmer
  // (see the GIF SIZE WARNING above). Face segments use faceZoomFilter,
  // which already starts with fps=25 and takes the same gif flag.
  const vf = opts.face
    ? faceZoomFilter(opts.zoomStart ?? 1, opts.zoomEnd ?? 1.08, duration, eq, { gif: animated })
    : animated
      ? `fps=25,avgblur=1,scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,eq=${eq},scale=in_range=pc:out_range=tv,format=yuv420p`
      : opts.docZoom === true
        ? docZoomFilter(opts.docZoomIn !== false, duration, eq)
        : docStaticFilter(eq);
  // 2026-12-02, Render OOM: the free instance died at 22:06 PKT with
  // "Ran out of memory (used over 512MB)" mid-render. FFmpeg picks its
  // x264 thread count from the HOST cpu count, not the container's 0.1
  // CPU share, so each thread's 1080p frame buffers blew the 512 MB
  // limit. Cap threads at 2 on every x264 encode (quality unchanged,
  // just less parallel memory). The copy-only paths need no cap.
  // 2026-12-06, OOM root-cause #2 (measured): the DEFAULT (medium)
  // preset peaks at ~480-495 MB RSS for one 5 s 1080p segment — its
  // rc_lookahead=40 holds 40 raw 1080p frames (~125 MB) plus mbtree
  // state, and with Node (~108 MB) alongside that is ~590 MB total:
  // over the 512 MB limit on its own. `-preset veryfast` (rc_lookahead
  // 20, ref 1) peaks at ~287 MB and is ~2x faster per segment
  // (5.6 s -> 2.7 s wall for a 5 s segment, same machine) — and the
  // segments are intermediates re-encoded once more in the final mux,
  // so the quality cost on near-static slides at crf 23 is negligible.
  // 2026-12-07: `-preset superfast` peaks ~50 MB lower again (exact
  // mux replay measured: veryfast 346 MB -> superfast 296 MB) and is
  // slightly faster; at the same crf 23 the visual quality is
  // approximately held (crf is a quality target) and only the file
  // grows (~2x). The MUX switched to superfast (it was the binding
  // peak at ~452 MB tree RSS). Segments stay veryfast: their tree
  // peak (~399 MB) is already below the mux's, and superfast segments
  // feeding a superfast mux bloated the final file to 27.7 MB
  // (vs 18.4 MB with veryfast segments, 9.8 MB all-veryfast) for no
  // needed headroom. The no-libass fallback ships the segments
  // directly (-c:v copy), where veryfast at crf 23 is still fine for
  // mostly-static slides.
  await run(FFMPEG_BIN, [
    ...segmentInputArgs(imageFile),
    '-vf', vf,
    '-t', String(duration), '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-y', outFile,
  ], { timeoutMs: 10 * 60 * 1000 });
}

// ---------------------------------------------------------------------------
// Face / Character mode — movement on a single face photo.
// (2026-12-02, user complaint: the v1 face video was a completely static
// photo — no motion at all — and he expected an animated face video like
// the ones he makes. v2 added a slow zoom-in. 2026-12-02 again: "thora
// sahi hy, mazeed animate" — more motion wanted, GIF-based if possible.)
//
// What the free engine CAN do (all verified with FFmpeg, measured):
//   * GIF as face source: an animated GIF's frames DO advance through
//     the pipeline (flat-background test: a black square's centroid
//     moved 567 -> 1395 between 0.5 s and 2.5 s with `-i gif` +
//     `fps=25`). So a user-supplied animated avatar GIF plays its
//     animation, looped, for the whole video.
//   * Stronger zoom: scale with `eval=frame` and a time-based size
//     expression (1.0x -> 1.3x over the video) plus a subtle ±0.02
//     breathing pulse. Verified on the still portrait: mean abs frame
//     diff 0.5 s vs 3.5 s = 32 (v2's zoompan zoom was 8) — 4x stronger.
// What it CANNOT do (tried, measured, dropped — do not re-try blindly):
//   * Pan: crop x/y are evaluated ONCE at init (F2 test: identical
//     centroids with and without a time-based crop pan), and zoompan's
//     x with 'on' does not track its formula either (G1/G2 tests:
//     centroids identical to the no-pan baseline). There is no
//     shippable free pan — the zoom + GIF animation carry the motion.
//   * Lip-sync / talking-head animation: needs paid HeyGen/D-ID.
//   * zoompan for the zoom itself: its zoom state RESETS on every new
//     input frame (E1 test on a GIF: bbox stayed 484 px — no growth),
//     so it freezes a GIF on its first frame. That is why the zoom is
//     now scale-based, not zoompan-based.
// GIF input handling: the old makeSegment flags (`-framerate 25 -loop 1`)
// REJECT a GIF outright ("Option framerate not found" — -framerate is an
// image2-demuxer option, not a gif-demuxer one). A GIF must be opened
// with `-ignore_loop 0 -i` (respect its loop count; most GIFs loop
// forever) and an `fps=25` filter. Downloads are saved with the right
// extension (magic-byte check, not the URL) so the branch can tell.
// A GIF is 256 colours by nature, so a photo GIF looks more posterised
// than the same photo as a JPG — that is the format, not a bug.
// GIF SIZE WARNING (2026-12-02, measured): a GIF face video came out
// 96 MB for 54 s (14 Mbps) vs 3.7 MB for the same video from a JPG.
// Root cause, measured: adjacent GIF frames differ by ~12 grey levels
// across the WHOLE background (per-frame palette/dither shimmer), so
// x264 sees the entire frame change every frame. hqdn3d barely helps
// (2%), crf 28 halves it, a single global palette changes nothing —
// but a 1 px `avgblur` before the upscale kills the high-frequency
// dither grain: 8.5 MB -> 1.35 MB for a 4 s clip (6x smaller), face
// still sharp on visual check. So GIF segments get `avgblur=1`; stills
// do not need it (F3: 534 KB for 4 s with no blur).
// ---------------------------------------------------------------------------
export const FACE_ZOOM_MAX = 1.3; // whole-video zoom for a single face photo
export const FACE_ZOOM_PER_SHOT = 1.08; // per-shot zoom when several supplied photos cycle (reset is invisible — the photo changes at the cut)
export const FACE_ZOOM_PULSE = 0.02; // subtle breathing pulse on the zoom (±2%)
export const DOC_ZOOM_MAX = 1.06; // subtle documentary drift zoom (2026-12-06): 1.0x <-> 1.06x per zoomed ~5 s shot (every 7th shot only, see docShotZooms) — barely-there, not dramatic like face mode's 1.3x

/** True when a downloaded buffer is a GIF (GIF87a / GIF89a magic). */
export function isGifBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 6
    && buf.subarray(0, 3).toString('latin1') === 'GIF'
    && (buf.subarray(3, 6).toString('latin1') === '87a' || buf.subarray(3, 6).toString('latin1') === '89a');
}

/** True when a file on disk is a GIF (first 6 bytes). Null/false on any failure. */
export function isGifFile(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(6);
    const n = fs.readSync(fd, buf, 0, 6, 0);
    fs.closeSync(fd);
    return n === 6 && isGifBuffer(buf);
  } catch {
    return false;
  }
}

/** True when this job is a Face / Character video: explicitly flagged,
 *  or using exactly one supplied photo (the Face mode pipeline — one
 *  photo presented across all shots). Documentary jobs (Openverse pool
 *  or several supplied photos) are NOT face mode and stay static. */
export function isFaceMode(job) {
  if (!job) return false;
  if (job.faceMode === true || job.mode === 'face') return true;
  return Array.isArray(job.images) && job.images.length === 1;
}

/**
 * FFmpeg video filter for a face segment: zoom from zoomStart to zoomEnd
 * over `duration` seconds, plus a subtle breathing pulse (±FACE_ZOOM_PULSE).
 * Implemented as a time-based scale (`eval=frame`: scale re-evaluates its
 * size expressions per frame — without it, `t` is rejected at init) then
 * a centred crop back to 1920x1080. `fps=25` first normalises the input
 * frame rate: a still arrives at 25 fps already (no-op), a GIF arrives
 * at its own fps (8-10 fps) and is duplicated up to 25 fps so `t`
 * advances smoothly and the GIF's own frames keep advancing too.
 * `max(1, ...)` keeps the scale at or above the output size so the crop
 * never exceeds the frame. `eq` is the brightness lift (see brightnessEq).
 * `opts.gif`: for a GIF source, a 1 px `avgblur` right after fps=25
 * kills the GIF's per-frame dither shimmer (see the GIF SIZE WARNING
 * above) before the upscale amplifies it; stills skip it.
 * `opts.pulse`: breathing pulse amplitude (default FACE_ZOOM_PULSE);
 * 0 disables it (used by the documentary drift — on a 6% zoom a ±2%
 * wobble would read as breathing, not drift). `zoomEnd` may be below
 * `zoomStart` (zoom-out, used by the documentary drift); only the 1x
 * floor is enforced, never a forced zoom-in.
 */
export function faceZoomFilter(zoomStart, zoomEnd, duration, eq = EQ_BRIGHT, opts = {}) {
  const start = Math.max(1, Number(zoomStart) || 1);
  const end = Math.max(1, Number(zoomEnd) || start);
  const dur = Math.max(1, Number(duration) || 1);
  // NOTE (2026-12-06, measured): a negative span MUST be written as a
  // subtraction (`1.06-0.0600*...`), never as `1.06+-0.0600*...` —
  // the `+-` form evaluates to ~1.0 for the whole shot (the zoom-out
  // barely moved: full-range frame diff 11 vs 40 for zoom-in on the
  // same test image), i.e. FFmpeg does not parse the added negative
  // the way the expression reads. With the subtraction form the
  // zoom-out measures the same as the zoom-in.
  const span = end - start;
  const zoomTerm = span < 0
    ? `${start}-${Math.abs(span).toFixed(4)}*min(t,${dur})/${dur}`
    : `${start}+${span.toFixed(4)}*min(t,${dur})/${dur}`;
  const pulse = opts.pulse != null ? Number(opts.pulse) : FACE_ZOOM_PULSE;
  const pulseTerm = pulse ? `+${pulse}*sin(2*t)` : '';
  const z = `max(1,${zoomTerm}${pulseTerm})`;
  const denoise = opts.gif ? 'avgblur=1,' : '';
  return `fps=25,${denoise}scale=w='1920*(${z})':h='1080*(${z})':eval=frame,crop=1920:1080,setsar=1,eq=${eq},scale=in_range=pc:out_range=tv,format=yuv420p`;
}

/** Which documentary shots drift-zoom (2026-12-06, user correction):
 *  every 7th shot only (shots 0, 7, 14, 21...) — the rest stay
 *  completely static, like JetMotion's own stills, whose movement
 *  is real footage mixed in at some places only. The zoom direction
 *  still alternates across the zoomed shots (0 in, 7 out, 14 in...)
 *  because i % 2 flips between successive multiples of 7. */
export function docShotZooms(i) {
  return i % 7 === 0;
}

/** FFmpeg video filter for a STATIC documentary still (2026-12-06):
 *  plain scale/crop back to 1920x1080 with the brightness lift — no
 *  zoom at all. Same shape as the GIF branch but without fps=25 /
 *  avgblur (stills already get -framerate 25 -loop 1 from
 *  segmentInputArgs). */
export function docStaticFilter(eq = EQ_BRIGHT) {
  return `scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,eq=${eq},scale=in_range=pc:out_range=tv,format=yuv420p`;
}

/**
 * FFmpeg video filter for a DOCUMENTARY still (2026-12-06): a subtle
 * slow drift zoom, 1.0x <-> 1.06x across the shot — the closest free
 * equivalent of the life in JetMotion's videos. JetMotion's own stills
 * are completely static (verified 2026-12-06 on "The Only Animal That
 * Can Kill a Killer Whale": framing identical on repeat samples); the
 * movement there is real video footage mixed in at some places, which
 * the free tool cannot fetch (no stock-video API). So only every 7th
 * ~5 s still drifts barely-there (2026-12-06 user correction —
 * zooming every shot felt wrong); the rest stay completely static
 * (see docShotZooms / docStaticFilter). Zoom-in on zoomed shots with
 * an even index (0, 14, 28...), zoom-out on zoomed shots with an odd
 * index (7, 21, 35...) so a long video does not feel like one repeated
 * move — the cut hides the reset because the photo changes at the
 * cut. Alternating was picked over always-zoom-in for exactly that
 * variety over 35+ shots; both directions measure small-but-nonzero
 * (see the test). No breathing pulse: on a 6% zoom a ±2% wobble
 * would read as breathing, not drift. Same scale-based technique as
 * faceZoomFilter (eval=frame; NOT zoompan — its state resets per
 * input frame and would freeze a GIF), same centred crop back to
 * 1920x1080, SAR 1:1, DAR 16:9.
 */
export function docZoomFilter(zoomIn, duration, eq = EQ_BRIGHT) {
  return zoomIn
    ? faceZoomFilter(1, DOC_ZOOM_MAX, duration, eq, { pulse: 0 })
    : faceZoomFilter(DOC_ZOOM_MAX, 1, duration, eq, { pulse: 0 });
}

/** Input flags for a segment source: a GIF needs `-ignore_loop 0 -i`
 *  (see the Face-mode comment — `-framerate`/`-loop` reject GIF input);
 *  a still image keeps the old `-framerate 25 -loop 1` path. */
export function segmentInputArgs(imageFile) {
  return isGifFile(imageFile)
    ? ['-ignore_loop', '0', '-i', imageFile]
    : ['-framerate', String(FPS), '-loop', '1', '-i', imageFile];
}

// ---------------------------------------------------------------------------
// Brightness gate — no dark images in the video (2026-12-02).
// Measured on the v10 3-min job's 11 images (mean luma 0-255, FFmpeg
// scale=1:1 grey): bright shots 111-162, dark shots 67 (Lino Deadline
// B&W press room — the user's screenshot), 78 (Confederate press),
// 90, 92. Threshold 90 rejects the clearly dark ones (67, 78) and
// keeps 90+ with the medium lift (90 -> ~105 after the lift, verified).
// The lift was tested on the darkest image (mean 67): old lift 0.03 ->
// 74, medium 0.08/1.10 -> 86, gamma lift -> 103. The gamma lift is
// only used for dark fallback images; on a bright image (153) the
// medium lift gives 171 — bright, not washed out.
// ---------------------------------------------------------------------------
export const MIN_BRIGHTNESS = 90;
// Medium lift for kept (bright enough) images — replaces the old
// brightness=0.03:contrast=1.06 lift (2026-12-02).
export const EQ_BRIGHT = 'brightness=0.08:contrast=1.10:saturation=1.05';
// Strong lift for dark fallback images only (pool exhausted, no bright
// image left): gamma lifts shadows most, where dark photos live.
export const EQ_DARK_FALLBACK = 'brightness=0.08:contrast=1.08:gamma=1.15:saturation=1.05';

/** True when a measured mean luma (0-255) passes the brightness gate. */
export function isBrightEnough(mean) {
  return typeof mean === 'number' && Number.isFinite(mean) && mean >= MIN_BRIGHTNESS;
}

/** The eq lift for an image with this measured mean brightness. */
export function brightnessEq(mean) {
  return isBrightEnough(mean) || typeof mean !== 'number' ? EQ_BRIGHT : EQ_DARK_FALLBACK;
}

/**
 * Pick shot images from downloaded candidates (in pool order).
 * Candidates: { url, file, brightness (0-255, or null if unmeasurable),
 * attribution }. Bright-enough (or unmeasurable — fail open, never break
 * a render for a measurement failure) candidates are kept first, in pool
 * order, up to `wanted`. Dark candidates are rejected; only if the bright
 * ones run out are the brightest dark ones used as fallback, brightest
 * first. Returns { kept, rejected, usedFallback }.
 */
export function pickBrightImages(candidates, wanted) {
  const bright = [];
  const dark = [];
  for (const c of candidates) {
    if (c.brightness == null || isBrightEnough(c.brightness)) bright.push(c);
    else dark.push(c);
  }
  const kept = bright.slice(0, wanted);
  const rejected = [...dark];
  let usedFallback = 0;
  if (kept.length < wanted) {
    const fallback = [...dark].sort((a, b) => b.brightness - a.brightness);
    for (const c of fallback) {
      if (kept.length >= wanted) break;
      kept.push(c);
      usedFallback += 1;
    }
  }
  return { kept, rejected: rejected.filter((c) => !kept.includes(c)), usedFallback };
}

/**
 * Pixel size of an image file via ffprobe; null on any failure.
 * Used only to decide whether a downscale is needed — never throws.
 */
export async function probeImageSize(file) {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'csv=p=0', file,
    ]);
    let out = '';
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => finish(null));
    child.on('close', () => {
      const [w, h] = out.trim().split(',').map((n) => parseInt(n, 10));
      finish(Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { width: w, height: h } : null);
    });
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } finish(null); }, 60 * 1000).unref();
  });
}

/**
 * Downscale a downloaded still image so its long side is at most
 * MAX_IMAGE_WIDTH (1920) — the video frame is 1920x1080, so anything
 * larger only costs memory: a 6000x4000 JPEG decodes to ~72 MB of raw
 * pixels inside the segment filter, and three such decodes were the
 * prime suspect for the 512 MB OOM restarts of 2026-12-05.
 *   * Images already within 1920x1920 are left untouched (no
 *     re-encode, no quality loss, no wasted time).
 *   * Animated GIFs are left untouched — re-encoding would flatten
 *     the animation, and GIFs are small by nature.
 *   * Fail open: any probe/encode failure returns
 *     { downscaled: false } and the original file is kept, so a
 *     downscale problem can never break a render.
 * Returns { downscaled, widthBefore, widthAfter, heightBefore,
 * heightAfter } (sizes null when unmeasurable).
 */
export async function downscaleImageForRender(file) {
  const none = { downscaled: false, widthBefore: null, widthAfter: null, heightBefore: null, heightAfter: null };
  try {
    if (isGifFile(file)) return none;
    const size = await probeImageSize(file);
    if (!size) return none;
    if (size.width <= MAX_IMAGE_WIDTH && size.height <= MAX_IMAGE_WIDTH) {
      return { ...none, widthBefore: size.width, widthAfter: size.width, heightBefore: size.height, heightAfter: size.height };
    }
    const tmp = `${file}.downscaled.jpg`;
    // `-threads 2`: same host-CPU-count rule as the segment encodes —
    // an uncapped decode/scale of a 4617x3069 source on a many-CPU
    // host spawns threads the 0.1-CPU container cannot afford.
    await run(FFMPEG_BIN, [
      '-v', 'error', '-threads', '2', '-i', file,
      '-vf', `scale=${MAX_IMAGE_WIDTH}:${MAX_IMAGE_WIDTH}:force_original_aspect_ratio=decrease`,
      '-q:v', '3', '-y', tmp,
    ], { timeoutMs: 60 * 1000 });
    const after = await probeImageSize(tmp);
    if (!after) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } return { ...none, widthBefore: size.width, heightBefore: size.height }; }
    fs.renameSync(tmp, file);
    fsyncFile(file);
    return { downscaled: true, widthBefore: size.width, widthAfter: after.width, heightBefore: size.height, heightAfter: after.height };
  } catch (err) {
    console.warn(`[render] downscale skipped for ${file}: ${err.message}`);
    try { fs.unlinkSync(`${file}.downscaled.jpg`); } catch { /* ignore */ }
    return none;
  }
}

/**
 * Mean luma (0-255) of an image file: FFmpeg scales it to a single grey
 * pixel (the average of the whole frame) and returns that byte. Returns
 * null on any failure (caller treats null as bright — fail open).
 */
export async function measureMeanBrightness(file) {
  return new Promise((resolve) => {
    const child = spawn(FFMPEG_BIN, [
      '-v', 'error', '-threads', '2', '-i', file,
      '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-',
    ]);
    const chunks = [];
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    child.stdout.on('data', (d) => chunks.push(d));
    child.on('error', () => finish(null));
    child.on('close', () => {
      const buf = Buffer.concat(chunks);
      finish(buf.length >= 1 ? buf[0] : null);
    });
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } finish(null); }, 60 * 1000).unref();
  });
}

// One-sentence voice sample for real-voice previews (GET /sample).
// Same sentence the speaker tests used, so a preview is directly
// comparable to the measured samples in samples/speaker-test/.
export const SAMPLE_TEXT = 'The history of the printing press changed the world forever.';
/**
 * One-sentence voice preview. `lengthScale` is the role's Piper
 * lengthScale (2026-12-06: roles are slowed to ~160 wpm effective, and
 * a preview at 1.0 would sound faster than the video) — the /sample
 * handler passes the role's value when a voiceId is given; a bare
 * speaker id has no role, so it defaults to 1.0.
 */
export async function synthesizeSample(speaker, text = SAMPLE_TEXT, lengthScale = 1.0) {
  if (!Number.isInteger(speaker) || speaker < 0 || speaker >= VOICE_SPEAKER_COUNT) {
    throw new Error(`invalid speaker ${speaker}`);
  }
  const modelPath = path.join(VOICE_DIR, `${PIPER_MODEL}.onnx`);
  if (!fs.existsSync(modelPath)) {
    throw new Error(`voice model missing: ${modelPath} (run scripts/download-voices.sh)`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-sample-'));
  const out = path.join(dir, 'sample.wav');
  try {
    await run(PIPER_BIN, [
      '--model', modelPath,
      '--speaker', String(speaker),
      '--length_scale', String(lengthScale),
      '--output_file', out,
    ], { input: String(text).slice(0, 200), timeoutMs: 60 * 1000, env: PIPER_MEM_ENV });
    const buf = fs.readFileSync(out);
    if (buf.length < 1000) throw new Error('piper produced no sample audio');
    return buf;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Full render for a job. Updates the job record as it goes. Throws on failure. */
export async function renderJob(job, script) {
  const dir = jobPath(job.id);
  // Per-name speaker override (tool sends the named voice's speaker id):
  // same model + lengthScale as the role, but that speaker's voice.
  // resolveRenderVoice returns null only for an invalid override — the
  // server rejects those with 400 before a job is created, so this is a
  // belt-and-braces fallback to the role's own speaker, never a crash.
  const rv = resolveRenderVoice(job.voiceId, job.speaker) || resolveRenderVoice(null, null);
  const voice = { model: rv.model, speaker: rv.speaker, lengthScale: rv.lengthScale };
  const shots = splitShots(script);
  const durations = shots.map(shotDurationSeconds);
  const totalSeconds = durations.reduce((a, b) => a + b, 0);

  updateJob(job.id, { status: 'rendering', progress: 5, progressNote: 'Finding images' });

  // 2. Images first, narration second (SERIAL — 2026-12-06, second OOM
  // fix: the 22:43 PKT 3-min Mila render OOM'd in the image stage on the
  // new code. Piper (~276-307 MB) running CONCURRENTLY with image
  // downloads peaked at ~458 MB locally — only ~55 MB under the 512 MB
  // line — so a transient spike tipped it over. Downloads now complete
  // fully (search + Phase A + Phase B) BEFORE Piper starts, so the two
  // memory peaks never overlap. The cost is the overlap's wall-time
  // saving; the render is slower but fits 512 MB.)
  // The model check stays fail-fast (before any download): a missing
  // model is a deploy problem, not a render problem.
  const modelPath = path.join(VOICE_DIR, `${voice.model}.onnx`);
  if (!fs.existsSync(modelPath)) {
    throw new Error(`voice model missing: ${modelPath} (run scripts/download-voices.sh)`);
  }
  // Record the EFFECTIVE speaker on the job so /status shows the voice
  // that was actually used (role speaker, or the named voice's override).
  updateJob(job.id, { speaker: voice.speaker });
  const narration = path.join(dir, 'narration.wav');

  // 1. Images (one Openverse search, a second page when the shot count
  // needs more than 20 images — pool up to 40; fallback slides on any
  // failure). The search fetches 9 extra candidates beyond the shot
  // count so the brightness gate has replacements for dark images
  // (see pickBrightImages), capped at the 40-image pool.
  let images = [];
  let imageBrightness = []; // mean luma per image, parallel to `images`
  let imagesSource = 'fallback';
  let darkImagesRejected = 0;
  let darkFallbackUsed = 0;
  try {
    // Supplied images (Face / Character mode) replace the Openverse search:
    // the tool passes the user's own photo and it presents the script.
    // Attribution is the URL itself — there is no Openverse record for it.
    let pool = [];
    if (Array.isArray(job.images) && job.images.length > 0) {
      pool = job.images.slice(0, 20).map((u) => ({ url: String(u), attribution: `Supplied image: ${String(u)}` }));
      imagesSource = 'supplied';
    } else {
      const found = await searchImages(job.topic, Math.min(shots.length + 15, 80));
      pool = found.images;
      if (pool.length > 0) imagesSource = 'openverse';
    }
    if (pool.length > 0) {
      // Cache downloads by URL: a 25-min render has ~267 shots but only
      // a 40-image pool, so the same URL would otherwise be downloaded
      // ~7x — and each extra download is another chance for a Wikimedia
      // 429 (2026-12-02: 4 of 11 images hit 429 in v9).
      // Phase A — downloads, in parallel (2026-12-06 speed): the old
      // loop downloaded one image at a time with a 5 s gap between
      // each, so a 40-image pool cost 200 s of gaps alone, plus each
      // download's own latency — the image stage was ~13 min of a
      // 22-min 30 s render. Downloads now run IMAGE_DOWNLOAD_CONCURRENCY
      // (3) at a time with the 5 s gap between BATCH starts, and each
      // buffer is written to disk immediately (never held past its own
      // download — at most 3 x 5 MB in flight). The gap is kept because
      // Wikimedia 429s rapid requests; the retry logic is the backstop
      // if a batch still gets throttled. Trade-off, stated plainly:
      // the old loop stopped downloading once enough bright images were
      // kept; with processing deferred to Phase B that early exit is
      // gone and the full pool is downloaded — for the 3-min target
      // workload (35 shots, 40-image pool) that is the same work, and
      // for short videos it costs a few extra parallel downloads,
      // which is a small price for the brightness gate's replacements.
      const downloaded = new Map(); // url -> { file, attribution }
      let fileCounter = 0;
      const downloadOne = async (img) => {
        if (downloaded.has(img.url)) return;
        try {
          const buf = await downloadImageWithRetry(img.url);
          // Save with the REAL extension (magic bytes, not the URL): a GIF
          // saved as .jpg would still decode, but makeSegment branches its
          // input flags on the file being a GIF — so the extension must say so.
          const ext = isGifBuffer(buf) ? '.gif' : '.jpg';
          const file = path.join(dir, `img-${fileCounter}${ext}`);
          fileCounter += 1;
          fs.writeFileSync(file, buf);
          fsyncFile(file);
          downloaded.set(img.url, { file, attribution: img.attribution });
        } catch (err) {
          // Retries exhausted: log it (never silent) and move on — the
          // pick below fills from the good images instead of repeating one.
          console.warn(`[render] image failed after retries: ${img.url} — ${err.message}`);
        }
      };
      for (let b = 0; b < pool.length; b += IMAGE_DOWNLOAD_CONCURRENCY) {
        const batch = pool.slice(b, b + IMAGE_DOWNLOAD_CONCURRENCY);
        await Promise.all(batch.map(downloadOne));
        // Space BATCHES out so the host's rate limit has time to reset
        // (see IMAGE_DOWNLOAD_GAP_MS); a fast 429 failure must not start
        // the next batch immediately either.
        if (b + IMAGE_DOWNLOAD_CONCURRENCY < pool.length) {
          await new Promise((r) => setTimeout(r, IMAGE_DOWNLOAD_GAP_MS));
        }
      }
      // Phase B — downscale + brightness, right after the downloads
      // (Piper has NOT started yet — see the serial note above — so
      // no FFmpeg image step runs while Piper is alive, and peak
      // memory stays at the download-stage level instead of adding
      // a downscale on top of Piper's ~300 MB).
      const candidates = [];
      for (const [url, { file, attribution }] of downloaded) {
        // Downscale on the spot (2026-12-06): a 6000x4000 source
        // would otherwise be decoded full-size by the segment
        // filter on a 512 MB server. Fail-open — see the function.
        const scaled = await downscaleImageForRender(file);
        if (scaled.downscaled) {
          console.log(`[render] image downscaled ${scaled.widthBefore}x${scaled.heightBefore} -> ${scaled.widthAfter}x${scaled.heightAfter}: ${url}`);
        }
        // Brightness gate: measure, log, reject dark images (see
        // MIN_BRIGHTNESS). A measurement failure returns null and the
        // image is kept — fail open, never break a render for a measurement failure.
        const brightness = await measureMeanBrightness(file);
        if (brightness != null && !isBrightEnough(brightness)) {
          console.warn(`[render] image rejected as too dark (mean ${brightness} < ${MIN_BRIGHTNESS}): ${url}`);
        }
        candidates.push({ url, file, brightness, attribution });
      }
      const picked = pickBrightImages(candidates, shots.length);
      darkImagesRejected = picked.rejected.length;
      darkFallbackUsed = picked.usedFallback;
      for (const c of picked.rejected) {
        console.warn(`[render] dark image not used (mean ${c.brightness}): ${c.url}`);
      }
      if (picked.usedFallback > 0) {
        console.warn(`[render] pool had no bright image left for ${picked.usedFallback} shot(s); brightest dark image(s) used with gamma lift`);
      }
      images = picked.kept.map((c) => c.file);
      imageBrightness = picked.kept.map((c) => c.brightness);
      // Attributions must describe the images actually used, not the pool.
      updateJob(job.id, { attributions: picked.kept.map((c) => c.attribution), imagesSource, darkImagesRejected, darkFallbackUsed });
    }
  } catch (err) {
    updateJob(job.id, { progressNote: `Images unavailable (${err.message})` });
  }
  // Zero real photos is a failed render, not a colour-slides video (see
  // the header note, 2026-12-04). Fail loudly so the user can retry.
  if (images.length === 0) {
    throw new Error('No photos could be loaded for this video — the free image service did not answer. Please tap “Make video now” again to retry; no video was made.');
  }
  // Fill any missing shot images by cycling through the good ones, so a
  // residual failure spreads across different images instead of repeating
  // the first one (2026-12-02: images[0] repeated across 6 shots in v8).
  const goodCount = images.length;
  for (let i = 0; i < shots.length; i++) {
    if (!images[i]) {
      images[i] = goodCount > 0 ? images[i % goodCount] : (await makeFallbackSlide(dir, i, durations[i]));
      imageBrightness[i] = goodCount > 0 ? imageBrightness[i % goodCount] : null;
    }
  }
  fs.writeFileSync(
    path.join(dir, 'attributions.json'),
    JSON.stringify({ source: imagesSource, images: (job.attributions || []), darkImagesRejected, darkFallbackUsed }, null, 2),
  );
  fsyncFile(path.join(dir, 'attributions.json'));
  // 3. Narration with Piper — started ONLY NOW, after the image stage
  // finished (serial — see the note above): the image downloads and
  // downscales are done and their memory freed, so Piper's ~276-307 MB
  // peak runs against a quiet Node (~108 MB) instead of on top of
  // downloads. Awaiting here surfaces a Piper failure before any
  // segment is built.
  const narrationPromise = run(PIPER_BIN, [
    '--model', modelPath,
    '--speaker', String(voice.speaker),
    '--length_scale', String(voice.lengthScale),
    '--output_file', narration,
  ], { input: script, timeoutMs: 20 * 60 * 1000, env: PIPER_MEM_ENV });
  // Mark the rejection handled here: if a later stage throws first,
  // renderJob throws before the await below, and an un-awaited
  // rejection would otherwise crash the server process. Awaiting the
  // original promise later still surfaces its error.
  narrationPromise.catch(() => {});
  await narrationPromise;
  if (!fs.existsSync(narration) || fs.statSync(narration).size < 1000) {
    throw new Error('piper produced no narration audio');
  }
  updateJob(job.id, { imagesSource, progress: 20, progressNote: 'Narration recorded' });

  // 3. Captions — phrase by phrase, timed to the REAL narration length.
  // Piper's lengthScale-slowed pace is ~150 wpm — scale all caption
  // timings by actual/planned duration so they never drift vs the audio.
  const actualNarrationSeconds = await probeDuration(narration);
  const captionScale = actualNarrationSeconds
    ? Math.min(1.5, Math.max(0.5, actualNarrationSeconds / totalSeconds))
    : 1;
  // Segments must match the REAL narration length, not the planned one.
  // Piper's speed varies per voice (and per lengthScale), and the final
  // mux ends at the longer of video/audio — a video built at planned
  // length would CUT the narration tail whenever the real voice is
  // slower than 150 wpm (e.g. a 140 wpm voice loses ~7% of a 3-min
  // video). Scale every shot by the same factor the captions use, so
  // video and audio end together. (Fallback slides built in step 1
  // keep planned length — at most one shot's scale delta of silent
  // tail, since the mux no longer uses -shortest; see the mux note.)
  const scaledDurations = durations.map((d) => d * captionScale);
  const scaledTotalSeconds = scaledDurations.reduce((a, b) => a + b, 0);
  const captionEntries = buildCaptionEntries(shots, captionScale);
  const srtFile = path.join(dir, 'captions.srt');
  fs.writeFileSync(srtFile, srtFromEntries(captionEntries), 'utf8');
  // Karaoke .ass for the burned captions (JetMotion documentary style:
  // 3-5 words, spoken word gold). Written alongside the .srt; the .srt
  // is still delivered as a download.
  const assFile = path.join(dir, 'captions.ass');
  fs.writeFileSync(assFile, karaokeAss(shots, captionScale), 'utf8');

  // 4. Segments, then concat, then mux audio + captions.
  // Face / Character mode: a single supplied face photo is rendered as
  // ONE segment for the whole video (zoom 1.0x -> 1.3x) so the zoom
  // never resets at a shot cut. With several supplied photos the zoom
  // is per shot (1.0x -> 1.08x) — the reset is invisible there because
  // the photo changes at the cut. Documentary segments: every 7th shot
  // gets the subtle drift zoom (docZoomFilter, 1.0x <-> 1.06x,
  // alternating in/out across the zoomed shots); the rest stay
  // completely static, like JetMotion's own stills.
  const faceMode = isFaceMode(job);
  if (faceMode) updateJob(job.id, { faceMode: true });
  updateJob(job.id, { progress: 40, progressNote: 'Building video scenes' });
  const segmentFiles = [];
  // `images` was filled by cycling to one entry per shot, so its length
  // is the shot count even for a single supplied photo — count UNIQUE
  // files instead: one unique photo = one continuous segment.
  const uniqueImageCount = new Set(images).size;
  if (faceMode && uniqueImageCount === 1) {
    const seg = path.join(dir, 'seg-000.mp4');
    await makeSegment(images[0], scaledTotalSeconds, seg, brightnessEq(imageBrightness[0]), { face: true, zoomStart: 1, zoomEnd: FACE_ZOOM_MAX });
    segmentFiles.push(seg);
    updateJob(job.id, { progress: 80, progressNote: `Scene 1/1` });
  } else {
    for (let i = 0; i < shots.length; i++) {
      const seg = path.join(dir, `seg-${String(i).padStart(3, '0')}.mp4`);
      await makeSegment(images[i], scaledDurations[i], seg, brightnessEq(imageBrightness[i]), faceMode ? { face: true, zoomStart: 1, zoomEnd: FACE_ZOOM_PER_SHOT } : { docZoom: docShotZooms(i), docZoomIn: i % 2 === 0 });
      segmentFiles.push(seg);
      updateJob(job.id, { progress: 40 + Math.round((i / shots.length) * 40), progressNote: `Scene ${i + 1}/${shots.length}` });
    }
  }
  const concatList = path.join(dir, 'concat.txt');
  fs.writeFileSync(concatList, segmentFiles.map((f) => `file '${f}'`).join('\n'));
  const silent = path.join(dir, 'silent.mp4');
  await run(FFMPEG_BIN, [
    '-f', 'concat', '-safe', '0', '-i', concatList,
    '-c', 'copy', '-y', silent,
  ], { timeoutMs: 10 * 60 * 1000 });

  const output = path.join(dir, 'video.mp4');
  updateJob(job.id, { progress: 85, progressNote: 'Adding voice and captions' });
  const muxArgs = [
    '-i', silent, '-i', narration,
    '-map', '0:v', '-map', '1:a',
    '-c:a', 'aac', '-b:a', '128k',
    // NO `-shortest` (2026-12-06, OOM root-cause #1, measured on both
    // the Ubuntu ffmpeg 8.1.2 and the johnvansickle static 7.0.2 that
    // Render runs): a video re-encode + audio encode WITH -shortest
    // peaks at ~1070-1170 MB RSS, vs ~340 MB without it — the flag
    // makes FFmpeg queue video frames (26 s of 1080p = ~650 frames)
    // instead of flowing them to the encoder. Video-only encode
    // (340 MB) and video-copy + audio (50 MB) are both fine; only the
    // combined encode + -shortest explodes, and it does not depend on
    // the subtitles filter (a no-filter video+audio encode also
    // peaks at ~1070 MB). The flag is also unnecessary here: the video
    // length is built from the REAL narration length (captionScale),
    // so video and audio already end within a fraction of a second
    // of each other; without -shortest the output simply ends at the
    // longer of the two, with at most a sub-second silent tail.
  ];
  try {
    // Burned captions need a video re-encode (a filter + -c:v copy cannot mix).
    // JetMotion documentary captions are karaoke .ass (see karaokeAss):
    // 3-5 words, bottom-centre, one line, spoken word gold. The .ass file
    // carries its own style, so no force_style is applied. NOTE (verified
    // 2026-12-01, full timed check): the old black-bar / phrase-by-phrase
    // style was WRONG and has been removed — do not reintroduce drawbox bars.
    await run(FFMPEG_BIN, [
      ...muxArgs.slice(0, 8),
      '-vf', `subtitles=${assFile}`,
      '-c:v', 'libx264', '-threads', '2', '-preset', 'superfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      ...muxArgs.slice(8), '-y', output,
    ], { timeoutMs: 10 * 60 * 1000 });
  } catch (err) {
    console.warn(`[render] caption mux failed (${err.message}); retrying ultrafast`);
    try {
      await run(FFMPEG_BIN, [
        ...muxArgs.slice(0, 8),
        '-vf', `subtitles=${assFile}`,
        '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
        ...muxArgs.slice(8), '-y', output,
      ], { timeoutMs: 15 * 60 * 1000 });
    } catch (err2) {
      console.warn(`[render] caption retry failed (${err2.message}); shipping without burned captions`);
      await run(FFMPEG_BIN, [...muxArgs.slice(0, 8), '-c:v', 'copy', ...muxArgs.slice(8), '-y', output], { timeoutMs: 10 * 60 * 1000 });
    }
  }
  if (!fs.existsSync(output)) throw new Error('ffmpeg produced no video');

  const bytes = fs.statSync(output).size;
  // Report the REAL video length (the narration actually recorded), not
  // the planned one: Piper speaks ~150 wpm (lengthScale-slowed), but
  // per-voice speed varies, and the tool's "N min long" label must match
  // the file it downloads.
  // Falls back to the planned total only if the probe failed (null).
  const realDurationSeconds = actualNarrationSeconds
    ? Math.round(actualNarrationSeconds)
    : Math.round(totalSeconds);
  updateJob(job.id, {
    status: 'done',
    progress: 100,
    progressNote: 'Done',
    outputFile: 'video.mp4',
    outputBytes: bytes,
    durationSeconds: realDurationSeconds,
    imagesSource,
  });
  return { output, bytes, durationSeconds: realDurationSeconds, shots: shots.length };
}
