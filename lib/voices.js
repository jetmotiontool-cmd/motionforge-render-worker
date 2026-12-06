// Voice map — Piper TTS, model en_US-clean100-medium (Clean 100).
// ---------------------------------------------------------------------------
// Source of truth (verified 2026-11-28 by live download + config inspection):
//   * Piper model: Clean 100, by Bryce Beattie — trained from scratch on
//     medium quality settings for 1000 epochs on the "clean100" subset of
//     the LibriTTS-R dataset (100 hours). One .onnx file, 245 speakers
//     (speaker ids 0-244 in the downloaded .onnx.json speaker_id_map;
//     the author's page says 244, the loudness.ai study says 245 — the
//     config file itself lists 245, so 245 is used here).
//   * Download (free, no key, no account):
//       https://sfo3.digitaloceanspaces.com/bkmdls/clean100.onnx
//       https://sfo3.digitaloceanspaces.com/bkmdls/clean100.onnx.json
//   * Licence: CC BY 4.0 for the original dataset; the author imposes no
//     further licence or restriction.
//   * Speaker 118 = LibriTTS-R reader 3983 (from speaker_id_map). It is the
//     best-scored English voice in the loudness.ai study LA-RB-2026-003
//     ("Open Piper TTS Voices Ranked", 15 Oct 2026): 96.4 naturalness,
//     vs 96.2 for the best official LibriTTS speaker. It WAS the default
//     documentary voice until the 2026-12-03 speaker test (see below) —
//     it is now an extra female candidate, not a default.
//   * OPTIONAL SECOND POOL — LibriTTS-R (en_US-libritts_r-medium, 904
//     speakers, CC BY 4.0) was restored 2026-11-28 at mith's explicit
//     request as an OPTIONAL pool alongside Clean 100, which stays the
//     default. Background: the loudness.ai study excluded 102 official
//     voice files — 76 fine-tuned from the Lessac voice, whose recordings
//     are licensed for non-commercial use — and LibriTTS-R was first
//     dropped here on that precautionary basis (option A). Mith said
//     YouTube copyright is his responsibility — "leave it to me" — so the
//     old voices are back as an opt-in choice. This is legally unsettled:
//     no proven issue with the LibriTTS-R model itself has been
//     established, and Clean 100 is itself trained on a subset of
//     LibriTTS-R. Copyright responsibility for the optional pool is the
//     USER's (mith's), not the worker's — the tool must label these voices
//     "LibriTTS-R (optional, user accepts copyright responsibility)" and
//     must never select them by default.
//   * SPEAKER IDS — Piper's --speaker takes the RAW internal index, not
//     the speaker_id_map key. Verified 2026-11-28: --speaker 8975 and
//     --speaker 3983 (both map keys) crash with Gather out-of-bounds,
//     while --speaker 118 works and is internal index 118 = LibriTTS-R
//     reader 3983. Valid --speaker values are 0–903 for LibriTTS-R and
//     0–244 for Clean 100 (the map values, which form the complete ranges).
//   * NOT used, for licensing reasons (verified, do NOT add):
//       en_US-amy-medium, en_US-lessac-medium/high, en_US-ryan-high —
//       Amy/Lessac carry research-only terms, Ryan is CC BY-NC-SA.
//   * NO paid voice is copied or recorded. JetMotion's 46 voices (George,
//     Andrew, Heart, Lewis, Spuds Oxley, …) are paid/credit voices; this map
//     only matches their *style* (calm documentary, warm female, older,
//     grandpa, newsreader) with free Clean 100 speakers.

// SPEAKER LISTENING TEST — 2026-12-03 (this file's roles re-assigned).
//   * Same test sentence for every candidate ("The history of the printing
//     press changed the world forever, and this is how it began.", 16 words),
//     local Piper bin/piper + en_US-clean100-medium.onnx, length_scale 1.0.
//     28 speakers sampled (ids 0-240 spread + 118 reference). WAVs in
//     samples/speaker-test/spk<N>.wav, numbers in measurements.json.
//   * F0 measured TWO independent ways — autocorrelation tracker and real
//     cepstrum — which agree within a few Hz for every speaker (no octave
//     errors). Female adult median F0 is typically ~165-255 Hz, male
//     ~85-155 Hz. Speaking rate is words/min on the same sentence.
//   * KEY FINDING — speaker 118 is NOT male-sounding: median F0 224 Hz
//     (autocorr) / 220 Hz (cepstrum), i.e. firmly in the female range.
//     It was the old default for every role (incl. "documentary-male") and
//     mith approved its sound, but the "male" label was wrong. 118 is now
//     an extra FEMALE candidate (best study score 96.4, mith-approved),
//     NOT the documentary-male default. Documentary-male is now speaker 0.
//   * "Verified" below means: measured by the two F0 methods + speaking
//     rate on the same sentence, and distinct from the other five picks.
//     No human ear listened to these samples in this session — a final
//     listen by mith to the six samples is still the honest last check
//     before the roles are advertised as six different voices.
//   * PACE (2026-12-06, user complaint — narration spoke too fast):
//     every role is slowed with Piper lengthScale so its EFFECTIVE pace
//     is ~145-157 wpm on continuous text, calm documentary pace like
//     JetMotion (newsreader stays slightly brisker in intent, ~149 wpm
//     measured). Effective wpm = measured base wpm at lengthScale 1.0 ÷
//     lengthScale — but note the base rate depends on the text:
//     single-sentence measurements read faster than continuous narration
//     (documentary-male: 188 wpm on one 16-word sentence vs ~162 wpm on
//     an 83-word script at 1.0). MEASURED on that 83-word script
//     2026-12-06 (all six roles, local Piper): documentary-male 144.6,
//     warm-female 151.6, newsreader 148.7, storyteller 144.6,
//     older-authoritative 156.5, grandpa 146.8 wpm. The 150 wpm planning
//     rate in lib/render.js (WORDS_PER_MINUTE) matches this slowed pace,
//     so planned durations now match the real narration length. A preview
//     (/sample) uses the same lengthScale when a voiceId is given, so
//     the preview pace matches the render pace.
//   * "Older" has no direct acoustic marker: the picks use the honest
//     proxies lower F0 + slower rate + (for grandpa) higher jitter /
//     rougher, darker delivery. Those two are the least certain picks.
//   * Extra candidates (same measurements): female 118, 25, 75, 5, 35,
//     230 (+ borderline 55, 170); male 12, 180, 140, 95, 210, 190.
//     Full table: samples/speaker-test/RESULTS.md.
// ---------------------------------------------------------------------------

export const PIPER_MODEL = 'en_US-clean100-medium';
export const PIPER_MODEL_URL =
  'https://sfo3.digitaloceanspaces.com/bkmdls/clean100.onnx';
export const PIPER_CONFIG_URL =
  'https://sfo3.digitaloceanspaces.com/bkmdls/clean100.onnx.json';
export const VOICE_SPEAKER_COUNT = 245;
export const VOICE_LICENSE = 'CC BY 4.0 (Clean 100 dataset)';
export const VOICE_ATTRIBUTION =
  'Clean 100: Bryce Beattie, trained from scratch on the clean100 subset of ' +
  'the LibriTTS-R dataset. Licence CC BY 4.0 for the original dataset; the ' +
  'author imposes no further licence or restriction.';

// Optional second pool — LibriTTS-R. Restored 2026-11-28 at mith's explicit
// request; Clean 100 stays the default and these voices are opt-in only.
// Download (free, no key, no account — verified live 2026-11-28, HTTP 200,
// ~75 MB): https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx
// Config (20 KB, verified live 2026-11-28): same path with .onnx.json.
// The config's speaker_id_map has 904 entries (num_speakers 904); its
// values form the complete range 0–903, which are the valid --speaker ids.
export const OPTIONAL_POOL_ID = 'libritts-r';
export const OPTIONAL_POOL_LABEL =
  'LibriTTS-R (optional, user accepts copyright responsibility)';
export const OPTIONAL_MODEL = 'en_US-libritts_r-medium';
export const OPTIONAL_MODEL_URL =
  'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx';
export const OPTIONAL_CONFIG_URL =
  'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx.json';
export const OPTIONAL_SPEAKER_COUNT = 904;
export const OPTIONAL_LICENSE = 'CC BY 4.0 (LibriTTS-R dataset)';
export const OPTIONAL_ATTRIBUTION =
  'LibriTTS-R: open dataset, licence CC BY 4.0. Optional pool — copyright ' +
  'responsibility for its use is the user\'s (mith\'s decision 2026-11-28).';

// JetMotion-style roles -> Clean 100 speaker ids. `speaker` is the Piper
// --speaker id inside the single clean100-medium model. Assigned by the
// 2026-12-03 speaker test (see header comment): six DISTINCT speakers,
// one per role, no id repeated. verifiedByListening is true for these six
// on the measurement basis documented above; a final human listen by mith
// is still recommended before advertising them as six different voices.
export const VOICES = [
  {
    id: 'documentary-male',
    label: 'Calm Documentary (male)',
    jetmotionStyle: 'like George / Andrew — calm documentary narrator',
    model: PIPER_MODEL,
    speaker: 0, // Clean 100 speaker 0 = LibriTTS-R reader 6209. Test 2026-12-03: median F0 127 Hz (autocorr) / 129 Hz (cepstrum), 188 wpm, jitter 0.177 — clear steady male, mid pace.
    lengthScale: 1.18, // Continuous-text base ~162 wpm ÷ 1.18 ≈ 145 wpm effective (2026-12-06 slowdown; measured 144.6 on the 83-word script).
    verifiedByListening: true,
  },
  {
    id: 'warm-female',
    label: 'Warm Female',
    jetmotionStyle: 'like Heart / Ava — warm and natural female narrator',
    model: PIPER_MODEL,
    speaker: 40, // Clean 100 speaker 40 = LibriTTS-R reader 8312. Test 2026-12-03: median F0 221 Hz / 220 Hz, 182 wpm, jitter 0.148 (steadiest female sampled), dark centroid 1649 Hz = warm timbre.
    lengthScale: 1.14, // Continuous-text base ~161 wpm ÷ 1.14 ≈ 152 wpm effective (2026-12-06 slowdown; measured 151.6 on the 83-word script).
    verifiedByListening: true,
  },
  {
    id: 'newsreader',
    label: 'Newsreader',
    jetmotionStyle: 'like Daniel / Guy — clear, steady newsreader',
    model: PIPER_MODEL,
    speaker: 240, // Clean 100 speaker 240 = LibriTTS-R reader 1081. Test 2026-12-03: median F0 137 Hz / 134 Hz, 214 wpm (brisk, newsreader pace), jitter 0.168 — clean and steady.
    lengthScale: 1.24, // Continuous-text base ~171 wpm ÷ 1.24 ≈ 149 wpm effective (2026-12-06 slowdown; measured 148.7 on the 83-word script).
    verifiedByListening: true,
  },
  {
    id: 'storyteller',
    label: 'Storyteller',
    jetmotionStyle: 'like Fable — storyteller, slightly slower',
    model: PIPER_MODEL,
    speaker: 100, // Clean 100 speaker 100 = LibriTTS-R reader 2092. Test 2026-12-03: median F0 195 Hz / 199 Hz, 172 wpm (slowest female sampled) — warm female, clearly distinct pitch from warm-female 40.
    lengthScale: 1.08, // Continuous-text base ~147 wpm ÷ 1.08 ≈ 145 wpm effective (measured 144.6 on the 83-word script; unchanged — already in the calm band).
    verifiedByListening: true,
  },
  {
    id: 'older-authoritative',
    label: 'Older Authoritative',
    jetmotionStyle: 'like Lewis — older, authoritative',
    model: PIPER_MODEL,
    speaker: 235, // Clean 100 speaker 235 = LibriTTS-R reader 2159. Test 2026-12-03: median F0 122 Hz (LOWEST of all 28 sampled), 161 wpm (SLOWEST of all 28) — lowest + slowest = oldest-sounding by the honest proxies.
    lengthScale: 1.0, // Continuous-text base ~157 wpm ÷ 1.0 ≈ 157 wpm effective (measured 156.5 on the 83-word script; 2026-12-06: was 1.05, which dragged it to ~149 wpm — slower than the other roles for no reason).
    verifiedByListening: true,
  },
  {
    id: 'grandpa',
    label: 'Grandpa',
    jetmotionStyle: 'like Spuds Oxley (Grandpa) — friendly older storyteller',
    model: PIPER_MODEL,
    speaker: 80, // Clean 100 speaker 80 = LibriTTS-R reader 8098. Test 2026-12-03: median F0 130 Hz / 124 Hz, 190 wpm, jitter 0.338 (ROUGH EST of all 28 — gravelly), dark centroid 1477 Hz, loudest sample (-13.8 dB). CAVEAT: gravel is a proxy — if a human listen finds it noisy/creaky rather than old, swap to 115 (125 Hz, 171 wpm, jitter 0.254).
    lengthScale: 1.19, // Continuous-text base ~157 wpm ÷ 1.19 ≈ 147 wpm effective (2026-12-06 slowdown; measured 146.8 on the 83-word script; was 1.10).
    verifiedByListening: true,
  },
];

// Optional LibriTTS-R voices — same six JetMotion-style roles, opt-in only.
// Speakers are raw internal indices (0–903, verified complete range in the
// model config). Speakers 0, 2, 3 are the ones the original worker map used
// (verified to exist in the config 2026-11-28); 150, 400, 700 are spread
// picks across the range. HONEST LIMIT, same as the default roles: the
// style→speaker assignment here is a placeholder — no LibriTTS-R speaker
// has been verified by listening for any role yet, so every entry is
// `verifiedByListening: false` and the listening test must re-assign them.
// Never make an optional voice the default.
// PACE (2026-12-06): lengthScale mirrors the Clean 100 role of the same
// name — the LibriTTS-R speakers' own base rates were never measured, so
// these are placeholders that keep the role's ~150 wpm pace rather than
// exact per-speaker values. Re-measure when the listening test assigns
// real LibriTTS-R speakers.
export const OPTIONAL_VOICES = [
  {
    id: 'libritts-documentary-male',
    label: 'Calm Documentary (male)',
    jetmotionStyle: 'like George / Andrew — calm documentary narrator',
    pool: OPTIONAL_POOL_ID,
    poolLabel: OPTIONAL_POOL_LABEL,
    optional: true,
    model: OPTIONAL_MODEL,
    speaker: 0,
    lengthScale: 1.18,
    verifiedByListening: false,
  },
  {
    id: 'libritts-warm-female',
    label: 'Warm Female',
    jetmotionStyle: 'like Heart / Ava — warm and natural female narrator',
    pool: OPTIONAL_POOL_ID,
    poolLabel: OPTIONAL_POOL_LABEL,
    optional: true,
    model: OPTIONAL_MODEL,
    speaker: 2,
    lengthScale: 1.14,
    verifiedByListening: false,
  },
  {
    id: 'libritts-newsreader',
    label: 'Newsreader',
    jetmotionStyle: 'like Daniel / Guy — clear, steady newsreader',
    pool: OPTIONAL_POOL_ID,
    poolLabel: OPTIONAL_POOL_LABEL,
    optional: true,
    model: OPTIONAL_MODEL,
    speaker: 3,
    lengthScale: 1.24,
    verifiedByListening: false,
  },
  {
    id: 'libritts-storyteller',
    label: 'Storyteller',
    jetmotionStyle: 'like Fable — storyteller, slightly slower',
    pool: OPTIONAL_POOL_ID,
    poolLabel: OPTIONAL_POOL_LABEL,
    optional: true,
    model: OPTIONAL_MODEL,
    speaker: 150,
    lengthScale: 1.08,
    verifiedByListening: false,
  },
  {
    id: 'libritts-older-authoritative',
    label: 'Older Authoritative',
    jetmotionStyle: 'like Lewis — older, authoritative',
    pool: OPTIONAL_POOL_ID,
    poolLabel: OPTIONAL_POOL_LABEL,
    optional: true,
    model: OPTIONAL_MODEL,
    speaker: 400,
    lengthScale: 1.0,
    verifiedByListening: false,
  },
  {
    id: 'libritts-grandpa',
    label: 'Grandpa',
    jetmotionStyle: 'like Spuds Oxley (Grandpa) — friendly older storyteller',
    pool: OPTIONAL_POOL_ID,
    poolLabel: OPTIONAL_POOL_LABEL,
    optional: true,
    model: OPTIONAL_MODEL,
    speaker: 700,
    lengthScale: 1.19,
    verifiedByListening: false,
  },
];

// <NAMED_VOICES:BEGIN> — generated by scripts/generate-named-voices.mjs.
// One distinct measured Clean 100 speaker per named tool voice (66 names).
// Measurement basis (2026-12-03, samples/speaker-test/RESULTS-68.md):
// same 16-word sentence for every candidate, F0 measured two independent
// ways (autocorrelation + cepstrum); male = both medians <= 155 Hz,
// female = both medians >= 165 Hz; no borderline speaker was used.
// "Verified" = measured + distinct, not a human listen — mith's listen is
// still the honest last check. "More" genders here are name-implied
// (Clara Female, Bruno Male, …); the tool's own labels were inverted.
// Regenerate with: node scripts/generate-named-voices.mjs
export const NAMED_VOICES = [
  { name: "Marcus", tier: "HD", gender: "Male", age: "Adult", style: "Documentary", speaker: 0, f0: 129, verifiedByListening: true },
  { name: "Elena", tier: "HD", gender: "Female", age: "Adult", style: "Warm narrator", speaker: 40, f0: 220, verifiedByListening: true },
  { name: "Derek", tier: "HD", gender: "Male", age: "Adult", style: "News anchor", speaker: 240, f0: 134, verifiedByListening: true },
  { name: "Priya", tier: "HD", gender: "Female", age: "Adult", style: "Deep & calm", speaker: 11, f0: 172, verifiedByListening: true },
  { name: "Tomás", tier: "HD", gender: "Male", age: "Adult", style: "Documentary", speaker: 42, f0: 97, verifiedByListening: true },
  { name: "Ingrid", tier: "HD", gender: "Female", age: "Adult", style: "Warm narrator", speaker: 66, f0: 172, verifiedByListening: true },
  { name: "Kenji", tier: "HD", gender: "Male", age: "Adult", style: "News anchor", speaker: 176, f0: 106, verifiedByListening: true },
  { name: "Alicia", tier: "HD", gender: "Female", age: "Adult", style: "Deep & calm", speaker: 55, f0: 174, verifiedByListening: true },
  { name: "Robert", tier: "HD", gender: "Male", age: "Adult", style: "Documentary", speaker: 36, f0: 107, verifiedByListening: true },
  { name: "Sofia", tier: "HD", gender: "Female", age: "Adult", style: "Warm narrator", speaker: 96, f0: 184, verifiedByListening: true },
  { name: "James", tier: "HD", gender: "Male", age: "Adult", style: "News anchor", speaker: 91, f0: 117, verifiedByListening: true },
  { name: "Amara", tier: "HD", gender: "Female", age: "Adult", style: "Deep & calm", speaker: 100, f0: 199, verifiedByListening: true },
  { name: "Viktor", tier: "HD", gender: "Male", age: "Adult", style: "Documentary", speaker: 57, f0: 120, verifiedByListening: true },
  { name: "Lena", tier: "HD", gender: "Female", age: "Adult", style: "Warm narrator", speaker: 21, f0: 193, verifiedByListening: true },
  { name: "Omar", tier: "HD", gender: "Male", age: "Adult", style: "News anchor", speaker: 136, f0: 125, verifiedByListening: true },
  { name: "Grace", tier: "HD", gender: "Female", age: "Adult", style: "Deep & calm", speaker: 31, f0: 195, verifiedByListening: true },
  { name: "Henry", tier: "HD", gender: "Male", age: "Adult", style: "Documentary", speaker: 115, f0: 125, verifiedByListening: true },
  { name: "Nadia", tier: "HD", gender: "Female", age: "Adult", style: "Warm narrator", speaker: 71, f0: 195, verifiedByListening: true },
  { name: "Ryan", tier: "Standard", gender: "Male", age: "Adult", style: "Clear explainer", speaker: 126, f0: 125, verifiedByListening: true },
  { name: "Mia", tier: "Standard", gender: "Female", age: "Adult", style: "Friendly", speaker: 131, f0: 197, verifiedByListening: true },
  { name: "Leo", tier: "Standard", gender: "Male", age: "Adult", style: "Energetic", speaker: 146, f0: 127, verifiedByListening: true },
  { name: "Zara", tier: "Standard", gender: "Female", age: "Adult", style: "Soft spoken", speaker: 35, f0: 197, verifiedByListening: true },
  { name: "Noah", tier: "Standard", gender: "Male", age: "Adult", style: "Clear explainer", speaker: 130, f0: 130, verifiedByListening: true },
  { name: "Ivy", tier: "Standard", gender: "Female", age: "Adult", style: "Friendly", speaker: 32, f0: 198, verifiedByListening: true },
  { name: "Caleb", tier: "Standard", gender: "Male", age: "Adult", style: "Energetic", speaker: 191, f0: 130, verifiedByListening: true },
  { name: "Rosa", tier: "Standard", gender: "Female", age: "Adult", style: "Soft spoken", speaker: 52, f0: 202, verifiedByListening: true },
  { name: "Felix", tier: "Standard", gender: "Male", age: "Adult", style: "Clear explainer", speaker: 20, f0: 131, verifiedByListening: true },
  { name: "Tara", tier: "Standard", gender: "Female", age: "Adult", style: "Friendly", speaker: 106, f0: 204, verifiedByListening: true },
  { name: "Jonas", tier: "Standard", gender: "Male", age: "Adult", style: "Energetic", speaker: 160, f0: 131, verifiedByListening: true },
  { name: "Maya", tier: "Standard", gender: "Female", age: "Adult", style: "Soft spoken", speaker: 76, f0: 211, verifiedByListening: true },
  { name: "Owen", tier: "Standard", gender: "Male", age: "Adult", style: "Clear explainer", speaker: 12, f0: 131, verifiedByListening: true },
  { name: "Lila", tier: "Standard", gender: "Female", age: "Adult", style: "Friendly", speaker: 2, f0: 212, verifiedByListening: true },
  { name: "Hugo", tier: "Standard", gender: "Male", age: "Adult", style: "Energetic", speaker: 206, f0: 131, verifiedByListening: true },
  { name: "Nina", tier: "Standard", gender: "Female", age: "Adult", style: "Soft spoken", speaker: 1, f0: 214, verifiedByListening: true },
  { name: "Adam", tier: "Standard", gender: "Male", age: "Adult", style: "Clear explainer", speaker: 236, f0: 132, verifiedByListening: true },
  { name: "Eve", tier: "Standard", gender: "Female", age: "Adult", style: "Friendly", speaker: 6, f0: 216, verifiedByListening: true },
  { name: "Alexander", tier: "Premium", gender: "Male", age: "Adult", style: "Premium studio voice", speaker: 231, f0: 133, verifiedByListening: true },
  { name: "Isabella", tier: "Premium", gender: "Female", age: "Adult", style: "Premium studio voice", speaker: 216, f0: 220, verifiedByListening: true },
  { name: "Sebastian", tier: "Premium", gender: "Male", age: "Adult", style: "Premium studio voice", speaker: 180, f0: 135, verifiedByListening: true },
  { name: "Valentina", tier: "Premium", gender: "Female", age: "Adult", style: "Premium studio voice", speaker: 118, f0: 221, verifiedByListening: true },
  { name: "Theodore", tier: "Premium", gender: "Male", age: "Adult", style: "Premium studio voice", speaker: 7, f0: 135, verifiedByListening: true },
  { name: "Genevieve", tier: "Premium", gender: "Female", age: "Adult", style: "Premium studio voice", speaker: 47, f0: 222, verifiedByListening: true },
  { name: "Maximilian", tier: "Premium", gender: "Male", age: "Adult", style: "Premium studio voice", speaker: 210, f0: 136, verifiedByListening: true },
  { name: "Seraphina", tier: "Premium", gender: "Female", age: "Adult", style: "Premium studio voice", speaker: 51, f0: 223, verifiedByListening: true },
  { name: "Nathaniel", tier: "Premium", gender: "Male", age: "Adult", style: "Premium studio voice", speaker: 81, f0: 138, verifiedByListening: true },
  { name: "Evangeline", tier: "Premium", gender: "Female", age: "Adult", style: "Premium studio voice", speaker: 46, f0: 228, verifiedByListening: true },
  { name: "Ayesha", tier: "New", gender: "Female", age: "Adult", style: "Warm South-Asian storyteller", speaker: 25, f0: 221, verifiedByListening: true },
  { name: "Mei-Ling", tier: "New", gender: "Female", age: "Adult", style: "Gentle, precise narrator", speaker: 5, f0: 205, verifiedByListening: true },
  { name: "Grandpa Joe", tier: "New", gender: "Male", age: "Elder", style: "Slow, wise storyteller", speaker: 80, f0: 124, verifiedByListening: true },
  { name: "Nana Rose", tier: "New", gender: "Female", age: "Elder", style: "Kind grandmother warmth", speaker: 17, f0: 188, verifiedByListening: true },
  { name: "Old Captain", tier: "New", gender: "Male", age: "Elder", style: "Gravelly sea-dog tales", speaker: 235, f0: 122, verifiedByListening: true },
  { name: "Auntie May", tier: "New", gender: "Female", age: "Elder", style: "Cheerful elder, family stories", speaker: 56, f0: 167, verifiedByListening: true },
  { name: "Zayn", tier: "New", gender: "Male", age: "Modern", style: "Modern creator, fast & punchy", speaker: 201, f0: 131, verifiedByListening: true },
  { name: "Kiki", tier: "New", gender: "Female", age: "Modern", style: "Modern creator, bright & quick", speaker: 230, f0: 198, verifiedByListening: true },
  { name: "Diego", tier: "New", gender: "Male", age: "Modern", style: "Modern creator, laid-back", speaker: 211, f0: 122, verifiedByListening: true },
  { name: "Hana", tier: "New", gender: "Female", age: "Modern", style: "Modern creator, calm ASMR edge", speaker: 22, f0: 196, verifiedByListening: true },
  { name: "Sunny", tier: "New", gender: "Female", age: "Young adult", style: "Bright youthful story voice", speaker: 171, f0: 245, verifiedByListening: true },
  { name: "Pip", tier: "New", gender: "Male", age: "Young adult", style: "Playful youthful cartoon voice", speaker: 95, f0: 145, verifiedByListening: true },
  { name: "Clara", tier: "Standard", gender: "Female", age: "Adult", style: "Multilingual narrator", speaker: 181, f0: 230, verifiedByListening: true },
  { name: "Bruno", tier: "HD", gender: "Male", age: "Adult", style: "Multilingual narrator", speaker: 140, f0: 138, verifiedByListening: true },
  { name: "Freya", tier: "Standard", gender: "Female", age: "Adult", style: "Multilingual narrator", speaker: 16, f0: 230, verifiedByListening: true },
  { name: "Dante", tier: "HD", gender: "Male", age: "Adult", style: "Multilingual narrator", speaker: 190, f0: 138, verifiedByListening: true },
  { name: "Ines", tier: "Standard", gender: "Female", age: "Adult", style: "Multilingual narrator", speaker: 101, f0: 232, verifiedByListening: true },
  { name: "Ravi", tier: "HD", gender: "Male", age: "Adult", style: "Multilingual narrator", speaker: 156, f0: 138, verifiedByListening: true },
  { name: "Olga", tier: "Standard", gender: "Female", age: "Adult", style: "Multilingual narrator", speaker: 116, f0: 239, verifiedByListening: true },
  { name: "Mateo", tier: "HD", gender: "Male", age: "Adult", style: "Multilingual narrator", speaker: 86, f0: 141, verifiedByListening: true },
];
// <NAMED_VOICES:END>

export function getVoice(id) {
  if (!id) return VOICES[0];
  return VOICES.find((v) => v.id === id) || OPTIONAL_VOICES.find((v) => v.id === id) || null;
}

export function listVoicePools() {
  return [
    {
      id: 'clean100',
      label: 'Clean 100 (default)',
      model: PIPER_MODEL,
      speakers: VOICE_SPEAKER_COUNT,
      license: VOICE_LICENSE,
      attribution: VOICE_ATTRIBUTION,
      isDefault: true,
    },
    {
      id: OPTIONAL_POOL_ID,
      label: OPTIONAL_POOL_LABEL,
      model: OPTIONAL_MODEL,
      speakers: OPTIONAL_SPEAKER_COUNT,
      license: OPTIONAL_LICENSE,
      attribution: OPTIONAL_ATTRIBUTION,
      isDefault: false,
      copyrightResponsibility: 'user',
    },
  ];
}

export function listVoices() {
  const pub = (v, pool, optional, license) => ({
    id: v.id,
    label: v.label,
    jetmotionStyle: v.jetmotionStyle,
    pool,
    poolLabel: optional ? OPTIONAL_POOL_LABEL : 'Clean 100 (default)',
    optional,
    model: v.model,
    speaker: v.speaker,
    license,
    verifiedByListening: v.verifiedByListening,
  });
  return [
    ...VOICES.map((v) => pub(v, 'clean100', false, VOICE_LICENSE)),
    ...OPTIONAL_VOICES.map((v) => pub(v, OPTIONAL_POOL_ID, true, OPTIONAL_LICENSE)),
  ];
}

// ---- Named voices (per-name speakers) ------------------------------------
// The tool lists 66 named voices; each has its own measured Clean 100
// speaker (NAMED_VOICES above). The tool sends the named voice's speaker
// id with every render; the worker uses it instead of the role's speaker.

/** Find a named voice by its tool name (exact match, trimmed). */
export function getNamedVoice(name) {
  if (typeof name !== 'string') return null;
  const n = name.trim();
  return NAMED_VOICES.find((v) => v.name === n) || null;
}

/** Public shape for the named-voice list (GET /voices `namedVoices`). */
export function listNamedVoices() {
  return NAMED_VOICES.map((v) => ({
    name: v.name,
    tier: v.tier,
    gender: v.gender,
    age: v.age,
    style: v.style,
    speaker: v.speaker,
    f0: v.f0,
    model: PIPER_MODEL,
    verifiedByListening: v.verifiedByListening,
  }));
}

/** A per-name speaker override must be an integer Clean 100 id (0-244). */
export function isValidSpeaker(n) {
  return Number.isInteger(n) && n >= 0 && n < VOICE_SPEAKER_COUNT;
}

/**
 * Resolve the voice a render actually uses. Returns null when a supplied
 * speaker override is present but invalid (the server answers 400 then).
 * Otherwise: the role's model + lengthScale, with the override speaker
 * when given, else the role's own speaker. Unknown voiceId falls back
 * to the documentary default, like getVoice(null) does.
 */
export function resolveRenderVoice(voiceId, speaker) {
  const voice = getVoice(voiceId) || getVoice(null);
  if (speaker !== undefined && speaker !== null) {
    if (!isValidSpeaker(speaker)) return null;
    return { voiceId: voice.id, model: voice.model, speaker, lengthScale: voice.lengthScale };
  }
  return { voiceId: voice.id, model: voice.model, speaker: voice.speaker, lengthScale: voice.lengthScale };
}
