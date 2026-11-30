/*
 * Moving text (Beta 2).
 * The focus point stays fixed. The page sits around it as normal lines; the line being read
 * slides left word by word so the current word's focus letter lands on the focus point.
 * When a line ends, the next line rises into its place. Lines above and below stay visible.
 */
(function (A) {
  var ABOVE = 2, BELOW = 3, BIG = 1.3;

  A.Flow = function (stage) {
    this.stage = stage;
    var el = this.el = document.createElement('div');
    el.className = 'flow'; el.hidden = true; el.setAttribute('aria-hidden', 'true');
    this.rows = document.createElement('div'); this.rows.className = 'flowrows';
    el.appendChild(this.rows);
    stage.appendChild(el);
    this.items = []; this.paras = null; this.cache = {};
    this.lineKey = null; this.curSpan = null; this.measure = null; this.lastW = 0;
    // dim: 0 (surrounding text clear) .. 1 (faint); blur: soften other lines; change: 'fade' | 'slide' | 'instant'
    this.opt = { dim: 0.5, blur: false, change: 'fade' };
  };
  A.Flow.prototype.setOptions = function (o) { for (var k in o) this.opt[k] = o[k]; this.lineKey = null; };
  var F = A.Flow.prototype;

  /* New document: index its paragraphs (words only, headings included). */
  F.reset = function (items) {
    this.items = items || []; this.cache = {}; this.lineKey = null; this.rows.replaceChildren();
    var order = [], at = {}, it;
    for (var i = 0; i < this.items.length; i++) {
      it = this.items[i];
      if (it.t !== 'w') continue;
      if (!(it.p in at)) { at[it.p] = order.length; order.push({ p: it.p, idx: [] }); }
      order[at[it.p]].idx.push(i);
    }
    this.paras = order; this.paraAt = at;
  };
  F.hide = function () {
    if (this.el.hidden) return;
    this.el.hidden = true; this.lineKey = null;
  };

  /* Text width for line breaking, measured with the same font the rows use. */
  F.widthOf = function (text) {
    if (!this.measure) this.measure = document.createElement('canvas').getContext('2d');
    return this.measure.measureText(text).width;
  };
  F.geometry = function () {
    var cs = getComputedStyle(this.rows);
    var font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    var size = parseFloat(cs.fontSize) || 24;
    var w = this.stage.clientWidth;
    var g = { font: font, lh: Math.round(size * 1.55), line: Math.max(160, Math.min(w * 0.86, size * 30)), w: w, h: this.stage.clientHeight };
    g.focusX = w / 2;
    g.band = size * 4.5; g.soft = size * 1.2;   // the lighter window around the focus word
    g.colLeft = Math.round(g.focusX - g.line / 2);
    return g;
  };
  /* Break one paragraph into lines (lists of item indices). */
  F.linesOf = function (pi, g) {
    var key = pi + '|' + g.font + '|' + Math.round(g.line);
    if (this.cache[key]) return this.cache[key];
    this.measure = this.measure || document.createElement('canvas').getContext('2d');
    this.measure.font = g.font;
    var idx = this.paras[pi].idx, lines = [], cur = [], x = 0, sp = this.widthOf(' ');
    for (var k = 0; k < idx.length; k++) {
      var wd = this.widthOf(this.items[idx[k]].w);
      if (cur.length && x + sp + wd > g.line) { lines.push(cur); cur = []; x = 0; }
      x += (cur.length ? sp : 0) + wd; cur.push(idx[k]);
    }
    if (cur.length) lines.push(cur);
    return (this.cache[key] = lines);
  };
  /* The lines around the current one: [{ idx:[...], head:bool } | { gap:true }], with the index of the current line. */
  F.window = function (wi, g) {
    var pi = this.paraAt[this.items[wi].p], lines = this.linesOf(pi, g), li = 0;
    for (var k = 0; k < lines.length; k++) if (lines[k].indexOf(wi) >= 0) { li = k; break; }
    var self = this;
    function rowsOf(pIndex) {
      return self.linesOf(pIndex, g).map(function (l) { return { idx: l, head: !!self.items[l[0]].h, p: pIndex }; });
    }
    var before = rowsOf(pi).slice(0, li), after = rowsOf(pi).slice(li + 1);
    for (var p = pi - 1; p >= 0 && before.length < ABOVE; p--) before = rowsOf(p).concat([{ gap: true }], before);
    for (var q = pi + 1; q < this.paras.length && after.length < BELOW; q++) after = after.concat([{ gap: true }], rowsOf(q));
    before = before.slice(-ABOVE); after = after.slice(0, BELOW);
    return { rows: before.concat([rowsOf(pi)[li]], after), cur: before.length, key: pi + ':' + li };
  };

  F.row = function (r, k, cur, g) {
    var d = document.createElement('div');
    d.className = 'frow' + (r.gap ? ' gap' : '') + (r.head ? ' head' : '') + (k === cur ? ' cur' : '');
    // The line you're reading is 30% larger; the lines around it make room for it.
    var rel = k - cur, big = rel === 0, h = big ? Math.round(g.lh * BIG) : g.lh;
    var extra = big ? 0 : (rel > 0 ? 1 : -1) * g.lh * (BIG - 1) / 2;
    d.style.top = Math.round(g.h / 2 + rel * g.lh + extra - h / 2) + 'px';
    d.style.height = h + 'px'; d.style.lineHeight = h + 'px';
    if (big) d.style.fontSize = BIG + 'em';
    d.style.left = g.colLeft + 'px';
    d.dataset.k = k - cur;
    if (r.gap) return d;
    var self = this;
    r.idx.forEach(function (i, n) {
      if (n) d.appendChild(document.createTextNode(' '));
      var s = document.createElement('span'); s.textContent = self.items[i].w; s.dataset.i = i; d.appendChild(s);
    });
    return d;
  };

  /* Show word `wi` at the focus point. `ms` is how long it stays, for the slide speed. */
  F.show = function (wi, ms) {
    var it = this.items[wi];
    if (!it || it.t !== 'w' || !this.paras) { this.hide(); return; }
    var wasHidden = this.el.hidden;
    this.el.hidden = false;
    var g = this.geometry();
    if (g.w !== this.lastW) { this.cache = {}; this.lastW = g.w; this.lineKey = null; }
    this.stage.style.setProperty('--flh', Math.round(g.lh * BIG) + 'px');
    var win = this.window(wi, g);
    var slide = Math.max(60, Math.min(160, (ms || 200) * 0.45));
    if (win.key !== this.lineKey) {
      var prev = this.lineKey; this.lineKey = win.key;
      var frag = document.createDocumentFragment(), self = this;
      win.rows.forEach(function (r, k) { frag.appendChild(self.row(r, k, win.cur, g)); });
      this.rows.replaceChildren(frag);
      this.curRow = this.rows.children[win.cur];
      this.curSpan = null;
      // Moving on to the next line: slide the page up, fade the other lines in, or just switch.
      var forward = prev && !wasHidden && this.lastWi != null && wi > this.lastWi;
      this.rows.style.transition = 'none'; this.rows.style.transform = 'none';
      if (forward && this.opt.change === 'slide') {
        this.rows.style.transform = 'translateY(' + g.lh + 'px)';
        void this.rows.offsetWidth; this.rows.style.transition = 'transform ' + Math.round(slide * 1.4) + 'ms ease-out'; this.rows.style.transform = 'none';
      } else if (forward && this.opt.change === 'fade') {
        // The line you read appears at once; only the lines around it fade in.
        var others = Array.prototype.filter.call(this.rows.children, function (r) { return !r.classList.contains('cur'); });
        others.forEach(function (r) { r.style.transition = 'none'; r.style.opacity = '0'; });
        void this.rows.offsetWidth;
        others.forEach(function (r) { r.style.transition = 'opacity 220ms ease-out'; r.style.opacity = ''; });
      }
      this.curRow.style.transition = 'none';
      // Where each word sits in its row (for dimming by distance from the focus point).
      Array.prototype.forEach.call(this.rows.querySelectorAll('.frow > span'), function (sp) { sp._cx = sp.offsetLeft + sp.offsetWidth / 2; sp._l = sp.offsetLeft; sp._r = sp.offsetLeft + sp.offsetWidth; });
      // Strong dimming also softens the other lines, so they're shapes rather than words.
      var bl = Math.max(0, (this.opt.dim - 0.35) * 4) + (this.opt.blur ? 1 : 0);
      Array.prototype.forEach.call(this.rows.children, function (r) {
        var px = bl * (0.8 + 0.25 * Math.abs(+r.dataset.k || 0));
        r.style.filter = px > 0.05 && !r.classList.contains('cur') ? 'blur(' + px.toFixed(2) + 'px)' : '';
      });
    } else {
      // Words replace each other at the focus point: the line jumps, it doesn't glide.
      this.curRow.style.transition = 'none';
    }
    this.lastWi = wi;
    // Mark the current word, with its focus letter.
    if (this.curSpan) { this.curSpan.textContent = this.curSpan.dataset.w; this.curSpan.className = ''; }
    var span = this.curRow.querySelector('[data-i="' + wi + '"]');
    if (!span) return;
    span.dataset.w = it.w;
    var pv = A.pivot(it.w);
    var l = document.createElement('span'), p = document.createElement('span'), r = document.createElement('span');
    l.textContent = pv.c.slice(0, pv.k).join(''); p.textContent = pv.c[pv.k] || ''; p.className = 'fp';
    r.textContent = pv.c.slice(pv.k + 1).join('');
    span.replaceChildren(l, p, r); span.className = 'on';
    this.curSpan = span;
    // Slide the line so the focus letter sits on the focus point.
    var px = p.offsetLeft + p.offsetWidth / 2;   // the row is the offset parent of every span in it
    var shift = Math.round(g.focusX - g.colLeft - px);
    this.curRow.style.transform = 'translateX(' + shift + 'px)';
    this.dimAll(g, shift, wi);
  };
  /*
   * A spotlight on the focus point: words fade with distance from it, along the line and
   * across lines. Words already read fade a little more than the ones still to come.
   */
  F.dimAll = function (g, shift, wi) {
    var d = Math.max(0, Math.min(1, this.opt.dim)), half = Math.max(120, g.w / 2);
    var reach = 0.65 - 0.5 * d;            // how far from the focus point text stays visible
    Array.prototype.forEach.call(this.rows.children, function (row) {
      var k = +row.dataset.k || 0, cur = k === 0, x0 = g.colLeft + (cur ? shift : 0);
      Array.prototype.forEach.call(row.children, function (sp) {
        if (sp.className === 'on') { sp.style.opacity = ''; return; }
        var i = +sp.dataset.i, dx = Math.min(1.5, Math.abs(x0 + (sp._cx || 0) - g.focusX) / half), a;
        if (cur) {
          a = (0.8 - 0.95 * d) * Math.exp(-dx / reach);
          // A fixed-width window either side of the focus point stays a little lighter,
          // however many words fall inside it.
          var gap = Math.max(0, x0 + (sp._l || 0) - g.focusX, g.focusX - (x0 + (sp._r || 0)));
          var inBand = gap <= g.band ? 1 : Math.max(0, 1 - (gap - g.band) / g.soft);
          a = Math.max(a, (0.34 - 0.18 * d) * inBand);
        }
        else a = (0.45 - 0.53 * d) * Math.exp(-dx / (reach * 1.3)) * Math.pow(0.8, Math.abs(k) - 1);
        if (i < wi) a *= 1 - 0.4 * d;     // already read
        sp.style.opacity = Math.max(0.03, Math.min(0.95, a)).toFixed(3);
      });
    });
  };
})(window.Absorber = window.Absorber || {});
