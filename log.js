/* Diction - log.js : Tab 4, Log (stats, Weak Words, History, Library, Settings).
 * Everything the other tabs save shows up here. Deleting a session removes only that session:
 * streak, totals and weak words are not recalculated (by design).
 */

import { speakAsync, cancelSpeech } from './speech.js';

let C = null, root = null, utils = null;
let h, icon, clear, append;
let sub = 'weak';              // weak | history | library (kept while the app is open)
let showMastered = false;
let historyLimit = 50;
let voiceName = '';
let renderId = 0;
const expanded = new Set();

const MODE_LABEL = { shadow: 'Shadow', teleprompter: 'Read', slice: 'Slice' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MIN_SLICE_WORDS = 5;

/* ===================== lifecycle ===================== */

export async function mount(container, ctx) {
  C = ctx; root = container; utils = ctx.utils;
  h = utils.h; icon = utils.icon; clear = utils.clear; append = utils.append;
  C.ui.setTitle('Log');
  C.ui.setActions([
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Settings', on: { click: function () { C.ui.openSettings(); } } }, icon('settings', { size: 22 }))
  ]);
  try { voiceName = (await ctx.storage.getStats()).voiceName || ''; } catch (e) { voiceName = ''; }
  await render();
}

export function unmount() {
  renderId++;
  cancelSpeech();
  if (C) C.ui.setActions([]);
  root = null; C = null;
}

/* ===================== helpers ===================== */

function pad(n) { return String(n).padStart(2, '0'); }

function dateLabel(localDate) {
  const today = utils.localDateStr();
  if (localDate === today) return 'Today';
  if (localDate === utils.shiftDate(today, -1)) return 'Yesterday';
  const p = localDate.split('-').map(Number);
  return p[2] + ' ' + MONTHS[p[1] - 1] + ' ' + p[0];
}

function timeLabel(ms) {
  const d = new Date(ms);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function empty(text) { return h('p', { class: 'log-empty' }, text); }

function speak(word) { speakAsync(word, { rate: 0.7, voiceName: voiceName }); }

/* ===================== screen ===================== */

async function render() {
  if (!root) return;
  const id = ++renderId;
  let stats;
  try { stats = await C.storage.getStats(); } catch (e) { stats = { activeStreak: 0, totalSessions: 0, weakWordCount: 0 }; }
  const body = h('div', { class: 'log-body' });
  let content;
  try {
    content = sub === 'history' ? await buildHistory() : (sub === 'library' ? await buildLibrary() : await buildWeak());
  } catch (e) {
    content = empty((e && e.message) || 'Could not load this section.');
  }
  if (id !== renderId || !root) return;          // a newer render (or leaving the tab) took over

  const stat = function (value, label) {
    return h('div', { class: 'stat' }, h('span', { class: 'stat-value' }, String(value)), h('span', { class: 'stat-label' }, label));
  };
  const tabs = h('div', { class: 'seg log-tabs', role: 'group', 'aria-label': 'Log sections' });
  [['weak', 'Weak Words'], ['history', 'History'], ['library', 'Library']].forEach(function (t) {
    tabs.appendChild(h('button', {
      class: 'seg-btn', type: 'button', 'aria-pressed': String(sub === t[0]),
      on: { click: function () { if (sub !== t[0]) { sub = t[0]; historyLimit = 50; render(); } } }
    }, t[1]));
  });

  body.appendChild(content);
  clear(root);
  root.appendChild(h('div', { class: 'log-screen' },
    h('div', { class: 'stat-strip' }, stat(stats.activeStreak, 'Streak'), stat(stats.totalSessions, 'Sessions'), stat(stats.weakWordCount, 'Weak words')),
    h('div', { class: 'log-tabs-wrap' }, tabs),
    body));
}

/* ===================== weak words ===================== */

async function buildWeak() {
  const all = await C.storage.getWeakWords({ includeMastered: true });
  const active = all.filter(function (w) { return !w.mastered; });
  const mastered = all.filter(function (w) { return w.mastered; });
  const wrap = h('div', { class: 'log-section' });

  if (!all.length) {
    wrap.appendChild(empty('No weak words yet. Words you miss in Read and Slice appear here after you save a session.'));
    return wrap;
  }

  const usable = utils.cleanWordList(active.map(function (w) { return w.word; })).words.length;
  const practice = h('button', { class: 'btn btn-primary btn-block', type: 'button', on: { click: practiceInSlice } }, icon('zap', { size: 18 }), 'Practice in Slice');
  if (usable < MIN_SLICE_WORDS) practice.disabled = true;
  wrap.appendChild(h('div', { class: 'log-actions' }, practice,
    usable < MIN_SLICE_WORDS ? h('p', { class: 'footnote', style: { margin: '0' } }, 'Slice needs at least ' + MIN_SLICE_WORDS + ' weak words (words of 4+ letters).') : null));

  if (!active.length) wrap.appendChild(empty('No active weak words. Everything is mastered.'));
  const list = h('ul', { class: 'list' });
  active.forEach(function (w) {
    list.appendChild(h('li', { class: 'list-row log-word' },
      h('div', { class: 'grow' },
        h('div', { class: 'log-word-text' }, w.word),
        h('div', { class: 'footnote' }, 'Missed ' + w.missCount + (w.missCount === 1 ? ' time' : ' times') + ' - said right ' + w.greenStreak + '/3 in a row')),
      h('button', { class: 'icon-btn boxed', type: 'button', 'aria-label': 'Hear ' + w.word, on: { click: function () { speak(w.word); } } }, icon('volume', { size: 20 })),
      h('button', { class: 'btn btn-sm', type: 'button', 'aria-label': 'Mark ' + w.word + ' as mastered', on: { click: async function () {
        try { await C.storage.setMastered(w.word, true); render(); } catch (e) { C.ui.toast((e && e.message) || 'Could not save.'); }
      } } }, 'Mastered')));
  });
  wrap.appendChild(list);

  if (mastered.length) {
    wrap.appendChild(h('div', { class: 'log-actions' },
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(showMastered), on: { click: function () { showMastered = !showMastered; render(); } } },
        'Show mastered (' + mastered.length + ')')));
    if (showMastered) {
      const mlist = h('ul', { class: 'list' });
      mastered.forEach(function (w) {
        mlist.appendChild(h('li', { class: 'list-row log-word' },
          h('div', { class: 'grow' }, h('div', { class: 'log-word-text' }, w.word), h('div', { class: 'footnote' }, 'Mastered')),
          h('button', { class: 'icon-btn boxed', type: 'button', 'aria-label': 'Hear ' + w.word, on: { click: function () { speak(w.word); } } }, icon('volume', { size: 20 })),
          h('button', { class: 'btn btn-sm', type: 'button', 'aria-label': 'Move ' + w.word + ' back to weak words', on: { click: async function () {
            try { await C.storage.setMastered(w.word, false); render(); } catch (e) { C.ui.toast((e && e.message) || 'Could not save.'); }
          } } }, 'Undo')));
      });
      wrap.appendChild(mlist);
    }
  }
  return wrap;
}

async function practiceInSlice() {
  try {
    const m = await import('./slice.js');
    if (m && typeof m.preselect === 'function') m.preselect('weak');
  } catch (e) { /* Slice opens anyway, on its last list */ }
  C.ui.showTab('slice');
}

/* ===================== history ===================== */

async function buildHistory() {
  const all = await C.storage.getSessions();
  const wrap = h('div', { class: 'log-section' });
  if (!all.length) { wrap.appendChild(empty('No sessions yet. Finish a session and tap Save to see it here.')); return wrap; }

  const shown = all.slice(0, historyLimit);
  let lastDate = null, group = null;
  shown.forEach(function (s) {
    if (s.localDate !== lastDate) {
      lastDate = s.localDate;
      wrap.appendChild(h('div', { class: 'log-date caps' }, dateLabel(s.localDate)));
      group = h('ul', { class: 'list' });
      wrap.appendChild(group);
    }
    group.appendChild(sessionRow(s));
  });
  if (all.length > shown.length) {
    wrap.appendChild(h('div', { class: 'log-actions' },
      h('button', { class: 'btn btn-block', type: 'button', on: { click: function () { historyLimit += 50; render(); } } }, 'Show more (' + (all.length - shown.length) + ')')));
  }
  return wrap;
}

function metric(s) {
  if (s.mode === 'teleprompter') return (s.accuracyPct === null ? '-' : s.accuracyPct + '%') + (s.wpm ? '  ' + s.wpm + ' WPM' : '');
  if (s.mode === 'slice') return s.accuracyPct === null ? '-' : s.accuracyPct + '%';
  return utils.formatClock(s.durationSec);
}

function sessionRow(s) {
  const open = expanded.has(s.id);
  const head = h('button', { class: 'log-row', type: 'button', 'aria-expanded': String(open),
    on: { click: function () { if (expanded.has(s.id)) expanded.delete(s.id); else expanded.add(s.id); render(); } } },
    h('span', { class: 'log-row-main' },
      h('span', { class: 'log-row-title' }, s.sourceTitle || (MODE_LABEL[s.mode] || s.mode)),
      h('span', { class: 'footnote' }, (MODE_LABEL[s.mode] || s.mode) + ' - ' + timeLabel(s.createdAt) + ' - ' + utils.formatClock(s.durationSec))),
    h('span', { class: 'log-row-metric tabular' }, metric(s)));
  const li = h('li', { class: 'log-item' }, head);
  if (open) li.appendChild(sessionDetail(s));
  return li;
}

function sessionDetail(s) {
  const d = h('div', { class: 'log-detail' });
  const facts = [];
  if (s.wordCount) facts.push(s.wordCount + ' words');
  if (s.mode === 'teleprompter' && s.wpm) facts.push(s.wpm + ' WPM');
  facts.push(utils.formatClock(s.durationSec));
  d.appendChild(h('p', { class: 'footnote', style: { margin: '0' } }, facts.join(' - ')));
  if (s.note) d.appendChild(h('p', { class: 'log-note' }, s.note));
  if (s.missedWords && s.missedWords.length) {
    const chips = h('div', { class: 'chip-row' });
    s.missedWords.forEach(function (w) {
      chips.appendChild(h('button', { class: 'chip', type: 'button', 'aria-label': 'Hear ' + w, on: { click: function () { speak(w); } } }, w));
    });
    d.appendChild(h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'caps' }, 'Missed words'), chips));
  }
  if (s.transcript) d.appendChild(h('div', { class: 'stack', style: { gap: '8px' } }, h('span', { class: 'caps' }, 'What you said'), h('p', { class: 'log-transcript' }, s.transcript)));
  d.appendChild(h('button', { class: 'btn btn-sm btn-danger', type: 'button', on: { click: async function () {
    const ok = await C.ui.confirm({ title: 'Delete this session?', message: 'Only this entry is removed. Your streak, totals and weak words stay as they are.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try { await C.storage.deleteSession(s.id); expanded.delete(s.id); render(); } catch (e) { C.ui.toast((e && e.message) || 'Could not delete.'); }
  } } }, icon('trash', { size: 16 }), 'Delete'));
  return d;
}

/* ===================== library ===================== */

async function buildLibrary() {
  const all = await C.storage.getParagraphs();
  const wrap = h('div', { class: 'log-section' });
  if (!all.length) { wrap.appendChild(empty('Texts and word lists you add in Shadow, Read and Slice are kept here.')); return wrap; }

  const groups = [
    ['teleprompter', 'Reading texts', function (p) { return utils.countWords(p.text) + ' words'; }],
    ['shadowing', 'Shadowing texts', function (p) { return (p.sentences && p.sentences.length ? p.sentences.length : utils.splitSentences(p.text).length) + ' sentences'; }],
    ['words', 'Word lists', function (p) { return utils.countWords(p.text) + ' words'; }]
  ];
  groups.forEach(function (g) {
    const items = all.filter(function (p) { return p.type === g[0]; });
    if (!items.length) return;
    wrap.appendChild(h('div', { class: 'log-date caps' }, g[1]));
    const list = h('ul', { class: 'list' });
    items.forEach(function (p) {
      list.appendChild(h('li', { class: 'list-row log-word' },
        h('div', { class: 'grow' }, h('div', { class: 'log-word-text' }, p.title), h('div', { class: 'footnote' }, g[2](p))),
        h('button', { class: 'icon-btn boxed', type: 'button', 'aria-label': 'Rename ' + p.title, on: { click: function () { openRename(p); } } }, icon('pencil', { size: 18 })),
        h('button', { class: 'icon-btn boxed', type: 'button', 'aria-label': 'Delete ' + p.title, on: { click: async function () {
          const ok = await C.ui.confirm({ title: 'Delete "' + p.title + '"?', message: 'This removes it from your library. Saved sessions stay in History.', confirmLabel: 'Delete', danger: true });
          if (!ok) return;
          try { await C.storage.deleteParagraph(p.id); render(); } catch (e) { C.ui.toast((e && e.message) || 'Could not delete.'); }
        } } }, icon('trash', { size: 18 }))));
    });
    wrap.appendChild(list);
  });
  return wrap;
}

function openRename(p) {
  const input = h('input', { class: 'input', type: 'text', maxlength: '120', value: p.title, 'aria-label': 'New name' });
  const saveBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save');
  let sheet = null;
  saveBtn.addEventListener('click', async function () {
    const name = input.value.trim();
    if (!name) { C.ui.toast('The name cannot be empty.'); return; }
    saveBtn.disabled = true;
    try { await C.storage.renameParagraph(p.id, name); sheet.close(); render(); }
    catch (e) { saveBtn.disabled = false; C.ui.toast((e && e.message) || 'Could not rename.'); }
  });
  sheet = C.ui.openSheet({ title: 'Rename', body: h('div', { class: 'field' }, h('span', { class: 'caps' }, 'Name'), input), footer: [saveBtn] });
}
