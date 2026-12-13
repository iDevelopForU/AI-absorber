/*
 * Study mode (Beta 2): overview first, check questions and a recap after each part,
 * and reading speed that follows how well you're understanding.
 * Uses your AI model when one is set up; otherwise builds simpler versions here.
 */
(function (A) {
  var MIN_WORDS = 250, BLOCK_WORDS = 1200;

  /* Split a document into parts: by headings, or about every 1,200 words at a paragraph break. */
  A.studySections = function (items) {
    var secs = [], cur = null, words = 0;
    function start(i, title) { cur = { i0: i, i1: i, title: title || '', words: 0, body: 0 }; secs.push(cur); }
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.t !== 'w') { if (cur) cur.i1 = i; continue; }
      var newPara = i > 0 && items[i - 1].p !== it.p;
      if (it.h && it.h <= 2 && (newPara || !cur)) {
        var t = [], j = i;
        while (j < items.length && items[j].t === 'w' && items[j].p === it.p) { t.push(items[j].w); j++; }
        if (cur && cur.body === 0) cur.title = t.join(' ');   // a title straight after a title: the closer one names the part
        else start(i, t.join(' '));
      } else if (!cur || (newPara && cur.body >= BLOCK_WORDS && !it.h)) start(i, '');
      cur.i1 = i; cur.words++; if (!it.h) cur.body++;
    }
    // Merge parts too short to quiz into the next one (or the previous, at the end).
    var out = [];
    secs.forEach(function (s) {
      var last = out[out.length - 1];
      if (last && last.words < MIN_WORDS) { last.i1 = s.i1; last.words += s.words; if (!last.title) last.title = s.title; }
      else out.push(s);
    });
    if (out.length > 1 && out[out.length - 1].words < MIN_WORDS) { var e = out.pop(); out[out.length - 1].i1 = e.i1; out[out.length - 1].words += e.words; }
    out.forEach(function (s, n) { s.n = n; if (!s.title) s.title = 'Part ' + (n + 1); });
    return out;
  };

  /* Plain text of a part, one sentence per line (capped for the AI). */
  A.studyText = function (items, sec, cap, noHeads) {
    var lines = [], cur = [], s = null, chars = 0;
    for (var i = sec.i0; i <= sec.i1 && chars < (cap || 12000); i++) {
      var it = items[i];
      if (it.t !== 'w' || (noHeads && it.h)) continue;
      if (it.s !== s && cur.length) { lines.push(cur.join(' ')); chars += lines[lines.length - 1].length; cur = []; }
      s = it.s; cur.push(it.w);
    }
    if (cur.length) lines.push(cur.join(' '));
    return lines;
  };

  function ask(llm, system, prompt) {
    var out = '';
    return A.streamChat({
      provider: llm.provider, base: llm.base, key: llm.key, model: llm.model, maxTokens: 2048,
      system: system, messages: [{ role: 'user', content: prompt }], onText: function (t) { out += t; }
    }).then(function () {
      var a = out.indexOf('{'), b = out.lastIndexOf('}');
      return JSON.parse(out.slice(a, b + 1));
    });
  }
  var SYS = 'You help a speed-reading app check understanding. Write in the same language as the text. Answer with compact JSON only.';
  function strings(x, n) { return (Array.isArray(x) ? x : []).filter(function (s) { return typeof s === 'string' && s.trim(); }).slice(0, n); }
  function cleanQs(qs) {
    return (Array.isArray(qs) ? qs : []).map(function (q) {
      var o = strings(q && q.options, 4), a = +(q && q.answer);
      if (!q || typeof q.q !== 'string' || o.length < 3 || !(a >= 0 && a < o.length)) return null;
      return { q: q.q, options: o, answer: a, why: typeof q.why === 'string' ? q.why : '' };
    }).filter(Boolean).slice(0, 3);
  }

  /* Overview before reading: 3-5 points. */
  A.studyOverviewAI = function (llm, outline) {
    return ask(llm, SYS, 'Here is the outline of a text (part titles and their opening sentences). Give a short overview a reader should know before reading it: 3 to 5 bullet points, each under 20 words.\n' +
      'Reply as JSON: {"points": ["..."]}\n\n' + outline).then(function (j) {
      var p = strings(j.points, 5); if (!p.length) throw new Error('empty overview'); return { points: p };
    });
  };
  /* After a part: recap and 2-3 multiple-choice questions on its main points. */
  A.studyCheckAI = function (llm, title, lines) {
    return ask(llm, SYS, 'A reader just speed-read the part below' + (title ? ' ("' + title + '")' : '') + '. Write:\n' +
      '- "recap": the 3 main points, each under 18 words\n' +
      '- "questions": 2 or 3 multiple-choice questions on the main points (not trivia), each with 4 options, the index of the right one, and a one-line "why"\n' +
      'Reply as JSON: {"recap": ["..."], "questions": [{"q": "...", "options": ["...","...","...","..."], "answer": 0, "why": "..."}]}\n\n' + lines.join('\n')
    ).then(function (j) {
      var r = { recap: strings(j.recap, 3), questions: cleanQs(j.questions) };
      if (!r.recap.length && !r.questions.length) throw new Error('empty check');
      return r;
    });
  };

  /* ---- Without AI: an outline, the key sentences, and fill-in-the-gap questions ---- */
  A.studyOverviewLocal = function (items, secs) {
    var titled = secs.filter(function (s) { return !/^Part \d+$/.test(s.title); });
    if (titled.length >= 2) return { points: titled.slice(0, 6).map(function (s) { return s.title; }), outline: true };
    var lines = A.studyText(items, { i0: 0, i1: items.length - 1 }, 3000);
    return { points: lines.slice(0, 3).map(function (l) { return l.length > 140 ? l.slice(0, 137) + '…' : l; }) };
  };
  function score(line) {
    var w = line.split(/\s+/), s = 0;
    if (/\d/.test(line)) s += 2;
    w.forEach(function (x) {
      var c = x.replace(/[^\p{L}\p{N}]/gu, '');
      if (c.length >= 8) s += 0.6;
      if (/^\p{Lu}/u.test(c)) s += 0.3;
      if (A.freqRank) { var r = A.freqRank(c.toLowerCase()); if (r > 8000) s += 0.6; }
    });
    return s / Math.sqrt(Math.max(4, w.length)) + (w.length < 6 || w.length > 40 ? -2 : 0);
  }
  A.studyCheckLocal = function (items, sec) {
    var lines = A.studyText(items, sec, 20000, true);   // headings make poor questions
    var ranked = lines.map(function (l, i) { return { l: l, i: i, s: score(l) }; }).sort(function (a, b) { return b.s - a.s; });
    var seenL = {};
    ranked = ranked.filter(function (x) { var k = x.l.toLowerCase(); if (seenL[k]) return false; seenL[k] = 1; return true; });
    var recap = ranked.slice(0, 3).sort(function (a, b) { return a.i - b.i; }).map(function (x) { return x.l.length > 160 ? x.l.slice(0, 157) + '…' : x.l; });
    // Gap questions: hide a number or a key word in a key sentence; wrong options come from the same part.
    var pool = [], seen = {};
    lines.join(' ').split(/\s+/).forEach(function (x) {
      var c = x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (c.length >= 5 && !seen[c.toLowerCase()]) { seen[c.toLowerCase()] = 1; pool.push(c); }
    });
    var nums = pool.filter(function (c) { return /\d/.test(c); }), words = pool.filter(function (c) { return !/\d/.test(c); });
    var questions = [], used = {};
    for (var k = 0; k < ranked.length && questions.length < 2; k++) {
      var line = ranked[k].l, toks = line.split(/\s+/), best = -1, bs = 0;
      toks.forEach(function (t, n) {
        var c = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), v = 0;
        if (c.length < 4 || used[c.toLowerCase()]) return;
        if (/\d/.test(c)) v = 3; else v = c.length / 4 + (A.freqRank && A.freqRank(c.toLowerCase()) > 5000 ? 1.5 : 0);
        if (v > bs) { bs = v; best = n; }
      });
      if (best < 0) continue;
      var ans = toks[best].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      var same = /\d/.test(ans) ? nums : words;
      var wrong = same.filter(function (c) { return c.toLowerCase() !== ans.toLowerCase() && Math.abs(c.length - ans.length) <= 4; });
      if (/\d/.test(ans) && wrong.length < 3) {
        var n0 = parseFloat(ans.replace(/[^\d.]/g, '')) || 10;
        [0.5, 1.5, 2].forEach(function (f) { wrong.push(String(Math.round(n0 * f))); });
      }
      if (wrong.length < 3) continue;
      for (var m = wrong.length - 1; m > 0; m--) { var r = Math.floor(((m * 7919 + k * 31) % 997) / 997 * (m + 1)); var t2 = wrong[m]; wrong[m] = wrong[r]; wrong[r] = t2; }
      var opts = wrong.slice(0, 3), at = (k * 3 + line.length) % 4;
      opts.splice(at, 0, ans);
      used[ans.toLowerCase()] = 1;
      toks[best] = toks[best].replace(ans, '_____');
      questions.push({ q: 'Fill the gap: “' + toks.join(' ') + '”', options: opts, answer: at, why: '' });
    }
    return { recap: recap, questions: questions, local: true };
  };

  /* Speed follows understanding: all right +25 wpm, fewer than half right -25 wpm. */
  A.studySpeed = function (wpm, right, total) {
    if (!total) return wpm;
    if (right === total) return Math.min(900, wpm + 25);
    if (right / total < 0.5) return Math.max(250, wpm - 25);
    return wpm;
  };
})(window.Absorber = window.Absorber || {});
