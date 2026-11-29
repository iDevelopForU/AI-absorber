/* AI Absorber view for MCP Apps hosts (Claude Desktop, claude.ai).
 * Streams the speed_read tool's `text` argument into the RSVP reader as Claude writes it. */
import { App } from '@modelcontextprotocol/ext-apps';

const A = window.Absorber;
const $ = (id) => document.getElementById(id);
const stage = $('stage'), wordEl = $('word'), [wl, wp, wr] = wordEl.children;
const blockEl = $('block'), ctx = $('ctx'), scrub = $('scrub'), hint = $('hint');

let text = '', items = [], spans = [], paras = {}, rendered = 0, lastOn = null, lastShown = null, started = false, final = false;
let wpm = 450;
try { wpm = +localStorage.getItem('absorber.wpm2') || 450; } catch {}

function setWord(w, h) {
  const pv = A.pivot(w || '');
  wl.textContent = pv.c.slice(0, pv.k).join('');
  wp.textContent = pv.c[pv.k] || '';
  wr.textContent = pv.c.slice(pv.k + 1).join('');
  wordEl.classList.toggle('head', !!h);
  A.fitWord(wordEl, anchor);
}
let anchor = A.ANCHOR.en;
if (window.ResizeObserver) new ResizeObserver(() => A.fitWord(wordEl, anchor)).observe(stage);
function blockNode(it) {
  if (it.kind === 'image') {
    const fig = document.createElement('figure'); fig.className = 'img';
    const cap = document.createElement('figcaption'); cap.textContent = it.alt || '';
    if (/^(https?:|data:image\/)/i.test(it.src || '')) {
      const im = document.createElement('img'); im.src = it.src; im.alt = it.alt || 'Image';
      im.onerror = () => { im.remove(); cap.textContent = (it.alt ? it.alt + ' — ' : '') + 'image could not be loaded here'; };
      fig.appendChild(im);
    } else cap.textContent = (it.alt ? it.alt + ' — ' : '') + 'image not available';
    if (cap.textContent) fig.appendChild(cap);
    return fig;
  }
  if (it.kind === 'code') { const pre = document.createElement('pre'); pre.textContent = it.text; return pre; }
  const t = document.createElement('table');
  it.rows.forEach((r, ri) => { const tr = t.insertRow(); r.forEach((c) => { const el = document.createElement(ri ? 'td' : 'th'); el.textContent = c; tr.appendChild(el); }); });
  return t;
}
function onShow(it, i) {
  lastShown = it;
  if (!it) return;
  if (it.t === 'w') { blockEl.hidden = true; wordEl.hidden = false; stage.classList.remove('blockmode'); setWord(it.w, it.h); }
  else {
    wordEl.hidden = true; blockEl.hidden = false; stage.classList.add('blockmode');
    $('blockKind').textContent = it.kind === 'image' ? 'Image' + (it.alt ? ' · ' + it.alt : '') : it.kind === 'code' ? 'Code' + (it.lang ? ' · ' + it.lang : '') : 'Table · ' + Math.max(0, it.rows.length - 1) + ' rows';
    $('blockBody').replaceChildren(blockNode(it));
  }
  if (lastOn) lastOn.classList.remove('on');
  lastOn = spans[i] || null;
  if (lastOn) {
    lastOn.classList.add('on');
    if ($('det').open) { const top = lastOn.offsetTop; if (top < ctx.scrollTop || top > ctx.scrollTop + ctx.clientHeight - 40) ctx.scrollTop = top - ctx.clientHeight / 3; }
  }
  scrub.value = i;
}
function onState(r) {
  document.body.classList.toggle('playing', r.playing || r.waiting);
  $('play').setAttribute('aria-label', r.playing || r.waiting ? 'Pause' : 'Play');
  scrub.max = Math.max(0, r.items.length - 1);
  hint.textContent = r.atBlock ? 'Continue when ready · Enter'
    : r.waiting ? 'Waiting for Claude…'
    : r.ended ? 'Finished · tap to read again'
    : !r.items.length ? 'Waiting for Claude…'
    : !r.playing ? 'Tap to play · ← to go back' : '';
}
const reader = new A.Reader({ wpm, onShow, onState });
reader.load([], { streaming: true });

function renderCtx() {
  if (items.length < rendered) { ctx.replaceChildren(); spans = []; paras = {}; rendered = 0; }
  for (let i = rendered; i < items.length; i++) {
    const it = items[i];
    if (it.t === 'b') { const d = document.createElement('div'); d.className = 'cblock'; d.dataset.i = i; d.appendChild(blockNode(it)); ctx.appendChild(d); spans[i] = d; continue; }
    let pe = paras[it.p];
    if (!pe) { pe = document.createElement(it.h ? 'div' : 'p'); if (it.h) pe.className = 'ch'; paras[it.p] = pe; ctx.appendChild(pe); }
    else pe.appendChild(document.createTextNode(' '));
    const sp = document.createElement('span'); sp.dataset.i = i; sp.textContent = it.w; pe.appendChild(sp); spans[i] = sp;
  }
  rendered = items.length;
}

function feed(next, isFinal) {
  if (typeof next !== 'string') return;
  if (final && !isFinal) return;
  if (!next.startsWith(text.slice(0, Math.max(0, text.length - 4)))) { // host restarted the input
    text = ''; items = []; renderCtx(); reader.load([], { streaming: true }); started = false;
  }
  text = next;
  if (isFinal) final = true;
  const nextItems = A.parse(A.safe(text, isFinal));
  if (nextItems.length !== items.length || isFinal) {
    items = nextItems; if (items.length < 300 || isFinal) anchor = A.anchorFor(items); renderCtx(); reader.update(items, isFinal);
  }
  if (!started && items.length) { started = true; reader.play(); }
}

/* ---------- controls ---------- */
$('play').onclick = () => reader.toggle();
$('back').onclick = () => reader.backSentence();
$('fwd').onclick = () => reader.fwdSentence();
$('cont').onclick = (e) => { e.stopPropagation(); reader.atBlock ? reader.play() : reader.step(1); };
$('copy').onclick = (e) => {
  e.stopPropagation();
  if (!lastShown || lastShown.t !== 'b') return;
  const t = lastShown.kind === 'image' ? (lastShown.alt || '') : lastShown.kind === 'code' ? lastShown.text : lastShown.rows.map((r) => r.join('\t')).join('\n');
  try { navigator.clipboard.writeText(t).then(() => { $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy'; }, 1200); }, () => {}); } catch {}
};
function setWpm(v) { wpm = Math.max(100, Math.min(1000, v)); reader.wpm = wpm; $('wpmOut').textContent = wpm; try { localStorage.setItem('absorber.wpm2', wpm); } catch {} }
$('slower').onclick = () => setWpm(wpm - 25);
$('faster').onclick = () => setWpm(wpm + 25);
setWpm(wpm);
scrub.oninput = () => reader.seek(+scrub.value);
ctx.onclick = (e) => { const t = e.target.closest('[data-i]'); if (t) reader.seek(+t.dataset.i); };
stage.onclick = (e) => { if (!e.target.closest('.block')) reader.toggle(); };
let tx = null;
stage.addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; }, { passive: true });
stage.addEventListener('touchend', (e) => {
  if (tx === null) return;
  const dx = e.changedTouches[0].clientX - tx; tx = null;
  if (Math.abs(dx) > 50) { e.preventDefault(); dx > 0 ? reader.backSentence() : reader.fwdSentence(); }
});
document.addEventListener('keydown', (e) => {
  const k = e.key; let used = true;
  if (k === ' ') reader.toggle();
  else if (k === 'ArrowLeft') e.shiftKey ? reader.step(-1) : reader.backSentence();
  else if (k === 'ArrowRight') e.shiftKey ? reader.step(1) : reader.fwdSentence();
  else if (k === 'ArrowUp') setWpm(wpm + 25);
  else if (k === 'ArrowDown') setWpm(wpm - 25);
  else if (k === 'Enter' && reader.atBlock) reader.play();
  else used = false;
  if (used) e.preventDefault();
});

/* ---------- host connection ---------- */
const app = new App({ name: 'AI Absorber', version: '0.5.0' }, {}, { autoResize: true });

function applyContext(c) {
  if (!c) return;
  if (c.theme) document.documentElement.setAttribute('data-theme', c.theme);
  const modes = c.availableDisplayModes || [];
  $('float').hidden = !modes.includes('pip') || c.displayMode === 'pip';
  $('full').hidden = !modes.includes('fullscreen') || c.displayMode === 'fullscreen';
  document.body.classList.toggle('fs', c.displayMode === 'fullscreen');
}
app.ontoolinputpartial = (p) => feed(p && p.arguments && p.arguments.text, false);
app.ontoolinput = (p) => feed(p && p.arguments && p.arguments.text, true);
app.onhostcontextchanged = (c) => applyContext(app.getHostContext() || c);
$('float').onclick = () => app.requestDisplayMode({ mode: 'pip' }).then((r) => applyContext(Object.assign({}, app.getHostContext(), { displayMode: r && r.mode }))).catch(() => {});
$('full').onclick = () => app.requestDisplayMode({ mode: 'fullscreen' }).then((r) => applyContext(Object.assign({}, app.getHostContext(), { displayMode: r && r.mode }))).catch(() => {});

app.connect().then(() => applyContext(app.getHostContext())).catch((e) => { hint.textContent = 'Could not connect to the host: ' + e.message; });
