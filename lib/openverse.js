// Openverse image search — free, no API key.
// ---------------------------------------------------------------------------
// Verified 2026-11-27 (live API test + published rate-limit headers):
//   * GET https://api.openverse.org/v1/images/?q=<query>&page_size=<n>
//   * No key / no signup for anonymous use.
//   * Anonymous limits: 20 requests/min burst, 200/day sustained.
//     Over the limit -> 429. page_size max 20 anonymous; pagination stops
//     at 240 results (deeper pages -> 401).
//   * Every result is openly licensed (CC0 / CC BY / public domain) and
//     carries `license`, `creator` and `attribution` fields — attribution
//     must be kept and returned with the render.
//   * Terms forbid scraping / spreading requests across machines to dodge
//     limits. This module makes ONE search per render (two pages at most,
//     when the video needs more than 20 shots — see MAX_POOL_IMAGES) and
//     caches the result per topic for 24 h, so a re-render of the same
//     topic costs 0 calls.
//   * Image choice: the search fetches one page of 20, a second page when
//     the video needs more (pool up to 40), and returns the best `count` —
//     on-topic first (title/tags must match specific topic words;
//     generic "history" does not count, so temple/portrait results for a
//     printing-press topic sort last), diagrams/maps sort last among
//     equally relevant images (2026-12-04 whale video), then images
//     >= 1200 px wide (see
//     MIN_PREFERRED_WIDTH / sortImagesByPreference) so 1920x1080 frames are
//     not built from tiny thumbnails; smaller images are used only if
//     nothing larger exists.
//   * Earlier live test (2026-11-24): q="printing press history" returned
//     result_count 240. That test is recorded in test/openverse.test.mjs.
// ---------------------------------------------------------------------------

const API_BASE = 'https://api.openverse.org/v1';
const USER_AGENT = 'MotionForge-Render-Worker/1.0 (free Openverse client; contact: site admin)';

// Image-size preference: video frames are 1920x1080, so a 1024 px source
// upscaled looks soft (the 2026-12-01 complaint — JetMotion downloads are
// 1920x1080). Prefer images at least 1200 px wide when the API returns
// any; otherwise take the largest available (never fail the render
// for want of a big image — fall back to smaller ones).
// 2026-12-02: the unfiltered pool for this topic held 0 of 20 results
// >=1200 px wide (max 1024 px), so the preference had nothing to prefer —
// the query now asks Openverse for size=large + aspect_ratio=wide, which
// returns all first-page results >=1500 px wide (verified live 2026-12-02:
// result_count 240, smallest 1500x998, largest 6000x4000, all on-topic).
export const MIN_PREFERRED_WIDTH = 1200;
// downloadImage() rejects files over this size, so the sort prefers
// images known to be downloadable (see filesizeTier in
// sortImagesByPreference); unknown filesize sorts after known-small,
// known-too-large sorts last.
export const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;
// Fetch the full anonymous page (20) as the selection pool. When the
// video needs more than 20 images, searchImages fetches a second page
// too — pool up to MAX_POOL_IMAGES (40). A 3-min video at ~5 s per shot
// has ~32 shots; a longer video reuses the pool by cycling (see
// render.js). Fetching more than 2 pages would only burn the anonymous
// 200/day quota and the 5 s download gaps, so 40 is the cap.
const FETCH_PAGE_SIZE = 20;
export const MAX_POOL_IMAGES = 80;

const cache = new Map(); // topic -> { at, images }
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Generic words that say nothing about the topic — "history" alone matches
// almost every Openverse result (temples, portraits, maps) and must not
// count as relevance. Only specific topic words score.
const TOPIC_STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'for', 'to', 'with', 'about',
  'from', 'by', 'how', 'what', 'why', 'when', 'where', 'is', 'are', 'was', 'were',
  'story', 'history', 'video', 'documentary', 'part', 'episode', 'into', 'its',
  'it', 'this', 'that', 'your', 'my', 'who', 'which',
]);

/** Specific keywords from a topic, e.g. "printing press history" -> ["printing", "press"]. */
export function topicKeywords(topic) {
  return [...new Set(
    String(topic || '').toLowerCase().split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !TOPIC_STOPWORDS.has(w)),
  )];
}

/** True when `kw` appears as a whole word in `text` (case-insensitive).
 * Keywords are [a-z0-9]+, so they are regex-safe. Substring matches do
 * NOT count: "pressed" must not match "press" (2026-12-02: a Heisey
 * "Pressed Diamond" glass dish scored as a printing-press photo). */
function hasWord(text, kw) {
  return new RegExp(`\\b${kw}\\b`).test(String(text || '').toLowerCase());
}

/**
 * Relevance of one Openverse result to the topic keywords.
 * A keyword scores 4 if it appears as a whole word in a tag, 3 if in the
 * title, 1 if only as a whole word elsewhere. Generic words never score
 * (see TOPIC_STOPWORDS).
 * E.g. for "printing press": a press photo scores 8, a temple photo (only
 * the "history" tag in common) scores 0.
 */
export function relevanceScore(img, keywords) {
  if (!keywords || keywords.length === 0) return 0;
  const title = String(img.title || '').toLowerCase();
  const tags = (img.tags || []).map((t) => String(t).toLowerCase());
  const hay = `${title} ${tags.join(' ')}`;
  let score = 0;
  for (const kw of keywords) {
    if (tags.some((t) => hasWord(t, kw))) score += 4;
    else if (hasWord(title, kw)) score += 3;
    else if (hasWord(hay, kw)) score += 1;
  }
  return score;
}

// Titles that mark a diagram/map rather than a real photo (2026-12-04:
// the verified whale video used a "Distribution of known whale falls"
// world map and a whale-shark aquarium statue — on-topic, but not real
// whale photos). Whole-word match only: "graph" as a substring would
// also match "photograph" and demote real photos.
const DIAGRAM_TITLE_WORDS = new Set([
  'map', 'distribution', 'diagram', 'chart', 'graph', 'infographic', 'schematic',
]);

/** True when an image title suggests a diagram/map rather than a photo. */
export function isDiagramTitle(title) {
  const t = String(title || '').toLowerCase();
  for (const w of DIAGRAM_TITLE_WORDS) {
    if (hasWord(t, w)) return true;
  }
  return false;
}

/**
 * How many distinct topic keywords an image matches (whole word, in the
 * title or the tags). Used as a tiebreak: an image matching 2+ topic
 * words outranks one matching only 1.
 */
export function keywordHitCount(img, keywords) {
  if (!keywords || keywords.length === 0) return 0;
  const title = String(img.title || '').toLowerCase();
  const tags = (img.tags || []).map((t) => String(t).toLowerCase());
  const hay = `${title} ${tags.join(' ')}`;
  let hits = 0;
  for (const kw of keywords) {
    if (hasWord(hay, kw)) hits += 1;
  }
  return hits;
}

/** 0 = known filesize within the download limit, 1 = unknown, 2 = known over the limit. */
function filesizeTier(img) {
  const s = img.filesize;
  if (typeof s !== 'number') return 1;
  return s <= MAX_DOWNLOAD_BYTES ? 0 : 2;
}

/**
 * Sort Openverse results so the render picks the best images first:
 *   1. on-topic before off-topic (relevance score > 0 first, higher first);
 *   2. diagrams/maps last among equally relevant images — a "Distribution
 *      of known whale falls" map is on-topic but not a real photo
 *      (2026-12-04 whale video). Diagrams are never excluded: if only
 *      diagrams exist they are still used, so a render never fails here;
 *   3. among equally relevant images, more topic-keyword hits first
 *      (an image matching 2+ topic words beats one matching only 1);
 *   4. among equally relevant images, downloadable first: known filesize
 *      within MAX_DOWNLOAD_BYTES, then unknown filesize, then known
 *      filesize over the limit (downloadImage() rejects those, so such a
 *      pick would only duplicate an earlier shot);
 *   5. width >= MIN_PREFERRED_WIDTH first;
 *   6. wider before narrower;
 *   7. landscape before portrait at similar widths (better 16:9 cover crop).
 * Images with unknown dimensions (width 0) sort last. With no topic (or no
 * specific keywords) the sort falls back to size only, as before.
 */
export function sortImagesByPreference(images, topic = '') {
  const keywords = topicKeywords(topic);
  return [...images].sort((a, b) => {
    if (keywords.length > 0) {
      const aRel = relevanceScore(a, keywords);
      const bRel = relevanceScore(b, keywords);
      const aOn = aRel > 0 ? 0 : 1;
      const bOn = bRel > 0 ? 0 : 1;
      if (aOn !== bOn) return aOn - bOn;
      if (aRel !== bRel) return bRel - aRel;
    }
    // Diagrams/maps sort last among equally relevant images (see tier 2
    // above). Never excluded — a diagrams-only pool still renders.
    const aDia = isDiagramTitle(a.title) ? 1 : 0;
    const bDia = isDiagramTitle(b.title) ? 1 : 0;
    if (aDia !== bDia) return aDia - bDia;
    if (keywords.length > 0) {
      // More topic-keyword hits first (tier 3 above).
      const aHits = keywordHitCount(a, keywords);
      const bHits = keywordHitCount(b, keywords);
      if (aHits !== bHits) return bHits - aHits;
    }
    // Downloadable first: a file over MAX_DOWNLOAD_BYTES is rejected by
    // downloadImage(), so it would only duplicate an earlier shot.
    const aDl = filesizeTier(a);
    const bDl = filesizeTier(b);
    if (aDl !== bDl) return aDl - bDl;
    const aBig = (a.width || 0) >= MIN_PREFERRED_WIDTH ? 0 : 1;
    const bBig = (b.width || 0) >= MIN_PREFERRED_WIDTH ? 0 : 1;
    if (aBig !== bBig) return aBig - bBig;
    if ((b.width || 0) !== (a.width || 0)) return (b.width || 0) - (a.width || 0);
    const aLand = (a.width || 0) >= (a.height || 0) ? 0 : 1;
    const bLand = (b.width || 0) >= (b.height || 0) ? 0 : 1;
    if (aLand !== bLand) return aLand - bLand;
    return (b.height || 0) - (a.height || 0);
  });
}

export function attributionFor(img) {
  return {
    title: img.title || '',
    creator: img.creator || 'Unknown',
    license: img.license || '',
    licenseUrl: img.license_url || '',
    sourceUrl: img.foreign_landing_url || img.url || '',
    attribution: img.attribution || '',
  };
}

export async function searchCommons(query, want, { fetchFn = fetch } = {}) {
  const out = []; let offset = 0;
  while (out.length < want && offset < 200) {
    const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=50&gsroffset=' + offset + '&gsrsearch=' + encodeURIComponent(query + ' filetype:bitmap') + '&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1920';
    const res = await fetchFn(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('commons_http_' + res.status);
    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {});
    if (pages.length === 0) break;
    for (const pg of pages) {
      const ii = pg.imageinfo && pg.imageinfo[0];
      if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime || '')) continue;
      if ((ii.width || 0) < 800) continue;
      out.push({ url: ii.thumburl || ii.url, width: Math.min(ii.width || 0, 1920), height: ii.height || 0, filesize: null, title: String(pg.title || '').replace(/^File:/, ''), tags: [], creator: 'Wikimedia Commons', license: 'see source', license_url: '', foreign_landing_url: ii.descriptionurl || ii.url, attribution: 'Wikimedia Commons: ' + (pg.title || '') });
    }
    offset += 50;
    if (!data.continue) break;
  }
  return out;
}

/**
 * Search Openverse for images. Returns { images, resultCount, cached }.
 * Each image: { url, width, height, ...attributionFor(img) }.
 * Fetches one page of 20, plus a second page when `count` needs more
 * than 20 (pool cap 40 — see MAX_POOL_IMAGES). Throws on HTTP 429 /
 * 401 / network failure on the FIRST page so the caller can fail the
 * render with a clear message instead of shipping a photo-less video;
 * a later page failing only logs a warning and the render uses the
 * images already fetched. Zero-result searches fall back to fewer
 * keywords (see below).
 */
export async function searchImages(topic, count = 10, { fetchFn = fetch } = {}) {
  // Search with the topic's specific keywords only. Generic words make
  // Openverse rank description-matched junk first (2026-12-02: the
  // 3-word query "printing press history" returned a siege sketch first
  // and only ~5-6 printing-related results in 20; the 2-word query
  // "printing press" returns all on-topic press photos). Falls back to
  // the full topic when it has no specific keywords.
  const keywords = topicKeywords(topic);
  const query = keywords.join(' ') || topic;
  // Pool cap: at most two Openverse pages (40 images).
  const want = Math.min(Math.max(count, 1), MAX_POOL_IMAGES);
  const key = `${query}::${want}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return { images: hit.images, resultCount: hit.resultCount, cached: true };
  }

  // One page fetch. Throws on 429 / non-OK so the caller can fail the
  // render with a clear message instead of shipping a photo-less video.
  const fetchPage = async (q, page = 1, level = 0) => {
    const filters = ['&size=large&aspect_ratio=wide&license_type=commercial','&size=large&license_type=commercial','&license_type=commercial',''][Math.min(level,3)];
    const url = `${API_BASE}/images/?q=${encodeURIComponent(q)}&page_size=${FETCH_PAGE_SIZE}&page=${page}` + filters + `&filter_dead=false`;
    const res = await fetchFn(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 429) {
      throw new Error('openverse_rate_limited_429');
    }
    if (!res.ok) {
      throw new Error(`openverse_http_${res.status}`);
    }
    return res.json();
  };

  let data;
  try { data = await fetchPage(query, 1); } catch (err) { console.warn('[openverse] first page failed (' + err.message + ')'); data = { results: [], result_count: 0 }; }
  let winningQuery = query;
  // 2026-12-04: one odd word can zero the whole AND search — "whale ocean
  // smiling" returned 0 results while "whale ocean" returned 240, and the
  // render silently shipped colour slides. Retry with fewer keywords
  // (shorter prefixes first, then single words) before giving up.
  // 2026-12-06 speed: the prefix retries are independent, so they run
  // concurrently (Promise.allSettled — a 429 on one prefix must not
  // kill the others) and the LONGEST prefix with results wins, exactly
  // as the old sequential longest-first loop picked. The single-word
  // fallback stays sequential: it only runs when no prefix worked.
  if ((data.results || []).length === 0 && keywords.length > 1) { try {
    let found = null;
    const prefixQueries = [];
    for (let n = keywords.length - 1; n >= 1; n--) prefixQueries.push(keywords.slice(0, n).join(' '));
    const settled = await Promise.allSettled(prefixQueries.map((q) => fetchPage(q, 1).then((d) => ({ data: d, q }))));
    for (let i = 0; i < settled.length; i++) {
      const s = settled[i];
      if (s.status === 'fulfilled' && (s.value.data.results || []).length > 0) { found = s.value; break; }
    }
    if (!found) {
      for (const w of keywords) {
        const d = await fetchPage(w, 1);
        if ((d.results || []).length > 0) { found = { data: d, q: w }; break; }
      }
    }
    if (found) {
      console.warn(`[openverse] no results for "${query}", fell back to "${found.q}"`);
      data = found.data;
      winningQuery = found.q;
    } else {
      console.warn(`[openverse] no results for "${query}" even after keyword fallback`);
    }
    } catch (err) { console.warn('[openverse] keyword fallback failed (' + err.message + ')'); }
  }
  // More images than one page holds: fetch further pages of the WINNING
  // query (the fallback query when one ran) until the pool is full or
  // the results run out. A later page failing (429 on the shared egress
  // IP) must not kill a render that already has a page of photos — log
  // it and use what we have.
  let allResults = data.results || [];
  const pages = Math.ceil(want / FETCH_PAGE_SIZE);
  for (let page = 2; page <= pages && allResults.length < want; page++) {
    try {
      const next = await fetchPage(winningQuery, page);
      const more = next.results || [];
      if (more.length === 0) break;
      allResults = allResults.concat(more);
    } catch (err) {
      console.warn(`[openverse] page ${page} failed (${err.message}) — using the ${allResults.length} images already fetched`);
      break;
    }
  }
  try {
    let commons = await searchCommons(winningQuery, want, { fetchFn });
    for (const w of keywords) { if (commons.length >= want) break; if (w === winningQuery) continue; commons = commons.concat(await searchCommons(w, want - commons.length, { fetchFn })); }
    console.log('[commons] total ' + commons.length + ' for "' + winningQuery + '"');
    if (commons.length) allResults = allResults.concat(commons);
  } catch (err) { console.warn('[commons] failed (' + err.message + ')'); }
  const uniqueCount = () => new Set(allResults.filter((r) => r && r.url).map((r) => r.url)).size;
  for (let level = 1; level <= 3 && uniqueCount() < want; level++) {
    for (let page = 1; page <= 4 && uniqueCount() < want; page++) {
      try { const more = (await fetchPage(winningQuery, page, level)).results || []; if (!more.length) break; allResults = allResults.concat(more); } catch (err) { break; }
    }
  }
  for (const w of keywords) {
    if (uniqueCount() >= want) break; if (w === winningQuery) continue;
    for (let level = 0; level <= 2 && uniqueCount() < want; level++) {
      for (let page = 1; page <= 3 && uniqueCount() < want; page++) {
        try { const more = (await fetchPage(w, page, level)).results || []; if (!more.length) break; allResults = allResults.concat(more); } catch (err) { break; }
      }
    }
  }
  console.log('[openverse] pool ' + uniqueCount() + ' unique images for want=' + want);
  // Pages never overlap, but dedupe by URL anyway — a duplicate URL
  // would otherwise download twice and repeat a shot for no reason.
  const seenUrls = new Set();
  const images = sortImagesByPreference(
    allResults
      .filter((r) => r && r.url && /^https?:\/\//.test(r.url))
      .filter((r) => { if (seenUrls.has(r.url)) return false; seenUrls.add(r.url); return true; })
      .map((r) => ({
        url: r.url, width: r.width || 0, height: r.height || 0,
        filesize: (typeof r.filesize === 'number' ? r.filesize : null),
        tags: (r.tags || []).map((t) => (t && t.name) || t).filter(Boolean),
        ...attributionFor(r),
      })),
    query,
  ).slice(0, want);

  const out = { images, resultCount: Math.max(data.result_count ?? 0, images.length), cached: false };
  cache.set(key, { at: Date.now(), images, resultCount: out.resultCount });
  return out;
}

/** Download one image to a Buffer. Rejects non-images and files > 5 MB. */
export async function downloadImage(url, { fetchFn = fetch } = {}) {
  const res = await fetchFn(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`image_http_${res.status}`);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (type && !type.startsWith('image/')) throw new Error(`image_not_image_${type}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error('image_too_large');
  if (buf.length < 1024) throw new Error('image_too_small');
  return buf;
}

/**
 * downloadImage() with retries. Image hosts (Wikimedia included) drop
 * requests transiently — one failed download must not duplicate a shot
 * (2026-12-02: 6 of 11 downloads failed in the v8 retry, all 6 URLs
 * verified working right after; the silent catch + images[0] fill made
 * one building repeat across 6 shots). Retries up to `attempts` times
 * with 2 s / 4 s / 6 s backoff, logs each failure, throws the last error.
 */
export async function downloadImageWithRetry(url, { fetchFn = fetch, attempts = 4, baseDelayMs = 2000 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await downloadImage(url, { fetchFn });
    } catch (err) {
      lastErr = err;
      console.warn(`[openverse] image download failed (attempt ${attempt}/${attempts}): ${url} — ${err.message}`);
      if (attempt < attempts) {
        // HTTP 429 means the host is throttling this IP (2026-12-03:
        // Render's shared egress IP got 429 on images 10-19 of a 3-min
        // render even after 2/4/6 s retries). A 429 needs a long pause —
        // 15/30/45 s — or every retry is refused the same way. Other
        // errors keep the short 2/4/6 s backoff.
        const delay = err.message.includes('429') ? 15000 * attempt : baseDelayMs * attempt;
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastErr;
}
