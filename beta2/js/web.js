/*
 * Read a web page (Beta 2).
 * Gets just the article from a link: title, headings, paragraphs, images, code and tables,
 * without menus, ads, comments or footers.
 *  1. Through the local bridge (/fetch), then Mozilla Readability here in the browser.
 *  2. Otherwise through Jina Reader (r.jina.ai), which returns the article as markdown.
 */
(function (A) {
  var READABILITY = 'https://cdn.jsdelivr.net/npm/@mozilla/readability@0.6.0/Readability.js';
  var JINA = 'https://r.jina.ai/';

  /* "example.com/a?utm_source=x#top" -> "https://example.com/a" */
  A.normalizeUrl = function (raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    if (!/^[a-z][\w+.-]*:\/\//i.test(s)) s = 'https://' + s;
    var u;
    try { u = new URL(s); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol) || !/\./.test(u.hostname)) return null;
    u.hash = '';
    Array.from(u.searchParams.keys()).forEach(function (k) {
      if (/^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|yclid$|ref_src$)/i.test(k)) u.searchParams.delete(k);
    });
    return u.href;
  };
  /* Is this pasted text just a link? */
  A.looksLikeUrl = function (text) {
    var s = String(text || '').trim();
    return !/\s/.test(s) && (/^https?:\/\/\S+$/i.test(s) || /^([\w-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(s)) && !!A.normalizeUrl(s);
  };

  var rdPromise = null;
  function loadReadability() {
    if (window.Readability) return Promise.resolve(window.Readability);
    if (!rdPromise) {
      rdPromise = new Promise(function (ok, fail) {
        var sc = document.createElement('script');
        sc.src = READABILITY; sc.async = true;
        sc.onload = function () { window.Readability ? ok(window.Readability) : fail(new Error('Readability did not load')); };
        sc.onerror = function () { rdPromise = null; fail(new Error('Couldn’t load the article extractor')); };
        document.head.appendChild(sc);
      });
    }
    return rdPromise;
  }

  /* Pages often load pictures lazily: put the real address into src before extracting. */
  function fixImages(doc) {
    function best(srcset) {
      var c = String(srcset || '').split(',').map(function (x) {
        var p = x.trim().split(/\s+/); return { u: p[0], w: parseFloat(p[1]) || 1 };
      }).filter(function (x) { return x.u; }).sort(function (a, b) { return b.w - a.w; });
      return c.length ? c[Math.min(1, c.length - 1)].u : '';   // second-largest: big enough, not huge
    }
    Array.prototype.forEach.call(doc.querySelectorAll('img'), function (img) {
      var src = img.getAttribute('src') || '';
      var lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') ||
        img.getAttribute('data-url') || best(img.getAttribute('data-srcset')) || '';
      if (lazy && (!src || /^data:image\/(gif|svg)|blank|placeholder|spacer|1x1/i.test(src))) img.setAttribute('src', lazy);
      else if (!src && img.getAttribute('srcset')) img.setAttribute('src', best(img.getAttribute('srcset')));
      if (!img.getAttribute('src')) {
        var pic = img.closest('picture'), s = pic && pic.querySelector('source[srcset]');
        if (s) img.setAttribute('src', best(s.getAttribute('srcset')));
      }
    });
    // <noscript><img real></noscript> next to a blurry placeholder: keep the real one only.
    Array.prototype.forEach.call(doc.querySelectorAll('noscript'), function (ns) {
      if (!ns.parentNode) return;
      var real = ns.querySelector('img');   // parsed as elements when scripting is off (as here)
      if (!real && /<img/i.test(ns.textContent)) { var tmp = doc.createElement('div'); tmp.innerHTML = ns.textContent; real = tmp.querySelector('img'); }
      if (!real) return;
      var rw = parseInt(real.getAttribute('width'), 10), rh = parseInt(real.getAttribute('height'), 10);
      if ((rw && rw <= 4) || (rh && rh <= 4) || !real.getAttribute('src')) { ns.remove(); return; }   // tracking pixel
      // The placeholder is the picture right next to it (or the only other one in a small wrapper).
      var prev = ns.previousElementSibling, ph = prev && (prev.tagName === 'IMG' ? prev : prev.querySelector && prev.querySelector('img'));
      if (!ph) {
        var others = Array.prototype.filter.call(ns.parentNode.querySelectorAll('img'), function (x) { return !ns.contains(x); });
        if (others.length === 1 && ns.parentNode.textContent.trim().length < 200) ph = others[0];
      }
      if (ph) ph.remove();
      ns.parentNode.replaceChild(real, ns);
    });
    // Placeholders, avatars, icons and share buttons aren't part of the article.
    Array.prototype.forEach.call(doc.querySelectorAll('img'), function (img) {
      var w = parseInt(img.getAttribute('width'), 10), h = parseInt(img.getAttribute('height'), 10);
      var src = img.getAttribute('src') || '';
      if ((w && h && w < 120 && h < 120) || /[?&]q=\d{1,2}(&|$)|\/max\/\d{1,2}\/|\/(fit\/c\/)?(48|64|96|100)\/(48|64|96|100)\/|avatar|gravatar|\/icons?\//i.test(src)) img.remove();
    });
  }

  function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
  function titled(title, md) {
    title = String(title || '').trim();
    if (!title) return md;
    var first = (md.match(/^\s*#{1,6}\s+(.+)/) || [])[1];
    if (first && first.trim().toLowerCase() === title.toLowerCase()) return md;
    return '# ' + title + '\n\n' + md;
  }

  /* HTML of a whole page -> { title, site, md } */
  A.articleFromHtml = function (html, pageUrl) {
    return loadReadability().then(function (Readability) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var base = doc.querySelector('base[href]');
      if (!base) { base = doc.createElement('base'); base.setAttribute('href', pageUrl); (doc.head || doc.documentElement).prepend(base); }
      else base.setAttribute('href', new URL(base.getAttribute('href'), pageUrl).href);
      fixImages(doc);
      var art = new Readability(doc, { charThreshold: 250 }).parse();
      if (!art || !art.content || (art.textContent || '').trim().length < 200) throw new Error('no article found on this page');
      var root = new DOMParser().parseFromString('<div>' + art.content + '</div>', 'text/html').body.firstChild;
      var md = A.htmlToMd(root, { resolve: function (src) { try { return new URL(src, pageUrl).href; } catch (e) { return null; } } });
      return { title: (art.title || '').trim() || hostOf(pageUrl), site: (art.siteName || '').trim() || hostOf(pageUrl),
               byline: (art.byline || '').trim(), lang: art.lang || doc.documentElement.lang || '', md: titled(art.title, md) };
    });
  };

  /* Jina Reader's reply -> { title, site, md } */
  A.articleFromJina = function (text, pageUrl) {
    var title = (text.match(/^Title:\s*(.+)$/m) || [])[1] || '';
    var at = text.indexOf('Markdown Content:');
    var md = at >= 0 ? text.slice(at + 'Markdown Content:'.length) : text;
    md = md
      .replace(/!\[Image \d+:?\s*([^\]]*)\]/g, '![$1]')                       // "Image 3: alt" -> "alt"
      .replace(/(^|[^!])\[([^\]]*)\]\((?:[^()\s]|\([^)]*\))*\)/g, '$1$2')      // links -> their text
      .replace(/^\s*\[\s*\]\s*$/gm, '')
      .replace(/\n{3,}/g, '\n\n').trim();
    if (md.replace(/[#*_>\s-]/g, '').length < 200) throw new Error('no article found on this page');
    return { title: title.trim() || hostOf(pageUrl), site: hostOf(pageUrl), byline: '', md: titled(title, md) };
  };

  function timeout(ms) { var c = new AbortController(); setTimeout(function () { c.abort(); }, ms); return c.signal; }

  /*
   * readWebPage(url, { bridge, onProgress }) -> { title, site, md, url, via }
   * Tries the bridge first, then Jina Reader. Rejects with a readable message if both fail.
   */
  A.readWebPage = function (url, opt) {
    opt = opt || {};
    var say = opt.onProgress || function () {};
    var problems = [];
    function viaBridge() {
      if (!opt.bridge) return Promise.reject(new Error('no bridge'));
      say('Fetching the page through your bridge…');
      return fetch(opt.bridge.replace(/\/+$/, '') + '/fetch?url=' + encodeURIComponent(url), { signal: timeout(25000) })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (!r.ok) {
              if (r.status === 404 && !j.error) throw Object.assign(new Error('the bridge is older than this feature; update it'), { soft: true });
              throw new Error(j.error || ('bridge error ' + r.status));
            }
            if (j.status >= 400) throw new Error('the site answered ' + j.status);
            if (j.type && !/html|xml/i.test(j.type)) throw new Error('that link isn’t a web page (' + j.type.split(';')[0] + ')');
            say('Finding the article…');
            return A.articleFromHtml(j.html, j.url || url).then(function (a) { a.url = j.url || url; a.via = 'bridge'; return a; });
          });
        }, function (e) { throw Object.assign(new Error('bridge not running'), { soft: true, cause: e }); });
    }
    function viaJina() {
      say('Fetching the article through Jina Reader…');
      return fetch(JINA + url, { signal: timeout(45000) }).then(function (r) {
        if (!r.ok) throw new Error(r.status === 429 ? 'Jina Reader’s free limit was reached; try again in a minute' : 'Jina Reader answered ' + r.status);
        return r.text();
      }).then(function (t) { var a = A.articleFromJina(t, url); a.url = url; a.via = 'jina'; return a; },
        function (e) { throw e.name === 'AbortError' ? new Error('Jina Reader took too long') : e; });
    }
    return viaBridge().catch(function (e) {
      problems.push(e.soft ? 'your local bridge isn’t running' : 'Bridge: ' + e.message);
      return viaJina();
    }).catch(function (e) {
      problems.push('Jina Reader: ' + (e && e.message || e));
      var err = new Error(problems.join('. '));
      err.problems = problems;
      throw err;
    });
  };
})(window.Absorber = window.Absorber || {});
