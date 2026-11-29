/* AI Absorber — turning files and pasted content into markdown-ish text.
 * .txt .md .html .eml .pdf .epub .docx, plus rich paste (Outlook, Teams, web pages).
 * PDF, EPUB and Word libraries load from cdnjs only when first needed. */
(function (A) {
  'use strict';
  var CDN = {
    pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    pdfWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
    zip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    docx: 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js'
  };
  var loaded = {};
  function load(src) {
    return loaded[src] || (loaded[src] = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = function () { delete loaded[src]; rej(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    }));
  }
  A.loadScript = load;
  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  /* ---------- images ----------
   * Imported images are kept as Blobs in a bag; the text refers to them as ![alt](img:N). */
  function ImageBag() { this.items = []; this.pending = []; }
  ImageBag.prototype.add = function (blobOrPromise) {
    if (this.items.length >= 400) return null;
    var i = this.items.length, self = this;
    this.items.push(null);
    this.pending.push(Promise.resolve(blobOrPromise).then(function (b) { self.items[i] = b || null; }, function () { self.items[i] = null; }));
    return 'img:' + i;
  };
  ImageBag.prototype.done = function () { var self = this; return Promise.all(this.pending).then(function () { return self.items; }); };
  A.ImageBag = ImageBag;
  function dataUrlBlob(u) {
    var m = /^data:([^;,]+)?((?:;[^;,]+)*?)(;base64)?,(.*)$/i.exec(u);
    if (!m) return null;
    var type = m[1] || 'application/octet-stream', bin;
    try { bin = m[3] ? atob(m[4]) : decodeURIComponent(m[4]); } catch (e) { return null; }
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 255;
    return new Blob([bytes], { type: type });
  }
  A.dataUrlBlob = dataUrlBlob;
  var MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp' };
  function mimeOf(path) { return MIME[(path.split('.').pop() || '').toLowerCase()] || 'application/octet-stream'; }
  /* Turn an <img> src into something the reader can show: a bag ref, a web URL, or nothing. */
  function imgRef(src, bag, resolveRel) {
    src = String(src || '').trim();
    if (!src) return null;
    if (/^data:image\//i.test(src)) return bag ? bag.add(dataUrlBlob(src)) : null;
    if (/^https?:\/\//i.test(src)) return src;
    if (/^\/\//.test(src)) return 'https:' + src;
    return resolveRel ? resolveRel(src) : null;
  }

  /* ---------- HTML → markdown-ish ---------- */
  function isDataTable(t) {
    if (t.querySelector('table')) return false;
    var rows = t.rows, cells = 0, chars = 0, maxc = 0;
    if (!rows || rows.length < 2) return false;
    for (var r = 0; r < rows.length; r++) {
      maxc = Math.max(maxc, rows[r].cells.length);
      for (var c = 0; c < rows[r].cells.length; c++) { cells++; chars += clean(rows[r].cells[c].textContent).length; }
    }
    return maxc >= 2 && cells > 0 && chars / cells < 80;
  }
  function tableMd(t) {
    var rows = Array.prototype.map.call(t.rows, function (r) {
      return Array.prototype.map.call(r.cells, function (c) { return clean(c.textContent).replace(/\|/g, '/') || ' '; });
    });
    var w = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    function line(r) { while (r.length < w) r.push(' '); return '| ' + r.join(' | ') + ' |'; }
    var out = [line(rows[0]), '|' + new Array(w + 1).join(' --- |')];
    for (var i = 1; i < rows.length; i++) out.push(line(rows[i]));
    return out.join('\n');
  }
  var BLOCK = /^(p|div|li|blockquote|section|article|header|footer|main|aside|nav|ul|ol|dl|dd|dt|tr|figure|figcaption|address)$/;
  A.htmlToMd = function (root, opt) {
    opt = opt || {};
    var out = [], buf = '';
    function image(el, src) {
      var w = parseInt(el.getAttribute('width'), 10), h = parseInt(el.getAttribute('height'), 10);
      if ((w && w <= 4) || (h && h <= 4)) return; // tracking pixels
      var ref = imgRef(src, opt.images, opt.resolve);
      if (!ref) return;
      var alt = clean(el.getAttribute('alt') || el.getAttribute('title') || '').replace(/[\[\]]/g, '');
      flush();
      out.push('![' + alt + '](' + ref.replace(/[\s()]/g, encodeURIComponent) + ')');
    }
    function flush() { var t = clean(buf); if (t) out.push(t); buf = ''; }
    function walk(n) {
      if (n.nodeType === 3) { buf += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      var tag = n.tagName.toLowerCase();
      if (tag === 'img') { image(n, n.getAttribute('src') || n.getAttribute('data-src')); return; }
      if (tag === 'svg') {
        var si = n.querySelector && n.querySelector('image');
        if (si) image(si, si.getAttribute('href') || si.getAttribute('xlink:href') || si.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
        return;
      }
      if (/^(script|style|head|noscript|template|iframe)$/.test(tag)) return;
      if (tag === 'pre') { flush(); out.push('```\n' + n.textContent.replace(/\n+$/, '') + '\n```'); return; }
      if (tag === 'table' && isDataTable(n)) { flush(); out.push(tableMd(n)); return; }
      if (tag === 'br') { flush(); return; }
      if (/^h[1-6]$/.test(tag)) { flush(); var h = clean(n.textContent); if (h) out.push(new Array(+tag[1] + 1).join('#') + ' ' + h); return; }
      var block = BLOCK.test(tag) || tag === 'table' || tag === 'td' || tag === 'th';
      if (block) flush();
      for (var c = n.firstChild; c; c = c.nextSibling) walk(c);
      if (block) flush();
    }
    if (root) walk(root);
    flush();
    return out.join('\n\n');
  };
  A.htmlStringToMd = function (html, opt) { return A.htmlToMd(new DOMParser().parseFromString(html, 'text/html').body, opt); };

  /* ---------- email clean-up ---------- */
  A.trimReplies = function (md) {
    var lines = md.split('\n'), out = [], chars = 0;
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (chars > 40) {
        if (/^-{2,}\s*Original Message/i.test(t) || /^_{5,}$/.test(t) || /^--\s*$/.test(t) ||
            /^On .{5,160}wrote:$/i.test(t) ||
            (/^From:\s/i.test(t) && (/\b(Sent|Date):/i.test(t) || /^(Sent|Date):/i.test((lines[i + 1] || '').trim())))) break;
      }
      if (/^>/.test(t)) continue;
      out.push(lines[i]); chars += t.length;
    }
    return out.join('\n');
  };

  /* ---------- .eml ---------- */
  function b64(t) { var s = atob(t.replace(/\s+/g, '')); var u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  function qp(t) {
    t = t.replace(/=\r?\n/g, '');
    var out = [], enc = new TextEncoder();
    for (var i = 0; i < t.length; i++) {
      var h = t.substr(i + 1, 2);
      if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(h)) { out.push(parseInt(h, 16)); i += 2; }
      else { var b = enc.encode(t[i]); for (var k = 0; k < b.length; k++) out.push(b[k]); }
    }
    return new Uint8Array(out);
  }
  function decode(bytes, cs) { try { return new TextDecoder(cs || 'utf-8').decode(bytes); } catch (e) { return new TextDecoder().decode(bytes); } }
  function words(s) {
    return String(s || '').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, function (m, cs, e, t) {
      try { return decode(e.toLowerCase() === 'b' ? b64(t) : qp(t.replace(/_/g, ' ')), cs); } catch (x) { return t; }
    });
  }
  function headers(h) {
    var o = {};
    h.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach(function (l) {
      var i = l.indexOf(':'); if (i > 0) o[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
    });
    return o;
  }
  function part(raw, list) {
    raw = raw.replace(/^\r?\n/, '');
    var k = raw.search(/\r?\n\r?\n/);
    var h = headers(k < 0 ? raw : raw.slice(0, k));
    var body = k < 0 ? '' : raw.slice(k).replace(/^\r?\n\r?\n/, '');
    var ct = h['content-type'] || 'text/plain';
    var bm = ct.match(/boundary="?([^";]+)"?/i);
    if (/multipart/i.test(ct) && bm) {
      body.split('--' + bm[1]).slice(1).forEach(function (p) { if (!/^--/.test(p)) part(p, list); });
      return h;
    }
    var cs = (ct.match(/charset="?([^";]+)"?/i) || [])[1];
    var te = (h['content-transfer-encoding'] || '').toLowerCase();
    var bytes = te === 'base64' ? b64(body) : te === 'quoted-printable' ? qp(body) : new TextEncoder().encode(body);
    var type = ct.split(';')[0].trim().toLowerCase();
    var cid = (h['content-id'] || '').replace(/^<|>$/g, '');
    if (/^image\//.test(type)) list.push({ type: type, bytes: bytes, cid: cid, name: (h['content-disposition'] || '').match(/filename="?([^";]+)/i) });
    else list.push({ type: type, text: decode(bytes, cs) });
    return h;
  }
  A.emlToMd = function (raw, bag) {
    var parts = [], h = part(raw, parts);
    function cidRef(src) {
      var m = /^cid:(.+)$/i.exec(src); if (!m || !bag) return null;
      var want = decodeURIComponent(m[1]);
      var img = parts.filter(function (p) { return p.bytes && p.cid === want; })[0];
      return img ? bag.add(new Blob([img.bytes], { type: img.type })) : null;
    }
    var html = parts.filter(function (p) { return p.type === 'text/html'; })[0];
    var plain = parts.filter(function (p) { return p.type === 'text/plain'; })[0];
    var body;
    if (html) {
      var doc = new DOMParser().parseFromString(html.text, 'text/html');
      var hasData = Array.prototype.some.call(doc.querySelectorAll('table'), isDataTable);
      var hasImg = Array.prototype.some.call(doc.querySelectorAll('img'), function (i) { var w = parseInt(i.getAttribute('width'), 10); return !(w && w <= 4); });
      body = hasData || hasImg || !plain ? A.htmlToMd(doc.body, { images: bag, resolve: cidRef }) : plain.text;
    } else body = plain ? plain.text : '';
    var subject = words(h.subject) || 'Email';
    var meta = [words(h.from) && 'From ' + words(h.from), h.date].filter(Boolean).join(' · ');
    return { title: subject, md: '# ' + subject + '\n\n' + (meta ? meta + '\n\n' : '') + body };
  };

  /* ---------- EPUB ---------- */
  function norm(p) {
    var out = [];
    p.split('#')[0].split('/').forEach(function (seg) { if (seg === '..') out.pop(); else if (seg && seg !== '.') out.push(seg); });
    return out.join('/');
  }
  function xhtmlBody(src) {
    var d = new DOMParser().parseFromString(src, 'application/xhtml+xml');
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(src, 'text/html');
    return d.body || d.getElementsByTagName('body')[0] || d.documentElement;
  }
  function epub(file, bag) {
    var zip;
    return load(CDN.zip).then(function () { return file.arrayBuffer(); })
      .then(function (buf) { return window.JSZip.loadAsync(buf); })
      .then(function (z) { zip = z; return zip.file('META-INF/container.xml').async('string'); })
      .then(function (container) {
        var opfPath = container.match(/full-path="([^"]+)"/)[1];
        var dir = opfPath.indexOf('/') >= 0 ? opfPath.replace(/[^/]+$/, '') : '';
        return zip.file(opfPath).async('string').then(function (x) {
          var opf = new DOMParser().parseFromString(x, 'application/xml'), man = {};
          Array.prototype.forEach.call(opf.getElementsByTagName('item'), function (it) { man[it.getAttribute('id')] = it.getAttribute('href'); });
          var t = opf.getElementsByTagName('dc:title')[0];
          var refs = Array.prototype.map.call(opf.getElementsByTagName('itemref'), function (r) { return man[r.getAttribute('idref')]; }).filter(Boolean);
          return Promise.all(refs.map(function (href) {
            var path = decodeURIComponent(norm(dir + href));
            var f = zip.file(path), base = path.replace(/[^/]+$/, '');
            function resolve(src) {
              var ip = decodeURIComponent(norm(base + src)), zf = zip.file(ip);
              return zf ? bag.add(zf.async('uint8array').then(function (u) { return new Blob([u], { type: mimeOf(ip) }); })) : null;
            }
            return f ? f.async('string').then(function (src) { return A.htmlToMd(xhtmlBody(src), { images: bag, resolve: resolve }); }) : '';
          })).then(function (parts) { return { title: t ? clean(t.textContent) : '', md: parts.filter(Boolean).join('\n\n') }; });
        });
      });
  }

  /* ---------- Word ---------- */
  function docx(file, bag) {
    return load(CDN.docx).then(function () { return file.arrayBuffer(); })
      .then(function (buf) { return window.mammoth.convertToHtml({ arrayBuffer: buf }); })  // images arrive as data: URLs
      .then(function (r) { return A.htmlStringToMd(r.value, { images: bag }); });
  }

  A.importFile = function (file, opt) {
    opt = opt || {};
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    var title = file.name.replace(/\.[^.]+$/, '');
    var bag = new ImageBag();
    var job;
    if (ext === 'pdf') job = (opt.bytes ? Promise.resolve(opt.bytes) : file.arrayBuffer()).then(function (buf) {
      return A.pdfToMd(new Uint8Array(buf.slice ? buf.slice(0) : buf), { ocr: opt.ocr, onProgress: opt.onProgress, images: bag });
    }).then(function (r) { r.title = r.title || title; return r; });
    else if (ext === 'epub') job = epub(file, bag).then(function (r) { return { title: r.title || title, md: r.md }; });
    else if (ext === 'docx') job = docx(file, bag).then(function (md) { return { title: title, md: md }; });
    else if (ext === 'eml') job = file.text().then(function (s) { return A.emlToMd(s, bag); });
    else if (ext === 'html' || ext === 'htm') job = file.text().then(function (s) { return { title: title, md: A.htmlStringToMd(s, { images: bag }) }; });
    else job = file.text().then(function (s) { return { title: title, md: s }; });
    return job.then(function (r) {
      r.kind = ext;
      if (opt.trim) r.md = A.trimReplies(r.md);
      return bag.done().then(function (images) { r.images = images; return r; });
    });
  };
})(window.Absorber = window.Absorber || {});
