/* AI Absorber — RSVP playback engine. No DOM: it calls onShow / onState / onEnd. */
(function (A) {
  'use strict';
  var END = /[.!?…]["'”’»)\]]*$/;
  var PAUSE = /[,;:—–]["'”’»)\]]*$/;
  var ALNUM = /[\p{L}\p{N}]/u;

  /* Optimal recognition point: which letter the eye should land on. */
  A.pivot = function (w) {
    var c = Array.from(w), a = 0, b = c.length;
    while (a < b && !ALNUM.test(c[a])) a++;
    while (b > a && !ALNUM.test(c[b - 1])) b--;
    var n = b - a;
    if (n <= 0) return { c: c, k: 0 };
    var k;
    if (/\s/.test(c.slice(a, b).join(''))) k = a + Math.round((n - 1) * 0.4);     // a phrase: about 40% in
    else k = a + (n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4);          // one word: the usual focus letter
    // Always land on a letter or digit, never on a space or punctuation (nearest, preferring the right).
    if (!ALNUM.test(c[k])) {
      for (var d = 1; d < c.length; d++) {
        if (k + d < b && ALNUM.test(c[k + d])) { k = k + d; break; }
        if (k - d >= a && ALNUM.test(c[k - d])) { k = k - d; break; }
      }
    }
    return { c: c, k: k };
  };

  /* Where the focus letter sits.
   * The focus letter is about a third into a word, so a typical word's middle sits to its right:
   * on average 0.61 characters for English (mean word 4.7 letters) and 0.77 for Russian (5.28).
   * The focus point is moved left by that amount (in em: × average letter width), so an average
   * word appears centred while the focus point itself never moves between words. */
  A.ANCHOR = { en: 0.61 * 0.55, ru: 0.77 * 0.58 };
  A.anchorFor = function (items) {
    var cyr = 0, lat = 0, seen = 0;
    for (var i = 0; i < items.length && seen < 3000; i++) {
      var w = items[i].w; if (!w) continue; seen++;
      if (/[\u0400-\u04FF]/.test(w)) cyr++; else if (/[A-Za-z]/.test(w)) lat++;
    }
    return cyr > lat ? A.ANCHOR.ru : A.ANCHOR.en;
  };

  /* Make sure the whole word is visible, wherever the reader is shown.
   * Normal words: focus letter at the fixed focus point (anchorEm left of centre). A word too long
   * for that is shifted sideways into the free space; only a word wider than the area is shrunk.
   * el is the .word element: [left part, focus letter, right part]. */
  function textW(n) { var r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().width; }
  A.fitWord = function (el, anchorEm) {
    if (!el || !el.children || el.children.length < 3) return;
    el.style.fontSize = ''; el.style.transform = '';
    var cs = getComputedStyle(el);
    var W = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    if (!(W > 0)) return;
    var fs = parseFloat(cs.fontSize) || 40;
    var lw = textW(el.children[0]), pw = textW(el.children[1]), rw = textW(el.children[2]);
    var total = lw + pw + rw;
    if (total > W * 0.98) {
      var k = W * 0.96 / total;
      fs *= k; el.style.fontSize = fs + 'px';
      lw *= k; pw *= k; rw *= k;
    }
    var half = (W - pw) / 2;
    var shift = -(anchorEm || 0) * fs;                 // the focus point, left of centre
    if (rw > half - shift) shift = -(rw - half);         // long right part: move further left
    else if (lw > half + shift) shift = lw - half;       // long left part: move right
    if (shift) el.style.transform = 'translateX(' + shift.toFixed(1) + 'px)';
    if (el.parentElement) el.parentElement.style.setProperty('--tick-x', shift.toFixed(1) + 'px'); // guide ticks follow the letter
  };

  function Reader(o) {
    this.items = []; this.i = 0; this.timer = 0;
    this.playing = false; this.waiting = false; this.atBlock = false;
    this.done = true; this.userPaused = false;
    this.wpm = 450; this.blockMode = 'hold'; this.rewind = true;
    Object.assign(this, o || {});
  }
  var R = Reader.prototype;

  Object.defineProperty(R, 'cur', { get: function () { return Math.min(this.i, this.items.length - 1); } });
  Object.defineProperty(R, 'ended', { get: function () { return this.done && this.items.length > 0 && this.i >= this.items.length; } });

  R.load = function (items, opt) {
    opt = opt || {};
    clearTimeout(this.timer);
    this.items = items; this.done = !opt.streaming;
    this.playing = false; this.waiting = false; this.atBlock = false; this.userPaused = false;
    this.i = Math.max(0, Math.min(opt.start || 0, items.length - 1));
    this.show(); this.emit();
  };

  /* New items from a stream. Prefix-stable, so the position stays valid. */
  R.update = function (items, done) {
    var wasEmpty = this.items.length === 0;
    this.items = items;
    if (done) this.done = true;
    if (this.waiting && (this.i < items.length || this.done)) {
      this.waiting = false;
      if (this.playing) this.tick();
    } else if (wasEmpty && items.length) this.show();
    this.emit();
  };

  /* Time for one word, in multiples of 60000/wpm. */
  A.wordFactor = function (it, prev) {
    var w = it.w, n = w.length, m = 1;
    if (END.test(w)) m = 2.2; else if (PAUSE.test(w)) m = 1.6;
    if (n > 8) m *= 1.25;
    if (n > 12) m *= 1.2;
    if (n <= 3) m *= 0.9;
    if (/\d/.test(w)) m *= 1.3;
    if (it.h) m *= 1.6;
    if (!prev || prev.p !== it.p) m *= 1.5;
    return m;
  };

  R.delay = function (it, prev) {
    var base = 60000 / this.wpm;
    if (it.m != null) return base * it.m;   // units with precomputed timing (absorb engine)
    if (it.t === 'b') {
      if (it.kind === 'image') return 3000 * 450 / this.wpm;
      var size = it.kind === 'code' ? it.text.length : it.rows.map(function (r) { return r.join(' '); }).join(' ').length;
      return Math.max(2500, size * 28) * 350 / this.wpm;
    }
    var w = it.w, n = w.length, m = 1;
    if (END.test(w)) m = 2.2; else if (PAUSE.test(w)) m = 1.6;
    if (n > 8) m *= 1.25;
    if (n > 12) m *= 1.2;
    if (n <= 3) m *= 0.9;
    if (/\d/.test(w)) m *= 1.3;
    if (it.h) m *= 1.6;
    if (!prev || prev.p !== it.p) m *= 1.5;
    return base * m;
  };

  R.tick = function () {
    clearTimeout(this.timer);
    var self = this, it = this.items[this.i];
    if (!it) {
      if (!this.done) { this.waiting = true; this.emit(); return; }
      this.playing = false; this.emit();
      if (this.onEnd) this.onEnd();
      return;
    }
    this.show();
    if (!this.playing) return;   // something paused while this word was shown (e.g. a study check)
    if (it.t === 'b' && this.blockMode === 'hold') {
      this.playing = false; this.atBlock = true; this.emit();
      return;
    }
    // Timed against the clock, so the time spent drawing each word doesn't slow reading down.
    var now = performance.now();
    if (!this.chained || this.due == null || Math.abs(now - this.due) > 250) this.due = now;
    this.chained = false;
    this.due += this.delay(it, this.items[this.i - 1]);
    this.timer = setTimeout(function () { if (!self.playing) return; self.i++; self.chained = true; self.tick(); }, Math.max(0, this.due - performance.now()));
  };

  R.play = function () {
    if (this.playing) return;
    if (this.atBlock) { this.atBlock = false; this.i++; }
    else if (this.ended) this.i = 0;
    else if (this.userPaused && this.rewind) this.i = this.rewindPoint();
    this.userPaused = false; this.playing = true;
    this.emit(); this.tick();
  };

  R.pause = function () {
    if (!this.playing && !this.waiting) return;
    clearTimeout(this.timer);
    this.playing = false; this.waiting = false; this.userPaused = true;
    this.emit();
  };

  R.toggle = function () { (this.playing || this.waiting) ? this.pause() : this.play(); };

  /* On resume after a pause: back to the start of the current sentence. */
  R.rewindPoint = function () {
    var c = this.cur, it = this.items;
    if (c < 0) return 0;
    var s = it[c].s, j = c;
    while (j > 0 && it[j - 1].s === s) j--;
    return j;
  };

  /*
   * Back by about `ms` of reading time from where you are, then to the start of that
   * sentence if it's only a little further back. Used after you look away.
   */
  R.rewindBy = function (ms) {
    var it = this.items, j = this.cur, t = 0;
    if (j <= 0) return 0;
    while (j > 0 && t < ms) { j--; t += this.delay(it[j], it[j - 1]); }
    var k = j, extra = 0;
    while (k > 0 && it[k - 1].s === it[j].s && extra < 1500) { k--; extra += this.delay(it[k], it[k - 1]); }
    return (k === 0 || it[k - 1].s !== it[j].s) ? k : j;
  };

  R.seek = function (j) {
    clearTimeout(this.timer);
    this.atBlock = false; this.waiting = false; this.userPaused = false;
    this.i = Math.max(0, Math.min(j, this.items.length - 1));
    if (this.playing) this.tick(); else { this.show(); this.emit(); }
  };

  /* Back: to the start of this sentence, or the previous one if we just began it. */
  R.backSentence = function () {
    var c = this.cur, it = this.items;
    if (c < 0) return;
    var s = it[c].s, j = c;
    while (j > 0 && it[j - 1].s === s) j--;
    if (c - j < 2 && j > 0) {
      s = it[j - 1].s; j--;
      while (j > 0 && it[j - 1].s === s) j--;
    }
    this.seek(j);
  };

  R.fwdSentence = function () {
    var c = this.cur, it = this.items;
    if (c < 0) return;
    var s = it[c].s, j = c;
    while (j < it.length && it[j].s === s) j++;
    if (j < it.length) this.seek(j);
  };

  R.step = function (d) { this.seek(this.cur + d); };
  R.show = function () { var c = this.cur; if (this.onShow) this.onShow(this.items[c], c); };
  R.emit = function () { if (this.onState) this.onState(this); };
  R.msLeft = function () {
    var it = this.items, c = Math.max(this.cur, 0), base = 60000 / this.wpm, ms = 0;
    if (!it.length || it[0].m == null && !(it[c] && it[c].m != null)) return Math.max(0, it.length - c) * base * 1.3;
    for (var k = c; k < it.length; k++) ms += it[k].m != null ? it[k].m * base : 3000;
    return ms;
  };

  A.Reader = Reader;
})(typeof window !== 'undefined' ? (window.Absorber = window.Absorber || {}) : module.exports);
