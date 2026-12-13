/* AI Absorber Beta — absorb faster.
 *
 * Turns parsed words into display units for the reader, each with its own timing:
 *  1. Per-word timing: common words faster, rare words, names and numbers slower
 *     (rank in the top-30,000 word lists for English / Russian). Normalised so the
 *     average speed still matches the wpm setting.
 *  2. Phrase mode: 2–3 words per view (~13 characters), split at punctuation, never
 *     separating a short function word ("the", "в") from the word after it.
 *  3. Importance pacing: key sentences slower, filler faster.
 *     Basic = on-device cues (numbers, negations, conclusions, first sentence of a paragraph,
 *     filler phrases). AI = scores from the user's model, plus a short summary of what's ahead.
 *
 * A unit: { t:'w', w, h, p, s, o, n, i0, i1, m, imp }  (i0..i1 = word items it covers,
 * m = time in multiples of 60000/wpm). Blocks pass through unchanged with i0 = i1.
 */
(function (A) {
  'use strict';
  var FREQ = {}, LOADING = {};
  var LETTER = /\p{L}/u;

  var FUNC = {
    en: 'a an the of to in on at for with by from and or but as is are was were be been it its this that these those not no i you he she we they my your his her our their than then so if into over under about up out do does did has have had will would can could should may might just very also'.split(' '),
    ru: 'в во на и с со по к ко за от о об обо из у для а но что как не ни же ли бы то это его её ее их мы вы он она оно они я ты при до без под над про через или да уже ещё еще так там тут вот все всё был была были'.split(' ')
  };
  /* Lead-in words: articles and prepositions that belong with the word after them. */
  var LEAD = {
    en: 'a an the of to in on at for with by from into onto over under about than'.split(' '),
    ru: 'в во на с со к ко по о об обо из у за от для без при до под над про через не ни'.split(' ')
  };
  var CUES = {
    key: /\b(important|key|must|critical|essential|therefore|thus|in conclusion|result(s|ed)?|means|decid(e|ed|ion)|recommend|warning|deadline)\b|важн|главн|необходим|следовательно|итак|поэтому|вывод|результат|решени|рекоменд|внимание|срок/i,
    filler: /\b(for example|for instance|in other words|as (we|I) (mentioned|said)|basically|of course|it is worth noting|needless to say|as you can see|that said)\b|например|другими словами|как уже (говорил|сказан|упомина)|в общем|конечно|стоит отметить|само собой/i,
    neg: /\b(not|no|never|none|nothing|without|cannot|can't|won't|don't|doesn't|isn't)\b|(^|[\s«"(])(не|нет|никогда|ничего|без|нельзя)(?=[\s,.!?»")]|$)/i,
    num: /\d/
  };

  A.langOf = function (items) {
    var cyr = 0, lat = 0, seen = 0;
    for (var i = 0; i < items.length && seen < 3000; i++) {
      var w = items[i].w; if (!w) continue; seen++;
      if (/[Ѐ-ӿ]/.test(w)) cyr++; else if (/[A-Za-z]/.test(w)) lat++;
    }
    return cyr > lat ? 'ru' : 'en';
  };

  A.loadFreq = function (lang) {
    if (FREQ[lang]) return Promise.resolve(FREQ[lang]);
    if (LOADING[lang]) return LOADING[lang];
    LOADING[lang] = fetch('data/freq-' + lang + '.txt')
      .then(function (r) { return r.ok ? r.text() : ''; })
      .catch(function () { return ''; })
      .then(function (t) {
        var m = new Map();
        t.split('\n').forEach(function (w, i) { if (w) m.set(w, i); });
        FREQ[lang] = m; return m;
      });
    return LOADING[lang];
  };

  /* Rank of a word in the loaded lists (0 = most common); 30000 if not there or not loaded. */
  // Extra time on the first word of a sentence / paragraph, in words at your speed
  // (at 450 wpm: about 0.1 s and 0.25 s).
  var SENT_LEAD = 0.75, PARA_LEAD = 1.9;
  // A smaller moment where a new clause starts without a comma ("...the report that...",
  // "...because..."): readers pause at clause boundaries, and RSVP studies found these
  // pauses make it easier to follow (Castelhano & Muter 2001).
  var CLAUSE_LEAD = 0.4;
  var KEY_LEAD = 1.1;   // about 0.15 s more at 450 wpm (a key term shows for roughly twice as long)
  var CLAUSE = {
    en: 'that which who whom whose because although though while whereas when whenever if unless since until but where after before once'.split(' '),
    ru: 'что который которая которое которые которого которой которых которым которыми котором чтобы потому поскольку хотя когда если пока но а где после прежде'.split(' ')
  };

  A.freqRank = function (w) {
    var best = 30000;
    Object.keys(FREQ).forEach(function (l) { var r = FREQ[l].get(w); if (r != null && r < best) best = r; });
    return best;
  };

  function core(w) { return w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); }

  /* Frequency factor for one word (before normalisation). */
  function freqFactor(it, prevSameSentence, map) {
    var w = it.w, c = core(w);
    if (!c || !LETTER.test(c)) return 1;
    if (/\d/.test(c)) return 1.15;
    var r = map.get(c);
    if (r == null && c.indexOf('ё') >= 0) r = map.get(c.replace(/ё/g, 'е'));
    if (r == null) {
      // Not in the top 30,000: a name if capitalised mid-sentence, otherwise a rare word.
      var cap = /^[^\p{L}]*\p{Lu}/u.test(w);
      return cap && prevSameSentence ? 1.2 : 1.3;
    }
    return r < 100 ? 0.75 : r < 1000 ? 0.9 : r < 5000 ? 1 : r < 15000 ? 1.12 : 1.22;
  }

  /* Basic importance from on-device cues: 1 = skim, 2 = normal, 3 = key. */
  function basicImportance(text, firstInPara, heading) {
    if (heading) return 3;
    var s = 2;
    if (CUES.num.test(text) || CUES.neg.test(text) || CUES.key.test(text) || firstInPara) s = 3;
    else if (CUES.filler.test(text)) s = 1;
    return s;
  }
  var IMP_FACTOR = { 1: 0.72, 2: 1, 3: 1.2 };

  /* Build display units from parsed items.
   * opt: { chunks, adaptive, importance: 'off'|'basic'|'ai', aiScores: {s: 1..3}, lang, final } */
  A.buildUnits = function (items, opt) {
    opt = opt || {};
    var lang = opt.lang || A.langOf(items);
    var map = opt.adaptive && FREQ[lang] ? FREQ[lang] : null;
    var func = FUNC[lang] || FUNC.en, lead = LEAD[lang] || LEAD.en;
    var LIMIT = 13;

    // Sentences: text, first-in-paragraph, heading, complete?
    var sent = {}, order = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.t !== 'w') continue;
      var x = sent[it.s];
      if (!x) { x = sent[it.s] = { words: [], first: i === 0 || items[i - 1].p !== it.p, h: it.h, last: i }; order.push(it.s); }
      x.words.push(it.w); x.last = i;
    }
    var lastIdx = items.length - 1;
    function importance(s) {
      if (opt.importance === 'ai' && opt.aiScores && opt.aiScores[s]) return opt.aiScores[s];
      if (opt.importance === 'off') return 2;
      var x = sent[s];
      // A sentence still being written gets a neutral score until it's complete.
      if (!opt.final && x.last === lastIdx) return 2;
      return basicImportance(x.words.join(' '), x.first, x.h);
    }

    // Per-word factors, with frequency normalised to an average of 1.
    var f = new Array(items.length), sum = 0, cnt = 0;
    for (i = 0; i < items.length; i++) {
      it = items[i];
      if (it.t !== 'w') continue;
      var prev = items[i - 1];
      var base = A.wordFactor(it, prev);
      var ff = map ? freqFactor(it, prev && prev.t === 'w' && prev.s === it.s, map) : 1;
      f[i] = { base: base, ff: ff };
      sum += ff; cnt++;
    }
    var norm = cnt ? sum / cnt : 1;

    // Words that should always be shown on their own: long (10+ letters) or rare.
    function complex(it) {
      var c = core(it.w);
      if (!c || /^\d/.test(c)) return false;
      if (Array.from(c).length >= 10) return true;
      if (map) { var r = map.get(c); if (r == null && c.indexOf('ё') >= 0) r = map.get(c.replace(/ё/g, 'е')); return r == null || r >= 15000; }
      return false;
    }
    function isFunc(w) { var c = core(w); return func.indexOf(c) >= 0 && c.length <= 4; }
    function isLead(w) { return lead.indexOf(core(w)) >= 0 && !/[,;:.!?…—–)»"”]$/.test(w); }

    var units = [];
    i = 0;
    while (i < items.length) {
      it = items[i];
      if (it.t !== 'w') { units.push(Object.assign({}, it, { i0: i, i1: i })); i++; continue; }
      // A heading is shown whole, as a title card, with a moment to take it in.
      if (it.h) {
        var e = i, ht = it.w, hm = 0;
        while (items[e + 1] && items[e + 1].t === 'w' && items[e + 1].h && items[e + 1].p === it.p) { e++; ht += ' ' + items[e].w; }
        for (var q = i; q <= e; q++) hm += f[q].base * (f[q].ff / norm);
        units.push({ t: 'w', title: true, w: ht, h: it.h, p: it.p, s: it.s, o: it.o, n: it.n, i0: i, i1: e, m: hm + 5, imp: 2 });
        i = e + 1; continue;
      }
      var j = i, text = it.w, content = isFunc(it.w) ? 0 : 1;
      if (opt.chunks && !complex(it)) {
        while (true) {
          var cur = items[j].w;
          var nx = items[j + 1];
          // Numbers written with space groups ("40 000") always stay together.
          var numGroup = nx && nx.t === 'w' && /\d$/.test(cur) && /^\d{3}(?!\d)/.test(nx.w);
          if (/[,;:.!?…—–)»"”]$/.test(cur) && !numGroup) break;
          if (!nx) { if (!opt.final) j = -1; break; }  // can't decide yet while streaming
          if (nx.t !== 'w' || nx.s !== it.s || nx.p !== it.p || nx.h !== it.h) break;
          if (numGroup) { text += ' ' + nx.w; j++; continue; }
          if (j - i >= 1) break;                                    // two words per view at most
          // Don't take the first part of a spaced number ("40" of "40 000"); it goes with the rest.
          var nx2 = items[j + 2];
          if (/\d$/.test(nx.w) && nx2 && nx2.t === 'w' && /^\d{3}(?!\d)/.test(nx2.w)) break;
          if (complex(nx)) break;                                   // long or rare words stand alone
          var nxContent = isFunc(nx.w) ? 0 : 1;
          if (content + nxContent > 2) break;                       // at most two real words per view
          var len = text.length + 1 + nx.w.length;
          if (len > LIMIT && !(isLead(cur) && len <= LIMIT + 2)) break;   // a lead-in word may glue on, only a little over
          text += ' ' + nx.w; j++; content += nxContent;
        }
        if (j < 0) break;
        // Don't end a phrase on a lead-in word that belongs with what follows ("office in | the city").
        // Only lead-in words move, and the phrase keeps at least its first word.
        while (j > i && isLead(items[j].w)) {
          var after = items[j + 1];
          if (!after || after.t !== 'w' || after.s !== items[j].s || complex(after)) break;  // a long word stands alone anyway
          j--; text = text.slice(0, text.lastIndexOf(' '));
        }
      }
      var m = 0;
      for (var k = i; k <= j; k++) m += f[k].base * (f[k].ff / norm);
      var imp = importance(it.s);
      m *= IMP_FACTOR[imp];
      units.push({ t: 'w', w: text, h: it.h, p: it.p, s: it.s, o: it.o, n: it.n, i0: i, i1: j, m: m, imp: imp });
      i = j + 1;
    }
    // Keep the average at the speed you set: pauses at commas, full stops and new
    // paragraphs, and longer looks at rare words, are paid for by quicker common words.
    var total = 0, count = 0;
    // Title cards keep their own time, like code and images.
    // A fixed moment at the start of each sentence, a little more for a new paragraph.
    // It's part of your speed budget: the rest of the words share the difference.
    var extra = 0;
    markKeys(units, items, lang);
    units.forEach(function (u) {
      u.lead = 0;
      if (u.t !== 'w' || u.title || u.h) return;
      var w = items[u.i0], pw = items[u.i0 - 1];
      if (!pw || pw.t !== 'w' || pw.p !== w.p) u.lead = PARA_LEAD;
      else if (pw.s !== w.s) u.lead = SENT_LEAD;
      else if (!/[,;:—–-]$/.test(pw.w) && clauseStart(items, u.i0, lang)) u.lead = CLAUSE_LEAD;
      // Key terms carry the meaning and look different: give the brain time to take them in.
      if (u.key) u.lead += KEY_LEAD;
      extra += u.lead;
    });
    units.forEach(function (u) { if (u.t === 'w' && !u.title) { total += u.m; count += u.i1 - u.i0 + 1; } });
    if (total > 0) {
      var k = Math.max(0.5, count - extra) / total;
      // ...but never flash a word too fast to see.
      units.forEach(function (u) { if (u.t === 'w' && !u.title) u.m = Math.max(u.m * k, 0.6 * (u.i1 - u.i0 + 1)) + u.lead; });
    }
    // A short breath after a heading, before the new chapter starts (not taken from your speed).
    units.forEach(function (u, n) {
      var nx = units[n + 1];
      if (u.t === 'w' && u.h && !u.title && (!nx || !nx.h)) u.m += 3;
    });
    return units;
  };

  /* A clause word, at least 4 words into its sentence. */
  function clauseStart(items, i, lang) {
    var w = core(items[i].w).toLowerCase(), list = CLAUSE[lang] || CLAUSE.en;
    if (list.indexOf(w) < 0) return false;
    var n = 0, s = items[i].s;
    for (var j = i - 1; j >= 0 && n < 4; j--) { if (items[j].t !== 'w' || items[j].s !== s) break; n++; }
    return n >= 4;
  }

  /*
   * Key terms, shown in their own colour: numbers, names and rare content words.
   * Cueing the important words helps memory and understanding (signaling; instructor
   * highlighting g = 0.44 in Ponce et al.'s meta-analysis) as long as it stays sparse,
   * so at most one per sentence and about one word in twelve.
   */
  function markKeys(units, items, lang) {
    var best = {}, words = 0;
    units.forEach(function (u, n) {
      u.key = false;
      if (u.t !== 'w' || u.title || u.h) return;
      for (var i = u.i0; i <= u.i1; i++) {
        var it = items[i], c = String(it.w).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), lc = c.toLowerCase(), sc = 0;
        words++;
        if (c.length < 2 || (FUNC[lang] || FUNC.en).indexOf(lc) >= 0) continue;
        var pw = items[i - 1], first = !pw || pw.t !== 'w' || pw.s !== it.s;
        if (/\d/.test(c)) sc = 3;
        else if (!first && /^\p{Lu}/u.test(c) && c !== c.toUpperCase()) sc = 2.5;            // a name
        else if (c.length >= 4 && c === c.toUpperCase() && /\p{L}/u.test(c)) sc = 2.2;      // an acronym
        else if (c.length >= 6 && FREQ[lang] && A.freqRank(lc) > 12000) sc = 1.5 + Math.min(1, (A.freqRank(lc) - 12000) / 18000);
        if (CUES.key.test(it.w)) sc += 0.5;
        if (sc > 0 && (!best[it.s] || sc > best[it.s].sc)) best[it.s] = { sc: sc, n: n };
      }
    });
    var picks = Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return b.sc - a.sc; });
    picks.slice(0, Math.max(1, Math.round(words / 12))).forEach(function (p) { if (p.sc >= 1.5) units[p.n].key = true; });
  }

  /* Index of the unit containing word item wi. */
  A.unitOf = function (units, wi) {
    var lo = 0, hi = units.length - 1;
    if (hi < 0) return 0;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (units[mid].i0 <= wi) lo = mid; else hi = mid - 1; }
    return lo;
  };

  /* ---------- AI: importance scores + summary of what's ahead ---------- */
  A.aiAnalyze = function (items, fromS, llm, wantSummary, maxWords) {
    maxWords = maxWords || 2500;
    var lines = [], words = 0, lastS = fromS, curS = null, buf = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.t !== 'w' || it.s < fromS) continue;
      if (it.s !== curS) {
        if (buf.length) { lines.push('[' + curS + '] ' + buf.join(' ')); lastS = curS; }
        if (words >= maxWords) { buf = []; break; }
        curS = it.s; buf = [];
      }
      buf.push(it.w); words++;
    }
    if (buf.length) { lines.push('[' + curS + '] ' + buf.join(' ')); lastS = curS; }
    if (!lines.length) return Promise.resolve({ scores: {}, summary: [], toS: fromS });
    var prompt = 'Rate each numbered sentence below for how important it is to understanding the text:\n' +
      '3 = key point, fact, number, decision or conclusion\n2 = normal\n1 = filler, repetition, example or aside that can be skimmed\n' +
      (wantSummary ? 'Also summarise these sentences in at most 3 short bullet points, in the same language as the text.\n' : '') +
      'Reply with JSON only, no prose: {"summary": ["..."], "scores": {"<number>": 1|2|3}}\n\n' + lines.join('\n');
    var out = '';
    return A.streamChat({
      provider: llm.provider, base: llm.base, key: llm.key, model: llm.model, maxTokens: 4096,
      system: 'You help a speed-reading app decide pacing. Answer with compact JSON only.',
      messages: [{ role: 'user', content: prompt }], onText: function (t) { out += t; }
    }).then(function () {
      var a = out.indexOf('{'), b = out.lastIndexOf('}');
      var j = JSON.parse(out.slice(a, b + 1));
      var scores = {};
      Object.keys(j.scores || {}).forEach(function (k) { var v = +j.scores[k]; if (v >= 1 && v <= 3) scores[+k] = v; });
      return { scores: scores, summary: (j.summary || []).filter(function (x) { return typeof x === 'string'; }).slice(0, 3), toS: lastS };
    });
  };
})(window.Absorber = window.Absorber || {});
