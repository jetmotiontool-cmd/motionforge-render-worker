// Live tests — small, no rendering. Run with: npm test
// The Openverse test hits the real API (1 call, anonymous, no key).
// If the network / API is unavailable the test fails loudly instead of
// inventing a result.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { searchImages, sortImagesByPreference, MIN_PREFERRED_WIDTH, MAX_POOL_IMAGES, topicKeywords, relevanceScore, isDiagramTitle, keywordHitCount, downloadImageWithRetry } from '../lib/openverse.js';
import { listVoices, getVoice, NAMED_VOICES, getNamedVoice, listNamedVoices, isValidSpeaker, resolveRenderVoice } from '../lib/voices.js';
import { WORDS_PER_MINUTE, MAX_WORDS, splitShots, shotDurationSeconds, buildSrt, splitPhrases, wrapPhrase, buildCaptionEntries, buildKaraokeWindows, karaokeAss, assColour, KARAOKE_WINDOW_WORDS, MIN_BRIGHTNESS, isBrightEnough, brightnessEq, pickBrightImages, measureMeanBrightness, isFaceMode, faceZoomFilter, FACE_ZOOM_MAX, FACE_ZOOM_PER_SHOT, FACE_ZOOM_PULSE, DOC_ZOOM_MAX, docZoomFilter, docShotZooms, docStaticFilter, isGifBuffer, isGifFile, segmentInputArgs, synthesizeSample, SAMPLE_TEXT, MAX_IMAGE_WIDTH, probeImageSize, downscaleImageForRender } from '../lib/render.js';

/** Mean absolute pixel difference between two same-size images (0 = identical). */
function meanAbsFrameDiff(a, b) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', a, '-i', b, '-filter_complex', 'blend=all_mode=difference,scale=1:1,format=gray', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 10 * 1024 * 1024 });
  return buf.length >= 1 ? buf[0] : null;
}

test('openverse: "printing press history" returns real openly-licensed images', async () => {
  const { images, resultCount } = await searchImages('printing press history', 5);
  assert.ok(resultCount > 0, 'expected resultCount > 0');
  assert.ok(images.length > 0, 'expected at least one image');
  for (const img of images) {
    assert.match(img.url, /^https?:\/\//);
    assert.ok(img.license, 'every image must carry a licence');
    assert.ok(img.attribution, 'every image must carry attribution');
  }
  console.log(`  openverse: result_count=${resultCount}, got ${images.length} images, first licence=${images[0].license}`);
});

test('voices: 6 default Clean 100 roles + 6 optional LibriTTS-R roles, default unchanged', () => {
  const voices = listVoices();
  assert.equal(voices.length, 12);
  const defaults = voices.filter((v) => !v.optional);
  const optional = voices.filter((v) => v.optional);
  assert.equal(defaults.length, 6);
  assert.equal(optional.length, 6);
  for (const v of defaults) {
    assert.equal(v.pool, 'clean100');
    assert.equal(v.model, 'en_US-clean100-medium');
    // 2026-12-03 speaker test: six DISTINCT verified Clean 100 speakers,
    // one per role (see lib/voices.js header + samples/speaker-test/RESULTS.md).
    assert.equal(v.verifiedByListening, true);
    assert.ok(getVoice(v.id), `getVoice(${v.id}) must resolve`);
  }
  assert.equal(new Set(defaults.map((v) => v.speaker)).size, 6, 'default speakers must be distinct');
  for (const v of optional) {
    assert.equal(v.pool, 'libritts-r');
    assert.equal(v.poolLabel, 'LibriTTS-R (optional, user accepts copyright responsibility)');
    assert.equal(v.model, 'en_US-libritts_r-medium');
    assert.ok(v.speaker >= 0 && v.speaker <= 903, `optional speaker ${v.speaker} out of 0-903 range`);
    assert.equal(v.verifiedByListening, false);
    assert.ok(getVoice(v.id), `getVoice(${v.id}) must resolve`);
  }
  assert.equal(new Set(optional.map((v) => v.speaker)).size, 6, 'optional speakers must be distinct');
  // 2026-12-03 speaker test: documentary-male is now speaker 0 (clear male,
  // F0 127 Hz). Speaker 118 measured female-range (F0 ~220 Hz) and is no
  // longer the male default.
  assert.equal(getVoice('documentary-male').speaker, 0);
  assert.equal(getVoice('documentary-male').model, 'en_US-clean100-medium');
  assert.equal(getVoice('libritts-documentary-male').speaker, 0);
  assert.equal(getVoice('libritts-documentary-male').model, 'en_US-libritts_r-medium');
  assert.equal(getVoice('no-such-voice'), null);
  // Default (no voiceId) is still the Clean 100 documentary voice.
  assert.equal(getVoice(null).id, 'documentary-male');
});

test('openverse preference: >=1200px wide first, then wider, landscape before portrait', () => {
  assert.equal(MIN_PREFERRED_WIDTH, 1200);
  const sorted = sortImagesByPreference([
    { url: 'a', width: 314, height: 500 },   // small portrait (the old bug case)
    { url: 'b', width: 226, height: 240 },   // small near-square
    { url: 'c', width: 1024, height: 768 },  // large landscape, still below 1200
    { url: 'd', width: 900, height: 1200 },  // large portrait, still below 1200
    { url: 'e', width: 0, height: 0 },       // unknown dimensions
    { url: 'f', width: 1600, height: 900 },  // 1080p-ready landscape
  ]);
  assert.deepEqual(sorted.map((i) => i.url), ['f', 'c', 'd', 'a', 'b', 'e']);
});

test('openverse preference: downloadable filesize first (<=5 MB, then unknown, then over-limit)', () => {
  const sorted = sortImagesByPreference([
    { url: 'huge', width: 6000, height: 4000, filesize: 9469952 },  // widest, but over the 5 MB download limit
    { url: 'unknown', width: 1632, height: 1232, filesize: null },  // unknown size: fallback only
    { url: 'small', width: 1500, height: 998, filesize: 560346 },   // downloadable, 1500 px
    { url: 'mid', width: 3456, height: 2304, filesize: 2630543 },   // downloadable, wider
  ]);
  assert.deepEqual(sorted.map((i) => i.url), ['mid', 'small', 'unknown', 'huge']);
});

test('openverse relevance: substring matches do not score ("pressed" is not "press")', () => {
  assert.equal(
    relevanceScore({ title: 'Heisey glass (1233 Pressed Diamond dish)', tags: ['pressed', 'glass'] }, ['printing', 'press']),
    0,
  );
  assert.ok(
    relevanceScore({ title: 'Printing press in the workshop', tags: ['printing'] }, ['printing', 'press']) > 0,
  );
});

test('openverse search: generic topic words are dropped from the query', async () => {
  const seenUrls = [];
  const stub = async (url) => {
    seenUrls.push(String(url));
    return { status: 200, ok: true, json: async () => ({ result_count: 0, results: [] }) };
  };
  // count 7 avoids the live test's cached "printing press::5" entry.
  // The stub returns 0 results, so the keyword fallback runs after the
  // first call — assert on the FIRST url, which is the full query.
  await searchImages('printing press history', 7, { fetchFn: stub });
  assert.ok(seenUrls[0].includes('q=printing%20press'), `first query should be "printing press", got ${seenUrls[0]}`);
  assert.ok(!seenUrls[0].includes('history'), `query must not contain "history": ${seenUrls[0]}`);
  assert.ok(seenUrls[0].includes('size=large'), 'query must ask for large images');
  assert.ok(seenUrls[0].includes('aspect_ratio=wide'), 'query must ask for wide images');
});

test('openverse search: zero results fall back to fewer keywords', async () => {
  const seenUrls = [];
  const whale = { id: 'w1', title: 'Whale Ocean', url: 'https://example.com/whale.jpg', width: 2000, height: 1200, license: 'by', creator: 'Someone', tags: [{ name: 'whale' }, { name: 'ocean' }] };
  const stub = async (url) => {
    seenUrls.push(String(url));
    // Full 3-word query finds nothing (2026-12-04 live: "whale ocean
    // smiling" -> 0 results); the 2-word fallback finds whales.
    const empty = String(url).includes('q=whale%20ocean%20smiling');
    return { status: 200, ok: true, json: async () => (empty ? { result_count: 0, results: [] } : { result_count: 240, results: [whale] }) };
  };
  const { images } = await searchImages('Whale in ocean smiling', 5, { fetchFn: stub });
  assert.equal(images.length, 1);
  assert.equal(images[0].url, 'https://example.com/whale.jpg');
  assert.ok(seenUrls.some((u) => u.includes('q=whale%20ocean&page_size')), 'fallback query "whale ocean" should have been tried');
});

test('openverse search: fetches a second page when the pool needs more than 20 images', async () => {
  // 2026-12-06: a 3-min video at ~5 s per shot has ~32 shots, so the
  // pool must grow past one 20-result page (cap 40 = two pages).
  const seenUrls = [];
  const page = (n) => Array.from({ length: 20 }, (_, i) => ({
    id: `p${n}-${i}`, title: `Printing press photo ${n}-${i}`,
    url: `https://example.com/press-${n}-${i}.jpg`, width: 2000, height: 1200,
    license: 'by', creator: 'Someone', tags: [{ name: 'printing' }, { name: 'press' }],
  }));
  const stub = async (url) => {
    seenUrls.push(String(url));
    const p = Number(new URL(String(url)).searchParams.get('page') || 1);
    const results = p === 1 ? page(1) : p === 2 ? page(2) : [];
    return { status: 200, ok: true, json: async () => ({ result_count: 240, results }) };
  };
  const { images, resultCount } = await searchImages('printing press history pool', 40, { fetchFn: stub });
  assert.equal(images.length, 40, `expected a 40-image pool, got ${images.length}`);
  assert.equal(new Set(images.map((i) => i.url)).size, 40, 'pool images must be unique');
  assert.equal(resultCount, 240);
  assert.ok(seenUrls.some((u) => u.includes('page=1')), 'page 1 must have been fetched');
  assert.ok(seenUrls.some((u) => u.includes('page=2')), 'page 2 must have been fetched');
  assert.ok(!seenUrls.some((u) => u.includes('page=3')), 'a third page must never be fetched (pool cap 40)');
  // A small pool still costs one page only.
  const seenSmall = [];
  const stubSmall = async (url) => {
    seenSmall.push(String(url));
    return { status: 200, ok: true, json: async () => ({ result_count: 240, results: page(1) }) };
  };
  const small = await searchImages('printing press history small', 10, { fetchFn: stubSmall });
  assert.equal(small.images.length, 10);
  assert.ok(!seenSmall.some((u) => u.includes('page=2')), 'a 10-image pool must not fetch page 2');
  // The pool cap itself is 40.
  assert.equal(MAX_POOL_IMAGES, 40);
});

test('openverse download retry: succeeds after transient failures, throws after 3 attempts', async () => {
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls < 3) throw new Error('socket hang up');
    return { status: 200, ok: true, headers: new Map([['content-type', 'image/jpeg']]), arrayBuffer: async () => new Uint8Array(1500).buffer };
  };
  const buf = await downloadImageWithRetry('https://example.com/a.jpg', { fetchFn: flaky, attempts: 3, baseDelayMs: 1 });
  assert.equal(calls, 3);
  assert.equal(buf.length, 1500);
  let dead = 0;
  const deadFn = async () => { dead++; throw new Error('ECONNRESET'); };
  await assert.rejects(
    () => downloadImageWithRetry('https://example.com/b.jpg', { fetchFn: deadFn, attempts: 3, baseDelayMs: 1 }),
    /ECONNRESET/,
  );
  assert.equal(dead, 3);
});

test('captions: phrases are short (<=11 words) and wrap to <=2 lines of <=42 chars', () => {
  const shot = 'The printing press changed the world. In fourteen fifty, Johannes Gutenberg printed the first books with movable type, and ideas that once took months to copy by hand could now travel across Europe in weeks.';
  const phrases = splitPhrases(shot);
  assert.ok(phrases.length >= 3, `expected >=3 phrases, got ${phrases.length}: ${JSON.stringify(phrases)}`);
  assert.equal(phrases[0], 'The printing press changed the world.');
  for (const p of phrases) {
    const words = p.split(/\s+/).length;
    assert.ok(words >= 4 && words <= 11, `phrase ${words} words out of 4-11: "${p}"`);
    const wrapped = wrapPhrase(p);
    assert.ok(wrapped, `phrase must wrap to <=2 lines: "${p}"`);
    for (const line of wrapped.split('\n')) {
      assert.ok(line.length <= 42, `caption line ${line.length} chars > 42: "${line}"`);
    }
  }
  // Phrase entries are sequential, non-overlapping, and cover the shot.
  const entries = buildCaptionEntries([shot]);
  assert.ok(entries.length === phrases.length, `entries ${entries.length} != phrases ${phrases.length}`);
  for (let i = 0; i < entries.length; i++) {
    assert.ok(entries[i].end > entries[i].start, 'entry must have positive duration');
    if (i > 0) assert.ok(entries[i].start >= entries[i - 1].end - 0.001, 'entries must not overlap');
    assert.ok(entries[i].text.split('\n').length <= 2, 'entry must be <=2 lines');
  }
  const srt = buildSrt([shot]);
  assert.ok(!srt.includes(shot), 'SRT must not contain the whole shot text at once');
  assert.ok(srt.includes('The printing press changed the world.'));
  // Scaling rescales timings to the real narration length (~150 wpm).
  const scaled = buildCaptionEntries([shot], 0.85);
  assert.ok(Math.abs(scaled[scaled.length - 1].end - entries[entries.length - 1].end * 0.85) < 0.01, 'scale must rescale end times');
});

test('karaoke captions: 4-word windows, one gold word per line, no black bar (JetMotion documentary style)', () => {
  assert.equal(KARAOKE_WINDOW_WORDS, 4);
  assert.equal(assColour('#FFD700'), '&H0000D7FF&');
  assert.equal(assColour('#FF0000'), '&H000000FF&');
  const shot = 'The printing press changed the world. In fourteen fifty, Johannes Gutenberg printed the first books with movable type.';
  const windows = buildKaraokeWindows([shot]);
  assert.ok(windows.length >= 4, `expected >=4 windows, got ${windows.length}`);
  for (const w of windows) {
    assert.ok(w.words.length >= 1 && w.words.length <= 4, `window ${w.words.length} words out of 1-4`);
    assert.ok(w.end > w.start, 'window must have positive duration');
  }
  assert.ok(Math.abs(windows[0].start) < 0.001, 'first window starts at 0');
  for (let i = 1; i < windows.length; i++) {
    assert.ok(Math.abs(windows[i].start - windows[i - 1].end) < 0.001, 'windows must be sequential, no gaps');
  }
  const ass = karaokeAss([shot]);
  // No black bar anywhere: no drawbox, no opaque-box style.
  assert.ok(!ass.toLowerCase().includes('drawbox'), 'karaoke .ass must not use a black bar');
  assert.ok(!ass.includes('BorderStyle=3'), 'karaoke .ass must not use an opaque box style');
  // One Dialogue line per word; each line shows its 4-word window with
  // exactly ONE gold override (the active word) and the rest uncoloured.
  const dialogues = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  const totalWords = shot.split(/\s+/).filter(Boolean).length;
  assert.equal(dialogues.length, totalWords, `one Dialogue per word: ${dialogues.length} != ${totalWords}`);
  for (const d of dialogues) {
    const gold = (d.match(/\\1c&H0000D7FF&/g) || []).length;
    assert.equal(gold, 1, `each line must highlight exactly one word gold: "${d}"`);
    assert.ok(!d.includes('\\k'), 'single-word highlight must not use a \\k karaoke sweep');
  }
  // First line highlights "The", second "printing" — word-by-word advance.
  assert.ok(dialogues[0].includes('{\\1c&H0000D7FF&}The{\\1c&H00E8E8E8&} printing press changed'));
  assert.ok(dialogues[1].includes('The {\\1c&H0000D7FF&}printing{\\1c&H00E8E8E8&} press changed'));
  // Timings scale with the narration length.
  const scaled = buildKaraokeWindows([shot], 0.85);
  assert.ok(Math.abs(scaled[scaled.length - 1].end - windows[windows.length - 1].end * 0.85) < 0.01, 'scale must rescale end times');
  // Red accent (Liz Cheney video) swaps the highlight colour only.
  assert.ok(karaokeAss([shot], 1, '#FF0000').includes('\\1c&H000000FF&}'));
});

test('openverse relevance: press photos beat temple/portrait results for "printing press history"', () => {
  assert.deepEqual(topicKeywords('printing press history'), ['printing', 'press']);
  const press = { url: 'p', title: 'Harry Phillips and staff at his printing press c1912', tags: ['history', 'printing', 'press'], width: 1024, height: 846 };
  const smallPress = { url: 's', title: 'Information technology and revolution', tags: ['gutenberg', 'press', 'printing'], width: 314, height: 500 };
  const temple = { url: 't', title: 'Airavateswarar Temple, Darasuram', tags: ['history', 'temple', 'india'], width: 1024, height: 683 };
  const portrait = { url: 'k', title: 'Billie Jean King', tags: ['portrait', 'print'], width: 718, height: 1024 };
  assert.ok(relevanceScore(press, ['printing', 'press']) > 0);
  assert.equal(relevanceScore(temple, ['printing', 'press']), 0);
  assert.equal(relevanceScore(portrait, ['printing', 'press']), 0);
  const sorted = sortImagesByPreference([temple, portrait, smallPress, press], 'printing press history');
  assert.deepEqual(sorted.map((i) => i.url), ['p', 's', 't', 'k'], 'on-topic first (large before small), off-topic last');
});

test('openverse relevance: diagrams/maps sort last; 2-keyword images beat 1-keyword images', () => {
  // 2026-12-04 whale video: one perfect whale photo, one whale-falls
  // world MAP, one whale-shark aquarium STATUE. Maps/diagrams are
  // on-topic but are not real photos — they must sort last.
  const map = { url: 'map', title: 'Distribution of known whale falls', tags: ['whale', 'map'], width: 2000, height: 1200 };
  const photo = { url: 'photo', title: 'Whale Ocean', tags: ['whale', 'ocean'], width: 2400, height: 1350 };
  const oneKw = { url: 'one', title: 'Whale jumping out of the water', tags: ['whale'], width: 2000, height: 1200 };
  const twoKw = { url: 'two', title: 'Whale in the ocean', tags: ['whale', 'ocean'], width: 2000, height: 1200 };
  assert.equal(isDiagramTitle('Distribution of known whale falls'), true);
  assert.equal(isDiagramTitle('Whale Ocean'), false);
  assert.equal(isDiagramTitle('Photograph of a whale'), false, '"graph" must not match "photograph"');
  assert.equal(isDiagramTitle('World map of whale migration'), true);
  assert.equal(isDiagramTitle(null), false);
  assert.equal(keywordHitCount(photo, ['whale', 'ocean', 'smiling']), 2);
  assert.equal(keywordHitCount(oneKw, ['whale', 'ocean', 'smiling']), 1);
  assert.equal(keywordHitCount(map, ['whale', 'ocean', 'smiling']), 1);
  const sorted = sortImagesByPreference([map, oneKw, twoKw, photo], 'Whale in ocean smiling');
  assert.deepEqual(
    sorted.map((i) => i.url),
    ['photo', 'two', 'one', 'map'],
    'real whale photo first, 2-keyword before 1-keyword, map last',
  );
  // Diagrams are demoted, never excluded: a diagrams-only pool still
  // renders instead of failing.
  assert.deepEqual(sortImagesByPreference([map], 'Whale in ocean smiling').map((i) => i.url), ['map']);
});

test('brightness gate: dark images (<90) are rejected and replaced, brightest dark used only as fallback', () => {
  assert.equal(MIN_BRIGHTNESS, 90);
  assert.equal(isBrightEnough(67), false); // Lino Deadline B&W press room, user's screenshot
  assert.equal(isBrightEnough(78), false); // Confederate press
  assert.equal(isBrightEnough(90), true);
  assert.equal(isBrightEnough(153), true);
  assert.equal(isBrightEnough(null), false);
  // Medium lift for kept images, gamma lift only for dark fallback images.
  assert.ok(brightnessEq(120).includes('brightness=0.08'), 'kept image gets the medium lift');
  assert.ok(!brightnessEq(120).includes('gamma'), 'kept image must not get the gamma lift');
  assert.ok(brightnessEq(67).includes('gamma=1.15'), 'dark fallback image gets the gamma lift');
  assert.ok(brightnessEq(null).includes('brightness=0.08') && !brightnessEq(null).includes('gamma'), 'unmeasurable fails open with the medium lift');
  const cands = [
    { url: 'bright1', brightness: 153 },
    { url: 'dark1', brightness: 78 },
    { url: 'bright2', brightness: 131 },
    { url: 'dark2', brightness: 67 },
    { url: 'bright3', brightness: 90 },
  ];
  const picked = pickBrightImages(cands, 3);
  assert.deepEqual(picked.kept.map((c) => c.url), ['bright1', 'bright2', 'bright3']);
  assert.deepEqual(picked.rejected.map((c) => c.url), ['dark1', 'dark2']);
  assert.equal(picked.usedFallback, 0);
  // Pool exhausted of bright images: brightest dark fills, brightest first.
  const picked2 = pickBrightImages(cands, 5);
  assert.deepEqual(picked2.kept.map((c) => c.url), ['bright1', 'bright2', 'bright3', 'dark1', 'dark2']);
  assert.equal(picked2.usedFallback, 2);
  assert.deepEqual(picked2.rejected, []);
  // Unmeasurable brightness fails open (kept, never breaks a render).
  const picked3 = pickBrightImages([{ url: 'u', brightness: null }, { url: 'd', brightness: 50 }], 1);
  assert.deepEqual(picked3.kept.map((c) => c.url), ['u']);
});

test('brightness measurement: FFmpeg mean luma separates a dark from a bright image', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-bright-'));
  const dark = path.join(dir, 'dark.png');
  const bright = path.join(dir, 'bright.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x333333:s=64x64:d=1', '-frames:v', '1', '-y', dark]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xdddddd:s=64x64:d=1', '-frames:v', '1', '-y', bright]);
  const darkMean = await measureMeanBrightness(dark);
  const brightMean = await measureMeanBrightness(bright);
  console.log(`  brightness: dark=${darkMean}, bright=${brightMean}`);
  assert.ok(darkMean != null && darkMean < MIN_BRIGHTNESS, `dark image must measure < ${MIN_BRIGHTNESS}, got ${darkMean}`);
  assert.ok(brightMean != null && brightMean >= MIN_BRIGHTNESS, `bright image must measure >= ${MIN_BRIGHTNESS}, got ${brightMean}`);
  assert.equal(await measureMeanBrightness(path.join(dir, 'no-such-file.jpg')), null, 'missing file must measure null, not throw');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('downscale on download: 6000px still shrinks to <=1920px, small stills and GIFs untouched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-downscale-'));
  // A 6000x4000 still like the ones Openverse returns (verified
  // 2026-12-02: largest 6000x4000) — the OOM suspect of 2026-12-05.
  const big = path.join(dir, 'big.jpg');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=6000x4000:rate=1', '-frames:v', '1', '-q:v', '3', '-y', big]);
  const bigBefore = fs.statSync(big).size;
  const bigRes = await downscaleImageForRender(big);
  const bigAfter = await probeImageSize(big);
  console.log(`  downscale: big 6000x4000 (${(bigBefore / 1024).toFixed(0)} KB) -> ${bigAfter.width}x${bigAfter.height} (${(fs.statSync(big).size / 1024).toFixed(0)} KB), downscaled=${bigRes.downscaled}`);
  assert.equal(bigRes.downscaled, true, 'a 6000px still must be downscaled');
  assert.equal(bigRes.widthBefore, 6000);
  assert.equal(bigAfter.width, MAX_IMAGE_WIDTH, `long side must be ${MAX_IMAGE_WIDTH}px`);
  assert.equal(bigAfter.height, 1280, 'aspect ratio must be kept (6000x4000 -> 1920x1280)');
  assert.ok(fs.statSync(big).size < bigBefore, 'downscaled file must be smaller');
  // A 1200x800 still is already within the cap: no re-encode, no loss.
  const small = path.join(dir, 'small.jpg');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1200x800:rate=1', '-frames:v', '1', '-q:v', '3', '-y', small]);
  const smallBytes = fs.readFileSync(small);
  const smallRes = await downscaleImageForRender(small);
  assert.equal(smallRes.downscaled, false, 'a 1200px still must not be touched');
  assert.deepEqual(fs.readFileSync(small), smallBytes, 'small file bytes must be unchanged');
  // A portrait 4000x6000 still: the LONG side (height) caps at 1920.
  const tall = path.join(dir, 'tall.jpg');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=4000x6000:rate=1', '-frames:v', '1', '-q:v', '3', '-y', tall]);
  const tallRes = await downscaleImageForRender(tall);
  const tallAfter = await probeImageSize(tall);
  assert.equal(tallRes.downscaled, true, 'a 4000x6000 still must be downscaled');
  assert.equal(tallAfter.height, MAX_IMAGE_WIDTH, 'portrait long side must cap at 1920px');
  assert.equal(tallAfter.width, 1280, 'portrait aspect ratio must be kept (4000x6000 -> 1280x1920)');
  // An animated GIF is left alone — re-encoding would kill the animation.
  const gif = path.join(dir, 'anim.gif');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:s=800x800:d=1', '-vf', 'drawbox=x=100:y=300:w=200:h=200:color=black:t=fill', '-frames:v', '1', '-y', path.join(dir, 'g0.png')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:s=800x800:d=1', '-vf', 'drawbox=x=300:y=300:w=200:h=200:color=black:t=fill', '-frames:v', '1', '-y', path.join(dir, 'g1.png')]);
  execFileSync('ffmpeg', ['-v', 'error', '-framerate', '10', '-i', path.join(dir, 'g%d.png'), '-y', gif]);
  const gifBytes = fs.readFileSync(gif);
  const gifRes = await downscaleImageForRender(gif);
  assert.equal(gifRes.downscaled, false, 'a GIF must not be downscaled');
  assert.deepEqual(fs.readFileSync(gif), gifBytes, 'GIF bytes must be unchanged');
  // Fail open: a missing file never throws.
  const missingRes = await downscaleImageForRender(path.join(dir, 'no-such-file.jpg'));
  assert.equal(missingRes.downscaled, false, 'a missing file must fail open, not throw');
  assert.equal(await probeImageSize(path.join(dir, 'no-such-file.jpg')), null, 'missing file probes null');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('face mode: single supplied photo = face mode; documentary jobs stay static', () => {
  assert.equal(FACE_ZOOM_MAX, 1.3);
  assert.equal(FACE_ZOOM_PER_SHOT, 1.08);
  assert.equal(FACE_ZOOM_PULSE, 0.02);
  assert.equal(isFaceMode(null), false);
  assert.equal(isFaceMode({}), false);
  assert.equal(isFaceMode({ images: null }), false); // Openverse documentary
  assert.equal(isFaceMode({ images: ['https://example.com/face.jpg'] }), true); // one supplied photo
  assert.equal(isFaceMode({ images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'] }), false); // several supplied photos
  assert.equal(isFaceMode({ images: null, faceMode: true }), true); // explicit flag
  assert.equal(isFaceMode({ images: null, mode: 'face' }), true); // mode: 'face'
  assert.equal(isFaceMode({ images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'], faceMode: true }), true);
  // Whole-video zoom 1.0 -> 1.3 over 10 s, time-based scale (eval=frame),
  // plus a subtle pulse. No zoompan: its zoom state resets on every new
  // input frame, which freezes a GIF on its first frame (verified 2026-12-02).
  const full = faceZoomFilter(1, 1.3, 10);
  assert.ok(!full.includes('zoompan'), 'face zoom must not use zoompan');
  assert.ok(full.includes('eval=frame'), 'scale must re-evaluate per frame');
  assert.ok(full.includes('fps=25'), 'face filter must normalise frame rate first');
  assert.ok(full.includes('max(1,1+0.3000*min(t,10)/10+0.02*sin(2*t))'), `zoom expression: ${full}`);
  assert.ok(full.includes('crop=1920:1080'), 'face filter must crop back to 1920x1080');
  assert.ok(full.includes('format=yuv420p'), 'face filter must end in yuv420p');
  // Per-shot zoom 1.0 -> 1.08 over 13.2 s.
  const shot = faceZoomFilter(1, 1.08, 13.2);
  assert.ok(shot.includes('max(1,1+0.0800*min(t,13.2)/13.2+0.02*sin(2*t))'), `per-shot zoom expression: ${shot}`);
  // Zoom never starts below 1x (end < start is allowed since 2026-12-06
  // for the documentary zoom-out; only the 1x floor is enforced).
  assert.ok(faceZoomFilter(0.5, 0.8, 10).includes('max(1,1+0.0000*min(t,10)/10'), 'zoom start clamps to >= 1');
  // GIF sources get a 1 px avgblur (kills the per-frame dither shimmer
  // that blew a GIF face video up to 96 MB for 54 s); stills do not.
  assert.ok(faceZoomFilter(1, 1.3, 10, undefined, { gif: true }).includes('fps=25,avgblur=1,'), 'GIF face filter must denoise before the upscale');
  assert.ok(!faceZoomFilter(1, 1.3, 10).includes('avgblur'), 'still face filter must not blur');
});

test('face mode: GIF detection by magic bytes, and input flags branch on it', () => {
  assert.equal(isGifBuffer(Buffer.from('GIF89aXXXXXX')), true);
  assert.equal(isGifBuffer(Buffer.from('GIF87aXXXXXX')), true);
  assert.equal(isGifBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])), false); // JPEG
  assert.equal(isGifBuffer(Buffer.from('PNG\r\n\x1a\n')), false);
  assert.equal(isGifBuffer(null), false);
  assert.equal(isGifBuffer(Buffer.alloc(3)), false);
  // GIF input must NOT use -framerate/-loop (the gif demuxer rejects
  // -framerate outright); stills keep the old flags. segmentInputArgs
  // checks the file's magic bytes, so use real files, not bare names.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-gifdetect-'));
  const gifFile = path.join(dir, 'face.gif');
  const jpgFile = path.join(dir, 'face.jpg');
  fs.writeFileSync(gifFile, Buffer.from('GIF89aXXXXXX'));
  fs.writeFileSync(jpgFile, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
  assert.equal(isGifFile(gifFile), true);
  assert.equal(isGifFile(jpgFile), false);
  assert.equal(isGifFile(path.join(dir, 'no-such-file.gif')), false);
  assert.deepEqual(segmentInputArgs(gifFile), ['-ignore_loop', '0', '-i', gifFile]);
  assert.deepEqual(segmentInputArgs(jpgFile), ['-framerate', '25', '-loop', '1', '-i', jpgFile]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('face mode: slow zoom-in visibly moves the photo (FFmpeg, measured, not eyeballed)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-face-'));
  const img = path.join(dir, 'face.png');
  // testsrc (sharp lines, circles, text): a smooth gradient is too
  // featureless — a gentle zoom on it averages to <1 in a 1-byte mean
  // even though the frames differ. A detailed image measures honestly.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=1', '-frames:v', '1', '-y', img]);
  const out = path.join(dir, 'face.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-framerate', '25', '-loop', '1', '-i', img, '-vf', faceZoomFilter(1, 1.3, 4), '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', out]);
  const f0 = path.join(dir, 'f0.png');
  const f1 = path.join(dir, 'f1.png');
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-y', f0]);
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '3.5', '-i', out, '-frames:v', '1', '-y', f1]);
  const diff = meanAbsFrameDiff(f0, f1);
  console.log(`  face zoom: mean abs frame diff 0.5s vs 3.5s = ${diff}`);
  assert.ok(diff != null && diff >= 1, `face zoom must visibly move the photo, mean abs diff ${diff} < 1`);
  assert.notEqual(fs.readFileSync(f0).toString('hex'), fs.readFileSync(f1).toString('hex'), 'start and end frames must differ');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('documentary: subtle drift zoom moves the photo slightly (FFmpeg, measured, not eyeballed)', async () => {
  // docZoomFilter: 1.0x <-> 1.06x per ~5 s shot, alternating in/out.
  // No pulse (a ±2% wobble would read as breathing on a 6% zoom).
  assert.equal(DOC_ZOOM_MAX, 1.06);
  const zoomIn = docZoomFilter(true, 5);
  const zoomOut = docZoomFilter(false, 5);
  assert.ok(!zoomIn.includes('zoompan') && !zoomOut.includes('zoompan'), 'doc zoom must not use zoompan');
  assert.ok(zoomIn.includes('max(1,1+0.0600*min(t,5)/5)'), `zoom-in expression: ${zoomIn}`);
  // Zoom-out is written as a subtraction, never `+-`: the `+-` form
  // evaluates to ~1.0 for the whole shot (measured 2026-12-06 — the
  // zoom-out barely moved, full-range diff 11 vs 40 for zoom-in).
  assert.ok(zoomOut.includes('max(1,1.06-0.0600*min(t,5)/5)'), `zoom-out expression: ${zoomOut}`);
  assert.ok(!zoomOut.includes('+-'), 'zoom-out must not use the +- form');
  assert.ok(!zoomIn.includes('sin(2*t)') && !zoomOut.includes('sin(2*t)'), 'doc zoom must have no breathing pulse');
  assert.ok(zoomIn.includes('crop=1920:1080') && zoomIn.includes('setsar=1'), 'doc zoom must crop back to 1920x1080, SAR 1:1');
  assert.ok(zoomOut.includes('format=yuv420p'), 'doc zoom must end in yuv420p');

  // Measured movement (testsrc, same protocol as the face test):
  // zoom-in 1s vs 4s = 21, zoom-out = 3 — both > 0 (moving) and far
  // below the face zoom's 85 on the same 5 s / 1s-vs-4s protocol, so
  // the drift is subtle, not dramatic. On a real photo the same
  // measurement is 10-15 (vs 0 static). The zoom-out reads smaller
  // on testsrc's fine lines; a square test (a 200 px box measures
  // 200 -> 210 px zooming in, 212 -> 200 px zooming out over 5 s)
  // proves both directions ramp the same magnitude.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-doczoom-'));
  const img = path.join(dir, 'doc.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=1', '-frames:v', '1', '-y', img]);
  for (const [label, zoomInFlag] of [['in', true], ['out', false]]) {
    const out = path.join(dir, `doc-${label}.mp4`);
    execFileSync('ffmpeg', ['-v', 'error', '-framerate', '25', '-loop', '1', '-i', img, '-vf', docZoomFilter(zoomInFlag, 5), '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', out]);
    const f0 = path.join(dir, `d-${label}-1.png`);
    const f1 = path.join(dir, `d-${label}-4.png`);
    execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', out, '-frames:v', '1', '-y', f0]);
    execFileSync('ffmpeg', ['-v', 'error', '-ss', '4', '-i', out, '-frames:v', '1', '-y', f1]);
    const diff = meanAbsFrameDiff(f0, f1);
    console.log(`  doc zoom ${label}: mean abs frame diff 1s vs 4s = ${diff}`);
    assert.ok(diff != null && diff >= 1, `doc zoom ${label} must move the photo, mean abs diff ${diff} < 1`);
    assert.ok(diff <= 40, `doc zoom ${label} must stay subtle, mean abs diff ${diff} > 40 (face zoom is 85 on the same protocol)`);
    assert.notEqual(fs.readFileSync(f0).toString('hex'), fs.readFileSync(f1).toString('hex'), `doc zoom ${label} start and end frames must differ`);
  }
  // A static documentary still measures exactly 0 — frames 1s vs 4s
  // are identical at the suite's measurement resolution (1-byte mean
  // abs diff). Byte-equality of the PNGs is NOT asserted: x264's lossy
  // P-frames can differ by ±1 in a few pixels even for a static source.
  const staticOut = path.join(dir, 'doc-static.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-framerate', '25', '-loop', '1', '-i', img, '-vf', docStaticFilter(), '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', staticOut]);
  const s0 = path.join(dir, 's-1.png');
  const s1 = path.join(dir, 's-4.png');
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', staticOut, '-frames:v', '1', '-y', s0]);
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '4', '-i', staticOut, '-frames:v', '1', '-y', s1]);
  const staticDiff = meanAbsFrameDiff(s0, s1);
  console.log(`  doc static: mean abs frame diff 1s vs 4s = ${staticDiff}`);
  assert.equal(staticDiff, 0, 'a static documentary still must not move at all');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('documentary: drift zoom only on every 7th shot (0, 7, 14...), rest static', () => {
  // 2026-12-06 user correction: JetMotion's stills are static — its
  // movement is real footage at some places only. Our zoom is on every
  // 7th documentary shot only; the rest render static.
  const zoomed = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].filter((i) => docShotZooms(i));
  assert.deepEqual(zoomed, [0, 7, 14, 21]);
  // Zoom direction (scene loop: docZoomIn = i % 2 === 0) still alternates
  // across the zoomed shots: 0 in, 7 out, 14 in, 21 out...
  assert.deepEqual(zoomed.map((i) => i % 2 === 0), [true, false, true, false]);
  // The static filter is a plain scale/crop — no zoom expression in it.
  assert.ok(!docStaticFilter().includes('eval=frame'), 'static filter must not zoom');
  assert.ok(docStaticFilter().includes('scale=1920:1080:force_original_aspect_ratio=increase'), 'static filter must scale/crop to 1920x1080');
  assert.ok(docStaticFilter().includes('format=yuv420p'), 'static filter must end in yuv420p');
});

test('face mode: an animated GIF keeps animating through the face filter (FFmpeg)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-gif-'));
  // Build a 10-frame GIF: flat grey background, black square moving
  // left -> right. (drawbox with a `t` expression is evaluated once, so
  // each frame is rendered separately with a literal x.)
  for (let i = 0; i < 10; i++) {
    const x = 50 + i * 50;
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:s=800x800:d=1', '-vf', `drawbox=x=${x}:y=300:w=200:h=200:color=black:t=fill`, '-frames:v', '1', '-y', path.join(dir, `f${String(i).padStart(3, '0')}.png`)]);
  }
  const gif = path.join(dir, 'anim.gif');
  execFileSync('ffmpeg', ['-v', 'error', '-framerate', '10', '-i', path.join(dir, 'f%03d.png'), '-y', gif]);
  assert.equal(isGifFile(gif), true, 'test GIF must be detected as a GIF');
  // The GIF input path: -ignore_loop 0 + the face filter (fps=25 first,
  // then the time-based zoom). 3 s output.
  const out = path.join(dir, 'face.gif.mp4');
  execFileSync('ffmpeg', ['-v', 'error', ...segmentInputArgs(gif), '-vf', faceZoomFilter(1, 1.3, 3), '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', out]);
  const f0 = path.join(dir, 'g0.png');
  const f1 = path.join(dir, 'g1.png');
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-y', f0]);
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '2.5', '-i', out, '-frames:v', '1', '-y', f1]);
  const diff = meanAbsFrameDiff(f0, f1);
  console.log(`  gif face: mean abs frame diff 0.5s vs 2.5s = ${diff}`);
  assert.ok(diff != null && diff >= 1, `GIF animation must survive the face filter, mean abs diff ${diff} < 1`);
  assert.notEqual(fs.readFileSync(f0).toString('hex'), fs.readFileSync(f1).toString('hex'), 'GIF frames at 0.5s and 2.5s must differ');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('shots: ~150-word script splits into ~14 shots of ~4-5 s each (JetMotion parity)', () => {
  const script = Array.from({ length: 14 }, (_, i) => `Sentence number ${i + 1} tells us how the old press worked daily.`).join(' ');
  const words = script.split(/\s+/).length;
  assert.ok(words >= 145 && words <= 160, `expected ~150 words, got ${words}`);
  const shots = splitShots(script);
  // 14 eleven-word sentences, ~13 words per shot: one sentence per
  // shot (two would be 22 words) = 14 shots of 11 words each.
  assert.ok(shots.length >= 12 && shots.length <= 16, `expected 12-16 shots, got ${shots.length}`);
  for (const s of shots) {
    const d = shotDurationSeconds(s);
    assert.ok(d >= 3 && d <= 6, `shot duration ${d}s out of ~5 s range`);
  }
  const srt = buildSrt(shots);
  assert.match(srt, /00:00:00,000 --> /);
  assert.ok(srt.includes(shots[0].slice(0, 20)));
});

test('duration sizing: 150 wpm assumption — a 13-word shot is ~5 s, cap is 5000 words', () => {
  // 2026-12-06: roles are lengthScale-slowed; MEASURED on continuous
  // text (83-word script, all six roles): 145-157 wpm effective, so
  // planning at 150 wpm makes a "3-minute" script actually render
  // ~3 minutes (within ~4% for every role). The old 185 wpm estimate
  // made a "3-minute" video render ~2:15 at 150 wpm planning, and a
  // "25-minute" script render ~20:05.
  assert.equal(WORDS_PER_MINUTE, 150);
  assert.equal(MAX_WORDS, 5000);
  const thirteen = 'word '.repeat(13).trim();
  assert.ok(Math.abs(shotDurationSeconds(thirteen) - (13 / 150) * 60) < 0.01, `13-word shot must be ~5.2 s, got ${shotDurationSeconds(thirteen)}`);
  const oneMin = 'word '.repeat(150).trim();
  assert.ok(Math.abs(shotDurationSeconds(oneMin) - 60) < 0.01, `150-word shot must be ~60 s, got ${shotDurationSeconds(oneMin)}`);
  // A true 25-minute video (3,750 words at 150 wpm) fits under the cap.
  assert.ok(25 * WORDS_PER_MINUTE < MAX_WORDS, '25 min of words must fit under MAX_WORDS');
});

test('named voices: 66 names, one distinct measured speaker each (0-244), all verified', () => {
  assert.equal(NAMED_VOICES.length, 66);
  const speakers = NAMED_VOICES.map((v) => v.speaker);
  assert.equal(new Set(speakers).size, 66, 'named speakers must be distinct');
  assert.equal(new Set(NAMED_VOICES.map((v) => v.name)).size, 66, 'named voices must be unique');
  for (const v of NAMED_VOICES) {
    assert.ok(isValidSpeaker(v.speaker), `${v.name} speaker ${v.speaker} out of 0-244 range`);
    assert.equal(v.verifiedByListening, true, `${v.name} must be verified`);
    assert.ok(['Male', 'Female'].includes(v.gender), `${v.name} gender must be Male/Female, got ${v.gender}`);
    assert.equal(getNamedVoice(v.name).speaker, v.speaker, `getNamedVoice(${v.name}) must resolve`);
  }
  // Spot checks from the 2026-12-03 measurement (mapping-68.json):
  // the 6 deployed role speakers sit on their matching names.
  assert.equal(getNamedVoice('Marcus').speaker, 0);
  assert.equal(getNamedVoice('Elena').speaker, 40);
  assert.equal(getNamedVoice('Derek').speaker, 240);
  assert.equal(getNamedVoice('Amara').speaker, 100);
  assert.equal(getNamedVoice('Grandpa Joe').speaker, 80);
  assert.equal(getNamedVoice('Old Captain').speaker, 235);
  // "More" group genders are name-implied, not the inverted tool labels.
  assert.equal(getNamedVoice('Clara').gender, 'Female');
  assert.equal(getNamedVoice('Bruno').gender, 'Male');
  assert.equal(getNamedVoice('Freya').gender, 'Female');
  assert.equal(getNamedVoice('Dante').gender, 'Male');
  assert.equal(getNamedVoice('Ines').gender, 'Female');
  assert.equal(getNamedVoice('Ravi').gender, 'Male');
  assert.equal(getNamedVoice('Olga').gender, 'Female');
  assert.equal(getNamedVoice('Mateo').gender, 'Male');
  assert.equal(getNamedVoice('Nobody Here'), null);
  assert.equal(getNamedVoice(null), null);
  assert.equal(listNamedVoices().length, 66);
  assert.equal(listNamedVoices()[0].model, 'en_US-clean100-medium');
});

test('speaker override: resolveRenderVoice uses the override, rejects invalid', () => {
  // Override wins; role keeps its model + lengthScale (2026-12-06:
  // roles are slowed to ~150 wpm effective: warm-female 1.14,
  // documentary-male 1.18).
  assert.deepEqual(resolveRenderVoice('warm-female', 40), { voiceId: 'warm-female', model: 'en_US-clean100-medium', speaker: 40, lengthScale: 1.14 });
  assert.deepEqual(resolveRenderVoice('documentary-male', 118), { voiceId: 'documentary-male', model: 'en_US-clean100-medium', speaker: 118, lengthScale: 1.18 });
  // No override: the role's own speaker.
  assert.equal(resolveRenderVoice('warm-female', null).speaker, 40);
  assert.equal(resolveRenderVoice('warm-female', undefined).speaker, 40);
  assert.equal(resolveRenderVoice('documentary-male').speaker, 0);
  // Invalid overrides resolve to null (server answers 400).
  assert.equal(resolveRenderVoice('documentary-male', 245), null);
  assert.equal(resolveRenderVoice('documentary-male', 300), null);
  assert.equal(resolveRenderVoice('documentary-male', -1), null);
  assert.equal(resolveRenderVoice('documentary-male', 40.5), null);
  assert.equal(resolveRenderVoice('documentary-male', '40'), null);
  assert.equal(resolveRenderVoice('documentary-male', NaN), null);
  assert.equal(isValidSpeaker(0), true);
  assert.equal(isValidSpeaker(244), true);
  assert.equal(isValidSpeaker(245), false);
  // Unknown role falls back to the documentary default, like getVoice(null).
  assert.equal(resolveRenderVoice('no-such-voice', null).voiceId, 'documentary-male');
});

test('voices: every role is slowed to a calm ~145-157 wpm on continuous text', () => {
  // lengthScale per role (2026-12-06 slowdown). The effective pace was
  // MEASURED on an 83-word continuous script (local Piper, all six
  // roles): documentary-male 144.6, warm-female 151.6, newsreader 148.7,
  // storyteller 144.6, older-authoritative 156.5, grandpa 146.8 wpm.
  // Single-sentence measurements read faster and must NOT be used to
  // derive the pace (documentary-male: 188 wpm on one sentence vs
  // ~162 wpm on continuous text at lengthScale 1.0).
  const expected = {
    'documentary-male': 1.18,
    'warm-female': 1.14,
    newsreader: 1.24,
    storyteller: 1.08,
    'older-authoritative': 1.0,
    grandpa: 1.19,
  };
  for (const [id, ls] of Object.entries(expected)) {
    const v = getVoice(id);
    assert.ok(v, `role ${id} must exist`);
    assert.equal(v.lengthScale, ls, `${id} lengthScale must be ${ls}, got ${v.lengthScale}`);
  }
  // The optional LibriTTS-R pool mirrors the same per-role pace.
  for (const id of Object.keys(expected)) {
    const v = getVoice(`libritts-${id}`);
    assert.ok(v, `optional role libritts-${id} must exist`);
    assert.equal(v.lengthScale, getVoice(id).lengthScale, `libritts-${id} must mirror the Clean 100 role pace`);
  }
});

test('sample synthesis: synthesizeSample returns a real WAV for a female and a male speaker', async () => {
  assert.ok(SAMPLE_TEXT.length > 0, 'sample sentence must exist');
  const female = await synthesizeSample(40); // Elena, warm-female
  const male = await synthesizeSample(0); // Marcus, documentary-male
  for (const [label, wav] of [['female', female], ['male', male]]) {
    assert.ok(Buffer.isBuffer(wav), `${label} sample must be a Buffer`);
    assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF', `${label} sample must start with RIFF`);
    assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE', `${label} sample must be a WAVE`);
    assert.ok(wav.length > 5000, `${label} sample must hold real audio, got ${wav.length} bytes`);
  }
  assert.notEqual(female.toString('hex'), male.toString('hex'), 'female and male samples must differ');
  await assert.rejects(() => synthesizeSample(300), /invalid speaker/);
  await assert.rejects(() => synthesizeSample(-1), /invalid speaker/);
});

// Server integration: spawn the real worker on a test port (own JOB_DIR,
// open endpoints, local Piper) and exercise /sample, /voices and the
// /render speaker validation. The valid render POSTs are killed right
// after the status check — they only prove the job is created with the
// requested speaker; the full render is verified separately, locally.
test('server: /sample returns real WAVs, /voices lists 66 named voices, /render validates speaker', async () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-test-jobs-'));
  const port = 3499;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      PIPER_BIN: path.join(root, 'bin', 'piper'),
      RENDER_API_KEY: '',
      JOB_DIR: jobDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let childOut = '';
  child.stdout.on('data', (d) => { childOut += d; });
  child.stderr.on('data', (d) => { childOut += d; });
  const stop = async () => {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    await new Promise((r) => { child.once('close', r); setTimeout(r, 5000); });
  };
  try {
    const base = `http://127.0.0.1:${port}`;
    // Wait for the server to answer /health (up to 15 s).
    let up = false;
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch(`${base}/health`);
        if (r.ok) { up = true; break; }
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.ok(up, `test server did not come up on :${port}: ${childOut.slice(-500)}`);

    const voices = await (await fetch(`${base}/voices`)).json();
    assert.equal(voices.voices.length, 12, 'roles list must stay 12');
    assert.equal(voices.namedVoices.length, 66, '/voices must list 66 named voices');
    assert.equal(voices.namedVoices.find((v) => v.name === 'Elena').speaker, 40);

    const checkWav = async (url, expectSpeaker) => {
      const r = await fetch(url);
      assert.equal(r.status, 200, `${url} must return 200, got ${r.status}`);
      assert.match(r.headers.get('content-type') || '', /audio\/wav/);
      assert.equal(r.headers.get('x-speaker'), String(expectSpeaker));
      const buf = Buffer.from(await r.arrayBuffer());
      assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.ok(buf.length > 5000, `sample must hold real audio, got ${buf.length} bytes`);
      return buf;
    };
    const femaleWav = await checkWav(`${base}/sample?speaker=40`, 40);
    await checkWav(`${base}/sample?name=Elena`, 40);
    await checkWav(`${base}/sample?voiceId=warm-female`, 40);
    const maleWav = await checkWav(`${base}/sample?speaker=0`, 0);
    assert.notEqual(femaleWav.toString('hex'), maleWav.toString('hex'), 'female and male samples must differ');
    await checkWav(`${base}/sample`, 0); // default = documentary-male

    // Preview pace matches render pace (2026-12-06): the same speaker
    // through ?voiceId= (role lengthScale 1.18) is slower than through
    // a bare ?speaker= (lengthScale 1.0). WAVs are 16-bit mono 22050 Hz.
    const wavDuration = (buf) => (buf.length - 44) / 2 / 22050;
    const plainWav = await checkWav(`${base}/sample?speaker=0`, 0);
    const roleWav = await checkWav(`${base}/sample?voiceId=documentary-male`, 0);
    const ratio = wavDuration(roleWav) / wavDuration(plainWav);
    console.log(`  sample pace: plain=${wavDuration(plainWav).toFixed(2)}s, role=${wavDuration(roleWav).toFixed(2)}s, ratio=${ratio.toFixed(2)}`);
    assert.ok(ratio > 1.05 && ratio < 1.4, `role sample must be ~18% longer than the plain sample, ratio ${ratio.toFixed(2)}`);

    for (const bad of ['300', '-1', '40.5', 'abc']) {
      const r = await fetch(`${base}/sample?speaker=${bad}`);
      assert.equal(r.status, 400, `/sample?speaker=${bad} must be 400, got ${r.status}`);
      assert.equal((await r.json()).error, 'invalid_speaker');
    }
    const noName = await fetch(`${base}/sample?name=Nobody%20Here`);
    assert.equal(noName.status, 404);
    assert.equal((await noName.json()).error, 'unknown_voice_name');

    const script = 'The history of the printing press changed the world forever. In fourteen fifty, Johannes Gutenberg printed the first books with movable type, and ideas travelled fast across Europe.';
    assert.ok(script.split(/\s+/).length >= 20, 'render test script must be >= 20 words');
    const postRender = async (body) => {
      const r = await fetch(`${base}/render`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    };
    const badRender = await postRender({ topic: 'Printing press', script, voiceId: 'documentary-male', speaker: 300 });
    assert.equal(badRender.status, 400, 'speaker 300 must be rejected');
    assert.equal(badRender.json.error, 'invalid_speaker');
    const badRender2 = await postRender({ topic: 'Printing press', script, voiceId: 'documentary-male', speaker: 'abc' });
    assert.equal(badRender2.status, 400, 'non-numeric speaker must be rejected');

    const good = await postRender({ topic: 'Printing press', script, voiceId: 'documentary-male', speaker: 40 });
    assert.equal(good.status, 202, `valid render must be 202, got ${good.status}: ${JSON.stringify(good.json)}`);
    assert.equal(good.json.speaker, 40, '202 response must echo the requested speaker');
    const st = await (await fetch(`${base}/status/${good.json.id}`)).json();
    assert.equal(st.speaker, 40, 'job record must carry the requested speaker');
    assert.equal(st.voiceId, 'documentary-male');

    const noSpk = await postRender({ topic: 'Printing press', script, voiceId: 'documentary-male' });
    assert.equal(noSpk.status, 202);
    assert.equal(noSpk.json.speaker, null, 'no override must echo speaker null');
  } finally {
    await stop();
    fs.rmSync(jobDir, { recursive: true, force: true });
  }
});
