/* Diction - app.js : app shell.
 * Boot, 4-tab routing, bottom sheets, toasts, Android back-swipe state machine,
 * session pause/resume (back swipe + app in background), wake lock, settings, backup.
 *
 * MODULE CONTRACT (shadowing.js, teleprompter.js, speak60.js, log.js):
 *   export async function mount(container, ctx) { ... }   // build UI inside container
 *   export function unmount() { ... }                       // stop timers, mic, TTS, listeners
 * ctx = { storage, starter, utils, settings, audio, env, ui }
 *   ui.setTitle(text)              ui.setActions([nodes])        ui.toast(text, ms)
 *   ui.openSheet({title, body, footer, onClose}) -> { close() }  ui.confirm({...}) -> Promise<boolean>
 *   ui.session.enter({ pause(reason), resume() })  ui.session.exit()   ui.session.pause()  (Pause button)
 *        enter(): focus mode + back-swipe/background pausing + wake lock.  Call exit() when the session ends.
 *   ui.openSettings()              ui.micDenied()                ui.notice(text)
 *   ui.loadCss(href)               ui.registerCleanup(fn) -> off ui.onSettingsChange(fn) -> off
 *   ctx.audio                      shared TempAudioStore (RAM audio only, wiped automatically)
 */

import * as utils from './utils.js';
import * as storage from './storage.js';
import * as starter from './starterData.js';

const { h, icon, clear, append } = utils;
const APP_VERSION = '1.0.0 (part 2)';

const TABS = [
  { id: 'shadow', label: 'Shadow', icon: 'headphones', module: './shadowing.js', css: './shadowing.css' },
  { id: 'read', label: 'Read', icon: 'book', module: './teleprompter.js', css: './teleprompter.css' },
  { id: 'speak', label: 'Speak', icon: 'mic', module: './speak60.js', css: './speak60.css' },
  { id: 'log', label: 'Log', icon: 'list', module: './log.js', css: './log.css' }
];

const els = {};
const settings = { fontSize: 25, acceptHomophones: true };
const settingsListeners = new Set();
const cleanups = new Set();
const audio = new utils.TempAudioStore();
const sheets = [];
let deferredInstall = null;
let current = { id: null, mod: null };
let mountToken = 0;
let sessionState = { active: false, paused: false, handlers: null, layer: null };

/* ===================== Android back-swipe / history state machine ===================== */
/* One history sentinel at most. Layers (sheet / session) sit on top of the root screen. */

const nav = (function () {
  const layers = [];
  let sentinel = false;
  let ignorePop = 0;
  let lastRootBack = 0;
  let exiting = false;
  let releaseTimer = null;

  function ensureSentinel() {
    if (!sentinel) { history.pushState({ diction: 'layer' }, ''); sentinel = true; }
  }
  function scheduleRelease() {
    if (releaseTimer) return;
    // Deferred so "close one sheet, open the next" in the same tick keeps the same sentinel.
    releaseTimer = setTimeout(function () {
      releaseTimer = null;
      if (sentinel && layers.length === 0) { sentinel = false; ignorePop++; history.back(); }
    }, 0);
  }
  function push(layer) { layers.push(layer); ensureSentinel(); return layer; }
  function remove(layer) {
    const i = layers.indexOf(layer);
    if (i >= 0) layers.splice(i, 1);
    scheduleRelease();
  }
  function onPop() {
    if (ignorePop > 0) { ignorePop--; return; }
    if (exiting) return;
    const top = layers[layers.length - 1];
    if (top) {
      sentinel = false; // the browser just consumed it
      top.onBack();
      if (layers.length > 0) ensureSentinel();
      return;
    }
    const now = Date.now();
    if (now - lastRootBack < 2000) { exiting = true; history.back(); return; }
    lastRootBack = now;
    ui.toast('Swipe back again to exit', 2000);
    history.pushState({ diction: 'root' }, '');
  }
  function init() {
    history.replaceState({ diction: 'base' }, '');
    history.pushState({ diction: 'root' }, '');
    window.addEventListener('popstate', onPop);
  }
  return { init: init, push: push, remove: remove };
})();

/* ===================== wake lock (best effort) ===================== */

let wakeSentinel = null;
async function acquireWake() {
  if (!('wakeLock' in navigator)) return;
  try {
    if (wakeSentinel) return;
    wakeSentinel = await navigator.wakeLock.request('screen');
    wakeSentinel.addEventListener('release', function () { wakeSentinel = null; });
  } catch (e) { wakeSentinel = null; }
}
function releaseWake() {
  try { if (wakeSentinel) wakeSentinel.release(); } catch (e) { /* ignore */ }
  wakeSentinel = null;
}

/* ===================== temp audio / cleanup hooks ===================== */

function runCleanups() {
  cleanups.forEach(function (fn) { try { fn(); } catch (e) { console.warn('cleanup failed', e); } });
}
function wipeTemp() { runCleanups(); audio.releaseAll(); }

/* ===================== toasts, notices, banners ===================== */

function toast(msg, ms) {
  const t = h('div', { class: 'toast', role: 'status' }, String(msg));
  els.toastRoot.appendChild(t);
  while (els.toastRoot.childElementCount > 3) els.toastRoot.removeChild(els.toastRoot.firstChild);
  setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, ms || 2600);
}

function showNotice(text) {
  clear(els.notice);
  append(els.notice,
    h('span', {}, String(text)),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Dismiss message', on: { click: hideNotice } }, icon('x', { size: 18 })));
  els.notice.hidden = false;
}
function hideNotice() { els.notice.hidden = true; clear(els.notice); }

function micDenied() {
  showNotice('Microphone is blocked. Tap the settings icon in the Chrome address bar, set Microphone to Allow, then try again.');
}

function speechSupported() { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); }

function updateBanner() {
  let msg = '';
  if (!navigator.onLine) msg = 'Offline Mode - Live Word Match unavailable';
  else if (!speechSupported()) msg = 'Speech recognition is not supported in this browser - Live Word Match unavailable';
  els.banner.textContent = msg;
  els.banner.hidden = !msg;
}

/* ===================== sheets ===================== */

function openSheet(opts) {
  const prevFocus = document.activeElement;
  const titleId = 'sheet-title-' + utils.uid('t');
  let closed = false;

  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', on: { click: function () { api.close(); } } }, icon('x', { size: 20 }));
  const panel = h('section', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1' },
    h('div', { class: 'sheet-handle', 'aria-hidden': 'true' }),
    h('div', { class: 'sheet-head' }, h('h2', { class: 'sheet-title', id: titleId }, opts.title || ''), closeBtn),
    h('div', { class: 'sheet-body' }, opts.body),
    opts.footer ? h('div', { class: 'sheet-foot' }, opts.footer) : null);
  const backdrop = h('div', { class: 'sheet-backdrop', on: { click: function () { api.close(); } } });
  const layerEl = h('div', { class: 'sheet-layer' }, backdrop, panel);

  const layer = { type: 'sheet', onBack: function () { finish(); } };
  const api = { close: function () { finish(); }, el: panel };

  function finish() {
    if (closed) return;
    closed = true;
    const i = sheets.indexOf(api);
    if (i >= 0) sheets.splice(i, 1);
    if (layerEl.parentNode) layerEl.parentNode.removeChild(layerEl);
    nav.remove(layer);
    els.app.inert = sheets.length > 0;
    try { if (opts.onClose) opts.onClose(); } catch (e) { console.error(e); }
    if (sheets.length === 0) wipeTemp();
    if (prevFocus && document.contains(prevFocus) && typeof prevFocus.focus === 'function') {
      try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }

  sheets.push(api);
  els.sheetRoot.appendChild(layerEl);
  els.app.inert = true;
  nav.push(layer);
  try { panel.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  return api;
}

function confirmSheet(opts) {
  return new Promise(function (resolve) {
    let answered = false;
    let sheet = null;
    function answer(v) { if (answered) return; answered = true; resolve(v); if (sheet) sheet.close(); }
    const cancel = h('button', { class: 'btn', type: 'button', on: { click: function () { answer(false); } } }, opts.cancelLabel || 'Cancel');
    const ok = h('button', { class: 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary'), type: 'button', on: { click: function () { answer(true); } } }, opts.confirmLabel || 'Confirm');
    sheet = openSheet({
      title: opts.title || 'Are you sure?',
      body: h('p', { style: { margin: '0', color: 'var(--muted)' } }, opts.message || ''),
      footer: [cancel, ok],
      onClose: function () { if (!answered) { answered = true; resolve(false); } }
    });
  });
}

/* ===================== session control ===================== */

function showResumeBar() {
  clear(els.resumeBar);
  append(els.resumeBar,
    h('span', {}, 'Paused'),
    h('button', { class: 'btn btn-primary btn-sm', type: 'button', on: { click: resumeSession } }, 'Tap to Resume'));
  els.resumeBar.hidden = false;
}

function enterSession(handlers) {
  if (sessionState.active) exitSession();
  wipeTemp();
  sessionState = { active: true, paused: false, handlers: handlers || {}, layer: { type: 'session', onBack: function () { pauseSession('back'); } } };
  nav.push(sessionState.layer);
  document.body.classList.add('focus');
  acquireWake();
}

function exitSession() {
  if (!sessionState.active) return;
  const layer = sessionState.layer;
  sessionState = { active: false, paused: false, handlers: null, layer: null };
  nav.remove(layer);
  document.body.classList.remove('focus');
  els.resumeBar.hidden = true;
  releaseWake();
}

function pauseSession(reason) {
  if (!sessionState.active || sessionState.paused) return;
  sessionState.paused = true;
  try { if (sessionState.handlers.pause) sessionState.handlers.pause(reason); } catch (e) { console.error(e); }
  releaseWake();
  showResumeBar();
}

function resumeSession() {
  if (!sessionState.active || !sessionState.paused) return;
  sessionState.paused = false;
  els.resumeBar.hidden = true;
  acquireWake();
  try { if (sessionState.handlers.resume) sessionState.handlers.resume(); } catch (e) { console.error(e); }
}

/* ===================== settings ===================== */

function applySettings(patch) {
  Object.assign(settings, patch);
  settingsListeners.forEach(function (fn) { try { fn(Object.assign({}, settings)); } catch (e) { console.error(e); } });
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
}

function sliderFillWidth(value, min, max) {
  const t = (value - min) / (max - min);
  return 'calc(' + (t * 100).toFixed(2) + '% + ' + ((0.5 - t) * 18).toFixed(2) + 'px)';
}

function openSettings() {
  const MIN = 18, MAX = 32;
  const valueEl = h('span', { class: 'tabular', style: { fontSize: '13px', fontWeight: '600' } }, settings.fontSize + 'px');
  const range = h('input', { type: 'range', min: String(MIN), max: String(MAX), step: '1', value: String(settings.fontSize), 'aria-label': 'Default teleprompter font size' });
  const fill = h('div', { class: 'slider-fill' });
  fill.style.width = sliderFillWidth(settings.fontSize, MIN, MAX);
  range.addEventListener('input', function () {
    const v = Number(range.value);
    valueEl.textContent = v + 'px';
    fill.style.width = sliderFillWidth(v, MIN, MAX);
    applySettings({ fontSize: v });
  });
  range.addEventListener('change', async function () {
    try { await storage.saveSettings({ fontSize: Number(range.value) }); } catch (e) { toast(e.message); }
  });

  const homophones = h('button', { class: 'row-switch', type: 'button', role: 'switch', 'aria-checked': String(settings.acceptHomophones) },
    h('span', {}, 'Accept homophones'),
    h('span', { class: 'switch', 'aria-hidden': 'true' }, h('span', { class: 'switch-knob' })));
  homophones.addEventListener('click', async function () {
    const next = homophones.getAttribute('aria-checked') !== 'true';
    homophones.setAttribute('aria-checked', String(next));
    applySettings({ acceptHomophones: next });
    try { await storage.saveSettings({ acceptHomophones: next }); } catch (e) { toast(e.message); }
  });

  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  fileInput.addEventListener('change', async function () {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    const ok = await confirmSheet({
      title: 'Replace data on this device?',
      message: 'Importing a backup replaces the library, history and weak words stored here.',
      confirmLabel: 'Replace', danger: true
    });
    if (!ok) return;
    try {
      const counts = await storage.importBackup(file);
      const stats = await storage.getStats();
      applySettings({ fontSize: stats.fontSize, acceptHomophones: stats.acceptHomophones });
      toast('Imported: ' + counts.sessions + ' sessions, ' + counts.paragraphs + ' library items', 3200);
      refreshTab();
    } catch (e) { toast(e.message || 'Import failed', 4000); }
  });

  const exportBtn = h('button', { class: 'btn', type: 'button', style: { flex: '1' }, on: { click: async function () {
    try {
      const text = await storage.exportBackup();
      downloadText('diction-backup-' + utils.localDateStr() + '.json', text);
      toast('Backup saved to Downloads. It is plain text - move or delete it after you store it safely.', 6000);
    } catch (e) { toast(e.message || 'Export failed', 4000); }
  } } }, icon('download', { size: 18 }), 'Export JSON');
  const importBtn = h('button', { class: 'btn', type: 'button', style: { flex: '1' }, on: { click: function () { fileInput.click(); } } }, icon('upload', { size: 18 }), 'Import JSON');

  const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  let installNode = null;
  if (!standalone) {
    if (deferredInstall) {
      installNode = h('button', { class: 'btn', type: 'button', on: { click: async function () {
        try { deferredInstall.prompt(); await deferredInstall.userChoice; } catch (e) { /* ignore */ }
        deferredInstall = null;
        if (installNode) installNode.hidden = true;
      } } }, 'Install App');
    } else {
      installNode = h('p', { class: 'footnote', style: { margin: '0' } }, 'Install: Chrome menu > Add to Home screen');
    }
  }

  const body = h('div', { class: 'stack', style: { gap: '16px' } },
    h('div', {},
      h('div', { class: 'row between' }, h('span', { class: 'caps' }, 'Default teleprompter font'), valueEl),
      h('div', { class: 'slider' }, h('div', { class: 'slider-track' }), fill, range)),
    homophones,
    h('div', { class: 'row' }, exportBtn, importBtn),
    fileInput,
    installNode,
    h('p', { class: 'footnote', style: { margin: '0' } }, 'Diction ' + APP_VERSION + (storage.isPersistent() ? '' : ' - storage blocked, data is not saved')));
  return openSheet({ title: 'Settings', body: body });
}

/* ===================== tabs ===================== */

function loadCss(href) {
  return new Promise(function (resolve) {
    const abs = new URL(href, document.baseURI).href;
    const existing = Array.prototype.find.call(document.querySelectorAll('link[rel="stylesheet"]'), function (l) { return l.href === abs; });
    if (existing) { resolve(); return; }
    const link = h('link', { rel: 'stylesheet', href: href });
    link.addEventListener('load', function () { resolve(); });
    link.addEventListener('error', function () { resolve(); });
    document.head.appendChild(link);
  });
}

function setTitle(text) { els.screenTitle.textContent = text; document.title = text + ' - Diction'; }
function setActions(nodes) { clear(els.topActions); append(els.topActions, nodes || []); }

function teardownCurrent() {
  if (current.mod && typeof current.mod.unmount === 'function') {
    try { current.mod.unmount(); } catch (e) { console.error('unmount failed', e); }
  }
  current = { id: null, mod: null };
}

function renderPlaceholder(tab) {
  return h('div', { class: 'placeholder' },
    h('h2', {}, tab.label),
    h('p', {}, 'This screen arrives in the next build step.'));
}

function renderModuleError(tab, err) {
  return h('div', { class: 'placeholder' },
    h('h2', {}, 'Could not open ' + tab.label),
    h('p', {}, String((err && err.message) || err)),
    h('button', { class: 'btn btn-sm', type: 'button', style: { marginTop: '16px' }, on: { click: function () { showTab(tab.id, true); } } }, 'Try again'));
}

async function showTab(id, force) {
  if (sessionState.active) return;
  const tab = TABS.find(function (t) { return t.id === id; });
  if (!tab) return;
  if (!force && current.id === id) return;

  teardownCurrent();
  wipeTemp();
  hideNotice();
  els.tabbar.querySelectorAll('.tab').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === id)); });
  setTitle(tab.label);
  setActions([]);
  clear(els.view);
  els.view.scrollTop = 0;
  current = { id: id, mod: null };

  const token = ++mountToken;
  let mod = null;
  try { mod = await import(tab.module); } catch (e) { mod = null; }
  if (token !== mountToken) return;

  if (mod && typeof mod.mount === 'function') {
    await loadCss(tab.css);
    if (token !== mountToken) return;
    current = { id: id, mod: mod };
    try { await mod.mount(els.view, ctx); }
    catch (err) { console.error(err); clear(els.view); els.view.appendChild(renderModuleError(tab, err)); }
  } else {
    els.view.appendChild(renderPlaceholder(tab));
  }
}

function refreshTab() { if (current.id) showTab(current.id, true); }

function buildTabbar() {
  TABS.forEach(function (t) {
    els.tabbar.appendChild(h('button', {
      class: 'tab', type: 'button', role: 'tab', 'aria-selected': 'false', 'data-tab': t.id,
      on: { click: function () { showTab(t.id); } }
    }, icon(t.icon, { size: 22 }), h('span', {}, t.label)));
  });
}

/* ===================== public ui + ctx ===================== */

const ui = {
  toast: toast,
  openSheet: openSheet,
  confirm: confirmSheet,
  setTitle: setTitle,
  setActions: setActions,
  openSettings: openSettings,
  micDenied: micDenied,
  notice: showNotice,
  loadCss: loadCss,
  showTab: showTab,
  refreshTab: refreshTab,
  registerCleanup: function (fn) { cleanups.add(fn); return function () { cleanups.delete(fn); }; },
  onSettingsChange: function (fn) { settingsListeners.add(fn); return function () { settingsListeners.delete(fn); }; },
  session: {
    enter: enterSession,
    exit: exitSession,
    pause: function () { pauseSession('button'); },
    isActive: function () { return sessionState.active; },
    isPaused: function () { return sessionState.paused; }
  }
};

const ctx = {
  storage: storage,
  starter: starter,
  utils: utils,
  settings: settings,
  audio: audio,
  ui: ui,
  env: {
    get online() { return navigator.onLine; },
    get speechSupported() { return speechSupported(); }
  }
};

/* ===================== boot ===================== */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const go = function () { navigator.serviceWorker.register('./sw.js').catch(function (e) { console.warn('SW registration failed', e); }); };
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go);
}

let lastErrorToast = 0;
function reportError(msg) {
  const now = Date.now();
  if (now - lastErrorToast < 3000) return;
  lastErrorToast = now;
  toast('Error: ' + String(msg).slice(0, 120), 4500);
}

async function boot() {
  ['app', 'view', 'screenTitle', 'topActions', 'tabbar', 'banner', 'notice', 'resumeBar', 'sheetRoot', 'toastRoot']
    .forEach(function (id) { els[id] = document.getElementById(id); });

  nav.init();
  buildTabbar();
  updateBanner();

  window.addEventListener('online', updateBanner);
  window.addEventListener('offline', updateBanner);
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferredInstall = e; });
  window.addEventListener('appinstalled', function () { deferredInstall = null; });
  window.addEventListener('pagehide', function () { wipeTemp(); releaseWake(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) pauseSession('hidden'); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && sheets.length) sheets[sheets.length - 1].close();
  });
  window.addEventListener('error', function (e) { reportError(e.message); });
  window.addEventListener('unhandledrejection', function (e) { reportError(e.reason && e.reason.message ? e.reason.message : e.reason); });

  try {
    const stats = await storage.getStats();
    applySettings({ fontSize: stats.fontSize, acceptHomophones: stats.acceptHomophones });
  } catch (e) { console.warn('settings load failed', e); }
  if (!storage.isPersistent()) showNotice('This browser is blocking storage. Practice works, but nothing will be saved.');

  registerServiceWorker();
  await showTab('shadow');
}

boot();
