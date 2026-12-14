/* Diction - utils.js
 * Shared helpers used by every module: DOM builder (no innerHTML, ever), icons,
 * dates, monotonic timers, text splitting/normalising/matching, temp audio store.
 * Pure functions here are unit-tested; DOM helpers only touch `document` when called.
 */

/* ---------- DOM builder (XSS-safe: text only ever goes in via textContent / text nodes) ---------- */

const FORBIDDEN_PROPS = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcdoc']);

/**
 * h('button', { class: 'btn', type: 'button', 'aria-pressed': 'false', on: { click: fn } }, 'Label', childNode)
 * - Pass ARIA booleans as the strings 'true' / 'false' (a plain false is skipped).
 * - `text` sets textContent, `style` takes an object, `dataset` an object, `on` an object of listeners.
 */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const key of Object.keys(props)) {
      const val = props[key];
      if (val === null || val === undefined || val === false) continue;
      if (FORBIDDEN_PROPS.has(key)) throw new Error('h(): "' + key + '" is not allowed');
      if (key === 'class' || key === 'className') {
        el.className = String(val);
      } else if (key === 'text') {
        el.textContent = String(val);
      } else if (key === 'style' && typeof val === 'object') {
        for (const k of Object.keys(val)) {
          if (k.indexOf('--') === 0) el.style.setProperty(k, String(val[k]));
          else el.style[k] = val[k];
        }
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const k of Object.keys(val)) el.dataset[k] = String(val[k]);
      } else if (key === 'on' && typeof val === 'object') {
        for (const ev of Object.keys(val)) el.addEventListener(ev, val[ev]);
      } else if (key.indexOf('on') === 0 && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (val === true) {
        el.setAttribute(key, '');
      } else {
        el.setAttribute(key, String(val));
      }
    }
  }
  append(el, ...kids);
  return el;
}

export function append(el, ...kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) append(el, ...k);
    else if (typeof Node !== 'undefined' && k instanceof Node) el.appendChild(k);
    else el.appendChild(document.createTextNode(String(k)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/* ---------- Icons (Lucide-style, 1.5px stroke, static path data only) ---------- */

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  headphones: ['M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3'],
  book: ['M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z', 'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z'],
  mic: ['M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z', 'M19 10v2a7 7 0 0 1-14 0v-2', 'M12 19v3'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  plus: ['M5 12h14', 'M12 5v14'],
  x: ['M18 6 6 18', 'M6 6l12 12'],
  chevronDown: ['m6 9 6 6 6-6'],
  play: ['M6 4l14 8-14 8z'],
  pause: ['M7 4h3v16H7z', 'M14 4h3v16h-3z'],
  stop: ['M6 6h12v12H6z'],
  zap: ['M13 2 3 14h9l-1 8 10-12h-9l1-8z'],
  refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  check: ['M20 6 9 17l-5-5'],
  trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
  pencil: ['M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M17 8l-5-5-5 5', 'M12 3v12'],
  volume: ['M11 5 6 9H2v6h4l5 4z', 'M15.54 8.46a5 5 0 0 1 0 7.07', 'M19.07 4.93a10 10 0 0 1 0 14.14'],
  settings: [
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    { circle: [12, 12, 3] }
  ]
};

export function icon(name, opts) {
  const size = (opts && opts.size) || 22;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String((opts && opts.stroke) || 1.5));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const parts = ICONS[name] || [];
  for (const part of parts) {
    if (typeof part === 'string') {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', part);
      svg.appendChild(p);
    } else if (part && part.circle) {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', String(part.circle[0]));
      c.setAttribute('cy', String(part.circle[1]));
      c.setAttribute('r', String(part.circle[2]));
      svg.appendChild(c);
    }
  }
  return svg;
}

/* ---------- Small generic helpers ---------- */

export function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

export function uid(prefix) {
  const rnd = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  return (prefix ? prefix + '_' : '') + rnd;
}

export function debounce(fn, ms) {
  let t = null;
  return function () {
    const args = arguments;
    clearTimeout(t);
    t = setTimeout(function () { fn.apply(null, args); }, ms);
  };
}

export function countWords(text) {
  const m = String(text || '').trim().match(/\S+/g);
  return m ? m.length : 0;
}

/* ---------- Local dates (never UTC) ---------- */

export function localDateStr(d) {
  const x = d || new Date();
  const mm = String(x.getMonth() + 1).padStart(2, '0');
  const dd = String(x.getDate()).padStart(2, '0');
  return x.getFullYear() + '-' + mm + '-' + dd;
}

export function shiftDate(dateStr, days) {
  const p = String(dateStr).split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2] + days);
  return localDateStr(d);
}

export function formatClock(totalSec) {
  const s = Math.max(0, Math.round(totalSec));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

/* ---------- Monotonic timers (performance.now(), never counting interval ticks) ---------- */

export class Stopwatch {
  constructor() { this.acc = 0; this.segStart = null; }
  start() { if (this.segStart === null) this.segStart = performance.now(); return this; }
  pause() {
    if (this.segStart !== null) { this.acc += performance.now() - this.segStart; this.segStart = null; }
    return this;
  }
  reset() { this.acc = 0; this.segStart = null; return this; }
  get running() { return this.segStart !== null; }
  elapsedMs() { return this.acc + (this.segStart !== null ? performance.now() - this.segStart : 0); }
  elapsedSec() { return this.elapsedMs() / 1000; }
}

export class Countdown {
  constructor(totalMs) { this.totalMs = totalMs; this.sw = new Stopwatch(); }
  start() { this.sw.start(); return this; }
  pause() { this.sw.pause(); return this; }
  get running() { return this.sw.running; }
  remainingMs() { return Math.max(0, this.totalMs - this.sw.elapsedMs()); }
  elapsedMs() { return Math.min(this.totalMs, this.sw.elapsedMs()); }
  done() { return this.remainingMs() <= 0; }
}

/** Display refresh only. Real time always comes from Stopwatch / Countdown. */
export function ticker(fn, ms) {
  const id = setInterval(fn, ms || 200);
  return function stop() { clearInterval(id); };
}

/* ---------- Sentence splitting & lesson chunking ---------- */

const PH = '\u0001';

/** Abbreviation-safe splitter (Mr. Mrs. Ms. Dr. a.m. p.m. e.g. i.e. etc. and decimals). */
export function splitSentences(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  t = t.replace(/(\d)\.(\d)/g, '$1' + PH + '$2');
  t = t.replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|vs)\./gi, '$1' + PH);
  t = t.replace(/\b([ap])\.m\./gi, '$1' + PH + 'm' + PH);
  t = t.replace(/\be\.g\./gi, 'e' + PH + 'g' + PH);
  t = t.replace(/\bi\.e\./gi, 'i' + PH + 'e' + PH);
  t = t.replace(/\betc\.(?=\s+[a-z])/g, 'etc' + PH);
  const parts = t.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) || [t];
  return parts.map(function (s) { return s.split(PH).join('.').trim(); }).filter(Boolean);
}

/** Pasted text cleanup: line endings, smart quotes, zero-width chars, emoji, extra spaces. */
export function cleanPasted(text) {
  let t = String(text || '');
  t = t.replace(/\r\n?/g, '\n');
  t = t.replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u201C\u201D]/g, '"');
  t = t.replace(/[\u200B-\u200D\uFEFF]/g, '');
  t = t.replace(/\p{Extended_Pictographic}/gu, '');
  t = t.replace(/[^\S\n]+/g, ' ');
  t = t.replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

/** Split long text into 100-150 word parts, strictly at sentence boundaries. */
export function chunkText(title, text, opts) {
  const maxW = (opts && opts.max) || 150;
  const minW = (opts && opts.min) || 100;
  const clean = String(text || '').trim();
  if (countWords(clean) <= maxW) return [{ title: title, text: clean }];
  const chunks = [];
  let cur = [];
  let curW = 0;
  for (const s of splitSentences(clean)) {
    const w = countWords(s);
    if (cur.length && curW + w > maxW) {
      chunks.push({ text: cur.join(' '), words: curW });
      cur = []; curW = 0;
    }
    cur.push(s); curW += w;
  }
  if (cur.length) chunks.push({ text: cur.join(' '), words: curW });
  if (chunks.length > 1) {
    const last = chunks[chunks.length - 1];
    const prev = chunks[chunks.length - 2];
    if (last.words < minW && prev.words + last.words <= maxW) {
      prev.text += ' ' + last.text; prev.words += last.words; chunks.pop();
    }
  }
  if (chunks.length === 1) return [{ title: title, text: chunks[0].text }];
  return chunks.map(function (c, i) { return { title: title + ' - Part ' + (i + 1), text: c.text }; });
}

/* ---------- Word normalising & matching (English only) ---------- */

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** 0-99 -> array of spoken words, e.g. 21 -> ['twenty', 'one'] */
export function numberWords(n) {
  if (n < 20) return [ONES[n]];
  const t = Math.floor(n / 10), o = n % 10;
  return o ? [TENS[t], ONES[o]] : [TENS[t]];
}

/** Dictionary key for a word (Firestore-safe doc id too). */
export function sanitizeWordKey(word) {
  return String(word || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function toAsciiQuotes(text) {
  return String(text || '')
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-');
}

/** Spoken text (from SpeechRecognition) -> normalised tokens. Digits 0-99 become words. */
export function normalizeSpoken(text) {
  const out = [];
  const t = toAsciiQuotes(text).toLowerCase().replace(/-/g, ' ');
  for (const piece of t.split(/\s+/)) {
    const w = piece.replace(/[^a-z0-9']/g, '').replace(/'/g, '');
    if (!w) continue;
    if (/^\d+$/.test(w) && Number(w) <= 99) {
      for (const x of numberWords(Number(w))) out.push(x);
    } else {
      out.push(w);
    }
  }
  return out;
}

const SPECIAL_CONTRACTIONS = {
  "i'm": [['i', 'am']],
  "can't": [['can', 'not'], ['cannot']],
  "won't": [['will', 'not']],
  "shan't": [['shall', 'not']],
  "let's": [['let', 'us']],
  "ain't": [['am', 'not'], ['is', 'not'], ['are', 'not']]
};

/** All spoken-token sequences that count as this one visual word. First entry is the merged form. */
function buildForms(lower) {
  if (/^\d+$/.test(lower)) {
    const n = Number(lower);
    return [n <= 99 ? numberWords(n) : [lower]];
  }
  const merged = lower.replace(/'/g, '');
  const forms = [[merged]];
  if (lower.indexOf("'") === -1) return forms;
  if (SPECIAL_CONTRACTIONS[lower]) {
    for (const f of SPECIAL_CONTRACTIONS[lower]) forms.push(f);
    return forms;
  }
  let m;
  if ((m = lower.match(/^(.+)n't$/))) forms.push([m[1], 'not']);
  else if ((m = lower.match(/^(.+)'re$/))) forms.push([m[1], 'are']);
  else if ((m = lower.match(/^(.+)'ve$/))) forms.push([m[1], 'have']);
  else if ((m = lower.match(/^(.+)'ll$/))) forms.push([m[1], 'will']);
  else if ((m = lower.match(/^(.+)'d$/))) { forms.push([m[1], 'would']); forms.push([m[1], 'had']); }
  else if ((m = lower.match(/^(.+)'s$/))) { forms.push([m[1], 'is']); forms.push([m[1], 'has']); }
  return forms;
}

/**
 * Script text -> visual tokens for the teleprompter.
 * Hyphenated compounds split in two; contractions stay ONE token with alternative spoken forms.
 * Non-ASCII characters and stray symbols are dropped safely.
 */
export function scriptTokens(text) {
  const t = toAsciiQuotes(text).normalize('NFKD').replace(/[^\x00-\x7F]/g, '');
  const out = [];
  for (const chunk of t.split(/\s+/)) {
    if (!chunk) continue;
    const pieces = chunk.split(/-+/).filter(Boolean);
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      const lower = piece.toLowerCase().replace(/[^a-z0-9']/g, '').replace(/^'+|'+$/g, '');
      if (!lower || !/[a-z0-9]/.test(lower)) continue;
      const joined = i < pieces.length - 1;
      out.push({
        index: out.length,
        raw: joined ? piece + '-' : piece,
        norm: lower.replace(/'/g, ''),
        forms: buildForms(lower),
        joinNext: joined
      });
    }
  }
  return out;
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export function similarity(a, b) {
  const max = Math.max(a.length, b.length);
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max;
}

const HOMOPHONE_GROUPS = [
  ['to', 'too', 'two'], ['there', 'their', 'theyre'], ['for', 'four'], ['right', 'write'], ['know', 'no'],
  ['hear', 'here'], ['one', 'won'], ['by', 'buy', 'bye'], ['see', 'sea'], ['hour', 'our'], ['wear', 'where']
];
const HOMOPHONE_INDEX = (function () {
  const m = new Map();
  HOMOPHONE_GROUPS.forEach(function (g, i) { g.forEach(function (w) { m.set(w, i); }); });
  return m;
})();

export function isHomophone(a, b) {
  return HOMOPHONE_INDEX.has(a) && HOMOPHONE_INDEX.get(a) === HOMOPHONE_INDEX.get(b);
}

/** Does one spoken token match one script token? (exact, optional homophone, fuzzy for 5+ letters) */
export function wordMatches(scriptNorm, spokenNorm, acceptHomophones) {
  if (!scriptNorm || !spokenNorm) return false;
  if (scriptNorm === spokenNorm) return true;
  if (acceptHomophones !== false && isHomophone(scriptNorm, spokenNorm)) return true;
  if (scriptNorm.length >= 5 && similarity(scriptNorm, spokenNorm) >= 0.78) return true;
  return false;
}

/* ---------- Temporary audio (RAM only, never stored) ---------- */

export class TempAudioStore {
  constructor() { this.urls = new Set(); this.streams = new Set(); this.players = new Set(); }
  urlFor(blob) { const u = URL.createObjectURL(blob); this.urls.add(u); return u; }
  trackStream(stream) { this.streams.add(stream); return stream; }
  registerPlayer(audioEl) { this.players.add(audioEl); return audioEl; }
  stopStreams() {
    for (const s of this.streams) {
      try { s.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ }
    }
    this.streams.clear();
  }
  releaseAll() {
    for (const p of this.players) {
      try { p.pause(); p.src = ''; } catch (e) { /* ignore */ }
    }
    this.players.clear();
    for (const u of this.urls) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } }
    this.urls.clear();
    this.stopStreams();
  }
}

/* ---------- word lists (Slice game) ---------- */

/**
 * Turns pasted / typed text (or an array) into a clean list of single words.
 * Keeps letters and inner apostrophes only; 4 to 24 letters; no duplicates; at most `max`.
 * Returns { words, dropped: { short, invalid, duplicate, extra } } so the caller can say what was removed.
 */
export function cleanWordList(input, opts) {
  const max = (opts && opts.max) || 200;
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  const seen = new Set();
  const words = [];
  const dropped = { short: 0, invalid: 0, duplicate: 0, extra: 0 };
  for (const item of raw) {
    let w = String(item).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019\u02BC]/g, "'").toLowerCase();
    w = w.replace(/^[^a-z]+|[^a-z]+$/g, '');
    if (!w) continue;
    if (!/^[a-z]+(?:'[a-z]+)*$/.test(w)) { dropped.invalid++; continue; }
    const letters = w.replace(/'/g, '').length;
    if (letters < 4) { dropped.short++; continue; }
    if (letters > 24) { dropped.invalid++; continue; }
    if (seen.has(w)) { dropped.duplicate++; continue; }
    if (words.length >= max) { dropped.extra++; continue; }
    seen.add(w);
    words.push(w);
  }
  return { words: words, dropped: dropped };
}
