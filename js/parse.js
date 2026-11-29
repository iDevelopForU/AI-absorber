/* AI Absorber — text model.
 * Turns markdown-ish text into a flat list of items:
 *   { t:'w', w, p, s, h, o, n }      one word (p = paragraph, s = sentence, h = heading level,
 *                                    o = offset of its source line in the text, n = word number in that line)
 *   { t:'b', kind:'code', lang, text, p, s }
 *   { t:'b', kind:'table', rows, p, s }
 *   { t:'b', kind:'image', src, alt, p, s }   from ![alt](src); src may be a URL or img:N
 * The parse is prefix-stable: parsing a longer text never changes the items
 * produced for the shorter one, so a stream can be re-parsed as it grows.
 */
(function (A) {
  'use strict';
  var FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
  var TROW = /^\s*\|.*\|\s*$/;
  var TSEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  var IMG = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
  var END = /[.!?…]["'”’»)\]]*$/;

  function closer(fence) {
    var ch = fence[0] === '`' ? '`' : '~';
    return new RegExp('^\\s{0,3}' + ch + '{' + fence.length + ',}\\s*$');
  }

  function inline(s) {
    return s
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
      .replace(/<\/?[a-z][^>]*>/gi, '');
  }

  function cells(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '')
      .split(/(?<!\\)\|/)
      .map(function (c) { return inline(c.trim().replace(/\\\|/g, '|')); });
  }

  function parse(text) {
    var lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    var offs = [], acc = 0;
    for (var q = 0; q < lines.length; q++) { offs.push(acc); acc += lines[q].length + 1; }
    var items = [];
    var p = -1, s = -1, inPara = false, brk = false;
    function startPara() { p++; s++; inPara = true; brk = false; }
    function endPara() { inPara = false; }
    function addWords(txt, h, o) {
      var ws = txt.split(/\s+/), n = 0;
      for (var k = 0; k < ws.length; k++) {
        var w = ws[k];
        if (!w) continue;
        if (brk) { s++; brk = false; }
        items.push({ t: 'w', w: w, p: p, s: s, h: h || 0, o: o, n: n++ });
        if (END.test(w)) brk = true;
      }
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i], m;

      if ((m = line.match(FENCE))) {
        var close = closer(m[1]), body = [], o0 = offs[i];
        i++;
        while (i < lines.length && !close.test(lines[i])) { body.push(lines[i]); i++; }
        endPara(); startPara();
        items.push({ t: 'b', kind: 'code', lang: m[2] || '', text: body.join('\n'), p: p, s: s, o: o0, n: 0 });
        endPara();
        continue;
      }

      if (TROW.test(line)) {
        var j = i;
        while (j < lines.length && TROW.test(lines[j])) j++;
        if (j - i >= 2) {
          var rows = lines.slice(i, j).filter(function (l) { return !TSEP.test(l); }).map(cells);
          endPara(); startPara();
          items.push({ t: 'b', kind: 'table', rows: rows, p: p, s: s, o: offs[i], n: 0 });
          endPara();
          i = j - 1;
          continue;
        }
      }

      var t = line.trim();
      if (!t) { endPara(); continue; }
      if ((m = t.match(/^(#{1,6})\s+(.*)$/))) {
        endPara(); startPara(); addWords(inline(m[2]), m[1].length, offs[i]); endPara();
        continue;
      }
      if (/^([-*_]\s*){3,}$/.test(t)) { endPara(); continue; }
      var bodyText = t, list = false;
      while ((m = bodyText.match(/^>\s?(.*)$/))) bodyText = m[1];
      if ((m = bodyText.match(/^([-*+]|\d{1,3}[.)])\s+(.*)$/))) { bodyText = m[2]; list = true; }
      if (list || !inPara) { endPara(); startPara(); }
      if (bodyText.indexOf('![') >= 0 && IMG.test(bodyText)) {
        // Images become their own blocks, in place; text around them stays prose.
        IMG.lastIndex = 0;
        var last = 0, mm, nWords = 0;
        while ((mm = IMG.exec(bodyText))) {
          var before = inline(bodyText.slice(last, mm.index));
          if (before.trim()) { addWords(before, 0, offs[i]); nWords += before.trim().split(/\s+/).length; }
          endPara(); startPara();
          items.push({ t: 'b', kind: 'image', src: mm[2], alt: inline(mm[1]).trim(), p: p, s: s, o: offs[i], n: nWords });
          endPara(); startPara();
          last = IMG.lastIndex;
        }
        IMG.lastIndex = 0;
        var after = inline(bodyText.slice(last));
        if (after.trim()) addWords(after, 0, offs[i]);
        continue;
      }
      addWords(inline(bodyText), 0, offs[i]);
    }
    return items;
  }

  /* The part of a growing stream that is safe to show: whole lines only,
   * never an unclosed code fence, never a table that may still be growing. */
  function safe(text, final) {
    text = String(text).replace(/\r\n?/g, '\n');
    if (final) return text;
    var cut = text.lastIndexOf('\n');
    if (cut < 0) return '';
    var lines = text.slice(0, cut).split('\n');
    var keep = 0, fence = null;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i], m;
      if (fence) { if (fence.test(l)) { fence = null; keep = i + 1; } continue; }
      if ((m = l.match(FENCE))) { fence = closer(m[1]); continue; }
      if (TROW.test(l)) continue;
      keep = i + 1;
    }
    return lines.slice(0, keep).join('\n');
  }

  A.parse = parse;
  A.safe = safe;
})(typeof window !== 'undefined' ? (window.Absorber = window.Absorber || {}) : module.exports);
