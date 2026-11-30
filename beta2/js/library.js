/* AI Absorber — Library: opened files and where you stopped, kept in this browser (IndexedDB).
 *
 * Each file is identified by a SHA-256 fingerprint of its bytes, so the same book is
 * recognised even if renamed or moved. The extracted text is stored, so a book reopens
 * instantly without picking the file again. PDFs are kept too (up to 80 MB), so they can be
 * re-read with OCR later. Positions are saved as text anchors, so a bookmark survives
 * improvements to text extraction.
 */
(function (A) {
  'use strict';
  var CHANNEL = window.ABSORBER_CHANNEL || 'stable';
  var DB = CHANNEL === 'stable' ? 'absorber-library' : 'absorber-library-' + CHANNEL, STORE = 'docs', dbp = null;
  var MAX_KEEP_FILE = 80 * 1024 * 1024;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    dbp.catch(function () { dbp = null; });
    return dbp;
  }
  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode), st = t.objectStore(STORE), out;
        var req = fn(st);
        if (req) req.onsuccess = function () { out = req.result; };
        t.oncomplete = function () { res(out); };
        t.onerror = t.onabort = function () { rej(t.error); };
      });
    });
  }
  function safe(p, fallback) { return p.catch(function () { return fallback; }); }

  A.lib = {
    available: typeof indexedDB !== 'undefined',
    MAX_KEEP_FILE: MAX_KEEP_FILE,
    get: function (id) { return safe(tx('readonly', function (s) { return s.get(id); }), null); },
    put: function (rec) { return safe(tx('readwrite', function (s) { s.put(rec); }).then(function () { return true; }), false); },
    del: function (id) { return safe(tx('readwrite', function (s) { s.delete(id); }).then(function () { return true; }), false); },
    /* Everything except the heavy fields, newest first. */
    list: function () {
      return safe(tx('readonly', function (s) { return s.getAll(); }), []).then(function (all) {
        return (all || []).map(function (r) {
          return { id: r.id, title: r.title, kind: r.kind, size: r.size, pos: r.pos, pageCount: r.pageCount,
            opened: r.opened, added: r.added, done: r.done, words: r.words, hasFile: !!r.file, ocrPages: r.ocrPages, site: r.site, url: r.url };
        }).sort(function (a, b) { return (b.opened || 0) - (a.opened || 0); });
      });
    },
    patch: function (id, fields) {
      return safe(tx('readwrite', function (s) {
        var g = s.get(id);
        g.onsuccess = function () { if (g.result) s.put(Object.assign(g.result, fields)); };
      }).then(function () { return true; }), false);
    }
  };

  /* Fingerprint of a file's bytes. */
  A.fileId = function (buf, file) {
    if (window.crypto && crypto.subtle) {
      return crypto.subtle.digest('SHA-256', buf).then(function (h) {
        return Array.prototype.map.call(new Uint8Array(h), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      }).catch(function () { return 'f:' + file.name + ':' + file.size + ':' + file.lastModified; });
    }
    return Promise.resolve('f:' + file.name + ':' + file.size + ':' + file.lastModified);
  };

  /* ---------- positions ---------- */
  function snippet(items, i) {
    var out = [];
    for (var k = i; k < items.length && out.length < 8; k++) if (items[k].t === 'w') out.push(items[k].w);
    return out.join(' ');
  }
  A.makePos = function (items, i) {
    var it = items[i];
    if (!it) return null;
    return { i: i, o: it.o, n: it.n, snip: snippet(items, i), pct: items.length > 1 ? i / (items.length - 1) : 0 };
  };
  /* Find a saved position in (possibly re-extracted) items. */
  A.findPos = function (items, pos) {
    if (!pos || !items.length) return 0;
    var i, j;
    if (pos.o != null) {
      for (i = 0; i < items.length; i++) {
        if (items[i].o === pos.o && items[i].n === pos.n) {
          if (!pos.snip || snippet(items, i).split(' ')[0] === pos.snip.split(' ')[0]) return i;
          break;
        }
      }
    }
    if (pos.snip) {
      var want = pos.snip.split(' ').slice(0, 5);
      var guess = Math.round((pos.pct || 0) * (items.length - 1)), best = -1, bestD = Infinity;
      for (i = 0; i < items.length; i++) {
        if (items[i].t !== 'w' || items[i].w !== want[0]) continue;
        var ok = true, k = i;
        for (j = 1; j < want.length && ok; j++) {
          k++; while (k < items.length && items[k].t !== 'w') k++;
          ok = k < items.length && items[k].w === want[j];
        }
        if (ok && Math.abs(i - guess) < bestD) { best = i; bestD = Math.abs(i - guess); }
      }
      if (best >= 0) return best;
    }
    return Math.max(0, Math.min(items.length - 1, Math.round((pos.pct || 0) * (items.length - 1))));
  };
  /* Page number for an item, from the page start offsets of a PDF. */
  A.pageOf = function (pages, o) {
    if (!pages || !pages.length || o == null) return 0;
    var lo = 0, hi = pages.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (pages[mid] <= o) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
})(window.Absorber = window.Absorber || {});
