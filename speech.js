/* Diction - speech.js
 * Voice helpers shared by Shadow / Read / Speak.
 *  - Text-to-speech with a guard against late callbacks and a safety timeout
 *  - Microphone stream + MediaRecorder helper (audio stays in RAM, never stored)
 * Rule: never run MediaRecorder and SpeechRecognition at the same time (one mic user at a time).
 */

import { countWords } from './utils.js';

/* ---------- text to speech ---------- */

let voices = [];
let activeUtter = null;   // keep a reference so Android does not garbage-collect it mid-speech
let activeDone = null;

export function ttsSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
}

function refreshVoices() {
  try { voices = window.speechSynthesis.getVoices() || []; } catch (e) { voices = []; }
}

if (ttsSupported()) {
  refreshVoices();
  try { window.speechSynthesis.addEventListener('voiceschanged', refreshVoices); } catch (e) { /* ignore */ }
}

function pickVoice(lang, name) {
  if (!voices.length) refreshVoices();
  if (name) {
    const exact = voices.find(function (v) { return v.name === name; });
    if (exact) return exact;
  }
  const order = [lang, 'en-IN', 'en-US', 'en-GB'];
  for (const want of order) {
    const hit = voices.find(function (v) { return v.lang && v.lang.replace('_', '-').toLowerCase() === want.toLowerCase(); });
    if (hit) return hit;
  }
  return voices.find(function (v) { return v.lang && v.lang.toLowerCase().indexOf('en') === 0; }) || null;
}

/** English voices installed on this phone, for the voice picker. */
export function listVoices() {
  refreshVoices();
  return voices
    .filter(function (v) { return v.lang && v.lang.toLowerCase().indexOf('en') === 0; })
    .map(function (v) { return { name: v.name, lang: v.lang, local: !!v.localService }; })
    .sort(function (a, b) { return a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name); });
}

/** Android loads its voice list late. Resolves when voices exist (or after a short wait). */
export function whenVoicesReady(timeoutMs) {
  return new Promise(function (resolve) {
    refreshVoices();
    if (voices.length || !ttsSupported()) { resolve(); return; }
    const t = setTimeout(done, timeoutMs || 1500);
    function done() { clearTimeout(t); try { window.speechSynthesis.removeEventListener('voiceschanged', done); } catch (e) { /* ignore */ } refreshVoices(); resolve(); }
    try { window.speechSynthesis.addEventListener('voiceschanged', done); } catch (e) { /* ignore */ }
  });
}

export function cancelSpeech() {
  if (activeDone) activeDone('cancelled');
  try { if (ttsSupported()) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
}

/**
 * Speak one text. Resolves exactly once with:
 *   'ended' | 'timeout' | 'error' | 'cancelled' | 'unsupported'
 * Callers must still check their own session token after the await.
 */
export function speakAsync(text, opts) {
  const rate = (opts && opts.rate) || 1;
  const lang = (opts && opts.lang) || 'en-IN';
  return new Promise(function (resolve) {
    if (!ttsSupported()) { resolve('unsupported'); return; }
    cancelSpeech();
    const u = new window.SpeechSynthesisUtterance(String(text));
    const v = pickVoice(lang, opts && opts.voiceName);
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = lang; }
    u.rate = rate;
    u.pitch = 1;
    u.volume = 1;

    let settled = false;
    let timer = null;
    const done = function (result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activeUtter === u) activeUtter = null;
      if (activeDone === done) activeDone = null;
      resolve(result);
    };
    activeDone = done;
    activeUtter = u;
    u.onend = function () { done('ended'); };
    u.onerror = function (e) {
      const err = e && e.error;
      done(err === 'interrupted' || err === 'canceled' ? 'cancelled' : 'error');
    };

    const base = Math.max(5000, countWords(text) * 900 + 2500);
    const limit = (opts && opts.timeoutMs) || Math.round(base / Math.min(1, rate));
    timer = setTimeout(function () {
      try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
      done('timeout');
    }, limit);

    // Chrome on Android sometimes drops a speak() that comes right after cancel().
    setTimeout(function () {
      if (settled) return;
      try { window.speechSynthesis.speak(u); } catch (e) { done('error'); }
    }, 60);
  });
}

/* ---------- microphone + recorder ---------- */

export function isMicDenied(err) {
  return !!err && (err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'PermissionDeniedError');
}

export function recorderSupported() {
  return typeof window !== 'undefined' && typeof window.MediaRecorder === 'function' &&
    !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

/** Opens the mic. `store` (ctx.audio) remembers the stream so it is always stopped on cleanup. */
export async function getMicStream(store) {
  // Echo cancellation and noise suppression put Android into "call mode": quiet recordings and a
  // quieter loudspeaker afterwards. The mic is only open while the speaker is silent, so they are off.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true }
  });
  if (store && store.trackStream) store.trackStream(stream);
  return stream;
}

export function stopStream(stream) {
  if (!stream) return;
  try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ }
}

function pickMime() {
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (const m of list) {
    try { if (window.MediaRecorder.isTypeSupported && window.MediaRecorder.isTypeSupported(m)) return m; } catch (e) { /* ignore */ }
  }
  return '';
}

/**
 * Starts recording a stream. Returns { stop(): Promise<Blob|null>, cancel() }.
 * Each clip is its own Blob; clips are never joined together.
 */
export function startRecorder(stream) {
  const mime = pickMime();
  const rec = mime ? new window.MediaRecorder(stream, { mimeType: mime }) : new window.MediaRecorder(stream);
  const chunks = [];
  let cancelled = false;
  const finished = new Promise(function (resolve) {
    rec.onstop = function () { resolve(); };
    rec.onerror = function () { resolve(); };
  });
  rec.ondataavailable = function (e) { if (e.data && e.data.size > 0) chunks.push(e.data); };
  rec.start(250);
  return {
    stop: async function () {
      if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) { /* ignore */ } }
      await finished;
      if (cancelled || !chunks.length) return null;
      return new window.Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
    },
    cancel: function () {
      cancelled = true;
      try { if (rec.state !== 'inactive') rec.stop(); } catch (e) { /* ignore */ }
      chunks.length = 0;
    }
  };
}

/* ---------- playback volume boost ---------- */

/**
 * Routes an <audio> element through a gain stage (plus a limiter so loud parts do not distort).
 * Returns { close() }, or null if the browser cannot do it (playback then just stays normal).
 */
export function boostPlayer(audioEl, gain) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ac = new AC();
    const src = ac.createMediaElementSource(audioEl);
    const g = ac.createGain();
    g.gain.value = gain || 2.5;
    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    src.connect(g); g.connect(limiter); limiter.connect(ac.destination);
    audioEl.addEventListener('play', function () { try { if (ac.state === 'suspended') ac.resume(); } catch (e) { /* ignore */ } });
    return { close: function () { try { ac.close(); } catch (e) { /* ignore */ } } };
  } catch (e) { return null; }
}
