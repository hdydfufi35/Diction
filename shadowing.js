/* Diction - shadowing.js : Tab 1, Auto-Pause Shadowing.
 * Listen to a sentence (TTS) -> short pause where you repeat it (recorded in RAM) -> next sentence.
 * The mic is closed while the voice speaks and fully released before the next sentence.
 */

import { speakAsync, cancelSpeech, ttsSupported, listVoices, whenVoicesReady, getMicStream, stopStream, startRecorder, isMicDenied, recorderSupported, boostPlayer, EndOfSpeech, watchLevel } from './speech.js';

/** Timing knobs (exported so tests can shorten them). */
export const TIMING = {
  preSpeakMs: 450, guardMs: 250,
  baseMs: 1200, perWordMs: 350, minTurnMs: 1500, maxTurnMs: 6000,   // time to repeat a sentence: short sentence = short wait
  followFactor: 1.2, followPadMs: 600, maxAdaptiveMs: 15000,         // long sentence: voice time x 1.2 + 0.6 s
  silenceMs: 850, minSpeechMs: 350, hardCapFactor: 1.8              // moves on once you stop speaking
};

const JOINERS = new Set(['and', 'but', 'or', 'so', 'because', 'which', 'that', 'while', 'when', 'as', 'if', 'although',
  'who', 'where', 'then', 'until', 'after', 'before', 'with', 'without', 'into', 'through', 'like', 'of']);

function wordCount(t) { const m = String(t).match(/\S+/g); return m ? m.length : 0; }

/** Split one over-long clause at a joining word near its middle (both halves at least 4 words). */
function splitAtJoiner(piece, max) {
  if (wordCount(piece) <= max) return [piece];
  const w = piece.split(/\s+/);
  const n = w.length;
  let best = -1, bestGap = Infinity;
  for (let i = 4; i <= n - 4; i++) {
    if (JOINERS.has(w[i].toLowerCase().replace(/[^a-z']/g, ''))) {
      const gap = Math.abs(i - n / 2);
      if (gap < bestGap) { best = i; bestGap = gap; }
    }
  }
  if (best < 0) {
    const parts = Math.ceil(n / max), size = Math.ceil(n / parts), out = [];
    for (let i = 0; i < n; i += size) out.push(w.slice(i, i + size).join(' '));
    return out;
  }
  return splitAtJoiner(w.slice(0, best).join(' '), max).concat(splitAtJoiner(w.slice(best).join(' '), max));
}

/**
 * Shadowing works best with short phrases. Break a long sentence at commas / semicolons / colons
 * (then at joining words), and pack the pieces to about `target` words, never more than `max`.
 */
export function breakLong(sentence, maxWords, targetWords) {
  const max = maxWords || 12;
  const target = targetWords || 8;
  const text = String(sentence || '').trim();
  if (wordCount(text) <= max) return [text];
  const clauses = (text.match(/[^,;:]+[,;:]?\s*/g) || [text]).map(function (c) { return c.trim(); }).filter(Boolean);
  const pieces = [];
  clauses.forEach(function (c) { splitAtJoiner(c, max).forEach(function (p) { pieces.push(p); }); });
  const out = [];
  let cur = '';
  pieces.forEach(function (p) {
    if (!cur) { cur = p; return; }
    const w = wordCount(cur);
    if (w < target && w + wordCount(p) <= max) cur += ' ' + p; else { out.push(cur); cur = p; }
  });
  if (cur) out.push(cur);
  if (out.length > 1 && wordCount(out[out.length - 1]) < 4 && wordCount(out[out.length - 2]) + wordCount(out[out.length - 1]) <= max + 4) {
    const last = out.pop();
    out[out.length - 1] += ' ' + last;
  }
  return out;
}

export function shorten(sentences, maxWords, targetWords) {
  const out = [];
  sentences.forEach(function (s) { breakLong(s, maxWords, targetWords).forEach(function (p) { out.push(p); }); });
  return out;
}

const SPEEDS = [0.75, 0.85, 1.0];
const TAGS = ['Got stuck', 'Too fast', 'Grammar', 'Good flow'];

let C = null;              // ctx
let root = null;
let topics = [];
let selectedId = null;     // survives tab switches
let speed = 0.85;          // survives tab switches
let voiceName = '';        // chosen TTS voice ('' = automatic)
let S = null;              // active session
let R = null;              // finished session waiting in the result sheet
let offCleanup = null;
let utils = null;
let h, icon, clear, append;

/* ===================== lifecycle ===================== */

export async function mount(container, ctx) {
  C = ctx;
  root = container;
  utils = ctx.utils;
  h = utils.h; icon = utils.icon; clear = utils.clear; append = utils.append;
  offCleanup = ctx.ui.registerCleanup(releaseResult);
  ctx.ui.setTitle('Shadow');
  ctx.ui.setActions([
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Add practice text', on: { click: openAddText } }, icon('plus', { size: 22 }))
  ]);
  try { voiceName = (await ctx.storage.getStats()).voiceName || ''; } catch (e) { voiceName = ''; }
  await loadTopics();
  renderIdle();
}

export function unmount() {
  if (S) hardStop();
  releaseResult();
  if (offCleanup) offCleanup();
  offCleanup = null;
  if (C) C.ui.setActions([]);
  root = null; C = null;
}

/* ===================== topics ===================== */

async function loadTopics() {
  const starter = C.starter.shadowingTopics.map(function (t) { return { id: t.id, title: t.title, sentences: t.sentences.slice(), user: false }; });
  let mine = [];
  try {
    const list = await C.storage.getParagraphs('shadowing');
    mine = list.map(function (p) {
      return { id: p.id, title: p.title, sentences: shorten(p.sentences && p.sentences.length ? p.sentences : utils.splitSentences(p.text)), user: true };
    }).filter(function (t) { return t.sentences.length > 0; });
  } catch (e) { C.ui.toast('Could not load your saved texts.'); }
  topics = starter.concat(mine);
  if (!topics.some(function (t) { return t.id === selectedId; })) selectedId = topics[0].id;
}

function currentTopic() {
  return topics.find(function (t) { return t.id === selectedId; }) || topics[0];
}

/* ===================== idle screen ===================== */

function renderIdle() {
  if (!root) return;
  clear(root);
  const topic = currentTopic();

  const pills = h('div', { class: 'pill-row', role: 'group', 'aria-label': 'Topics' });
  topics.forEach(function (t) {
    pills.appendChild(h('button', {
      class: 'pill', type: 'button', 'aria-pressed': String(t.id === topic.id),
      on: { click: function () { selectedId = t.id; renderIdle(); } }
    }, t.title));
  });

  const lines = h('div', { class: 'shadow-lines' });
  topic.sentences.slice(0, 3).forEach(function (s, i) { lines.appendChild(h('p', { class: 'shadow-line' }, (i + 1) + '. ' + s)); });
  if (topic.sentences.length > 3) lines.appendChild(h('p', { class: 'shadow-more' }, '+ ' + (topic.sentences.length - 3) + ' more'));

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Voice speed' });
  SPEEDS.forEach(function (sp) {
    seg.appendChild(h('button', {
      class: 'seg-btn', type: 'button', 'aria-pressed': String(sp === speed),
      on: { click: function () { speed = sp; renderIdle(); } }
    }, sp.toFixed(2).replace(/0$/, '') + 'x'));
  });

  const card = h('div', { class: 'card shadow-card' },
    h('div', { class: 'shadow-card-head' },
      h('h2', { class: 'shadow-card-title' }, topic.title),
      h('span', { class: 'shadow-card-count' }, topic.sentences.length + (topic.sentences.length === 1 ? ' sentence' : ' sentences'))),
    h('hr', { class: 'shadow-rule' }),
    lines,
    h('hr', { class: 'shadow-rule' }),
    h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'caps' }, 'Voice speed'), seg),
    h('button', { class: 'voice-row', type: 'button', on: { click: openVoicePicker } },
      h('span', { class: 'caps' }, 'Voice'),
      h('span', { class: 'voice-value' }, voiceName || 'Automatic'),
      icon('chevronDown', { size: 18 })));

  const startBtn = h('button', { class: 'btn btn-primary btn-block', type: 'button', id: 'shadowStart', on: { click: function () { startSession(startBtn); } } }, 'Start Session');
  if (!topic.sentences.length) startBtn.disabled = true;

  root.appendChild(h('div', { class: 'shadow-screen' },
    pills,
    h('div', { class: 'shadow-body' }, card),
    h('div', { class: 'dock' }, startBtn)));
}

/* ===================== session ===================== */

function isAlive(token) { return !!S && S.token === token && !S.paused && !S.ended; }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function startSession(btn) {
  const topic = currentTopic();
  if (!topic || !topic.sentences.length) return;
  if (!ttsSupported()) { C.ui.toast('Voice playback is not supported in this browser.', 3500); return; }
  if (!recorderSupported()) { C.ui.toast('Recording is not supported in this browser.', 3500); return; }
  btn.disabled = true;
  // Ask for the microphone now, so the permission prompt never appears in the middle of a sentence.
  try {
    const probe = await getMicStream(C.audio);
    stopStream(probe);
  } catch (e) {
    btn.disabled = false;
    if (isMicDenied(e)) C.ui.micDenied(); else C.ui.toast('Could not open the microphone.', 3500);
    return;
  }

  releaseResult();
  C.ui.session.enter({ pause: onPause, resume: onResume });
  S = {
    token: 1, paused: false, ended: false,
    topic: topic, sentences: topic.sentences.slice(), speed: speed,
    index: 0, done: new Set(), clips: [],
    sw: new utils.Stopwatch(), rec: null, stream: null, ui: null
  };
  renderActive();
  S.sw.start();
  runLoop(S.token, 0);
}

function renderActive() {
  clear(root);
  const fill = h('div', { class: 'progress-fill' });
  const counter = h('span', { class: 'caps' }, '');
  const dot = h('span', { class: 'dot' });
  const pillText = h('span', {}, '');
  const pill = h('span', { class: 'status-pill', 'data-state': 'idle' }, dot, pillText);
  const sentence = h('p', { class: 'shadow-sentence', 'aria-live': 'polite' }, '');
  const phaseText = h('p', { class: 'shadow-phase-text' }, '');
  const turnFill = h('div', { class: 'turn-fill' });

  const pauseBtn = h('button', { class: 'btn', type: 'button', on: { click: function () { C.ui.session.pause(); } } }, icon('pause', { size: 18 }), 'Pause');
  const stopBtn = h('button', { class: 'btn btn-danger', type: 'button', on: { click: stopEarly } }, icon('stop', { size: 18 }), 'Stop');

  root.appendChild(h('div', { class: 'shadow-active' },
    h('div', { class: 'progress' }, fill),
    h('div', { class: 'shadow-meta' }, counter, pill),
    h('div', { class: 'shadow-stage' },
      sentence,
      h('div', { class: 'shadow-phase' }, phaseText, h('div', { class: 'turn-bar', 'aria-hidden': 'true' }, turnFill))),
    h('div', { class: 'dock shadow-dock' }, pauseBtn, stopBtn)));
  S.ui = { fill: fill, counter: counter, pill: pill, pillText: pillText, sentence: sentence, phaseText: phaseText, turnFill: turnFill };
}

function showSentence(i) {
  const u = S.ui;
  u.counter.textContent = 'Sentence ' + (i + 1) + ' of ' + S.sentences.length;
  u.sentence.textContent = S.sentences[i];
  u.fill.style.width = (i / S.sentences.length * 100).toFixed(1) + '%';
  u.turnFill.style.width = '0%';
}

function setPhase(phase) {
  if (!S || !S.ui) return;
  const u = S.ui;
  const map = {
    listen: ['Listen', 'idle', 'Listen to the sentence.'],
    turn: ['Your turn', 'listening', 'Repeat the sentence now.'],
    paused: ['Paused', 'paused', 'Paused. Tap Resume to continue this sentence.']
  };
  const m = map[phase];
  u.pillText.textContent = m[0];
  u.pill.setAttribute('data-state', m[1]);
  u.phaseText.textContent = m[2];
  if (phase !== 'turn') u.turnFill.style.width = '0%';
}

async function runLoop(token, from) {
  const st = S;
  for (let i = from; i < st.sentences.length; i++) {
    if (!isAlive(token)) return;
    st.index = i;
    showSentence(i);
    setPhase('listen');
    // The microphone was just closed. Android needs a moment to switch back to the loudspeaker,
    // otherwise the first words of the sentence are cut off.
    await sleep(TIMING.preSpeakMs);
    if (!isAlive(token)) return;
    const spokeAt = performance.now();
    const res = await speakAsync(st.sentences[i], { rate: st.speed, voiceName: voiceName });
    const spokeMs = res === 'ended' ? performance.now() - spokeAt : 0;
    if (!isAlive(token)) return;
    if (res === 'timeout' || res === 'error' || res === 'unsupported') C.ui.toast('Voice playback timed out - moving on', 2400);
    await sleep(TIMING.guardMs);               // echo guard: let the speaker fall silent
    if (!isAlive(token)) return;
    await yourTurn(i, token, spokeMs);
    if (!isAlive(token)) return;
  }
  if (isAlive(token)) endSession(false);
}

async function yourTurn(i, token, spokeMs) {
  const st = S;
  const words = utils.countWords(st.sentences[i]);
  const baseMs = utils.clamp(TIMING.baseMs + words * TIMING.perWordMs, TIMING.minTurnMs, TIMING.maxTurnMs);
  // Repeating takes about as long as the voice took to say it, so long sentences get more time.
  const followMs = spokeMs ? spokeMs * TIMING.followFactor + TIMING.followPadMs : 0;
  const turnMs = Math.min(Math.max(baseMs, followMs), TIMING.maxAdaptiveMs);
  const hardCapMs = Math.min(TIMING.maxAdaptiveMs, turnMs * TIMING.hardCapFactor + 1000);
  setPhase('turn');

  let stream = null, rec = null;
  try { stream = await getMicStream(C.audio); }
  catch (e) {
    if (isAlive(token)) { if (isMicDenied(e)) C.ui.micDenied(); else C.ui.toast('Microphone unavailable for this sentence.', 2600); }
  }
  if (!isAlive(token)) { if (stream) stopStream(stream); return; }
  if (stream) {
    try { rec = startRecorder(stream); }
    catch (e) { stopStream(stream); stream = null; C.ui.toast('Recording is not available on this device.', 2600); }
  }
  st.stream = stream; st.rec = rec;

  // Listen to the mic level so the turn can end as soon as you stop speaking.
  const gate = new EndOfSpeech({ silenceMs: TIMING.silenceMs, minSpeechMs: TIMING.minSpeechMs });
  const meter = stream ? watchLevel(stream, function (rms) { gate.push(rms, performance.now()); }, 50) : null;

  const t0 = performance.now();
  for (;;) {
    const now = performance.now();
    const el = now - t0;
    if (st.ui) st.ui.turnFill.style.width = Math.min(100, el / turnMs * 100).toFixed(1) + '%';
    if (!isAlive(token)) break;
    if (meter) {
      if (gate.shouldEnd(now)) break;                                  // you spoke, then went quiet
      if (el >= turnMs && gate.silentFor(now, 400)) break;             // time is up and you are not speaking
      if (el >= hardCapMs) break;                                      // never wait forever
    } else if (el >= turnMs) break;                                    // no level meter: plain timer
    await sleep(40);
  }
  if (meter) meter.stop();

  // Close the mic completely before the next sentence is spoken (prevents Android's volume drop).
  const blob = rec ? await rec.stop() : null;
  if (stream) stopStream(stream);
  st.stream = null; st.rec = null;
  if (!isAlive(token)) return;                  // paused or stopped mid-turn: discard this attempt
  if (blob) st.clips[i] = { blob: blob, url: null };
  st.done.add(i);
}

function abortRecording() {
  if (!S) return;
  if (S.rec) { try { S.rec.cancel(); } catch (e) { /* ignore */ } S.rec = null; }
  if (S.stream) { stopStream(S.stream); S.stream = null; }
}

function onPause() {
  if (!S || S.ended) return;
  S.token++;
  S.paused = true;
  S.sw.pause();
  cancelSpeech();
  abortRecording();
  setPhase('paused');
}

function onResume() {
  if (!S || S.ended) return;
  S.paused = false;
  S.sw.start();
  const t = ++S.token;
  runLoop(t, S.index);                          // restarts the current sentence from the Listen phase
}

function stopEarly() {
  if (!S) return;
  endSession(true);
}

function hardStop() {
  if (!S) return;
  const st = S;
  st.ended = true; st.token++;
  cancelSpeech(); abortRecording();
  S = null;
  try { C.ui.session.exit(); } catch (e) { /* ignore */ }
}

function endSession(early) {
  const st = S;
  if (!st || st.ended) return;
  st.ended = true;
  st.token++;
  st.sw.pause();
  cancelSpeech();
  abortRecording();
  C.ui.session.exit();
  S = null;

  const done = Array.from(st.done).sort(function (a, b) { return a - b; });
  renderIdle();
  if (!done.length) { C.ui.toast(early ? 'Session stopped' : 'Session finished'); return; }
  R = {
    topic: st.topic, sentences: st.sentences, clips: st.clips, done: done,
    durationSec: Math.round(st.sw.elapsedSec()),
    words: done.reduce(function (n, i) { return n + utils.countWords(st.sentences[i]); }, 0),
    player: null, playingAll: false
  };
  openResultSheet();
}

/* ===================== result sheet ===================== */

function releaseResult() {
  if (R && R.booster) { R.booster.close(); R.booster = null; }
  if (R && R.player) { try { R.player.pause(); R.player.src = ''; } catch (e) { /* ignore */ } }
  R = null;
}

function openResultSheet() {
  const res = R;
  const player = C.audio.registerPlayer(new window.Audio());
  res.player = player;
  res.booster = boostPlayer(player, 2.5);   // recordings come out quiet on many phones
  const rows = [];
  let current = -1;
  let queue = [];

  const playAllBtn = h('button', { class: 'btn btn-sm', type: 'button' }, icon('play', { size: 16 }), 'Play All');
  const hasAnyClip = res.done.some(function (i) { return res.clips[i] && res.clips[i].blob; });
  if (!hasAnyClip) playAllBtn.hidden = true;

  function mark(i) {
    current = i;
    rows.forEach(function (r) {
      const on = r.index === i;
      r.li.classList.toggle('is-playing', on);
      clear(r.btn);
      r.btn.appendChild(icon(on ? 'pause' : 'play', { size: 20 }));
      r.btn.setAttribute('aria-label', (on ? 'Stop sentence ' : 'Play sentence ') + (r.index + 1));
    });
  }
  function setPlayAllLabel(on) {
    clear(playAllBtn);
    append(playAllBtn, icon(on ? 'stop' : 'play', { size: 16 }), on ? 'Stop' : 'Play All');
  }
  function stopPlayback() {
    res.playingAll = false; queue = [];
    try { player.pause(); } catch (e) { /* ignore */ }
    mark(-1); setPlayAllLabel(false);
  }
  function playIndex(i) {
    const clip = res.clips[i];
    if (!clip || !clip.blob) return;
    if (!clip.url) clip.url = C.audio.urlFor(clip.blob);
    player.src = clip.url;
    mark(i);
    const p = player.play();
    if (p && p.catch) p.catch(function () { C.ui.toast('Could not play this clip.'); stopPlayback(); });
  }
  player.onended = function () {
    if (res.playingAll && queue.length) playIndex(queue.shift());
    else stopPlayback();
  };
  playAllBtn.addEventListener('click', function () {
    if (res.playingAll) { stopPlayback(); return; }
    queue = res.done.filter(function (i) { return res.clips[i] && res.clips[i].blob; });
    if (!queue.length) return;
    res.playingAll = true;
    setPlayAllLabel(true);
    playIndex(queue.shift());
  });

  const list = h('ul', { class: 'replay-list' });
  res.done.forEach(function (i) {
    const has = !!(res.clips[i] && res.clips[i].blob);
    const btn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Play sentence ' + (i + 1) }, icon('play', { size: 20 }));
    const li = h('li', { class: 'replay-row' },
      h('span', { class: 'replay-num' }, String(i + 1)),
      h('p', { class: 'replay-text' }, res.sentences[i]),
      has ? btn : h('span', { class: 'replay-none' }, 'No recording'));
    if (has) {
      btn.addEventListener('click', function () {
        if (current === i && !player.paused) { stopPlayback(); return; }
        res.playingAll = false; queue = [];
        setPlayAllLabel(false);
        playIndex(i);
      });
      rows.push({ index: i, li: li, btn: btn });
    }
    list.appendChild(li);
  });

  const selected = new Set();
  const chips = h('div', { class: 'chip-row' });
  TAGS.forEach(function (tag) {
    const chip = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false' }, tag);
    chip.addEventListener('click', function () {
      if (selected.has(tag)) selected.delete(tag); else selected.add(tag);
      chip.setAttribute('aria-pressed', String(selected.has(tag)));
    });
    chips.appendChild(chip);
  });

  const saveBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save Session');
  let sheet = null;
  saveBtn.addEventListener('click', async function () {
    saveBtn.disabled = true;
    try {
      await C.storage.saveSession({
        mode: 'shadow', sourceId: res.topic.id, sourceTitle: res.topic.title,
        localDate: utils.localDateStr(), createdAt: Date.now(),
        durationSec: res.durationSec, wordCount: res.words, wpm: null, accuracyPct: null,
        transcript: '', missedWords: [], note: Array.from(selected).join(', ')
      });
      C.ui.toast('Session saved');
      stopPlayback();
      sheet.close();
    } catch (e) {
      saveBtn.disabled = false;
      C.ui.toast((e && e.message) || 'Could not save. Tap Save Session to try again.', 4000);
    }
  });

  const total = res.sentences.length;
  const body = h('div', { class: 'stack', style: { gap: '16px' } },
    h('p', { class: 'result-summary' }, res.done.length + ' of ' + total + ' sentences - ' + utils.formatClock(res.durationSec)),
    h('div', { class: 'stack', style: { gap: '8px' } },
      h('div', { class: 'replay-head' }, h('span', { class: 'caps' }, 'Replay playlist'), playAllBtn),
      list,
      h('p', { class: 'footnote', style: { margin: '0' } }, 'Temporary audio - clears when you leave or start a new session.')),
    h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'caps' }, 'Self-review'), chips));

  sheet = C.ui.openSheet({
    title: 'Session Complete', body: body, footer: [saveBtn],
    onClose: function () { try { player.pause(); } catch (e) { /* ignore */ } }
  });
}

/* ===================== add practice text ===================== */

function openAddText() {
  const title = h('input', { class: 'input', type: 'text', maxlength: '120', placeholder: 'Title (optional)', 'aria-label': 'Title' });
  const text = h('textarea', { class: 'input', rows: '8', maxlength: '20000', placeholder: 'Paste or type the text you want to practice...', 'aria-label': 'Text to practice' });
  const pasteBtn = h('button', { class: 'btn btn-sm', type: 'button', on: { click: async function () {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) throw new Error('empty');
      text.value = clip.slice(0, 20000);
      text.focus();
    } catch (e) {
      text.focus();
      C.ui.toast('Long-press the box and tap Paste', 3200);
    }
  } } }, 'Paste from clipboard');

  const saveBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save');
  let sheet = null;
  saveBtn.addEventListener('click', async function () {
    const clean = utils.cleanPasted(text.value);
    if (!utils.splitSentences(clean).length) { C.ui.toast('Add some text first.'); return; }
    const name = title.value.trim() || 'Pasted text';
    saveBtn.disabled = true;
    try {
      const parts = utils.chunkText(name, clean);
      let firstId = null;
      for (const part of parts) {
        const saved = await C.storage.saveParagraph({ title: part.title, text: part.text, type: 'shadowing' });
        if (!firstId) firstId = saved.id;
      }
      selectedId = firstId;
      await loadTopics();
      C.ui.toast(parts.length > 1 ? 'Saved in ' + parts.length + ' parts' : 'Saved');
      sheet.close();
      renderIdle();
    } catch (e) {
      saveBtn.disabled = false;
      C.ui.toast((e && e.message) || 'Could not save.', 4000);
    }
  });

  sheet = C.ui.openSheet({
    title: 'Add practice text',
    body: h('div', { class: 'stack', style: { gap: '16px' } },
      h('div', { class: 'field' }, h('span', { class: 'caps' }, 'Title'), title),
      h('div', { class: 'field' }, h('span', { class: 'caps' }, 'Text'), text, pasteBtn),
      h('p', { class: 'footnote', style: { margin: '0' } }, 'Long texts are split into parts of about 100-150 words, at sentence ends.')),
    footer: [saveBtn]
  });
}

/* ===================== voice picker ===================== */

async function openVoicePicker() {
  await whenVoicesReady();
  // Short list: up to 3 US voices (online, clearer, ones first) and 1 India voice. One entry per voice name.
  const all = listVoices();
  const inLang = function (code) { return all.filter(function (v) { return v.lang.replace('_', '-').toLowerCase() === code.toLowerCase(); }); };
  const best = function (arr) { return arr.slice().sort(function (a, b) { return (a.local === b.local ? 0 : (a.local ? 1 : -1)) || a.name.localeCompare(b.name); }); };
  const seen = new Set();
  const take = function (arr, n) {
    const out = [];
    for (const v of best(arr)) { if (seen.has(v.name)) continue; seen.add(v.name); out.push(v); if (out.length >= n) break; }
    return out;
  };
  let voices = take(inLang('en-US'), 3).concat(take(inLang('en-IN'), 1));
  if (!voices.length) voices = best(all).slice(0, 4);     // no US / India voice on this phone: show its best English ones
  const onlineFound = voices.some(function (v) { return !v.local; });
  const list = h('div', { class: 'stack', style: { gap: '8px' } });
  const sheetRef = { api: null };

  function addRow(label, detail, value) {
    const selectBtn = h('button', { class: 'voice-option', type: 'button', 'aria-pressed': String(voiceName === value) },
      h('span', { class: 'voice-option-text' }, h('span', { class: 'voice-option-name' }, label), h('span', { class: 'voice-option-meta' }, detail)),
      voiceName === value ? icon('check', { size: 18 }) : null);
    selectBtn.addEventListener('click', async function () {
      voiceName = value;
      try { await C.storage.saveSettings({ voiceName: value }); } catch (e) { C.ui.toast((e && e.message) || 'Could not save the voice.'); }
      if (sheetRef.api) sheetRef.api.close();
      renderIdle();
    });
    const testBtn = h('button', { class: 'icon-btn boxed', type: 'button', 'aria-label': 'Test ' + label, on: { click: function () {
      speakAsync('Hello. This is how I sound when I read your sentences.', { rate: speed, voiceName: value });
    } } }, icon('volume', { size: 20 }));
    list.appendChild(h('div', { class: 'voice-line' }, selectBtn, testBtn));
  }

  addRow('Automatic', onlineFound ? 'Clearest online voice' : 'Best voice on this phone', '');
  voices.forEach(function (v) { addRow(v.name, v.lang + (v.local ? ' - on this phone, works offline' : ' - online, clearer'), v.name); });

  const body = h('div', { class: 'stack', style: { gap: '16px' } },
    h('p', { class: 'footnote', style: { margin: '0' } }, onlineFound
      ? 'Showing the US voices and the India voice that sound clearest. Online voices need internet. Tap the speaker to hear a voice, tap the name to use it.'
      : 'Tap the speaker to hear a voice, tap the name to use it. For clearer voices: Android Settings > search "Text-to-speech output" > Speech Services by Google > install the English voices, then reopen Diction.'),
    list);
  sheetRef.api = C.ui.openSheet({ title: 'Choose voice', body: body, onClose: function () { cancelSpeech(); } });
}
