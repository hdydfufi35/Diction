/* Diction - slice.js : Tab 3, Slice (single-word pronunciation game).
 * Words drift down the screen. Say a word clearly and it is "cut". A word that reaches the bottom
 * counts as missed; missed words are listed at the end and feed the Weak Words bank.
 *
 * Fixed rules (nothing changes mid-round):
 *  - A round plays EVERY word of the chosen list, once each, in random order. It always ends.
 *  - You choose the drop speed (1x / 1.5x / 2x) and how many words fall together (1 to 4). Nothing changes mid-round.
 *  - Time is measured with one monotonic clock that stops while the game is paused.
 *  - One microphone user only: speech recognition. Needs internet, like the Read tab.
 */

import { createRecognizer, recognitionSupported } from './recognizer.js';
import { speakAsync, cancelSpeech } from './speech.js';

/** Exported so tests can shorten them. */
export const TIMING = { countdownMs: 3000, lifeScale: 1, gapFactor: 0.5, minGapMs: 300, resolveGapMs: 500, endDelayMs: 500, tickMs: 50, fadeMs: 400, fadeInMs: 250 };
/** Drop speed: time a word takes to fall from the top to the bottom. 1x is the slowest option. */
export const SPEEDS = {
  '1': { label: '1x', lifeMs: 6000 },
  '1.5': { label: '1.5x', lifeMs: 4000 },
  '2': { label: '2x', lifeMs: 3000 }
};
export const SPEED_ORDER = ['1', '1.5', '2'];   // object keys like '1.5' do not keep their order, so list it
/** How many words can be on screen together. */
export const COUNTS = [1, 2, 3, 4];
export const MIN_WORDS = 5;

let C = null, root = null, utils = null;
let h, icon, clear, append;
let packs = [];
let selectedId = null;       // survives tab switches
let speedKey = '1';          // remembered (settings)
let wordsAtOnce = 2;         // remembered (settings)
let voiceName = '';
let S = null;                // active round
let R = null;                // finished round waiting in the result sheet
let offNet = null;

/* ===================== lifecycle ===================== */

export async function mount(container, ctx) {
  C = ctx; root = container; utils = ctx.utils;
  h = utils.h; icon = utils.icon; clear = utils.clear; append = utils.append;
  try {
    const st = await ctx.storage.getStats();
    voiceName = st.voiceName || '';
    if (SPEEDS[st.sliceSpeed]) speedKey = st.sliceSpeed;
    if (COUNTS.indexOf(st.sliceCount) >= 0) wordsAtOnce = st.sliceCount;
  } catch (e) { voiceName = ''; }
  const onNet = function () { if (!S && root) renderIdle(); };
  window.addEventListener('online', onNet);
  window.addEventListener('offline', onNet);
  offNet = function () { window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); };
  await loadPacks();
  renderIdle();
}

/** Lets another tab (Log) choose which list Slice opens with, e.g. preselect('weak'). */
export function preselect(id) { selectedId = id; }

export function unmount() {
  if (S) hardStop();
  R = null;
  cancelSpeech();
  if (offNet) offNet();
  offNet = null;
  if (C) C.ui.setActions([]);
  root = null; C = null;
}

/* ===================== word packs ===================== */

async function loadPacks() {
  const starter = C.starter.wordPacks.map(function (p) { return { id: p.id, title: p.title, words: p.words.slice(), kind: 'starter' }; });
  let weak = [];
  try {
    const list = await C.storage.getWeakWords();
    weak = utils.cleanWordList(list.map(function (w) { return w.word; })).words;
  } catch (e) { weak = []; }
  let mine = [];
  try {
    const lists = await C.storage.getParagraphs('words');
    mine = lists.map(function (p) { return { id: p.id, title: p.title, words: utils.cleanWordList(p.text).words, kind: 'mine', createdAt: p.createdAt }; });
  } catch (e) { C.ui.toast('Could not load your word lists.'); }
  packs = starter.concat([{ id: 'weak', title: 'My weak words', words: weak, kind: 'weak' }], mine);
  if (!packs.some(function (p) { return p.id === selectedId; })) selectedId = packs[0].id;
}

function currentPack() { return packs.find(function (p) { return p.id === selectedId; }) || packs[0]; }
function canListen() { return navigator.onLine !== false && recognitionSupported(); }
function roundSize(pack) { return pack.words.length; }

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

/* ===================== idle screen ===================== */

function renderIdle() {
  if (!root) return;
  clear(root);
  const pack = currentPack();
  const speed = SPEEDS[speedKey];

  C.ui.setTitle('Slice');
  C.ui.setActions([
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Add words', on: { click: openAddWords } }, icon('plus', { size: 22 }))
  ]);

  const pills = h('div', { class: 'pill-row', role: 'group', 'aria-label': 'Word lists' });
  packs.forEach(function (p) {
    const label = p.kind === 'weak' ? p.title + ' (' + p.words.length + ')' : p.title;
    pills.appendChild(h('button', {
      class: 'pill', type: 'button', 'aria-pressed': String(p.id === pack.id),
      on: { click: function () { selectedId = p.id; renderIdle(); } }
    }, label));
  });

  const preview = h('div', { class: 'chip-row' });
  pack.words.slice(0, 8).forEach(function (w) { preview.appendChild(h('span', { class: 'tag' }, w)); });
  if (pack.words.length > 8) preview.appendChild(h('span', { class: 'tag' }, '+ ' + (pack.words.length - 8)));

  let hint = null;
  if (pack.words.length < MIN_WORDS) {
    hint = h('p', { class: 'footnote slice-hint' }, pack.kind === 'weak'
      ? 'Words you miss in the Read tab show up here. At least ' + MIN_WORDS + ' words are needed.'
      : 'Add at least ' + MIN_WORDS + ' words with the + button.');
  }

  const speedSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Drop speed' });
  SPEED_ORDER.forEach(function (k) {
    speedSeg.appendChild(h('button', {
      class: 'seg-btn', type: 'button', 'aria-pressed': String(k === speedKey),
      on: { click: function () { speedKey = k; renderIdle(); C.storage.saveSettings({ sliceSpeed: k }).catch(function () { /* not critical */ }); } }
    }, SPEEDS[k].label));
  });
  const countSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Words at once' });
  COUNTS.forEach(function (n) {
    countSeg.appendChild(h('button', {
      class: 'seg-btn', type: 'button', 'aria-pressed': String(n === wordsAtOnce),
      on: { click: function () { wordsAtOnce = n; renderIdle(); C.storage.saveSettings({ sliceCount: n }).catch(function () { /* not critical */ }); } }
    }, String(n)));
  });

  const card = h('div', { class: 'card slice-card' },
    h('div', { class: 'slice-card-head' },
      h('h2', { class: 'slice-card-title' }, pack.title),
      h('span', { class: 'slice-card-count' }, pack.words.length + (pack.words.length === 1 ? ' word' : ' words'))),
    preview,
    hint,
    h('hr', { class: 'slice-rule' }),
    h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'caps' }, 'Drop speed'), speedSeg),
    h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'caps' }, 'Words at once'), countSeg,
      h('p', { class: 'footnote', style: { margin: '0' } },
        roundSize(pack) + ' words - ' + wordsAtOnce + ' at a time - ' + (speed.lifeMs / 1000) + ' seconds to fall')));

  const listen = canListen();
  const startBtn = h('button', { class: 'btn btn-primary btn-block', type: 'button', id: 'sliceStart', on: { click: function () { startRound(); } } }, 'Start');
  if (!listen || pack.words.length < MIN_WORDS) startBtn.disabled = true;
  const note = listen ? null : h('p', { class: 'footnote slice-offline' },
    recognitionSupported() ? 'Internet required for Live Word Match' : 'Live Word Match is not supported in this browser.');

  root.appendChild(h('div', { class: 'slice-screen' }, pills, h('div', { class: 'slice-body' }, card), h('div', { class: 'dock' }, note, startBtn)));
}

/* ===================== add words ===================== */

function openAddWords() {
  const title = h('input', { class: 'input', type: 'text', maxlength: '60', placeholder: 'List name (e.g. My words)', 'aria-label': 'List name' });
  const text = h('textarea', { class: 'input', rows: '7', maxlength: '5000', placeholder: 'Type or paste words. Separate them with spaces, commas or new lines.', 'aria-label': 'Words' });
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save');
  let sheet = null;
  saveBtn.addEventListener('click', async function () {
    const cleaned = utils.cleanWordList(text.value);
    const d = cleaned.dropped;
    if (!cleaned.words.length) {
      C.ui.toast(d.short ? 'Words need at least 4 letters.' : 'Add some words first.', 3000);
      return;
    }
    const name = title.value.trim() || 'My words';
    saveBtn.disabled = true;
    try {
      const existing = (await C.storage.getParagraphs('words')).find(function (p) { return p.title === name; });
      const merged = utils.cleanWordList((existing ? utils.cleanWordList(existing.text).words : []).concat(cleaned.words));
      const saved = await C.storage.saveParagraph({
        id: existing ? existing.id : undefined, createdAt: existing ? existing.createdAt : undefined,
        title: name, text: merged.words.join('\n'), type: 'words'
      });
      selectedId = saved.id;
      await loadPacks();
      const notes = [];
      if (d.short) notes.push(d.short + ' too short');
      if (d.duplicate) notes.push(d.duplicate + ' repeated');
      if (d.invalid) notes.push(d.invalid + ' not a word');
      C.ui.toast('Saved ' + cleaned.words.length + (cleaned.words.length === 1 ? ' word' : ' words') + (notes.length ? ' (removed: ' + notes.join(', ') + ')' : ''), 3500);
      sheet.close();
      renderIdle();
    } catch (e) { saveBtn.disabled = false; C.ui.toast((e && e.message) || 'Could not save.', 4000); }
  });
  sheet = C.ui.openSheet({
    title: 'Add words',
    body: h('div', { class: 'stack', style: { gap: '16px' } },
      h('div', { class: 'field' }, h('span', { class: 'caps' }, 'List name'), title),
      h('div', { class: 'field' }, h('span', { class: 'caps' }, 'Words'), text),
      h('p', { class: 'footnote', style: { margin: '0' } }, 'One word at a time, 4 to 24 letters. Shorter words are removed because they are hard to detect. Adding to a list that has the same name joins the words.')),
    footer: [saveBtn]
  });
}

/* ===================== word matching ===================== */

/** Pronunciation game: exact (or same-sounding) match. Only long words get a little tolerance. */
function sameWord(target, heard) {
  if (target === heard) return true;
  if (utils.isHomophone(target, heard)) return true;
  return target.length >= 9 && utils.similarity(target, heard) >= 0.88;
}

/** Does any heard word (or two neighbours joined, "comfort able") match the target? */
function heardTarget(target, tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (sameWord(target, tokens[i])) return true;
    if (i + 1 < tokens.length && sameWord(target, tokens[i] + tokens[i + 1])) return true;
  }
  return false;
}

/* ===================== round ===================== */

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function now() { return S.sw.elapsedMs(); }

function startRound(opts) {
  const pack = (opts && opts.pack) || currentPack();
  const words = (opts && opts.words) || shuffle(pack.words);
  if (!canListen() || !words.length) return;
  if (!opts && pack.words.length < MIN_WORDS) return;

  R = null;
  C.ui.session.enter({ pause: onPause, resume: onResume });
  S = {
    pack: { id: pack.id, title: pack.title }, speedKey: speedKey, speed: SPEEDS[speedKey], visible: wordsAtOnce,
    queue: words.slice(), total: words.length, live: [],
    cuts: [], misses: new Map(), streak: 0, best: 0,
    sw: new utils.Stopwatch(), paused: false, ended: false, playing: false,
    lastSpawn: -1e9, lastResolve: -1e9, rec: null, tick: null, endTimer: null, countToken: 0, ui: null
  };
  renderStage();
  S.rec = createRecognizer({
    lang: 'en-IN', revise: true,
    onWords: onWords, onStatus: setStatus,
    onError: function () { C.ui.micDenied(); C.ui.session.pause(); },
    onGiveUp: function () { C.ui.session.pause(); }
  });
  S.rec.start();                       // starts early, so the microphone prompt never appears mid-game
  S.tick = setInterval(tick, TIMING.tickMs);
  runCountdown();
}

function renderStage() {
  clear(root);
  const dot = h('span', { class: 'dot' });
  const pillText = h('span', {}, 'Listening');
  const pill = h('span', { class: 'status-pill', 'data-state': 'listening', role: 'status' }, dot, pillText);
  const pauseBtn = h('button', { class: 'btn btn-sm', type: 'button', on: { click: function () { C.ui.session.pause(); } } }, icon('pause', { size: 16 }), 'Pause');
  const score = h('span', { class: 'slice-score tabular' }, '');
  const count = h('div', { class: 'slice-count', 'aria-live': 'polite' }, '');
  const stage = h('div', { class: 'slice-stage' }, count);
  const finishBtn = h('button', { class: 'btn btn-block', type: 'button', on: { click: function () { endRound(true); } } }, 'Finish');

  root.appendChild(h('div', { class: 'slice-screen' },
    h('div', { class: 'slice-bar' }, pill, pauseBtn),
    h('div', { class: 'slice-hud' }, score),
    stage,
    h('div', { class: 'dock' }, finishBtn)));
  C.ui.setActions([]);
  S.ui = { pill: pill, pillText: pillText, score: score, stage: stage, count: count };
  updateScore();
}

function setStatus(state) {
  if (!S || !S.ui) return;
  S.ui.pillText.textContent = { listening: 'Listening', reconnecting: 'Reconnecting', paused: 'Paused' }[state] || 'Listening';
  S.ui.pill.setAttribute('data-state', state);
}

function updateScore() {
  if (!S || !S.ui) return;
  S.ui.score.textContent = 'Cut ' + S.cuts.length + '/' + S.total + '   Missed ' + S.misses.size + '   Streak ' + S.streak;
}

async function runCountdown() {
  const st = S;
  const token = ++st.countToken;
  const step = TIMING.countdownMs / 3;
  for (let n = 3; n >= 1; n--) {
    if (S !== st || st.ended || st.paused || st.countToken !== token) return;
    st.ui.count.textContent = String(n);
    await sleep(step);
  }
  if (S !== st || st.ended || st.paused || st.countToken !== token) return;
  st.ui.count.textContent = '';
  st.playing = true;
  st.sw.start();
}

function lifeMs() { return Math.max(60, Math.round(S.speed.lifeMs * TIMING.lifeScale)); }

function tick() {
  if (!S || S.ended || S.paused || !S.playing) return;
  const t = now();
  S.live.slice().forEach(function (w) { if (t >= w.expireAt) missWord(w); });
  // New words come at an even rhythm (a fall time divided by how many fall together), so words never bunch up.
  const gap = Math.max(TIMING.minGapMs, lifeMs() / S.visible * TIMING.gapFactor);
  while (S.live.length < S.visible && S.queue.length && t - S.lastSpawn >= gap && t - S.lastResolve >= TIMING.resolveGapMs) spawn(t);
  if (!S.queue.length && !S.live.length && !S.endTimer) {
    const st = S;
    S.endTimer = setTimeout(function () { if (S === st && !st.ended) endRound(false); }, TIMING.endDelayMs);
  }
}

function spawn(t) {
  const text = S.queue.shift();
  const el = h('span', { class: 'slice-word' }, text);
  S.ui.stage.appendChild(el);
  S.lastSpawn = t;

  // Pick the spot (away from the edges) that is farthest from the words already falling.
  const stageW = S.ui.stage.clientWidth, stageH = S.ui.stage.clientHeight;
  const w = el.offsetWidth || 0;
  const lo = w / 2 + 12, hi = Math.max(lo, stageW - w / 2 - 12);
  let best = lo + (hi - lo) / 2, bestScore = -1;
  for (let i = 0; i < 8; i++) {
    const x = lo + Math.random() * (hi - lo);
    const score = S.live.length ? Math.min.apply(null, S.live.map(function (o) { return Math.abs(o.x - x); })) : 1;
    if (score > bestScore) { bestScore = score; best = x; }
  }
  el.style.left = best + 'px';

  const life = lifeMs();
  const anims = [];
  if (typeof el.animate === 'function') {
    const dist = Math.max(0, stageH - (el.offsetHeight || 0) - 8);
    // The fall: straight down at one steady speed.
    anims.push(el.animate([{ transform: 'translate(-50%, 0px)' }, { transform: 'translate(-50%, ' + Math.round(dist) + 'px)' }],
      { duration: life, fill: 'forwards', easing: 'linear' }));
    // A short fade-in so the word does not pop into view.
    anims.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: Math.min(TIMING.fadeInMs, life * 0.15), easing: 'ease-out' }));
  }
  S.live.push({ text: text, norm: utils.normalizeSpoken(text).join(''), el: el, x: best, anims: anims, bornAt: t, expireAt: t + life });
}

function release(w) {
  const i = S.live.indexOf(w);
  if (i >= 0) S.live.splice(i, 1);
  S.lastResolve = now();
  w.anims.forEach(function (a) { try { a.pause(); } catch (e) { /* ignore */ } });
}

function fadeOut(w, cls) {
  w.el.classList.add(cls);
  setTimeout(function () { if (w.el.parentNode) w.el.parentNode.removeChild(w.el); }, TIMING.fadeMs);
}

function cutWord(w) {
  release(w);
  S.cuts.push(w.text);
  S.streak++;
  S.best = Math.max(S.best, S.streak);
  fadeOut(w, 'is-cut');
  updateScore();
}

function missWord(w) {
  release(w);
  S.misses.set(w.text, {});
  S.streak = 0;
  fadeOut(w, 'is-miss');
  updateScore();
}

function onWords(words) {
  if (!S || S.ended || S.paused || !S.playing) return;
  S.live.slice().forEach(function (w) { if (heardTarget(w.norm, words)) cutWord(w); });
}

function onPause() {
  if (!S || S.ended) return;
  S.paused = true;
  S.countToken++;
  S.sw.pause();
  S.live.forEach(function (w) { w.anims.forEach(function (a) { try { a.pause(); } catch (e) { /* ignore */ } }); });
  if (S.rec) S.rec.pause();
  setStatus('paused');
}

function onResume() {
  if (!S || S.ended) return;
  S.paused = false;
  setStatus('listening');
  S.rec.start();
  if (!S.playing) { runCountdown(); return; }
  S.sw.start();
  S.live.forEach(function (w) { w.anims.forEach(function (a) { try { a.play(); } catch (e) { /* ignore */ } }); });
}

function clearTimers(st) {
  clearInterval(st.tick); st.tick = null;
  clearTimeout(st.endTimer); st.endTimer = null;
}

function hardStop() {
  const st = S;
  if (!st) return;
  st.ended = true;
  clearTimers(st);
  if (st.rec) st.rec.destroy();
  S = null;
  try { C.ui.session.exit(); } catch (e) { /* ignore */ }
}

function endRound(early) {
  const st = S;
  if (!st || st.ended) return;
  st.ended = true;
  clearTimers(st);
  if (st.rec) st.rec.destroy();
  st.sw.pause();
  C.ui.session.exit();
  S = null;

  const resolved = st.cuts.length + st.misses.size;
  renderIdle();
  if (!resolved) { C.ui.toast(early ? 'Round stopped' : 'Round finished'); return; }
  R = {
    pack: st.pack, speedKey: st.speedKey, cuts: st.cuts, misses: st.misses, best: st.best,
    total: st.total, visible: st.visible, seconds: Math.round(st.sw.elapsedSec()),
    accuracy: Math.round(st.cuts.length / resolved * 100), resolved: resolved
  };
  openResultSheet();
}

/* ===================== result sheet ===================== */

function openResultSheet() {
  const res = R;
  const stat = function (value, label) {
    return h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, String(value)), h('span', { class: 'stat-label' }, label));
  };
  const list = h('div', { class: 'chip-row' });
  res.misses.forEach(function (info, word) {
    list.appendChild(h('button', { class: 'chip', type: 'button', 'aria-label': 'Hear the word ' + word,
      on: { click: function () { speakAsync(word, { rate: 0.7, voiceName: voiceName }); } } }, word));
  });
  const missedBlock = res.misses.size
    ? h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'caps' }, 'Missed words'), list,
        h('p', { class: 'footnote', style: { margin: '0' } }, 'Tap a word to hear it slowly.'))
    : h('p', { class: 'result-summary', style: { margin: '0' } }, 'No missed words.');

  const againBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Try missed words');
  const saveBtn = h('button', { class: res.misses.size ? 'btn' : 'btn btn-primary', type: 'button' }, 'Save');
  if (!res.misses.size) againBtn.hidden = true;
  let sheet = null;
  let saved = false;

  async function save() {
    if (saved) return true;
    try {
      const missedObj = {};
      res.misses.forEach(function (info, word) { missedObj[word] = 1; });
      await C.storage.saveSession({
        mode: 'slice', sourceId: res.pack.id, sourceTitle: res.pack.title,
        localDate: utils.localDateStr(), createdAt: Date.now(),
        durationSec: res.seconds, wordCount: res.resolved, wpm: null, accuracyPct: res.accuracy,
        transcript: '', missedWords: Array.from(res.misses.keys()), note: 'Speed ' + SPEEDS[res.speedKey].label + ', ' + res.visible + ' at a time'
      }, { missed: missedObj, green: res.cuts });
      saved = true;
      return true;
    } catch (e) {
      C.ui.toast((e && e.message) || 'Could not save. Tap Save to try again.', 4000);
      return false;
    }
  }

  saveBtn.addEventListener('click', async function () {
    saveBtn.disabled = true; againBtn.disabled = true;
    if (await save()) { C.ui.toast('Round saved'); sheet.close(); }
    else { saveBtn.disabled = false; againBtn.disabled = false; }
  });
  againBtn.addEventListener('click', async function () {
    saveBtn.disabled = true; againBtn.disabled = true;
    if (!(await save())) { saveBtn.disabled = false; againBtn.disabled = false; return; }
    const again = { pack: { id: res.pack.id, title: res.pack.title, words: [] }, words: Array.from(res.misses.keys()) };
    sheet.close();
    await sleep(80);
    if (root) { await loadPacks(); startRound(again); }
  });

  sheet = C.ui.openSheet({
    title: 'Round Complete',
    body: h('div', { class: 'stack', style: { gap: '16px' } },
      h('div', { class: 'stat-strip slice-stats' }, stat(res.cuts.length + '/' + res.resolved, 'Cut'), stat(res.accuracy + '%', 'Accuracy'), stat(res.best, 'Best streak')),
      missedBlock,
      h('p', { class: 'footnote', style: { margin: '0' } }, 'Try missed words plays only these words, once each. Saving adds them to My weak words.')),
    footer: [saveBtn, againBtn],
    onClose: function () { cancelSpeech(); R = null; }
  });
}
