# MotionForge render worker — free cloud engine for the JetMotion clone

Free, $0/month. No paid API, no monthly cost beyond the hosting the site
already has. Renders real videos: **real Openverse photos + real Piper
narration + captions, 1920×1080 MP4** — replacing the tool's current
on-device preview render (coloured shapes + captions, no images, no sound).

## What it is

A zero-dependency Node.js web service (Node ≥ 20 stdlib only) that runs on
**Render free tier** as a web service — a background worker is *not* a free
instance type on Render, so rendering runs in-process, one job at a time.

| Piece | Free source | Cost / key |
|---|---|---|
| Voice | Piper TTS, two pools — **default: Clean 100** `en_US-clean100-medium` (**CC BY 4.0**, 245 speakers in one file; default speaker 118, best-scored English voice in loudness.ai LA-RB-2026-003). **Optional: LibriTTS-R** `en_US-libritts_r-medium` (**CC BY 4.0**, 904 speakers) — same six roles, opt-in only, labelled "LibriTTS-R (optional, user accepts copyright responsibility)". Copyright responsibility for the optional pool is the **user's** (mith's decision 2026-11-28: "YouTube copyright is my responsibility, leave it to me"). The optional pool is never selected by default. | $0, no key |
| Images | Openverse API (`api.openverse.org/v1/images/`) — openly licensed, licence + attribution per image | $0, no key (anonymous 20/min, 200/day, max 20/page) |
| Video | FFmpeg (static build on Render, system ffmpeg locally) | $0 |
| Hosting | Render free web service: 512 MB RAM, <1 CPU, sleeps after 15 min idle (~1 min wake), 750 free hours/month, no persistent disk | $0 |

**Do NOT use** Amy / Lessac / Ryan Piper voices: Amy and Lessac carry
research-only terms, Ryan is CC BY-NC-SA (non-commercial). **No paid
ElevenLabs voice is copied or recorded** — the six roles in `lib/voices.js`
only match JetMotion *styles* (calm documentary, warm female, newsreader,
storyteller, older authoritative, grandpa) with free Clean 100 speakers.
Default voice is Clean 100 speaker 118 (LibriTTS-R reader 3983), the
best-scored English voice (96.4) in the loudness.ai study LA-RB-2026-003.
**LibriTTS-R model — optional pool, restored 2026-11-28:** the
`en_US-libritts_r-medium` model (904 speakers, CC BY 4.0) is back as an
opt-in second pool with the same six roles (`libritts-*` voice ids). It was
first dropped on a precautionary basis — the loudness.ai study excluded
102 official voice files, 76 fine-tuned from the Lessac voice, whose
recordings are licensed for non-commercial use — then restored at mith's
explicit request: he said YouTube copyright is his responsibility, "leave
it to me", so add the old voices if possible. This is legally unsettled:
no proven issue with the LibriTTS-R model itself has been established,
and Clean 100 is itself trained on a subset of LibriTTS-R. **Copyright
responsibility for the optional pool is the user's (mith's).** The tool
must label these voices "LibriTTS-R (optional, user accepts copyright
responsibility)", must never select them by default, and must keep Clean
100 speaker 118 as the default voice. Which speaker actually sounds like
each style is **not yet confirmed by listening** for either pool — see
"Friday listening test" below. A real 11.8 s sample of speaker 118 is in
`samples/speaker-118-printing-press.wav` (generated 2026-11-28 with
Piper 1.2.0). No LibriTTS-R sample has been generated (the model is not
downloaded locally); generate one from the optional pool only after the
model is present.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | Render health check. `{ ok, rendering, queued, jobs }` |
| GET | `/voices` | Voice list + pools: 6 default Clean 100 roles + 6 optional LibriTTS-R roles (opt-in only), with `defaultPool: "clean100"` |
| POST | `/render` | `{ topic, script, voiceId?, durationMinutes? }` → `202 { id, status: "queued", queuePosition, expiresAt }` |
| GET | `/status/:id` | Progress, attributions, `imagesSource` (`openverse` or `fallback`), expiry |
| GET | `/download/:id` | Finished MP4 (409 until done, 410 after 48 h expiry) |
| GET | `/download/:id/captions` | `captions.srt` |
| GET | `/download/:id/attributions` | `attributions.json` (licence + creator per image) |

Rules: script 20–5,000 words (25 min @ 150 wpm = 3,750); one render at a
time; files **expire after 48 hours, like JetMotion**, then are deleted;
job files live in `os.tmpdir()` and are lost on spin-down/redeploy (free
tier has no persistent disk — the tool must tell users to download promptly).

Optional auth: set `RENDER_API_KEY` in the Render dashboard; the tool then
sends it as `X-Api-Key`. If it is not set, `/render` is open to anyone who
knows the URL — **set the key at deploy time**.

## Deploy (later — NOT done yet; do not deploy without mith's go-ahead)

1. Push this folder to a GitHub repo (private is fine).
2. Render dashboard → New → Web Service → pick the repo. Render detects
   `render.yaml` (Blueprint) — or create manually with these settings:
   - Runtime: Node, Plan: **Free**
   - Build command: `chmod +x scripts/download-voices.sh && ./scripts/download-voices.sh`
   - Start command: `node server.js`
   - Health check path: `/health`
3. In the dashboard, add env var `RENDER_API_KEY` = a long random string
   (generate one, keep it in the Secure Vault, never commit it).
4. Wait for the build (downloads Piper ~26 MB + Clean 100 model ~74 MB +
   optional LibriTTS-R model ~75 MB + static FFmpeg ~70 MB if no system ffmpeg). Check `GET /health` and
   `GET /voices` on the `https://<service>.onrender.com` URL.
5. Test a 30-second render (see below), then put the service URL + API key
   into the MotionForge tool's API & Settings (tool change, not in this repo).
6. First request after 15 min idle takes ~1 min (service waking) — the tool
   must show "waking the render server…" instead of failing.

## Local test

```sh
npm test            # node --test: Openverse live test + shot splitting + voice list
npm run check       # node --check on every file
node server.js      # then: curl localhost:3000/health
```

Smoke render (needs Piper + voice model + ffmpeg — see below):

```sh
chmod +x scripts/download-voices.sh && ./scripts/download-voices.sh
node server.js &
curl -X POST localhost:3000/render -H 'Content-Type: application/json' \
  -d '{"topic":"printing press history","script":"The printing press changed the world. ...","voiceId":"documentary-male"}'
curl localhost:3000/status/<id>
curl -o video.mp4 localhost:3000/download/<id>
```

## Friday listening test (still to do)

Play speaker 118 first — the sample is already in
`samples/speaker-118-printing-press.wav` (11.8 s, 2 sentences about the
printing press). Then play candidate Clean 100 speakers over the same 2
sentences, pick the speaker ids that actually sound calm-documentary /
warm-female / older / grandpa / newsreader, and update `lib/voices.js`
(`verifiedByListening: true`). Do the same for the optional LibriTTS-R
pool (speakers 0, 2, 3, 150, 400, 700 are placeholders) once its model
is downloaded — no LibriTTS-R sample exists yet. Right now all six roles use speaker 118
with different pacing only — distinct speakers for the other five roles
have NOT been identified, because the Clean 100 config maps speaker ids
to LibriTTS-R reader numbers with no published gender/style per speaker.
Until the test re-assigns them, the tool must not advertise the roles as
six different voices or as verified matches.

## Still untested (honest list)

- **No end-to-end render has run yet** — no full FFmpeg pipeline has
  executed in this workspace or on Render. Piper itself IS verified:
  binary 1.2.0 runs, Clean 100 model loads, speaker 118 produced a real
  11.8 s WAV (see `samples/`), real-time factor ~0.19. The LibriTTS-R
  model file is NOT downloaded locally; its download URL was verified
  live (HTTP 200, ~75 MB, 2026-11-28) but no LibriTTS-R narration has
  been generated yet, and no optional-pool voice has been heard.
- Piper CLI flags (`--model --speaker --length_scale --output_file`,
  stdin text) were used successfully for the sample; verify again with
  `./bin/piper --help` at deploy time.
- The `subtitles` (libass) burn-in path: if the FFmpeg build lacks libass
  the code falls back to no burned captions and still ships `captions.srt`.
  Which path a given FFmpeg build takes is untested.
- A 25-minute render on <1 CPU / 512 MB will take much longer than real
  time and has not been timed; the queue must be load-tested with 2 jobs.
- Openverse 429 handling, the 200/day anonymous cap under real use, and
  the 48-hour expiry sweep have not been exercised against a live deploy.
- Mobile check of the tool page and the YouTube direct upload (needs
  mith's own Google consent) are separate work, not in this repo.
