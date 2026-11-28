/* AI Absorber — PDF to text, tuned for accuracy in Russian and other non-Latin scripts.
 *
 * 1. PDF.js with character maps and standard fonts (needed by many Cyrillic PDFs).
 * 2. Text normalised: NFC (й, ё), ligatures, soft hyphens, zero-width characters.
 * 3. Lines rebuilt from glyph positions; word gaps measured relative to font size.
 * 4. Paragraphs from layout: vertical gaps, first-line indents, dialogue dashes, bullets.
 *    Headings from font size. Words hyphenated across lines re-joined (any script).
 * 5. Running headers, footers and page numbers removed.
 * 6. Pages with no text layer (scans) or garbled text are read with OCR (Tesseract, rus+eng).
 */
(function (A) {
  'use strict';
  var V = '3.11.174';
  var URLS = {
    pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + V + '/pdf.min.js',
    worker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + V + '/pdf.worker.min.js',
    cmaps: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + V + '/cmaps/',
    fonts: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + V + '/standard_fonts/',
    tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
    tessWorker: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
    tessCore: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1'
  };
  A.PDF_VERSION = 2; // bump when extraction changes, so stored copies are re-read
  A.OCR_LANGS = 'rus+eng';

  var LETTER = /\p{L}/u, LOWER = /^[\p{Ll}]/u;
  var SENT_END = /[.!?…:;»"”)]\s*$/;
  var DIALOGUE = /^[—–]\s/;
  var BULLET = /^[•●▪◦■□·]\s*/;

  function norm(s) {
    return String(s)
      .replace(/[ﬀ-ﬆ]/g, function (c) { return c.normalize('NFKC'); })
      .normalize('NFC')
      .replace(/[​-‍⁠﻿]/g, '')
      .replace(/[   ]/g, ' ');
  }
  function median(a) {
    if (!a.length) return 0;
    var b = a.slice().sort(function (x, y) { return x - y; });
    return b[b.length >> 1];
  }

  /* ---------- page text → lines ---------- */
  function toLines(tc) {
    var lines = [], cur = null;
    tc.items.forEach(function (it) {
      if (!('str' in it)) return;
      var s = norm(it.str);
      var t = it.transform, x = t[4], y = t[5];
      var h = Math.abs(it.height) || Math.hypot(t[2], t[3]) || 10;
      var w = it.width || 0;
      if (!s.trim()) {
        if (cur && s) { cur.text += ' '; cur.end = Math.max(cur.end, x + w); }
        return;
      }
      if (!cur || Math.abs(y - cur.y) > Math.max(h, cur.h) * 0.45 || x < cur.end - Math.max(h, cur.h) * 2) {
        cur = { text: '', x: x, y: y, h: h, end: x, hs: [] };
        lines.push(cur);
      } else {
        var gap = x - cur.end;
        if (gap > Math.max(h, cur.h) * 0.12 && !/\s$/.test(cur.text) && !/^\s/.test(s)) cur.text += ' ';
      }
      cur.text += s;
      cur.end = Math.max(cur.end, x + w);
      cur.hs.push(h);
      if (it.hasEOL) cur = null;
    });
    lines.forEach(function (l) { l.text = l.text.replace(/\s+/g, ' ').trim(); l.h = median(l.hs) || l.h; delete l.hs; });
    return lines.filter(function (l) { return l.text; });
  }

  /* Is a page's text unusable? (no text layer, or broken font encoding) */
  function quality(lines) {
    var s = lines.map(function (l) { return l.text; }).join(' ').replace(/\s+/g, '');
    if (s.length < 25) return 'empty';
    var letters = (s.match(/\p{L}/gu) || []).length;
    var bad = (s.match(/[-�\u0000-\u001F]/g) || []).length;
    var latin1 = (s.match(/[À-ÿ]/g) || []).length;
    var cyr = (s.match(/[Ѐ-ӿ]/g) || []).length;
    if (bad / s.length > 0.03) return 'garbled';
    if (letters / s.length < 0.45) return 'garbled';
    if (!cyr && latin1 / Math.max(letters, 1) > 0.25) return 'garbled'; // cp1251 shown as Latin-1 (Ð, Ñ …)
    return 'ok';
  }

  /* Running headers/footers and page numbers: in the top/bottom band, repeated across pages. */
  function stripFurniture(pages) {
    var counts = {}, n = pages.length;
    function key(l) { return l.text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' '); }
    function band(p, l) { return l.y > p.H * 0.92 || l.y < p.H * 0.08; }
    pages.forEach(function (p) {
      var seen = {};
      p.lines.forEach(function (l) { if (band(p, l)) { var k = key(l); if (!seen[k]) { seen[k] = 1; counts[k] = (counts[k] || 0) + 1; } } });
    });
    var limit = Math.max(2, Math.ceil(n * 0.3));
    pages.forEach(function (p) {
      p.lines = p.lines.filter(function (l) {
        if (!band(p, l)) return true;
        if (/^[\s\-–—]*(стр\.?|с\.|page|p\.)?\s*\d{1,4}(\s*(\/|из|of)\s*\d{1,4})?[\s\-–—]*$/i.test(l.text)) return false;
        return n < 3 || counts[key(l)] < limit;
      });
    });
  }

  /* ---------- lines → paragraphs (markdown) ---------- */
  function assemble(pages) {
    var all = [];
    pages.forEach(function (p) { if (!p.ocr) p.lines.forEach(function (l) { all.push(l); }); });
    var body = median(all.map(function (l) { return l.h; })) || 10;
    var out = [], para = '', paraHeading = 0, offsets = [];
    var outLen = 0;
    function flush() {
      var t = para.trim();
      if (t) {
        if (/^(#|\||```|~~~|>)/.test(t)) t = ' ' + t; // don't let page text look like markdown syntax
        if (paraHeading) t = '## ' + t;
        out.push(t); outLen += t.length + 2;
      }
      para = ''; paraHeading = 0;
    }
    function join(next) {
      if (!para) { para = next; return; }
      if (/\p{L}[-­]$/u.test(para) && LOWER.test(next)) para = para.replace(/[-­]$/, '') + next;
      else para = para.replace(/­$/, '') + ' ' + next;
    }
    pages.forEach(function (p) {
      offsets.push(outLen + (para ? para.length + 1 : 0));
      if (p.ocr) {
        p.paras.forEach(function (t, i) {
          if (i === 0 && para && !SENT_END.test(para) && LOWER.test(t)) { join(t); return; }
          flush(); para = t;
        });
        return;
      }
      var prev = null;
      var gaps = [];
      for (var i = 1; i < p.lines.length; i++) {
        var d = p.lines[i - 1].y - p.lines[i].y;
        if (d > 0 && Math.abs(p.lines[i].h - body) < body * 0.25) gaps.push(d);
      }
      var spacing = median(gaps) || body * 1.3;
      var left = median(p.lines.map(function (l) { return l.x; }));
      var right = Math.max.apply(null, p.lines.map(function (l) { return l.end; }).concat([0]));
      p.lines.forEach(function (l) {
        var heading = l.h >= body * 1.28 && l.text.length <= 160;
        var t = l.text;
        var brk = false;
        if (!prev) {
          // first line on the page continues the previous page's paragraph unless it clearly starts a new one
          brk = !para || SENT_END.test(para) && !LOWER.test(t) || DIALOGUE.test(t) || BULLET.test(t) || heading !== !!paraHeading;
        } else {
          var gap = prev.y - l.y;
          brk = gap > spacing * 1.45 || gap < -spacing                       // blank space, or a new column
            || heading !== !!paraHeading
            || (DIALOGUE.test(t) || BULLET.test(t))
            || (l.x > left + body * 0.9 && SENT_END.test(prev.text))          // indented first line
            || (prev.end < right - body * 3 && SENT_END.test(prev.text) && !heading); // short last line
        }
        if (brk) flush();
        if (BULLET.test(t)) t = '- ' + t.replace(BULLET, '');
        if (heading) paraHeading = 1;
        join(t);
        prev = l;
      });
    });
    flush();
    return { md: out.join('\n\n'), pages: offsets };
  }

  /* ---------- OCR ---------- */
  var tess = null;
  function ocrWorker(progress) {
    if (tess) return tess;
    tess = A.loadScript(URLS.tesseract).then(function () {
      // If the language files can't be downloaded, Tesseract waits forever: give up after 2 minutes.
      var timeout = new Promise(function (res, rej) { setTimeout(function () { rej(new Error('language files did not download')); }, 120000); });
      return Promise.race([timeout, window.Tesseract.createWorker(A.OCR_LANGS.split('+'), 1, {
        workerPath: URLS.tessWorker, corePath: URLS.tessCore,
        logger: function (m) { if (m.status && /loading|initializ/i.test(m.status) && progress) progress('OCR: ' + m.status + (m.progress ? ' ' + Math.round(m.progress * 100) + '%' : '')); }
      })]);
    });
    tess.catch(function () { tess = null; });
    return tess;
  }
  function ocrText(text) {
    // Tesseract: one line per \n, blank line between paragraphs.
    return norm(text).split(/\n\s*\n/).map(function (p) {
      var lines = p.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      var s = '';
      lines.forEach(function (l) {
        if (!s) s = l;
        else if (/\p{L}-$/u.test(s) && LOWER.test(l)) s = s.slice(0, -1) + l;
        else s += ' ' + l;
      });
      return s;
    }).filter(function (t) { return t && LETTER.test(t); });
  }
  function ocrPage(page, worker) {
    var vp1 = page.getViewport({ scale: 1 });
    var scale = Math.min(3, 2200 / Math.max(vp1.width, vp1.height) * 1.4);
    var vp = page.getViewport({ scale: scale });
    var canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    return page.render({ canvasContext: ctx, viewport: vp }).promise
      .then(function () { return worker.recognize(canvas); })
      .then(function (r) { canvas.width = canvas.height = 0; return ocrText(r.data.text || ''); });
  }

  /* ---------- main ---------- */
  A.pdfToMd = function (data, opt) {
    opt = opt || {};
    var say = opt.onProgress || function () {};
    var mode = opt.ocr || 'auto'; // auto | always | never
    var doc, pages = [];
    return A.loadScript(URLS.pdf).then(function () {
      var lib = window.pdfjsLib;
      lib.GlobalWorkerOptions.workerSrc = URLS.worker;
      return lib.getDocument({ data: data, cMapUrl: URLS.cmaps, cMapPacked: true, standardFontDataUrl: URLS.fonts }).promise;
    }).then(function (d) {
      doc = d;
      var chain = Promise.resolve();
      for (var n = 1; n <= doc.numPages; n++) (function (n) {
        chain = chain.then(function () {
          if (n % 10 === 1) say('Reading page ' + n + ' of ' + doc.numPages + '…');
          return doc.getPage(n);
        }).then(function (pg) {
          var H = pg.getViewport({ scale: 1 }).height;
          return pg.getTextContent().then(function (tc) {
            var lines = toLines(tc);
            pages.push({ n: n, H: H, lines: lines, q: quality(lines) });
          });
        });
      })(n);
      return chain;
    }).then(function () {
      var need = pages.filter(function (p) { return mode === 'always' || (mode === 'auto' && p.q !== 'ok'); });
      if (!need.length) return;
      say('Running OCR (Russian + English) on ' + need.length + ' page' + (need.length > 1 ? 's' : '') + '. The first time downloads about 15 MB…');
      return ocrWorker(say).then(function (worker) {
        var chain = Promise.resolve();
        need.forEach(function (p, i) {
          chain = chain.then(function () {
            say('OCR: page ' + p.n + ' (' + (i + 1) + ' of ' + need.length + ')…');
            return doc.getPage(p.n);
          }).then(function (pg) { return ocrPage(pg, worker); })
            .then(function (paras) { p.ocr = true; p.paras = paras; });
        });
        return chain;
      }).catch(function (e) {
        say('OCR unavailable (' + e.message + '). Using the PDF text as it is.');
      });
    }).then(function () {
      stripFurniture(pages.filter(function (p) { return !p.ocr; }));
      var r = assemble(pages);
      return doc.getMetadata().catch(function () { return {}; }).then(function (meta) {
        var t = meta && meta.info && meta.info.Title;
        return {
          md: r.md, pages: r.pages, pageCount: doc.numPages,
          title: t && t.trim().length > 2 && !/^(untitled|microsoft word|документ)/i.test(t) ? norm(t).trim() : '',
          ocrPages: pages.filter(function (p) { return p.ocr; }).length,
          badPages: pages.filter(function (p) { return p.q !== 'ok' && !p.ocr; }).length
        };
      });
    });
  };
  A.pdfToMd._internal = { toLines: toLines, quality: quality, assemble: assemble, norm: norm, ocrText: ocrText };
})(window.Absorber = window.Absorber || {});
