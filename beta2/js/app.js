/* AI Absorber — UI wiring. */
(function (A) {
  'use strict';
  // Looks in the floating window too, since the reader can be moved there.
  var $ = function (id) { return document.getElementById(id) || (leftEl && leftEl.querySelector('#' + id)); };
  var leftEl = null;
  /* Stable and Beta share a website, so Beta keeps its own settings and Library. */
  var CHANNEL = window.ABSORBER_CHANNEL || 'stable';
  var KEY = CHANNEL === 'stable' ? 'absorber.' : 'absorber-' + CHANNEL + '.';
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  var BASES = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com/v1' };
  var DEF = { provider: 'anthropic', base: BASES.anthropic, model: 'claude-sonnet-5-5', key: '', remember: false,
    shape: true, blockMode: 'hold', rewind: true, wpm: 450, size: 'm',
    bridge: 'http://127.0.0.1:7717', bridgeOn: false, autoplayFeed: true, ocr: 'auto',
    chunks: true, flow: false, flowDim: 75, flowChange: 'fade', flowBlur: false, adaptive: true, importance: 'basic', aiSummary: true, gaze: false, gazeShow: false, gazeBack: 3, keys: true, peek: true, studyPre: true, studyRecall: true, study: false, studySpeed: true };
  var S = Object.assign({}, DEF, store.get(KEY + 'settings', {}));
  // v0.3 raised the default speed from 350 to 450 wpm; move people who never changed it.
  if (!S.v3) { if (S.wpm === 350) S.wpm = 450; S.v3 = true; }
  function saveSettings() { var c = Object.assign({}, S); if (!c.remember) c.key = ''; store.set(KEY + 'settings', c); }

  var DEMO = [
    '# How AI Absorber reads',
    'Prose arrives one word at a time. Your eyes stay on the green letter, so there is no scanning back and forth. Commas and full stops get a short pause, and long words stay on screen a little longer.',
    'Missed something? Tap the back button or press the left arrow to jump to the start of the sentence. Press it again to go one sentence further back. When you pause and resume, the reader replays the sentence you were in.',
    'Too slow or too fast? Use the plus and minus buttons, or the up and down arrow keys. Each step is 25 words per minute, and your speed is remembered.',
    'Code is different. Reading a function one word at a time is useless, so the whole block appears at once:',
    '```js\nconst reader = new Absorber.Reader({ wpm: 450 });\nreader.load(Absorber.parse(markdown));\nreader.play();\n```',
    'Tables are treated the same way. Here are the keys you can use:',
    '| Key | Action |\n|---|---|\n| Space | Play or pause |\n| ← / → | Previous or next sentence |\n| Shift + ← / → | One word back or forward |\n| ↑ / ↓ | Faster or slower |\n| Enter | Continue after a block |',
    'The full text sits alongside. Tap any word in it to jump there. You can paste an email or a Teams thread, open a PDF, EPUB or Word file, or ask a model and read the answer while it is still being written.'
  ].join('\n\n');

  /* ---------- elements ---------- */
  var stage = $('stage'), wordEl = $('word'), wl = wordEl.children[0], wp = wordEl.children[1], wr = wordEl.children[2];
  var blockEl = $('block'), blockBody = $('blockBody'), blockKind = $('blockKind'), ctx = $('context'), scrub = $('scrub');
  var hintEl = $('hint'), main = document.querySelector('.app');
  leftEl = document.querySelector('.left');

  /* ---------- state ---------- */
  var doc = { title: '', key: '', streaming: false };
  var spans = [], paraEls = {}, rendered = 0, lastOn = null, lastShown = null, docItems = [];
  /* Beta: the reader plays units (single words or phrases with their own timing) built from docItems. */
  var units = [], ai = { scores: {}, toS: -1, busy: false, failed: false };
  var freqReady = {};   // word lists that were already loaded when the current units were built
  function absorbOpts(final) {
    return { chunks: S.chunks && !S.flow, adaptive: S.adaptive, importance: S.importance, aiScores: ai.scores, final: final };
  }
  function build(final) { units = A.buildUnits(docItems, absorbOpts(final)); return units; }
  function wordIdx() { var u = units[reader.cur]; return u ? u.i0 : 0; }
  /* Rebuild after a setting changes, staying on the same word. */
  function rebuild() {
    if (!docItems.length) return;
    var wi = wordIdx(), was = reader.playing;
    build(!doc.streaming);
    reader.load(units, { start: A.unitOf(units, wi), streaming: !!doc.streaming });
    if (was) reader.play();
  }
  var history = [], controller = null;
  var live = { on: false, es: null, st: null, cur: null, ids: {}, got: {}, resync: {}, titles: {}, starts: [], url: '' };

  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
  function fmt(ms) { var s = Math.round(ms / 1000), m = Math.floor(s / 60); return m + ':' + String(s % 60).padStart(2, '0'); }
  var noticeTimer = 0;
  function notice(msg, ms, action) {
    var n = $('notice'); n.classList.remove('loading'); n.textContent = msg; n.hidden = false;
    if (action) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = action.label;
      b.addEventListener('click', function () { n.hidden = true; action.fn(); });
      n.appendChild(b);
    }
    clearTimeout(noticeTimer); noticeTimer = setTimeout(function () { n.hidden = true; }, ms || 4000);
  }
  /* Loading message with a progress bar. frac 0..1 fills the bar; leave it out for a moving bar. */
  function progress(msg, frac) {
    var n = $('notice');
    var t = n.querySelector('.ptext'), bar = n.querySelector('.pbar');
    if (!t || !bar) {
      n.textContent = '';
      n.appendChild(t = document.createElement('span')); t.className = 'ptext';
      n.appendChild(bar = document.createElement('span')); bar.className = 'pbar';
      bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
      bar.appendChild(document.createElement('i'));
    }
    t.textContent = msg; n.hidden = false; n.classList.add('loading');
    var known = typeof frac === 'number' && isFinite(frac);
    bar.classList.toggle('busy', !known);
    if (known) {
      var pc = Math.max(2, Math.min(100, Math.round(frac * 100)));
      bar.firstChild.style.width = pc + '%'; bar.setAttribute('aria-valuenow', String(pc));
    } else { bar.firstChild.style.width = ''; bar.removeAttribute('aria-valuenow'); }
    clearTimeout(noticeTimer); noticeTimer = setTimeout(function () { n.hidden = true; }, 180000);
  }
  function progressDone() { var n = $('notice'); n.hidden = true; n.classList.remove('loading'); n.textContent = ''; }
  /* Let the browser paint the bar before heavy synchronous work. */
  function paintThen(fn) { requestAnimationFrame(function () { setTimeout(fn, 0); }); }

  /* ---------- rendering ---------- */
  function setWord(w, h, key) {
    var pv = A.pivot(w || '');
    wordEl.classList.toggle('key', !!key && !h && S.keys);
    wl.textContent = pv.c.slice(0, pv.k).join('');
    wp.textContent = pv.c[pv.k] || '';
    wr.textContent = pv.c.slice(pv.k + 1).join('');
    wordEl.classList.toggle('head', !!h);
    A.fitWord(wordEl, anchor);
  }
  var anchor = A.ANCHOR.en;
  if (S.flowDimV !== 2) { S.flowDim = 75; S.flowDimV = 2; }   // stronger dimming became the default
  var flow = new A.Flow(stage);
  function flowOptions() {
    flow.setOptions({ dim: S.flowDim / 100, change: S.flowChange, blur: S.flowBlur });
    $('flowOpts').hidden = !S.flow;
  }
  function flowOff() { flow.hide(); stage.classList.remove('flowmode'); }
  if (window.ResizeObserver) { var wordRO = new ResizeObserver(function () { A.fitWord(wordEl, anchor); }); wordRO.observe(stage); }
  /* Images: img:N refers to the current document's stored images; web addresses load directly. */
  var imgUrls = {};
  function imgSrc(src) {
    var m = /^img:(\d+)$/.exec(src || '');
    if (m) {
      var b = doc.images && doc.images[+m[1]];
      if (!b) return '';
      return imgUrls[m[1]] || (imgUrls[m[1]] = URL.createObjectURL(b));
    }
    return /^(https?:|data:image\/)/i.test(src || '') ? src : '';
  }
  function resetImages(images) {
    Object.keys(imgUrls).forEach(function (k) { URL.revokeObjectURL(imgUrls[k]); });
    imgUrls = {}; doc.images = images || null;
  }
  function imageNode(it) {
    var fig = document.createElement('figure'); fig.className = 'img';
    var src = imgSrc(it.src);
    var cap = document.createElement('figcaption'); cap.textContent = it.alt || '';
    if (src) {
      var im = document.createElement('img'); im.alt = it.alt || 'Image'; im.decoding = 'async'; im.src = src;
      im.addEventListener('error', function () { im.remove(); cap.textContent = (it.alt ? it.alt + ' — ' : '') + 'image could not be loaded'; });
      fig.appendChild(im);
    } else cap.textContent = (it.alt ? it.alt + ' — ' : '') + 'image not available';
    if (cap.textContent) fig.appendChild(cap);
    return fig;
  }
  function blockNode(it) {
    if (it.kind === 'image') return imageNode(it);
    if (it.kind === 'code') {
      var pre = document.createElement('pre'), code = document.createElement('code');
      code.textContent = it.text; pre.appendChild(code); return pre;
    }
    var t = document.createElement('table');
    it.rows.forEach(function (r, ri) {
      var tr = t.insertRow();
      r.forEach(function (c) { var cell = document.createElement(ri === 0 ? 'th' : 'td'); cell.textContent = c; tr.appendChild(cell); });
    });
    return t;
  }
  function blockText(it) { return it.kind === 'image' ? (it.alt || '') : it.kind === 'code' ? it.text : it.rows.map(function (r) { return r.join('\t'); }).join('\n'); }

  function onShow(it, i) {
    if (S.study && reader.playing) studyTick(it);
    summaryOpen = false;
    lastShown = it;
    if (!it) { flowOff(); $('headTag').hidden = true; stage.classList.remove('headmode'); $('titleCard').hidden = true; stage.classList.remove('titlemode'); blockEl.hidden = true; wordEl.hidden = false; stage.classList.remove('blockmode'); setWord(''); return; }
    if (!(it && it.t === 'w' && S.flow && !it.title)) flowOff();
    // Headings read like the rest, in their own colour, with a small "New chapter" tag.
    var tag = $('headTag'), isHead = !!(it && it.t === 'w' && it.h);
    tag.hidden = !isHead;
    if (isHead) tag.textContent = it.h <= 1 ? 'New chapter' : it.h === 2 ? 'New section' : 'New topic';
    stage.classList.toggle('headmode', isHead);
    var tc = $('titleCard');
    tc.hidden = !(it.t === 'w' && it.title);
    stage.classList.toggle('titlemode', !tc.hidden);
    if (it.t === 'w' && it.title) {
      // New chapter or section: show the whole heading, marked as a fresh start.
      blockEl.hidden = true; wordEl.hidden = true; stage.classList.remove('blockmode');
      tc.querySelector('.tlabel').textContent = it.h <= 1 ? 'New chapter' : it.h === 2 ? 'New section' : 'New topic';
      tc.querySelector('.ttext').textContent = it.w;
      tc.classList.remove('in'); void tc.offsetWidth; tc.classList.add('in');
    } else if (it.t === 'w' && S.flow) {
      // Moving text: the line slides so this word lands on the focus point.
      blockEl.hidden = true; wordEl.hidden = true; stage.classList.remove('blockmode'); stage.classList.add('flowmode');
      if (flow.items !== docItems || flow.n !== docItems.length) { flow.reset(docItems); flow.n = docItems.length; }
      flow.show(it.i0 != null ? it.i0 : i, reader.delay(it, units[i - 1]));
      if (flow.curSpan) flow.curSpan.classList.toggle('key', !!(S.keys && it.key && !it.h));
    } else if (it.t === 'w') {
      blockEl.hidden = true; wordEl.hidden = false; stage.classList.remove('blockmode');
      setWord(it.w, it.h, it.key);
      updatePeek();
    } else {
      wordEl.hidden = true; blockEl.hidden = false; stage.classList.add('blockmode');
      blockKind.textContent = it.kind === 'image' ? 'Image' + (it.alt ? ' · ' + it.alt : '') : it.kind === 'code'
        ? 'Code' + (it.lang ? ' · ' + it.lang : '') + ' · ' + it.text.split('\n').length + ' lines'
        : 'Table · ' + Math.max(0, it.rows.length - 1) + (it.rows.length === 2 ? ' row' : ' rows');
      blockBody.replaceChildren(blockNode(it));
      $('copyBlock').hidden = it.kind === 'image';
      blockBody.scrollTop = 0;
    }
    highlight(it.i0 != null ? it.i0 : i, it.i1 != null ? it.i1 : i, !reader.playing);
    scrub.value = i;
    maybeAnalyze(it);
    var pi = pageInfo(it.i0 != null ? it.i0 : i);
    $('left').textContent = (pi ? 'p. ' + pi.page + '/' + pi.total + ' · ' : '') + fmt(reader.msLeft());
    if (i % 25 === 0) savePos();
  }

  var lastOnList = [];
  /* ---------- Beta: AI pacing and "what's ahead" ---------- */
  var summaryOpen = false;
  function llmCfg() { return { provider: S.provider, base: S.base, key: S.key, model: S.model }; }
  function maybeAnalyze(it, first) {
    if (S.importance !== 'ai' || !it || doc.streaming || ai.busy || ai.failed || !docItems.length) return;
    if (!first && ai.toS < 0) return;   // the first window (with its summary) is requested on open
    if (!S.model || (S.provider === 'anthropic' && !S.key)) {
      ai.failed = true;
      if (first) notice('AI pacing needs a model and key in Settings → Model. Using Basic pacing until then.', 8000);
      return;
    }
    var lastS = docItems[docItems.length - 1].s;
    if (!first && ai.toS >= 0 && it.s < ai.toS - 15) return;   // fetch the next window when close to the end of this one
    var from = ai.toS >= 0 ? ai.toS + 1 : it.s;
    if (from > lastS) return;
    ai.busy = true;
    var forItems = docItems, wantSum = !!first && S.aiSummary;
    A.aiAnalyze(docItems, from, llmCfg(), wantSum).then(function (r) {
      ai.busy = false;
      if (docItems !== forItems) return;
      Object.assign(ai.scores, r.scores); ai.toS = r.toS;
      build(true); reader.update(units, true);
      if (wantSum && r.summary.length) showSummary(r.summary);
    }).catch(function (e) {
      ai.busy = false; ai.failed = true;
      notice('AI pacing unavailable (' + String(e && e.message || e).slice(0, 120) + '). Using Basic pacing.', 9000);
    });
  }
  function showSummary(list) {
    // In the full text: a card at the top of the section ahead.
    var card = document.createElement('div'); card.className = 'aisum';
    var h = document.createElement('strong'); h.textContent = 'What\u2019s ahead';
    var ul = document.createElement('ul');
    list.forEach(function (x) { var li = document.createElement('li'); li.textContent = x; ul.appendChild(li); });
    card.append(h, ul);
    var old = ctx.querySelector('.aisum'); if (old) old.remove();
    var at = spans[wordIdx()]; var host = at && at.closest('p, .ch, .cblock');
    if (host) host.before(card); else ctx.prepend(card);
    // On the stage, before reading starts.
    if (reader.playing) return;
    summaryOpen = true;
    $('titleCard').hidden = true; stage.classList.remove('titlemode'); flowOff(); $('headTag').hidden = true;
    wordEl.hidden = true; blockEl.hidden = false; stage.classList.add('blockmode');
    blockKind.textContent = 'What\u2019s ahead · AI summary';
    blockBody.replaceChildren(ul.cloneNode(true));
    blockBody.firstChild.className = 'sumlist';
    $('copyBlock').hidden = true;
    $('continue').hidden = false; $('continue').textContent = 'Start reading';
  }
  function hideSummary(silent) {
    if (!summaryOpen) return;
    summaryOpen = false;
    if (!silent) reader.show();
  }

  function highlight(a, b, center) {
    lastOnList.forEach(function (el) { el.classList.remove('on'); });
    lastOnList = [];
    for (var k = a; k <= b; k++) if (spans[k]) { spans[k].classList.add('on'); lastOnList.push(spans[k]); }
    lastOn = spans[a] || null;
    if (!lastOn) return;
    // Measured on screen: paragraphs use content-visibility, which changes what offsetTop is relative to.
    var top = lastOn.getBoundingClientRect().top - ctx.getBoundingClientRect().top + ctx.scrollTop, h = ctx.clientHeight;
    if (center || top < ctx.scrollTop + 20 || top > ctx.scrollTop + h - 60) ctx.scrollTop = top - h / 3;
  }

  function renderContext(items, partial) {
    if (!partial && (items.length < rendered || rendered === 0)) {
      ctx.replaceChildren(); spans = []; paraEls = {}; rendered = 0; lastOn = null;
    }
    var frag = document.createDocumentFragment(), target = rendered === 0 || partial ? frag : ctx;
    for (var i = rendered; i < items.length; i++) {
      var it = items[i];
      if (it.t === 'b') {
        var d = document.createElement('div');
        d.className = 'cblock'; d.dataset.i = i; d.appendChild(blockNode(it));
        target.appendChild(d); spans[i] = d;
        continue;
      }
      var pe = paraEls[it.p];
      if (!pe) { pe = document.createElement(it.h ? 'div' : 'p'); if (it.h) pe.className = 'ch'; paraEls[it.p] = pe; target.appendChild(pe); }
      else pe.appendChild(document.createTextNode(' '));
      var sp = document.createElement('span'); sp.dataset.i = i; sp.textContent = it.w;
      pe.appendChild(sp); spans[i] = sp;
    }
    if (target === frag || partial) ctx.appendChild(frag);
    rendered = items.length;
    if (!items.length) {
      var e = document.createElement('p'); e.className = 'empty';
      e.textContent = doc.streaming ? 'Waiting for the first words…' : 'Nothing to read yet.';
      ctx.replaceChildren(e);
    }
  }

  function onState(r) {
    gazeState(r);
    updatePeek();
    if (S.study && r.ended) studyEnd();
    document.body.classList.toggle('playing', r.playing || r.waiting);
    leftEl.classList.toggle('playing', r.playing || r.waiting);
    $('play').setAttribute('aria-label', r.playing || r.waiting ? 'Pause' : 'Play');
    scrub.max = Math.max(0, r.items.length - 1);
    var h = '';
    if (r.atBlock) h = 'Take your time · Continue or press Enter';
    else if (r.waiting) h = live.on ? 'All caught up · waiting for new output' : 'Waiting for the model…';
    else if (r.ended) h = 'Finished · tap to read again';
    else if (!r.items.length) h = doc.streaming ? 'Waiting for the model…' : 'Paste text, open a file or ask the AI';
    else if (!r.playing) h = 'Tap to play · swipe right or ← to go back';
    hintEl.textContent = h;
    if (summaryOpen) return;
    $('continue').hidden = !(lastShown && lastShown.t === 'b');
    $('continue').textContent = r.atBlock ? 'Continue' : 'Next';
  }

  var reader = new A.Reader({ wpm: S.wpm, blockMode: S.blockMode, rewind: S.rewind, onShow: onShow, onState: onState,
    onEnd: function () { savePos(); } });

  /* ---------- pause when I look away ---------- */
  var gaze = null, gazePaused = false, gazeOffTimer = 0, gazeResuming = false;
  function gazeDot(cls, title) {
    var d = $('gazeDot'); d.hidden = !S.gaze; d.className = 'gazedot ' + (cls || ''); if (title) d.title = title;
  }
  function gazeTracker() {
    if (gaze) return gaze;
    gaze = new A.Gaze({
      model: gazeCal ? gazeCal.model : null,
      err: gazeCal ? gazeCal.err : null,
      target: gazeTarget,
      onFrame: gazeFrame,
      onStatus: function (st) {
        if (st === 'starting') gazeDot('starting', 'Starting the camera…');
        else if (st === 'on') gazeDot('watching', 'Watching: reading pauses when you look away');
        else gazeDot('', 'Camera off');
      },
      onChange: function (attending) {
        if (!attending) {
          if (!reader.playing) return;
          gazePaused = true; reader.pause();
          gazeDot('away', 'Paused: look back to continue');
          hintEl.textContent = 'Paused · look back at the screen to continue';
        } else if (gazePaused) {
          gazePaused = false; gazeResuming = true;
          // Start a few seconds before where you looked away, so nothing is missed.
          if (S.gazeBack > 0) reader.seek(reader.rewindBy(S.gazeBack * 1000));
          reader.play(); gazeResuming = false;
          gazeDot('watching', 'Watching: reading pauses when you look away');
        }
      }
    });
    return gaze;
  }
  /* The camera runs while you read, and a little after a pause caused by looking away. */
  function gazeState(r) {
    if (!S.gaze) return;
    var reading = r.playing || r.waiting;
    if (reading) {
      if (!gazeResuming) gazePaused = false;
      clearTimeout(gazeOffTimer);
      var g = gazeTracker();
      if (!g.running) g.start().catch(function (e) {
        S.gaze = false; saveSettings(); $('gaze').checked = false; gazeDot();
        notice('Couldn’t use the camera (' + (e && e.message || e) + '). “Pause when I look away” is off.', 9000);
      });
    } else if (!gazePaused) {
      clearTimeout(gazeOffTimer);
      gazeOffTimer = setTimeout(function () { if (gaze && !reader.playing && !gazePaused) gaze.stop(); }, 20000);
    } else {
      // Waiting for you to look back: give up after 10 minutes so the camera doesn't stay on.
      clearTimeout(gazeOffTimer);
      gazeOffTimer = setTimeout(function () { if (gaze && gazePaused) { gazePaused = false; gaze.stop(); } }, 600000);
    }
  }

  /* --- where on the screen: calibration, gaze point, learning from clicks --- */
  var gazeCal = (function () {
    var c = store.get(KEY + 'gazeCal', null);
    return c && c.sw === screen.width && c.sh === screen.height && c.model ? c : null;
  })();
  var gazeCollect = null, gazeSeen = null;
  /* Window position on the screen, so a calibration survives moving the window or using Float. */
  function winOffset(w) {
    w = w || window;
    return { x: (w.screenX || 0) + Math.max(0, (w.outerWidth - w.innerWidth) / 2),
             y: (w.screenY || 0) + Math.max(0, w.outerHeight - w.innerHeight) };
  }
  /*
   * What counts as "looking": the reader box when the calibration is accurate enough to
   * tell, otherwise the whole screen (so a rough calibration doesn't pause you wrongly).
   */
  function gazeTarget() {
    var w = stage.ownerDocument.defaultView || window, r = stage.getBoundingClientRect(), o = winOffset(w);
    var err = gazeCal ? gazeCal.err : 0;
    if (err && err > 0.45 * Math.min(r.width, r.height)) return { name: 'screen', rect: { left: 0, top: 0, right: screen.width, bottom: screen.height } };
    return { name: 'reader', rect: { left: r.left + o.x, right: r.right + o.x, top: r.top + o.y, bottom: r.bottom + o.y } };
  }
  function gazeFrame(j) {
    if (gazeCollect) gazeCollect(j);
    var dotEl = document.getElementById('gazeSeen');
    if (!S.gazeShow || !j.point) { if (dotEl) dotEl.hidden = true; return; }
    if (!dotEl) { dotEl = document.createElement('div'); dotEl.id = 'gazeSeen'; dotEl.className = 'gazeseen'; document.body.appendChild(dotEl); }
    var o = winOffset(window), x = j.point.x - o.x, y = j.point.y - o.y;
    gazeSeen = gazeSeen ? { x: gazeSeen.x + (x - gazeSeen.x) * 0.35, y: gazeSeen.y + (y - gazeSeen.y) * 0.35 } : { x: x, y: y };
    dotEl.hidden = false;
    dotEl.classList.toggle('off', j.state !== 'look');
    dotEl.dataset.why = j.state === 'look' ? '' : (j.why || j.state);
    dotEl.style.transform = 'translate(' + Math.round(gazeSeen.x) + 'px,' + Math.round(gazeSeen.y) + 'px)';
  }
  function calStatus() {
    $('gazeCalState').textContent = gazeCal
      ? 'Calibrated: about ' + gazeCal.err + ' px (' + calQuality(gazeCal.err) + '). ' +
        (gazeTarget().name === 'reader' ? 'Reading pauses when your eyes leave the reader.' : 'Reading pauses when you look off the screen (not precise enough to watch the reader box).')
      : 'Not calibrated: reading pauses when you look off the screen.';
    $('gazeForget').hidden = !gazeCal;
  }
  function calQuality(e) { return e <= 110 ? 'good' : e <= 200 ? 'fair' : 'rough'; }
  function saveCal(samples) {
    var model = A.gazeFit(samples);
    if (!model) return null;
    gazeCal = { model: model, err: gazeCal && gazeCal.err || model.err, samples: samples, sw: screen.width, sh: screen.height, at: Date.now() };
    store.set(KEY + 'gazeCal', gazeCal);
    if (gaze) gaze.setModel(model, gazeCal.err);
    return gazeCal;
  }
  /* Look at 9 dots, about 1.3 seconds each. */
  function calibrate() {
    closeSheets();
    if (reader.playing) reader.pause();
    var g = gazeTracker();
    var ov = document.createElement('div'); ov.className = 'calib';
    ov.innerHTML = '<p class="calmsg">Starting the camera…</p><span class="caldot" hidden></span><button type="button" class="calstop">Cancel</button>';
    document.body.appendChild(ov);
    var msg = ov.querySelector('.calmsg'), dotEl = ov.querySelector('.caldot'), cancelled = false;
    function end(text, ms) {
      gazeCollect = null; ov.remove();
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
      if (!reader.playing && !gazePaused) gazeOffTimer = setTimeout(function () { if (gaze && !reader.playing) gaze.stop(); }, 20000);
      if (text) notice(text, ms || 7000);
      calStatus();
    }
    ov.querySelector('.calstop').addEventListener('click', function () { cancelled = true; end(); });
    try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {}); } catch (e) {}
    // 9 dots to learn from, then 4 more to measure the real accuracy.
    var spots = [[.5, .5], [.08, .1], [.92, .1], [.92, .9], [.08, .9], [.5, .1], [.92, .5], [.5, .9], [.08, .5]];
    var checks = [[.3, .3], [.7, .3], [.7, .7], [.3, .7]];
    // Then: eyes on one dot while you move your head, so head movement stops throwing the point off.
    var moves = [[.5, .5], [.25, .7], [.75, .3]];
    var samples = [], seen = 0, oldInterval = g.interval;
    (g.running ? Promise.resolve() : g.start()).then(function () {
      g.interval = 33;   // look ~30 times a second while calibrating
      msg.textContent = 'Sit as you normally read. Keep your head still and look at the centre of each dot until it disappears.';
      return new Promise(function (r) { setTimeout(r, 1800); });
    }).then(function () {
      var all = spots.concat(moves.map(function (m) { return m.concat('move'); }), checks), i = 0;
      msg.textContent = '';
      return new Promise(function (done) {
        function next() {
          if (cancelled || i >= all.length) return done();
          var sp = all[i], x = sp[0] * innerWidth, y = sp[1] * innerHeight, t0 = performance.now(), id = i;
          var move = sp[2] === 'move', isCheck = i >= spots.length + moves.length, dur = move ? 4500 : 1600;
          dotEl.hidden = false; dotEl.style.left = x + 'px'; dotEl.style.top = y + 'px';
          dotEl.classList.remove('go'); void dotEl.offsetWidth; dotEl.classList.add('go');
          dotEl.classList.toggle('move', move);
          if (move) msg.textContent = 'Keep your eyes on the dot and slowly move your head: left, right, up, down.';
          else if (isCheck) msg.textContent = 'Nearly done: a few more to check the accuracy. Move naturally.';
          else msg.textContent = '';
          var o = winOffset(window);
          gazeCollect = function (j) {
            var f = j.raw || j.f;
            if (f && j.state !== 'closed') seen++;
            var t = performance.now() - t0;
            // Skip the first 0.65 s while your eyes find the dot.
            if (t > 650 && t < dur - 50 && f && j.state !== 'closed') samples.push({ f: f, x: x + o.x, y: y + o.y, pt: id, check: isCheck, move: move });
          };
          i++;
          setTimeout(next, dur);
        }
        next();
      });
    }).then(function () {
      g.interval = oldInterval;
      if (cancelled) return;
      var train = samples.filter(function (s) { return !s.check; }), test = samples.filter(function (s) { return s.check; });
      var pts = {}; train.forEach(function (s) { pts[s.pt] = 1; });
      if (Object.keys(pts).length < 6 || train.length < 40) {
        end(seen ? 'Couldn’t see your eyes clearly enough. Try more light on your face, and keep your head still.' : 'Couldn’t see your face. Check the camera and the light, then try again.', 9000);
        return;
      }
      // Real accuracy: dots the model never saw.
      var m = A.gazeFit(train), err = 0, n = 0, byPt = {};
      test.forEach(function (s) { var p = A.gazePoint(m, s.f); (byPt[s.pt] = byPt[s.pt] || []).push(p); });
      Object.keys(byPt).forEach(function (k) {
        var ps = byPt[k], cx = 0, cy = 0, s0 = test.filter(function (t) { return String(t.pt) === k; })[0];
        ps.forEach(function (p) { cx += p.x; cy += p.y; }); cx /= ps.length; cy /= ps.length;
        err += Math.hypot(cx - s0.x, cy - s0.y); n++;
      });
      gazeCal = null;
      var c = saveCal(samples.map(function (s) { return { f: s.f, x: s.x, y: s.y, pt: s.pt, move: s.move }; }));
      if (!c) { end('Calibration didn’t work. Try again.'); return; }
      c.err = Math.round(n ? err / n : (m && m.err) || 200); store.set(KEY + 'gazeCal', c);
      if (gaze) gaze.setModel(c.model, c.err);
      if (!S.gaze) { S.gaze = true; saveSettings(); $('gaze').checked = true; gazeDot(); }
      var q = calQuality(c.err);
      end('Calibrated: about ' + c.err + ' px (' + q + '). ' + (q === 'rough'
        ? 'Reading will pause only when you look off the screen. For better accuracy: light on your face, arm’s length from the screen, head still.'
        : 'Turn on “Show where I’m looking” in settings to check it.'), 12000);
    }).catch(function (e) { end('Couldn’t use the camera (' + (e && e.message || e) + ').', 9000); });
  }
  /* You usually look at what you tap: each tap fine-tunes the calibration. */
  function learnFromTap(ev) {
    if (!gazeCal || !gaze || !gaze.running || gazeCollect) return;
    var j = gaze.latest;
    if (!j || !j.f || j.state === 'closed') return;
    var w = (ev.target && ev.target.ownerDocument && ev.target.ownerDocument.defaultView) || window, o = winOffset(w);
    var calib = gazeCal.samples.filter(function (s) { return s.pt !== 'tap'; });
    var taps = gazeCal.samples.filter(function (s) { return s.pt === 'tap'; }).slice(-59);
    taps.push({ f: j.f, x: ev.clientX + o.x, y: ev.clientY + o.y, pt: 'tap', w: 0.5 });
    saveCal(calib.concat(taps));
  }
  document.addEventListener('pointerdown', learnFromTap, true);

  /* ---------- study mode: overview, check questions, recap, speed from answers ---------- */
  var study = { secs: [], done: {}, data: {}, pending: {}, card: null };
  function aiReady() { return !!S.model && !(S.provider === 'anthropic' && !S.key); }
  function studySetup() {
    study = { secs: [], done: {}, data: {}, pending: {}, card: null };
    var words = docItems.filter(function (x) { return x.t === 'w'; }).length;
    if (!S.study || doc.streaming || /^Welcome/.test(doc.title) || words < 400) return;
    study.items = docItems;
    study.secs = A.studySections(docItems);
    var start = doc.start || 0;
    study.secs.forEach(function (sec) { if (sec.i1 < start) study.done[sec.n] = true; });
    if (start === 0) studyOverview();
  }
  function studyFetch(sec) {
    if (study.data[sec.n] || study.pending[sec.n]) return study.pending[sec.n] || Promise.resolve(study.data[sec.n]);
    var items = study.items, local = function () { return A.studyCheckLocal(items, sec); };
    var p = aiReady()
      ? A.studyCheckAI(llmCfg(), sec.title, A.studyText(items, sec)).catch(function () { return local(); })
      : Promise.resolve(local());
    study.pending[sec.n] = p.then(function (d) { study.data[sec.n] = d; delete study.pending[sec.n]; return d; });
    return study.pending[sec.n];
  }
  /* Called for every word shown: fetch questions early, and stop at the end of each part. */
  function studyTick(it) {
    if (!study.secs.length || study.card || !it || it.t === undefined) return;
    var wi = it.i0 != null ? it.i0 : reader.cur;
    for (var n = 0; n < study.secs.length; n++) {
      var sec = study.secs[n];
      if (wi >= sec.i0 && wi <= sec.i1) { studyFetch(sec); if (sec.i1 - wi < 400 && study.secs[n + 1]) studyFetch(study.secs[n + 1]); }
      if (!study.done[n] && sec.i1 < wi) {
        study.done[n] = true;
        // Only when you read to the end of a part, not when you jump past it.
        if (reader.playing && wi - sec.i1 < 60) { reader.pause(); studyCheck(sec); }
        return;
      }
    }
  }
  function studyEnd() {
    var last = study.secs[study.secs.length - 1];
    if (last && !study.done[last.n] && !study.card) { study.done[last.n] = true; studyCheck(last, true); }
  }
  function studyCardOpen(label, title) {
    studyClose();
    var c = document.createElement('div'); c.className = 'study'; c.setAttribute('role', 'dialog');
    c.innerHTML = '<div class="studybox"><div class="studylabel"></div><h2 class="studytitle"></h2><div class="studybody"></div><div class="studybtns"></div></div>';
    c.querySelector('.studylabel').textContent = label;
    c.querySelector('.studytitle').textContent = title || '';
    document.body.appendChild(c);
    study.card = c;
    return { body: c.querySelector('.studybody'), btns: c.querySelector('.studybtns') };
  }
  function studyClose() { if (study.card) { study.card.remove(); study.card = null; } }
  function btn(parent, text, cls, fn) {
    var b = document.createElement('button'); b.type = 'button'; b.className = cls || ''; b.textContent = text;
    b.addEventListener('click', fn); parent.appendChild(b); return b;
  }
  function list(parent, points, cls) {
    var ul = document.createElement('ul'); ul.className = cls || 'studypoints';
    points.forEach(function (p) { var li = document.createElement('li'); li.textContent = p; ul.appendChild(li); });
    parent.appendChild(ul); return ul;
  }
  function studyOverview() {
    reader.pause();
    var ui = studyCardOpen('Before you start', doc.title);
    var local = A.studyOverviewLocal(study.items, study.secs);
    var note = document.createElement('p'); note.className = 'studynote';
    note.textContent = (local.outline ? 'What’s in it:' : 'It opens with:') + ' ' + study.secs.length + ' part' + (study.secs.length > 1 ? 's' : '') + ', with a short check after each.';
    ui.body.appendChild(note);
    var ul = list(ui.body, local.points);
    if (study.secs[0]) studyPreq(study.secs[0], ui.body);
    var go = btn(ui.btns, 'Start reading', 'mint', function () { studyClose(); reader.seek(reader.cur); reader.play(); });
    btn(ui.btns, 'Skip the checks', '', function () { study.secs = []; studyClose(); reader.seek(reader.cur); reader.play(); });
    setTimeout(function () { go.focus(); }, 50);
    if (aiReady()) {
      var outline = study.secs.map(function (sec) { return '## ' + sec.title + '\n' + A.studyText(study.items, sec, 600).slice(0, 2).join(' '); }).join('\n\n').slice(0, 12000);
      ul.classList.add('loading');
      A.studyOverviewAI(llmCfg(), outline).then(function (o) {
        if (!study.card || !ul.isConnected) return;
        var fresh = list(ui.body, o.points); ul.replaceWith(fresh); note.textContent = 'What to look out for:';
      }).catch(function () { ul.classList.remove('loading'); });
    }
  }
  function studyCheck(sec, atEnd) {
    var ui = studyCardOpen('Check · part ' + (sec.n + 1) + ' of ' + study.secs.length, sec.title);
    var wait = document.createElement('p'); wait.className = 'studynote'; wait.textContent = 'Preparing questions…';
    ui.body.appendChild(wait);
    var skip = btn(ui.btns, atEnd ? 'Done' : 'Skip', '', function () { studyClose(); if (!atEnd) { reader.seek(reader.cur); reader.play(); } });
    var timer = setTimeout(function () { if (!study.data[sec.n]) { study.data[sec.n] = A.studyCheckLocal(study.items, sec); show(study.data[sec.n]); } }, 20000);
    studyFetch(sec).then(function (d) { clearTimeout(timer); show(d); });
    var shown = false;
    function show(d) {
      if (shown || !study.card || !wait.isConnected) return; shown = true;
      wait.remove();
      // 1. Recall first: putting it in your own words is itself practice (free recall,
      //    self-explanation). 2. Then the questions. 3. Then the recap, to check yourself.
      if (S.studyRecall) {
        var box = document.createElement('div'); box.className = 'studyrecall';
        var lab = document.createElement('p'); lab.className = 'q'; lab.textContent = 'In a sentence or two, what was this part about? (Just for you, nothing is saved.)';
        var ta = document.createElement('textarea'); ta.rows = 3; ta.placeholder = 'Type, or just think it through…';
        box.appendChild(lab); box.appendChild(ta); ui.body.appendChild(box);
        skip.remove();
        btn(ui.btns, 'Next', 'mint', function () { ta.readOnly = true; ui.btns.textContent = ''; questions(d); });
        btn(ui.btns, atEnd ? 'Done' : 'Skip the check', '', function () { studyClose(); if (!atEnd) { reader.seek(reader.cur); reader.play(); } });
        setTimeout(function () { ta.focus(); }, 50);
      } else questions(d);
    }
    function questions(d) {
      ui.btns.textContent = '';
      var qs = d.questions || [], right = 0, answered = 0;
      if (!qs.length) { finish(d, 0, 0); return; }
      btn(ui.btns, atEnd ? 'Done' : 'Skip', '', function () { studyClose(); if (!atEnd) { reader.seek(reader.cur); reader.play(); } });
      qs.forEach(function (q, qi) {
        var box = document.createElement('div'); box.className = 'studyq';
        var p = document.createElement('p'); p.className = 'q'; p.textContent = (qi + 1) + '. ' + q.q; box.appendChild(p);
        var opts = document.createElement('div'); opts.className = 'opts'; box.appendChild(opts);
        q.options.forEach(function (o, oi) {
          btn(opts, o, 'opt', function () {
            if (box.dataset.done) return; box.dataset.done = '1'; answered++;
            var ok = oi === q.answer; if (ok) right++;
            Array.prototype.forEach.call(opts.children, function (b, bi) { b.disabled = true; if (bi === q.answer) b.classList.add('right'); });
            if (!ok) this.classList.add('wrong');
            if (q.why) { var w = document.createElement('p'); w.className = 'why'; w.textContent = q.why; box.appendChild(w); }
            if (answered === qs.length) finish(d, right, qs.length);
          });
        });
        ui.body.appendChild(box);
      });
      var first = ui.body.querySelector('.studyq'); if (first) first.scrollIntoView({ block: 'nearest' });
    }
    function finish(d, right, total) {
      var before = S.wpm, after = S.studySpeed && total ? A.studySpeed(before, right, total) : before;
      if (after !== before) setWpm(after);
      var r = null;
      if (total) {
        r = document.createElement('p'); r.className = 'studyresult';
        r.textContent = right + ' of ' + total + ' right' + (after > before ? ' · speed up to ' + after + ' wpm' : after < before ? ' · speed down to ' + after + ' wpm' : '');
        ui.body.appendChild(r);
      }
      if (d.recap && d.recap.length) {
        var h = document.createElement('p'); h.className = 'studynote'; h.textContent = 'Recap'; ui.body.appendChild(h);
        list(ui.body, d.recap);
      }
      var next = !atEnd && study.secs[sec.n + 1];
      if (next) studyPreq(next, ui.body);
      ui.btns.textContent = '';
      var c = btn(ui.btns, atEnd ? 'Done' : 'Continue', 'mint', function () { studyClose(); if (!atEnd) { reader.seek(reader.cur); reader.play(); } });
      btn(ui.btns, 'Re-read this part', '', function () {
        studyClose(); study.done[sec.n] = false; reader.seek(A.unitOf(units, sec.i0)); reader.play();
      });
      c.focus(); (r || c).scrollIntoView({ block: 'nearest' });
    }
  }
  /*
   * Questions first: before a part, show what it will answer (without the answers).
   * Guessing or just reading questions beforehand improves memory for what follows
   * (prequestion effect; AI-written prequestions worked as well as human ones, Pan et al. 2025).
   */
  function studyPreq(sec, parent) {
    if (!S.studyPre) return;
    var box = document.createElement('div'); box.className = 'studypre';
    var h = document.createElement('p'); h.className = 'studynote'; h.textContent = 'Next, look out for:'; box.appendChild(h);
    var ul = document.createElement('ul'); ul.className = 'studypoints loading'; box.appendChild(ul);
    var li = document.createElement('li'); li.textContent = 'Preparing questions…'; ul.appendChild(li);
    parent.appendChild(box);
    studyFetch(sec).then(function (d) {
      if (!box.isConnected) return;
      var qs = (d.questions || []).slice(0, 2).map(function (q) { return q.q.replace(/^Fill the gap: /, ''); });
      if (!qs.length) { box.remove(); return; }
      ul.classList.remove('loading'); ul.textContent = '';
      qs.forEach(function (q) { var x = document.createElement('li'); x.textContent = q; ul.appendChild(x); });
    });
  }

  /* ---------- paused: the whole sentence, so your eyes can go back over it ---------- */
  // Readers re-read 10-15% of the time, and RSVP takes that away; comprehension suffers
  // when they can't (Schotter, Tran & Rayner 2014). When you pause, the sentence is there.
  var peekEl = null;
  function updatePeek() {
    var it = units[reader.cur];
    var show = S.peek && !reader.playing && !reader.waiting && it && it.t === 'w' && !it.title &&
      !(S.flow) && !summaryOpen && !doc.streaming;
    if (!show) { if (peekEl) peekEl.hidden = true; return; }
    if (!peekEl) {
      peekEl = document.createElement('div'); peekEl.className = 'peek'; peekEl.id = 'peek';
      stage.appendChild(peekEl);
      peekEl.addEventListener('click', function (e) {
        var t = e.target.closest('[data-i]'); if (!t) return;
        e.stopPropagation(); reader.seek(A.unitOf(units, +t.dataset.i)); savePos();
      });
    }
    var i0 = it.i0 != null ? it.i0 : reader.cur, i1 = it.i1 != null ? it.i1 : i0, s = docItems[i0].s, a = i0, b = i1;
    while (a > 0 && docItems[a - 1].t === 'w' && docItems[a - 1].s === s) a--;
    while (b < docItems.length - 1 && docItems[b + 1].t === 'w' && docItems[b + 1].s === s) b++;
    if (b - a > 60) { a = Math.max(a, i0 - 30); b = Math.min(b, i1 + 30); }
    var f = document.createDocumentFragment();
    for (var k = a; k <= b; k++) {
      if (k > a) f.appendChild(document.createTextNode(' '));
      var sp = document.createElement('span'); sp.textContent = docItems[k].w; sp.dataset.i = k;
      if (k >= i0 && k <= i1) sp.className = 'on';
      f.appendChild(sp);
    }
    peekEl.replaceChildren(f);
    peekEl.hidden = false;
  }

  /* ---------- go to a page ---------- */
  // PDFs use their real pages; other texts use pages of about 300 words, like a printed book.
  var WORDS_PER_PAGE = 300;
  function wordList() {
    if (doc._wl && doc._wl.items === docItems) return doc._wl.idx;
    var idx = [];
    for (var i = 0; i < docItems.length; i++) if (docItems[i].t === 'w') idx.push(i);
    doc._wl = { items: docItems, idx: idx };
    return idx;
  }
  function pageInfo(itemIndex) {
    if (!docItems || !docItems.length || doc.streaming) return null;
    if (doc.pages && doc.pages.length) {
      var it = docItems[itemIndex] || docItems[0];
      return { page: A.pageOf(doc.pages, it.o) || 1, total: doc.pages.length, real: true };
    }
    var wl = wordList();
    if (wl.length < WORDS_PER_PAGE * 1.5) return null;
    var lo = 0, hi = wl.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (wl[mid] <= itemIndex) lo = mid; else hi = mid - 1; }
    return { page: Math.floor(lo / WORDS_PER_PAGE) + 1, total: Math.ceil(wl.length / WORDS_PER_PAGE), real: false };
  }
  /* First word of page n (1-based) as an item index. */
  function pageStart(n) {
    if (doc.pages && doc.pages.length) {
      var at = doc.pages[n - 1];
      for (var i = 0; i < docItems.length; i++) if (docItems[i].o != null && docItems[i].o >= at) return i;
      return docItems.length - 1;
    }
    var wl = wordList();
    return wl[Math.min(wl.length - 1, (n - 1) * WORDS_PER_PAGE)];
  }
  function goToPage(n) {
    var pi = pageInfo(units[reader.cur] && units[reader.cur].i0 != null ? units[reader.cur].i0 : reader.cur);
    if (!pi) return;
    n = Math.max(1, Math.min(pi.total, Math.round(n)));
    var was = reader.playing;
    reader.pause();
    var at = pageStart(n);
    if (!pi.real) {
      // Made-up pages: start at the first sentence that begins on this page, not mid-sentence.
      var end = n < pi.total ? pageStart(n + 1) : docItems.length;
      for (var k = at; k < end; k++) {
        var w = docItems[k], pw = docItems[k - 1];
        if (w.t === 'w' && (!pw || pw.t !== 'w' || pw.s !== w.s)) { at = k; break; }
      }
    }
    reader.seek(A.unitOf(units, at));
    savePos();
    notice('Page ' + n + ' of ' + pi.total + (pi.real ? '' : ' (about 300 words a page)') + '.', 3500);
    if (was) reader.play();
  }
  function askPage() {
    var pi = pageInfo(units[reader.cur] && units[reader.cur].i0 != null ? units[reader.cur].i0 : reader.cur);
    if (!pi) { notice('This text is too short for pages.', 3000); return; }
    var old = document.getElementById('gotoPage'); if (old) { old.remove(); return; }
    var was = reader.playing; reader.pause();
    var f = document.createElement('form'); f.id = 'gotoPage'; f.className = 'gotopage'; f.noValidate = true;
    f.innerHTML = '<label>Go to page <input type="number" inputmode="numeric" min="1"> <span class="of"></span></label><button type="submit" class="mint">Go</button><button type="button" class="x" aria-label="Close">✕</button>';
    var inp = f.querySelector('input');
    inp.max = pi.total; inp.value = pi.page; f.querySelector('.of').textContent = 'of ' + pi.total;
    function close(resume) { f.remove(); if (resume && was) reader.play(); }
    f.addEventListener('submit', function (e) { e.preventDefault(); var n = parseInt(inp.value, 10); close(false); if (n) goToPage(n); if (was) reader.play(); });
    f.querySelector('.x').addEventListener('click', function () { close(true); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(true); } });
    $('left').parentNode.appendChild(f);
    setTimeout(function () { inp.focus(); inp.select(); }, 0);
  }
  $('left').addEventListener('click', askPage);
  $('left').title = 'Go to page (G)';

  /* ---------- documents ---------- */
  /* Bookmark: library documents save a text anchor of the current word. */
  var lastSaved = -1;
  function savePos() {
    if (!doc.libId || doc.streaming || !docItems.length) return;
    var i = wordIdx();
    if (i === lastSaved && !reader.ended) return;
    lastSaved = i;
    A.lib.patch(doc.libId, { pos: A.makePos(docItems, i), opened: Date.now(), done: reader.ended });
  }
  function sentenceStart(items, i) { var s = items[i] && items[i].s; while (i > 0 && items[i - 1].s === s) i--; return i; }

  /* Big books are prepared in steps, with a progress bar, so the page never freezes. */
  var BIG_DOC = 150000, loadSeq = 0;
  function frame() { return new Promise(function (r) { requestAnimationFrame(function () { setTimeout(r, 0); }); }); }
  function loadDoc(title, md, opt) {
    opt = opt || {};
    var my = ++loadSeq;
    savePos();
    stopStream(); streamId++;
    $('latest').hidden = true;
    var big = md.length > BIG_DOC;
    if (!big) { setupDoc(title, A.parse(md), opt); renderContext(docItems); finishDoc(opt); return; }
    reader.pause();
    var say = function (f) { progress('Preparing ' + title + '…', f); };
    say(0.03);
    frame().then(function () {
      if (my !== loadSeq) return;
      var items = A.parse(md);
      say(0.15);
      return frame().then(function () {
        if (my !== loadSeq) return;
        setupDoc(title, items, opt);
        say(0.3);
        return renderContextAsync(items, my, function (f) { say(0.3 + 0.7 * f); });
      }).then(function (ok) {
        if (!ok || my !== loadSeq) return;
        progressDone();
        var u = units[reader.cur];
        if (u) highlight(u.i0 != null ? u.i0 : reader.cur, u.i1 != null ? u.i1 : reader.cur, true);
        finishDoc(opt);
      });
    }).catch(function (e) { notice('Could not prepare ' + title + ': ' + e.message, 8000); });
  }
  /* Everything except the full-text pane: words, reading units, position. */
  function setupDoc(title, items, opt) {
    var rec = opt.rec || null;
    doc = { title: title, libId: rec ? rec.id : '', pages: rec && rec.pages || null, streaming: false };
    resetImages(rec ? rec.images : opt.images);
    store.set(KEY + 'last', rec ? rec.id : '');
    docItems = items; lastSaved = -1;
    anchor = A.anchorFor(items);
    ai = { scores: {}, toS: -1, busy: false, failed: false };
    hideSummary(true);
    $('docTitle').textContent = title;
    rendered = 0; ctx.replaceChildren(); spans = []; paraEls = {}; lastOn = null; lastOnList = [];
    var start = 0;
    if (rec && rec.pos && !rec.done) start = sentenceStart(items, A.findPos(items, rec.pos));
    doc.start = start;
    build(true);
    reader.load(units, { start: A.unitOf(units, start) });
  }
  function finishDoc(opt) {
    var items = docItems, title = doc.title, rec = opt.rec || null, start = doc.start || 0;
    // Word frequencies load in the background; re-time once they arrive.
    if (S.adaptive) { var forItems = docItems; A.loadFreq(A.langOf(items)).then(function () { if (docItems === forItems && !freqReady[A.langOf(items)]) { freqReady[A.langOf(items)] = 1; rebuild(); } }); }
    if (S.importance === 'ai' && !/^Welcome/.test(title)) maybeAnalyze(units[reader.cur], true);
    if (rec) {
      A.lib.patch(rec.id, { opened: Date.now(), words: items.length });
      if (start > 0) {
        var pinf = pageInfo(start), pg = pinf ? pinf.page : 0;
        notice('Back where you stopped' + (pg ? ': page ' + pg + ' of ' + pinf.total : '') + ', ' +
          Math.round(start / Math.max(1, items.length - 1) * 100) + '% through. Tap the word to continue.', 7000,
          { label: 'Start over', fn: function () { reader.seek(0); savePos(); } });
      }
    }
    if (S.study) studySetup();
    if (opt.autoplay && !study.card) reader.play();
  }
  /* Build the full-text pane a slice at a time, letting the page breathe between slices. */
  function renderContextAsync(items, my, onProg) {
    var STEP = 12000;
    return new Promise(function (done) {
      function step() {
        if (my !== loadSeq) { done(false); return; }
        var end = Math.min(items.length, rendered + STEP);
        renderContext(items.slice(0, end), true);
        onProg(end / Math.max(1, items.length));
        if (end >= items.length) { done(true); return; }
        frame().then(step);
      }
      step();
    });
  }

  var streamId = 0;
  function startStream(title, opt) {
    opt = opt || {};
    var my = ++streamId;
    savePos();
    doc = { title: title, streaming: true };
    resetImages(null);
    store.set(KEY + 'last', '');
    docItems = [];
    $('docTitle').textContent = title;
    rendered = 0; renderContext([]);
    units = []; ai = { scores: {}, toS: -1, busy: false, failed: false }; hideSummary(true);
    reader.load([], { streaming: true });
    if (opt.autoplay !== false) reader.play();
    var text = '';
    return {
      alive: function () { return my === streamId; },
      text: function () { return text; },
      push: function (t) {
        text += t;
        if (my !== streamId) return;
        var items = A.parse(A.safe(text, false));
        if (items.length !== docItems.length) {
          docItems = items;
          if (items.length < 300) {
            anchor = A.anchorFor(items);
            var lg = A.langOf(items);
            if (S.adaptive && !freqReady[lg]) A.loadFreq(lg).then(function () { if (!freqReady[lg]) { freqReady[lg] = 1; if (my === streamId) rebuild(); } });
          }
          renderContext(items);
          build(/\n\n$/.test(text)); reader.update(units, false);
        }
      },
      end: function () {
        if (my !== streamId) return text;
        doc.streaming = false;
        docItems = A.parse(text); renderContext(docItems); build(true); reader.update(units, true);
        return text;
      }
    };
  }
  function stopStream() { if (controller) { controller.abort(); controller = null; } }

  /* ---------- LLM ---------- */
  function setAsking(on) { $('send').hidden = on; $('stop').hidden = !on; }
  function ask(prompt) {
    if (!S.model) { notice('Add a model name in Settings first.'); openSheet('settings'); return; }
    if (S.provider === 'anthropic' && !S.key) { notice('Add your Anthropic API key in Settings first.'); openSheet('settings'); return; }
    closeSheets();
    history.push({ role: 'user', content: prompt });
    var st = startStream(prompt.length > 60 ? prompt.slice(0, 57) + '…' : prompt);
    controller = new AbortController();
    setAsking(true);
    A.streamChat({ provider: S.provider, base: S.base, key: S.key, model: S.model, messages: history.slice(),
      system: S.shape ? A.SHAPE_PROMPT : '', signal: controller.signal, onText: st.push })
      .catch(function (e) {
        if (e.name === 'AbortError') return;
        var msg = e instanceof TypeError
          ? 'Could not reach ' + S.base + '. Inside the Claude app outside calls are blocked, so run AI Absorber from GitHub Pages or your own machine. Local servers must allow this page’s origin.'
          : 'The model returned an error: ' + e.message;
        notice(msg, 9000);
      })
      .then(function () {
        var text = st.end();
        if (text) history.push({ role: 'assistant', content: text }); else history.pop();
        controller = null; setAsking(false); updateAskSub();
      });
  }
  function updateAskSub() {
    var turns = history.filter(function (m) { return m.role === 'user'; }).length;
    $('askSub').textContent = turns ? 'Follow-up · ' + turns + ' question' + (turns > 1 ? 's' : '') + ' so far in this chat.' : 'The answer streams straight into the reader.';
  }
  function demoStream() {
    closeSheets();
    var st = startStream('Simulated stream');
    var i = 0;
    var iv = setInterval(function () {
      if (i >= DEMO.length) { clearInterval(iv); st.end(); return; }
      var n = 2 + Math.floor(Math.random() * 9);
      st.push(DEMO.slice(i, i + n)); i += n;
    }, 45);
    controller = { abort: function () { clearInterval(iv); st.end(); } };
  }

  /* ---------- sheets ---------- */
  function openSheet(name) {
    closeSheets(true);
    $('sheet-' + name).hidden = false; $('scrim').hidden = false;
    if (name === 'library') renderLibrary();
    reader.pause();
    var f = $('sheet-' + name).querySelector('textarea, input, select');
    if (f && name !== 'settings') setTimeout(function () { f.focus(); }, 30);
  }
  function closeSheets(keep) {
    document.querySelectorAll('.sheet').forEach(function (s) { s.hidden = true; });
    if (!keep) $('scrim').hidden = true;
  }
  document.querySelectorAll('[data-open]').forEach(function (b) { b.addEventListener('click', function () { openSheet(b.dataset.open); }); });
  document.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeSheets(); }); });
  $('scrim').addEventListener('click', function () { closeSheets(); });

  /* ---------- paste ---------- */
  var pasteBag = new A.ImageBag();
  $('pasteText').addEventListener('input', function () { if (!this.value.trim()) pasteBag = new A.ImageBag(); });
  $('pasteText').addEventListener('paste', function (e) {
    var cd = e.clipboardData;
    var html = cd && cd.getData('text/html');
    var files = cd ? Array.prototype.filter.call(cd.files || [], function (f) { return /^image\//.test(f.type); }) : [];
    var md = html ? A.htmlStringToMd(html, { images: pasteBag }) : '';
    if (!md && files.length) md = files.map(function (f) { return '![Pasted image](' + pasteBag.add(f) + ')'; }).join('\n\n');
    if (!md) return;
    e.preventDefault();
    var ta = e.target;
    ta.setRangeText(md, ta.selectionStart, ta.selectionEnd, 'end');
  });
  /* ---------- read a web page ---------- */
  function urlId(url) {
    var data = new TextEncoder().encode(url);
    return crypto.subtle.digest('SHA-256', data).then(function (h) {
      return 'url:' + Array.prototype.map.call(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    });
  }
  function openUrl(raw, refresh) {
    var url = A.normalizeUrl(raw);
    if (!url) { notice('That doesn’t look like a web address.', 5000); return; }
    closeSheets(); savePos();
    progress('Opening ' + url.replace(/^https?:\/\//, '').slice(0, 60) + '…');
    var id;
    urlId(url).then(function (x) { id = x; return A.lib.get(id); }).then(function (old) {
      if (old && old.md && !refresh) {
        // Same link as before: the saved copy, with your bookmark.
        progressDone(); loadDoc(old.title, old.md, { rec: old });
        if (!(old.pos && !old.done)) notice('Saved copy from ' + new Date(old.added).toLocaleDateString() + '.', 6000,
          { label: 'Fetch again', fn: function () { openUrl(url, true); } });
        return;
      }
      return A.readWebPage(url, { bridge: S.bridge || DEF.bridge, onProgress: function (m) { progress(m); } }).then(function (a) {
        var rec = {
          id: id, title: a.title + (a.site && a.title.toLowerCase().indexOf(a.site.toLowerCase()) < 0 ? ' · ' + a.site : ''),
          kind: 'web', url: url, site: a.site, md: a.md, ver: verFor('web'),
          added: (old && old.added) || Date.now(), opened: Date.now(), pos: old && old.pos || null, done: false
        };
        progress('Saving to your library…');
        return A.lib.put(rec).then(function () {
          progressDone(); loadDoc(rec.title, rec.md, { rec: rec, autoplay: !(rec.pos && !rec.done) });
          if (a.via === 'jina') notice('Read through Jina Reader. Start the bridge for pages Jina can’t reach.', 5000);
        });
      });
    }).catch(function (e) {
      progressDone();
      notice('Couldn’t read that page: ' + (e && e.message || e) + '. You can open the page, copy the article text and paste it here instead.', 14000,
        { label: 'Paste instead', fn: function () { openSheet('paste'); $('pasteText').focus(); } });
    });
  }
  $('readUrl').addEventListener('click', function () { openUrl($('pasteUrl').value); });
  $('pasteUrl').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); openUrl(this.value); } });
  $('readPaste').addEventListener('click', function () {
    var md = $('pasteText').value;
    if (!md.trim()) { notice('Paste something first.'); return; }
    if (A.looksLikeUrl(md)) { openUrl(md); return; }   // a pasted link: read the page it points to
    if ($('trimPaste').checked) md = A.trimReplies(md);
    closeSheets();
    var first = md.trim().split('\n')[0].replace(/^#+\s*/, '').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') || 'Pasted text';
    pasteBag.done().then(function (images) {
      loadDoc(first.length > 50 ? first.slice(0, 47) + '…' : first, md, { autoplay: true, images: images });
    });
  });

  /* ---------- files ---------- */
  var EXTRACT_VER = { pdf: function () { return A.PDF_VERSION; } };
  function verFor(kind) { return EXTRACT_VER[kind] ? EXTRACT_VER[kind]() : 1; }

  /* Open a file: if it's already in the library (same bytes), reuse its text and bookmark. */
  function openFile(file, ocr) {
    if (!file) return;
    closeSheets();
    savePos();
    progress('Opening ' + file.name + '…');
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    var buf, id;
    file.arrayBuffer().then(function (b) { buf = b; return A.fileId(b, file); })
      .then(function (fid) { id = fid; return A.lib.get(id); })
      .then(function (old) {
        if (old && old.md && old.ver === verFor(ext) && !ocr) { progress('Preparing ' + old.title + '…'); paintThen(function () { progressDone(); loadDoc(old.title, old.md, { rec: old }); }); return; }
        return importAndStore(file, buf, id, old, ocr);
      })
      .catch(function (e) { notice('Could not open ' + file.name + ': ' + e.message, 8000); });
  }
  function importAndStore(file, buf, id, old, ocr) {
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    return A.importFile(file, { bytes: buf, trim: $('trimPaste').checked, ocr: ocr || S.ocr,
      onProgress: function (m, f) { progress(m, f); } })
      .then(function (r) {
        if (!r.md.trim()) {
          notice('No readable text found in ' + file.name + (ext === 'pdf' && S.ocr === 'never' ? '. Turn on OCR in the Library to read scanned pages.' : '.'), 9000);
          return;
        }
        var rec = {
          id: id, title: (old && old.title) || r.title, kind: ext, size: file.size, name: file.name,
          md: r.md, pages: r.pages || null, pageCount: r.pageCount || 0, ocrPages: r.ocrPages || 0,
          images: (r.images || []).filter(function (b) { return b; }).length ? r.images : null,
          ver: verFor(ext), added: (old && old.added) || Date.now(), opened: Date.now(),
          pos: old && old.pos || null, done: false,
          file: ext === 'pdf' && file.size <= A.lib.MAX_KEEP_FILE ? new Blob([buf], { type: 'application/pdf' }) : (old && old.file) || null
        };
        progress('Saving to your library…');
        return A.lib.put(rec).then(function () {
          progressDone();
          loadDoc(rec.title, rec.md, { rec: rec });
          if (r.badPages) notice(r.badPages + ' page' + (r.badPages > 1 ? 's' : '') + ' had unreadable text. Re-read with OCR from the Library if words look wrong.', 9000,
            { label: 'Use OCR', fn: function () { reread(rec.id, 'always'); } });
          else if (r.ocrPages) notice(r.ocrPages + ' scanned page' + (r.ocrPages > 1 ? 's were' : ' was') + ' read with OCR.', 5000);
        });
      });
  }
  /* Re-extract a stored PDF (e.g. with OCR), keeping the bookmark. */
  function reread(id, ocr) {
    A.lib.get(id).then(function (rec) {
      if (!rec || !rec.file) { notice('The original file isn’t stored. Open it again to re-read it.', 6000); return; }
      var f = new File([rec.file], rec.name || rec.title + '.pdf', { type: 'application/pdf' });
      closeSheets();
      progress('Re-reading ' + rec.title + '…');
      rec.file.arrayBuffer().then(function (buf) { return importAndStore(f, buf, id, rec, ocr); })
        .catch(function (e) { notice('Could not re-read: ' + e.message, 8000); });
    });
  }
  function openFromLibrary(id) {
    savePos();
    progress('Opening from your library…');
    A.lib.get(id).then(function (rec) {
      if (!rec) { progressDone(); return; }
      if (rec.ver !== verFor(rec.kind)) {
        if (rec.file) { progress('Updating ' + rec.title + ' to the latest version (adds images)…'); reread(id); return; }
        progressDone(); loadDoc(rec.title, rec.md, { rec: rec });
        notice('This copy was saved by an older version. Open the file again to add its images.', 9000,
          { label: 'Open file', fn: function () { $('file').click(); } });
        return;
      }
      closeSheets();
      progress('Preparing ' + rec.title + '…');
      paintThen(function () { progressDone(); loadDoc(rec.title, rec.md, { rec: rec }); });
    }).catch(function (e) { notice('Could not open from the library: ' + e.message, 8000); });
  }

  /* ---------- library sheet ---------- */
  function ago(t) {
    if (!t) return '';
    var m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
  }
  function renderLibrary() {
    var list = $('libList');
    A.lib.list().then(function (docs) {
      list.replaceChildren();
      if (!docs.length) { var e = document.createElement('p'); e.className = 'sub'; e.textContent = 'Books and files you open appear here, with your place saved.'; list.appendChild(e); return; }
      docs.forEach(function (d) {
        var pct = d.done ? 100 : Math.round(((d.pos && d.pos.pct) || 0) * 100);
        var row = document.createElement('div'); row.className = 'librow';
        var main = document.createElement('button'); main.type = 'button'; main.className = 'libmain';
        var t = document.createElement('span'); t.className = 'libtitle'; t.textContent = d.title;
        var meta = document.createElement('span'); meta.className = 'libmeta';
        meta.textContent = [d.kind === 'web' ? 'WEB' + (d.site ? ' · ' + d.site : '') : String(d.kind || '').toUpperCase(), d.pageCount ? d.pageCount + (d.pageCount === 1 ? ' page' : ' pages') : '', d.done ? 'Finished' : pct + '%', ago(d.opened), d.ocrPages ? 'OCR ' + d.ocrPages + ' p.' : ''].filter(Boolean).join(' · ');
        var bar = document.createElement('span'); bar.className = 'libbar'; var fill = document.createElement('i'); fill.style.width = pct + '%'; bar.appendChild(fill);
        main.append(t, meta, bar);
        main.addEventListener('click', function () { openFromLibrary(d.id); });
        row.appendChild(main);
        var acts = document.createElement('div'); acts.className = 'libacts';
        if (d.kind === 'pdf' && d.hasFile) {
          var ocrB = document.createElement('button'); ocrB.type = 'button'; ocrB.textContent = 'Re-read with OCR';
          ocrB.addEventListener('click', function () { reread(d.id, 'always'); });
          acts.appendChild(ocrB);
        }
        var del = document.createElement('button'); del.type = 'button'; del.textContent = 'Remove';
        del.addEventListener('click', function () {
          if (del.dataset.sure) { A.lib.del(d.id).then(renderLibrary); if (doc.libId === d.id) doc.libId = ''; }
          else { del.dataset.sure = '1'; del.textContent = 'Tap again to remove'; }
        });
        acts.appendChild(del);
        row.appendChild(acts);
        list.appendChild(row);
      });
    });
  }
  $('file').addEventListener('change', function (e) { openFile(e.target.files[0]); e.target.value = ''; });
  document.addEventListener('dragover', function (e) { e.preventDefault(); document.body.classList.add('drop'); });
  document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) document.body.classList.remove('drop'); });
  document.addEventListener('drop', function (e) {
    e.preventDefault(); document.body.classList.remove('drop');
    if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
    else { var t = e.dataTransfer.getData('text/plain'); if (t) loadDoc('Dropped text', t, { autoplay: true }); }
  });

  /* ---------- ask ---------- */
  $('send').addEventListener('click', function () { var p = $('prompt').value.trim(); if (!p) return; $('prompt').value = ''; ask(p); });
  $('prompt').addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('send').click(); });
  $('stop').addEventListener('click', stopStream);
  $('newChat').addEventListener('click', function () { history = []; updateAskSub(); notice('New chat started.'); });
  $('demo').addEventListener('click', demoStream);

  /* ---------- reader controls ---------- */
  $('play').addEventListener('click', function () { reader.toggle(); if (!reader.playing) savePos(); });
  $('back').addEventListener('click', function () { reader.backSentence(); });
  $('fwd').addEventListener('click', function () { reader.fwdSentence(); });
  $('continue').addEventListener('click', function (e) {
    e.stopPropagation();
    if (summaryOpen) { hideSummary(); reader.play(); return; }
    if (reader.atBlock) reader.play(); else reader.step(1);
  });
  $('copyBlock').addEventListener('click', function (e) {
    e.stopPropagation();
    if (!lastShown || lastShown.t !== 'b') return;
    try { navigator.clipboard.writeText(blockText(lastShown)).then(function () { notice('Copied.'); }, function () { notice('Copy is blocked here. Select the text instead.'); }); }
    catch (x) { notice('Copy is blocked here. Select the text instead.'); }
  });
  function setWpm(v) { S.wpm = Math.max(100, Math.min(1000, v)); reader.wpm = S.wpm; $('wpmOut').textContent = S.wpm; saveSettings(); }
  $('slower').addEventListener('click', function () { setWpm(S.wpm - 25); });
  $('faster').addEventListener('click', function () { setWpm(S.wpm + 25); });
  scrub.addEventListener('input', function () { reader.seek(+scrub.value); });
  /* Touching, clicking or scrolling the full text pauses reading. */
  function ctxTouched() { if (reader.playing || reader.waiting) reader.pause(); }
  ['pointerdown', 'wheel', 'keydown'].forEach(function (ev) { ctx.addEventListener(ev, ctxTouched, { passive: true }); });
  ctx.addEventListener('touchstart', ctxTouched, { passive: true });
  // Only real input counts: the pane also scrolls by itself to follow the reader.
  ctx.addEventListener('click', function (e) {
    var t = e.target.closest('[data-i]');
    if (t) reader.seek(A.unitOf(units, +t.dataset.i));
  });

  var tx = null, ty = null, swiped = false;
  stage.addEventListener('touchstart', function (e) { var t = e.touches[0]; tx = t.clientX; ty = t.clientY; swiped = false; }, { passive: true });
  stage.addEventListener('touchend', function (e) {
    if (tx === null) return;
    var t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty;
    tx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && !e.target.closest('.blockbody')) {
      swiped = true;
      if (dx > 0) reader.backSentence(); else reader.fwdSentence();
    }
  });
  stage.addEventListener('click', function (e) {
    if (swiped) { swiped = false; return; }
    if (e.target.closest('.block')) return;
    reader.toggle();
  });

  function onKey(e) {
    if (e.target.closest && e.target.closest('input, textarea, select')) { if (e.key === 'Escape') closeSheets(); return; }
    if (e.key === 'Escape') { closeSheets(); return; }
    if (!$('scrim').hidden) return;
    var k = e.key, used = true;
    if (k === ' ') { reader.toggle(); if (!reader.playing) savePos(); }
    else if (k === 'ArrowLeft') e.shiftKey ? reader.step(-1) : reader.backSentence();
    else if (k === 'ArrowRight') e.shiftKey ? reader.step(1) : reader.fwdSentence();
    else if (k === 'ArrowUp') setWpm(S.wpm + 25);
    else if (k === 'ArrowDown') setWpm(S.wpm - 25);
    else if (k === 'g' || k === 'G') askPage();
    else if (k === 'Enter' && summaryOpen) { hideSummary(); reader.play(); }
    else if (k === 'Enter' && reader.atBlock) reader.play();
    else used = false;
    if (used) e.preventDefault();
  }
  document.addEventListener('keydown', onKey);

  /* ---------- float: always-on-top window (Document Picture-in-Picture) ---------- */
  var pipWin = null;
  $('float').addEventListener('click', function () {
    if (pipWin) { pipWin.close(); return; }
    if (!('documentPictureInPicture' in window)) {
      notice('Floating on top needs Chrome or Edge on a computer. Opening a small window instead.', 6000);
      try { window.open(location.href, 'absorber-mini', 'width=480,height=360'); } catch (x) {}
      return;
    }
    window.documentPictureInPicture.requestWindow({ width: 480, height: 320 }).then(function (w) {
      pipWin = w;
      Array.prototype.forEach.call(document.styleSheets, function (ss) {
        try {
          var st = w.document.createElement('style');
          st.textContent = Array.prototype.map.call(ss.cssRules, function (r) { return r.cssText; }).join('\n');
          w.document.head.appendChild(st);
        } catch (x) {
          var l = w.document.createElement('link'); l.rel = 'stylesheet'; l.href = ss.href; w.document.head.appendChild(l);
        }
      });
      w.document.title = 'AI Absorber';
      w.document.documentElement.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') || '');
      var parked = document.createElement('div');
      parked.className = 'parked';
      parked.textContent = 'The reader is floating in its own window. Close it to bring the reader back here.';
      leftEl.before(parked);
      w.document.body.classList.add('pip');
      w.document.body.appendChild(leftEl);
      w.document.addEventListener('keydown', onKey);
      $('float').textContent = 'Dock';
      w.addEventListener('pagehide', function () {
        parked.replaceWith(leftEl);
        pipWin = null;
        $('float').innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M3 5h18v8h-2V7H5v10h6v2H3zM13 13h8v6h-8z"/></svg>Float';
      });
    }).catch(function (e) { notice('Could not open a floating window: ' + e.message); });
  });

  /* ---------- live feed from the local bridge ---------- */
  function fmtTime(t) { var d = t ? new Date(t) : new Date(); return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function feedStream() {
    if (live.st && live.st.alive()) return live.st;
    live.st = startStream('Live · waiting for AI output', { autoplay: S.autoplayFeed });
    live.cur = null; live.starts = [];
    return live.st;
  }
  function feedHeader(id, title, at, cont) {
    var st = feedStream(), t = st.text();
    var pre = t && !/\n\n$/.test(t) ? (/\n$/.test(t) ? '\n' : '\n\n') : '';
    live.starts.push(t.length + pre.length);
    st.push(pre + '## ' + title + (cont ? ' (continued)' : ' · ' + fmtTime(at)) + '\n\n');
    live.cur = id;
    $('docTitle').textContent = 'Live · ' + title;
    $('latest').hidden = false;
    if (S.autoplayFeed && !reader.playing && !reader.waiting && !reader.userPaused && !reader.atBlock) reader.play();
  }
  var feedHold = [];
  function onFeed(ev) {
    var st;
    if (doc.libId && ev.type !== 'hello' && !(live.st && live.st.alive())) {
      // You're reading a book: keep the answer waiting, and say so on the Live badge until you switch.
      feedHold.push(ev);
      var waiting = feedHold.filter(function (e) { return e.type === 'message' || e.type === 'start'; }).length;
      showHeld(waiting);
      if (waiting === 1 && (ev.type === 'message' || ev.type === 'start')) notice('New answer from ' + (ev.title || 'your AI tools') + '.', 30000, { label: 'Read it now', fn: switchToFeed });
      return;
    }
    if (ev.type === 'hello') { setLive(true); return; }
    if (ev.type === 'message') {
      if (live.ids[ev.id]) return;
      live.ids[ev.id] = 1;
      feedHeader(ev.id, ev.title, ev.at);
      feedStream().push(ev.text.replace(/\s+$/, '') + '\n\n');
      live.cur = null;
    } else if (ev.type === 'start') {
      if (live.titles[ev.id]) { live.resync[ev.id] = true; return; }
      live.titles[ev.id] = ev.title; live.got[ev.id] = 0;
      feedHeader(ev.id, ev.title, ev.at);
    } else if (ev.type === 'delta') {
      var text = ev.text;
      if (live.resync[ev.id]) { text = text.slice(live.got[ev.id] || 0); live.resync[ev.id] = false; }
      if (!text) return;
      live.got[ev.id] = (live.got[ev.id] || 0) + text.length;
      if (live.cur !== ev.id) feedHeader(ev.id, live.titles[ev.id] || 'AI', null, !!live.got[ev.id] && live.got[ev.id] !== text.length);
      feedStream().push(text);
    } else if (ev.type === 'end') {
      if (live.cur === ev.id) { st = feedStream(); st.push(/\n\n$/.test(st.text()) ? '' : '\n\n'); live.cur = null; }
      delete live.titles[ev.id];
    }
  }
  function switchToFeed() {
    savePos(); doc.libId = ''; var h = feedHold; feedHold = []; showHeld(0); h.forEach(onFeed);
  }
  function showHeld(n) {
    var pill = $('livePill');
    pill.classList.toggle('held', n > 0);
    pill.textContent = n > 0 ? 'Live · ' + n + ' new' : (pill.classList.contains('off') ? 'Reconnecting' : 'Live');
    pill.title = n > 0 ? 'Tap to read the new answers' : live.url;
  }
  $('livePill').addEventListener('click', function () { if (feedHold.length) switchToFeed(); });
  function setLive(on) {
    var pill = $('livePill');
    pill.hidden = !live.es;
    pill.classList.toggle('off', !on);
    pill.textContent = on ? 'Live' : 'Reconnecting';
    pill.title = live.url;
  }
  function connectBridge(url, quiet) {
    url = String(url || '').replace(/\/+$/, '');
    if (!url) return;
    if (live.es) live.es.close();
    live.url = url; live.on = true;
    var es = new EventSource(url + '/events?backlog=' + (Object.keys(live.ids).length ? 0 : 3));
    live.es = es;
    var opened = false;
    es.onmessage = function (m) { opened = true; try { onFeed(JSON.parse(m.data)); } catch (x) {} };
    es.onerror = function () {
      setLive(false);
      if (!opened && !quiet) notice('Could not reach the bridge at ' + url + '. Start it with: npx github:iDevelopForU/AI-absorber', 8000);
      if (!opened) { es.close(); live.es = null; live.on = false; $('livePill').hidden = true; }
      else { es.close(); setTimeout(function () { if (live.es === es) connectBridge(url, true); }, 2500); }
    };
    setLive(false);
  }
  $('connect').addEventListener('click', function () {
    S.bridge = $('bridge').value.trim() || DEF.bridge; S.bridgeOn = true; saveSettings();
    closeSheets(); connectBridge(S.bridge);
  });
  $('latest').addEventListener('click', function () {
    if (!live.st || !live.st.alive() || !live.starts.length) return;
    var off = live.starts[live.starts.length - 1];
    var idx = A.parse(A.safe(live.st.text().slice(0, off), true)).length;
    reader.seek(A.unitOf(units, idx)); if (!reader.playing) reader.play();
  });
  document.addEventListener('visibilitychange', function () { if (document.hidden) { reader.pause(); savePos(); } });
  window.addEventListener('pagehide', savePos);

  /* ---------- settings ---------- */
  function fillSettings() {
    $('provider').value = S.provider; $('base').value = S.base; $('model').value = S.model; $('key').value = S.key;
    $('remember').checked = S.remember; $('shape').checked = S.shape; $('blockMode').value = S.blockMode;
    $('rewind').checked = S.rewind; $('size').value = S.size;
    $('bridge').value = S.bridge; $('autoplayFeed').checked = S.autoplayFeed; $('ocr').value = S.ocr;
    $('chunks').value = S.flow ? 'flow' : S.chunks ? '1' : '0';
    $('flowDim').value = S.flowDim; $('flowChange').value = S.flowChange; $('flowBlur').checked = S.flowBlur; flowOptions(); $('adaptive').value = S.adaptive ? '1' : '0';
    $('importance').value = S.importance; $('aiSummary').checked = S.aiSummary; $('study').checked = S.study; $('studyPre').checked = S.studyPre; $('studyRecall').checked = S.studyRecall; $('studySpeed').checked = S.studySpeed; $('keys').checked = S.keys; $('peek').checked = S.peek; $('gaze').checked = S.gaze; $('gazeBack').value = String(S.gazeBack); $('gazeShow').checked = S.gazeShow; calStatus();
    stage.classList.remove('size-s', 'size-m', 'size-l'); stage.classList.add('size-' + S.size);
    $('wpmOut').textContent = S.wpm;
  }
  $('provider').addEventListener('change', function () {
    var p = $('provider').value, other = p === 'anthropic' ? 'openai' : 'anthropic';
    if (!S.base || S.base === BASES[other]) S.base = BASES[p];
    if (p === 'openai' && S.model === DEF.model) S.model = '';
    if (p === 'anthropic' && !S.model) S.model = DEF.model;
    S.provider = p; saveSettings(); fillSettings();
  });
  [['base', 'value'], ['model', 'value'], ['key', 'value'], ['remember', 'checked'], ['shape', 'checked'],
   ['blockMode', 'value'], ['rewind', 'checked'], ['size', 'value'], ['autoplayFeed', 'checked'], ['ocr', 'value']].forEach(function (f) {
    $(f[0]).addEventListener('change', function () {
      S[f[0]] = f[1] === 'value' ? $(f[0]).value.trim() : $(f[0]).checked;
      reader.blockMode = S.blockMode; reader.rewind = S.rewind;
      saveSettings(); fillSettings();
    });
  });

  /* Beta: absorb settings */
  $('chunks').addEventListener('change', function () {
    S.flow = this.value === 'flow'; if (!S.flow) S.chunks = this.value === '1';
    saveSettings(); rebuild(); if (!S.flow) flowOff(); flowOptions(); reader.show();
  });
  // Tune the moving text while it plays: changes show on the next word.
  $('flowDim').addEventListener('input', function () { S.flowDim = +this.value; saveSettings(); flowOptions(); reader.show(); });
  $('flowChange').addEventListener('change', function () { S.flowChange = this.value; saveSettings(); flowOptions(); });
  $('flowBlur').addEventListener('change', function () { S.flowBlur = this.checked; saveSettings(); flowOptions(); reader.show(); });
  $('study').addEventListener('change', function () { S.study = this.checked; saveSettings(); if (S.study) { closeSheets(); studySetup(); } else { studyClose(); study.secs = []; } });
  $('studySpeed').addEventListener('change', function () { S.studySpeed = this.checked; saveSettings(); });
  $('studyPre').addEventListener('change', function () { S.studyPre = this.checked; saveSettings(); });
  $('studyRecall').addEventListener('change', function () { S.studyRecall = this.checked; saveSettings(); });
  $('keys').addEventListener('change', function () { S.keys = this.checked; saveSettings(); reader.show(); });
  $('peek').addEventListener('change', function () { S.peek = this.checked; saveSettings(); updatePeek(); });
  $('gazeBack').addEventListener('change', function () { S.gazeBack = +this.value; saveSettings(); });
  $('gazeCal').addEventListener('click', calibrate);
  $('gazeForget').addEventListener('click', function () {
    gazeCal = null; store.set(KEY + 'gazeCal', null); if (gaze) gaze.setModel(null); calStatus();
  });
  $('gazeShow').addEventListener('change', function () {
    S.gazeShow = this.checked; saveSettings();
    if (!S.gazeShow) { var d = document.getElementById('gazeSeen'); if (d) d.hidden = true; }
  });
  $('gaze').addEventListener('change', function () {
    S.gaze = this.checked; saveSettings();
    if (!S.gaze) { gazePaused = false; if (gaze) gaze.stop(); gazeDot(); }
    else { gazeDot('', 'Camera turns on when you press play'); if (reader.playing) gazeState({ playing: true }); }
  });
  $('adaptive').addEventListener('change', function () {
    S.adaptive = this.value === '1'; saveSettings();
    if (S.adaptive && docItems.length) A.loadFreq(A.langOf(docItems)).then(rebuild); else rebuild();
  });
  $('importance').addEventListener('change', function () {
    S.importance = this.value; saveSettings();
    ai = { scores: {}, toS: -1, busy: false, failed: false };
    rebuild();
    if (S.importance === 'ai') maybeAnalyze(units[reader.cur], true);
  });
  $('aiSummary').addEventListener('change', function () { S.aiSummary = this.checked; saveSettings(); });

  /* ---------- start ---------- */
  fillSettings();
  if (S.adaptive) ['en', 'ru'].forEach(function (l) { A.loadFreq(l).then(function () { if (!freqReady[l]) { freqReady[l] = 1; if (docItems.length && A.langOf(docItems) === l) rebuild(); } }); });
  var lastBook = store.get(KEY + 'last', '');
  loadDoc('Welcome — tap the word to start', DEMO);
  // ?read=<link> opens a web page straight away (handy for a bookmarklet or a shared link).
  var readParam = null;
  try { readParam = new URLSearchParams(location.search).get('read'); } catch (x) {}
  if (readParam) setTimeout(function () { openUrl(readParam); }, 0);
  if (!readParam) (function () {
    var last = lastBook;
    // Through openFromLibrary, so a copy made by an older version is re-read first (e.g. to add images).
    if (last) A.lib.get(last).then(function (rec) { if (rec && rec.md && doc.title.indexOf('Welcome') === 0) openFromLibrary(rec.id); });
  })();
  (function () {
    var q = null;
    try { q = new URLSearchParams(location.search).get('bridge'); } catch (x) {}
    var local = location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    if (q) connectBridge(q);
    else if (local) connectBridge(location.origin, true);
    else if (S.bridgeOn) connectBridge(S.bridge, true);
  })();

  /* Small public API so other tools (an extension, a bookmarklet, an embedding page) can feed text in. */
  A.app = {
    read: function (text, title) { loadDoc(title || 'Text', text, { autoplay: true }); },
    stream: function (title) { return startStream(title || 'Stream'); },
    reader: reader,
    gaze: function () { return gazeTracker(); },
    calibrate: calibrate
  };
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (d && d.type === 'absorber:read' && typeof d.text === 'string') A.app.read(d.text, d.title);
  });
})(window.Absorber);
