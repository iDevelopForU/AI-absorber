/*
 * Moving text (Beta 2).
 * The focus point stays fixed. The page sits around it as normal lines; the line being read
 * slides left word by word so the current word's focus letter lands on the focus point.
 * When a line ends, the next line rises into its place. Lines above and below stay visible.
 */
(function (A) {
  var ABOVE = 2, BELOW = 3;

  A.Flow = function (stage) {
    this.stage = stage;
    var el = this.el = document.createElement('div');
    el.className = 'flow'; el.hidden = true; el.setAttribute('aria-hidden', 'true');
    this.rows = document.createElement('div'); this.rows.className = 'flowrows';
    el.appendChild(this.rows);
    stage.appendChild(el);
    this.items = []; this.paras = null; this.cache = {};
    this.lineKey = null; this.curSpan = null; this.measure = null; this.lastW = 0;
  };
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
    d.style.top = Math.round(g.h / 2 + (k - cur) * g.lh - g.lh / 2) + 'px';
    d.style.height = g.lh + 'px'; d.style.lineHeight = g.lh + 'px';
    d.style.left = g.colLeft + 'px';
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
    this.stage.style.setProperty('--flh', g.lh + 'px');
    var win = this.window(wi, g);
    var slide = Math.max(60, Math.min(160, (ms || 200) * 0.45));
    if (win.key !== this.lineKey) {
      var prev = this.lineKey; this.lineKey = win.key;
      var frag = document.createDocumentFragment(), self = this;
      win.rows.forEach(function (r, k) { frag.appendChild(self.row(r, k, win.cur, g)); });
      this.rows.replaceChildren(frag);
      this.curRow = this.rows.children[win.cur];
      this.curSpan = null;
      // The next line rises into place (only when moving forward to the next line).
      var forward = prev && !wasHidden && this.lastWi != null && wi > this.lastWi;
      this.rows.style.transition = 'none';
      this.rows.style.transform = forward ? 'translateY(' + g.lh + 'px)' : 'none';
      if (forward) { void this.rows.offsetWidth; this.rows.style.transition = 'transform ' + Math.round(slide * 1.4) + 'ms ease-out'; this.rows.style.transform = 'none'; }
      this.curRow.style.transition = 'none';
    } else {
      this.curRow.style.transition = 'transform ' + Math.round(slide) + 'ms ease-out';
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
    this.curRow.style.transform = 'translateX(' + Math.round(g.focusX - g.colLeft - px) + 'px)';
  };
})(window.Absorber = window.Absorber || {});
