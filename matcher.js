/* Diction - matcher.js : word-by-word reading tracker (pure logic, no DOM).
 * Feeds on spoken words from the recognizer and walks through the script tokens.
 *   green  = matched and locked        red = skipped / missed
 *   active = token at `index`          unread = not reached yet
 * Rules: a contraction is ONE token that matches either the merged word ("im") or the spoken pair ("i am").
 * Lookahead window = 4 tokens: nearest match wins and the tokens in between turn red.
 * Words that match nothing in the window (noise, fillers, repeats) are ignored.
 * Resync: if the app fell behind (fast reading, words the engine dropped), a run of 3 spoken words that
 * match the script a little further ahead moves the pointer there; the words in between turn red.
 */

import { wordMatches } from './utils.js';

const WINDOW = 4;
const RESYNC_AHEAD = 18;   // how far ahead a 3-word run may be found when the reader got ahead of the app
const RESYNC_RUN = 3;

function displayWord(token) {
  return String(token.raw || token.norm).toLowerCase().replace(/[^a-z0-9']/g, '').replace(/^'+|'+$/g, '') || token.norm;
}

export class Matcher {
  constructor(tokens, opts) {
    this.tokens = tokens;
    this.acceptHomophones = !(opts && opts.acceptHomophones === false);
    this.states = tokens.map(function () { return 'unread'; });
    this.index = 0;
    this.buf = [];
    this.spoken = 0;
  }

  get done() { return this.index >= this.tokens.length; }

  /** Add spoken words. Returns the indexes of tokens whose state changed. */
  feed(words) {
    const changed = new Set();
    for (const w of words) { this.buf.push(w); this.spoken++; }
    this._drain(changed, false);
    return Array.from(changed);
  }

  /** Settle a half-heard two-word form (e.g. only "I" of "I am"). */
  flush() {
    const changed = new Set();
    this._drain(changed, true);
    return Array.from(changed);
  }

  /** Last word never came: count it as missed. */
  finishLast() {
    const changed = [];
    const last = this.tokens.length - 1;
    if (last >= 0 && this.index === last && this.states[last] === 'unread') {
      this.states[last] = 'red';
      this.index = this.tokens.length;
      changed.push(last);
    }
    return changed;
  }

  counts() {
    let green = 0, red = 0;
    for (const s of this.states) { if (s === 'green') green++; else if (s === 'red') red++; }
    return { green: green, red: red, attempted: green + red };
  }

  /** word -> how many times it was missed in this run */
  missedCounts() {
    const m = new Map();
    this.states.forEach((s, i) => {
      if (s !== 'red') return;
      const w = displayWord(this.tokens[i]);
      m.set(w, (m.get(w) || 0) + 1);
    });
    return m;
  }

  greenWords() {
    const set = new Set();
    this.states.forEach((s, i) => { if (s === 'green') set.add(displayWord(this.tokens[i])); });
    return Array.from(set);
  }

  /** Does script token i match the spoken words starting at buf[off]? */
  _match(i, off) {
    const o = off || 0;
    const avail = this.buf.length - o;
    const forms = this.tokens[i].forms;
    let partial = false;
    for (const f of forms) {
      if (f.length <= avail) {
        let ok = true;
        for (let j = 0; j < f.length; j++) {
          if (!wordMatches(f[j], this.buf[o + j], this.acceptHomophones)) { ok = false; break; }
        }
        if (ok) return { n: f.length, partial: false };
      } else {
        let ok = true;
        for (let j = 0; j < avail; j++) {
          if (!wordMatches(f[j], this.buf[o + j], this.acceptHomophones)) { ok = false; break; }
        }
        if (ok) partial = true;
      }
    }
    return { n: 0, partial: partial };
  }

  /** Find RESYNC_RUN script tokens in a row, a bit further ahead, that match the spoken words. */
  _resync(changed) {
    if (this.buf.length < RESYNC_RUN) return false;
    const last = Math.min(this.tokens.length, this.index + RESYNC_AHEAD);
    for (let off = 0; off < this.buf.length; off++) {
      for (let p = this.index + WINDOW; p < last; p++) {
        let b = off, t = p, got = 0;
        while (got < RESYNC_RUN && t < this.tokens.length) {
          const r = this._match(t, b);
          if (r.n > 0) { b += r.n; t++; got++; } else break;
        }
        if (got === RESYNC_RUN) {
          for (let j = this.index; j < p; j++) { this.states[j] = 'red'; changed.add(j); }
          for (let j = p; j < t; j++) { this.states[j] = 'green'; changed.add(j); }
          this.index = t;
          this.buf.splice(0, b);
          return true;
        }
      }
    }
    return false;
  }

  _drain(changed, final) {
    while (this.buf.length && !this.done) {
      const idx = this.index;
      let hit = -1, used = 0, partial = false;
      for (let k = 0; k < WINDOW && idx + k < this.tokens.length; k++) {
        const r = this._match(idx + k);
        if (r.n > 0) { hit = k; used = r.n; break; }
        if (k === 0 && r.partial) partial = true;
      }
      if (hit >= 0) {
        for (let j = 0; j < hit; j++) { this.states[idx + j] = 'red'; changed.add(idx + j); }
        this.states[idx + hit] = 'green';
        changed.add(idx + hit);
        this.index = idx + hit + 1;
        this.buf.splice(0, used);
        continue;
      }
      if (!partial && this._resync(changed)) continue;   // reader got ahead of the app: catch up
      if (partial && !final) break;                 // wait for the second word
      if (partial && final) {                       // benefit of the doubt
        this.states[idx] = 'green'; changed.add(idx);
        this.index = idx + 1; this.buf.shift();
        continue;
      }
      this.buf.shift();                             // noise, filler or a repeat: ignore
    }
    if (final) this.buf.length = 0;
  }
}
