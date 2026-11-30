#!/usr/bin/env node
/*
 * AI Absorber bridge — a tiny local server that collects AI output from your
 * coding tools and streams it to the reader in your browser.
 *
 *   Claude Code (CLI and the desktop app's Code tab): watches session transcripts
 *   OpenCode: plugin pushes events here, or --opencode attaches to `opencode serve`
 *   Anything else: POST text to /feed, or `ai-absorber send`
 *
 * No dependencies. Node 18+. Listens on 127.0.0.1 only.
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dns from 'node:dns/promises';
import net from 'node:net';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '0.7.0';

/* ---------------- CLI ---------------- */
const argv = process.argv.slice(2);
const cmd = argv[0] && !argv[0].startsWith('-') ? argv.shift() : 'serve';
function flag(name, def) {
  const i = argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) return true;
  return v;
}
const has = (name) => argv.includes('--' + name);
const PORT = +(flag('port', process.env.AI_ABSORBER_PORT || 7717));
const BASE = `http://127.0.0.1:${PORT}`;

if (cmd === 'help' || has('help')) {
  console.log(`AI Absorber bridge ${VERSION}

Usage:
  ai-absorber [serve] [options]      start the bridge and open the reader
  ai-absorber send [--title T] [text…]   send text (or stdin) to a running bridge
  ai-absorber hook-config            print the Claude Code Stop-hook JSON
  ai-absorber install [--agents] [--project] [--no-opencode]
                                     install the speed-read skill (Claude Code, OpenCode,
                                     other agents) and the OpenCode plugin
  ai-absorber uninstall [--agents] [--project]   remove them again

Options:
  --port N                 port (default 7717, or AI_ABSORBER_PORT)
  --no-open                don't open the browser
  --no-claude              don't watch Claude Code transcripts
  --subagents              also show Claude Code subagent output
  --fetch-private          let "Read a web page" open addresses on your own network
                           (off by default; also AI_ABSORBER_FETCH_PRIVATE=1)
  --claude-dir DIR         Claude config dir (default CLAUDE_CONFIG_DIR or ~/.claude)
  --opencode URL           attach to an OpenCode server, e.g. http://127.0.0.1:4096
  --opencode-password PW   OpenCode server password (or OPENCODE_SERVER_PASSWORD)
  --allow-origin ORIGIN    extra web origin allowed to read the feed
`);
  process.exit(0);
}

if (cmd === 'hook-config') {
  console.log(JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'http', url: `${BASE}/hook/claude-code`, timeout: 5 }] }] } }, null, 2));
  process.exit(0);
}

if (cmd === 'install' || cmd === 'uninstall') {
  // Skill: Claude Code reads ~/.claude/skills; OpenCode reads that too, plus its own folders.
  const home = os.homedir(), proj = has('project') ? process.cwd() : null;
  const base = proj || home;
  const skillSrc = path.join(ROOT, 'plugin', 'skills', 'speed-read');
  const ocDir = proj ? path.join(proj, '.opencode') : path.join(home, '.config', 'opencode');
  const targets = [path.join(base, '.claude', 'skills', 'speed-read')];
  if (has('agents')) targets.push(path.join(base, '.agents', 'skills', 'speed-read'));
  const ocPlugin = path.join(ocDir, 'plugins', 'ai-absorber.js');
  const wantOc = !has('no-opencode') && (proj || fs.existsSync(ocDir));
  if (cmd === 'install') {
    for (const t of targets) { fs.mkdirSync(t, { recursive: true }); fs.cpSync(skillSrc, t, { recursive: true }); console.log('Skill installed: ' + t); }
    if (wantOc) {
      fs.mkdirSync(path.dirname(ocPlugin), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'integrations', 'opencode', 'ai-absorber.js'), ocPlugin);
      console.log('OpenCode plugin installed: ' + ocPlugin);
    } else if (!has('no-opencode')) console.log('OpenCode not found (' + ocDir + '); skipped its plugin. Use --project inside a project, or install OpenCode first.');
    console.log('\nRestart Claude Code / OpenCode to pick up the skill. Start the reader with: npx -y github:iDevelopForU/AI-absorber');
  } else {
    for (const t of [...targets, ocPlugin]) if (fs.existsSync(t)) { fs.rmSync(t, { recursive: true, force: true }); console.log('Removed: ' + t); }
  }
  process.exit(0);
}

if (cmd === 'send') {
  const title = flag('title', 'Sent text');
  const rest = argv.filter((a, i) => !(a.startsWith('--') || (i > 0 && argv[i - 1] === '--title')));
  let text = rest.join(' ');
  if (!text) { const chunks = []; for await (const c of process.stdin) chunks.push(c); text = Buffer.concat(chunks).toString('utf8'); }
  try {
    const r = await fetch(`${BASE}/feed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, text, source: 'cli' }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    console.log('Sent to AI Absorber.');
  } catch (e) { console.error(`Could not reach the bridge at ${BASE} (${e.message}). Is it running?`); process.exit(1); }
  process.exit(0);
}

/* ---------------- feed state ---------------- */
const clients = new Set();
const done = [];            // finished messages, newest last (kept for late joiners)
const live = new Map();     // id -> { id, title, source, text }
const recent = [];          // hashes of recent full texts, for de-duplication
const MAX_DONE = 30;

const hashOf = (t) => crypto.createHash('sha1').update(String(t).replace(/\s+/g, ' ').trim()).digest('hex');
function seen(text) {
  const h = hashOf(text);
  if (recent.includes(h)) return true;
  recent.push(h); if (recent.length > 100) recent.shift();
  return false;
}
function broadcast(ev) {
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of clients) res.write(data);
}
const feed = {
  start(id, title, source) {
    if (live.has(id)) return;
    live.set(id, { id, title, source, text: '' });
    broadcast({ type: 'start', id, title, source, at: Date.now() });
  },
  delta(id, text, title, source) {
    if (!text) return;
    if (!live.has(id)) feed.start(id, title || 'AI', source || 'unknown');
    live.get(id).text += text;
    broadcast({ type: 'delta', id, text });
  },
  end(id) {
    const m = live.get(id);
    if (!m) return;
    live.delete(id);
    if (m.text.trim()) { seen(m.text); done.push(m); if (done.length > MAX_DONE) done.shift(); }
    broadcast({ type: 'end', id });
  },
  message(title, text, source, id) {
    if (!text || !text.trim() || seen(text)) return false;
    const m = { id: id || crypto.randomUUID(), title, source, text };
    done.push(m); if (done.length > MAX_DONE) done.shift();
    broadcast({ type: 'message', ...m, at: Date.now() });
    log(`${title}: ${text.length} chars`);
    return true;
  }
};
function log(s) { console.log(`[${new Date().toLocaleTimeString()}] ${s}`); }

/* ---------------- Claude Code transcripts ---------------- */
function claudeDir() { return flag('claude-dir', process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')); }

function startClaudeWatcher() {
  const projects = path.join(claudeDir(), 'projects');
  const files = new Map(); // path -> { size, rest, mtime }
  const startedAt = Date.now();
  let first = true;
  const includeSub = has('subagents');

  async function scan() {
    let dirs = [];
    try { dirs = await fsp.readdir(projects, { withFileTypes: true }); } catch { return; }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dir = path.join(projects, d.name);
      let names = [];
      try { names = await fsp.readdir(dir); } catch { continue; }
      for (const n of names) {
        if (!n.endsWith('.jsonl')) continue;
        const f = path.join(dir, n);
        if (files.has(f)) continue;
        try {
          const st = await fsp.stat(f);
          // Existing transcripts start at their end, so old history is not replayed.
          const fresh = !first && st.birthtimeMs >= startedAt - 2000;
          files.set(f, { size: fresh ? 0 : st.size, rest: '', mtime: st.mtimeMs });
        } catch {}
      }
    }
    first = false;
  }

  async function poll() {
    for (const [f, s] of files) {
      let st;
      try { st = await fsp.stat(f); } catch { files.delete(f); continue; }
      if (st.size < s.size) { s.size = 0; s.rest = ''; }
      if (st.size === s.size) continue;
      const fh = await fsp.open(f, 'r');
      try {
        const len = st.size - s.size;
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, s.size);
        s.size = st.size;
        const lines = (s.rest + buf.toString('utf8')).split('\n');
        s.rest = lines.pop();
        for (const line of lines) handleLine(line);
      } finally { await fh.close(); }
    }
  }

  function handleLine(line) {
    if (!line.trim()) return;
    let j; try { j = JSON.parse(line); } catch { return; }
    if (j.type !== 'assistant' || !j.message || j.isApiErrorMessage) return;
    if (j.isSidechain && !includeSub) return;
    const blocks = Array.isArray(j.message.content) ? j.message.content : [];
    const text = blocks.filter((b) => b && b.type === 'text' && b.text).map((b) => b.text).join('\n\n');
    if (!text.trim()) return;
    const project = j.cwd ? path.basename(j.cwd) : 'session';
    feed.message(`Claude Code · ${project}`, text, 'claude-code', j.uuid);
  }

  scan().then(() => {
    log(`Watching Claude Code sessions in ${projects}`);
    setInterval(scan, 2000);
    let busy = false;
    setInterval(async () => { if (busy) return; busy = true; try { await poll(); } finally { busy = false; } }, 400);
  });
}

/* ---------------- OpenCode ---------------- */
const oc = { roles: new Map(), parts: new Map(), msgOf: new Map(), titles: new Map() };
function ocTitle(dir) { return 'OpenCode' + (dir ? ' · ' + path.basename(dir) : ''); }
function ocEvent(ev, directory) {
  if (!ev || typeof ev.type !== 'string') return;
  const p = ev.properties || {};
  const t = ev.type;
  if (t === 'message.updated' && p.info) {
    oc.roles.set(p.info.id, p.info.role);
    if (p.info.role === 'assistant' && p.info.time && p.info.time.completed) feed.end('oc:' + p.info.id);
    return;
  }
  if (t === 'session.idle' || (t === 'session.status' && p.status && p.status.type === 'idle')) {
    for (const id of [...live.keys()]) if (id.startsWith('oc:')) feed.end(id);
    return;
  }
  let partId, messageId, add = '';
  if (t === 'message.part.delta') {
    if (p.field && p.field !== 'text') return;
    partId = p.partID; messageId = p.messageID;
    if (oc.parts.has(partId) && oc.parts.get(partId).type !== 'text') return;
    add = p.delta || '';
    const prev = oc.parts.get(partId) || { type: 'text', text: '' };
    prev.text += add; oc.parts.set(partId, prev);
  } else if (t === 'message.part.updated' && p.part) {
    const part = p.part;
    partId = part.id; messageId = part.messageID;
    const prev = oc.parts.get(partId) || { type: part.type, text: '' };
    prev.type = part.type;
    oc.parts.set(partId, prev);
    if (part.type !== 'text' || part.synthetic) return;
    const full = typeof part.text === 'string' ? part.text : null;
    if (full !== null && full.startsWith(prev.text)) add = full.slice(prev.text.length);
    else if (full === null && p.delta) add = p.delta;
    else if (full !== null && !full.startsWith(prev.text)) add = '';
    if (full !== null) prev.text = full; else prev.text += add;
  } else return;
  if (!add || oc.roles.get(messageId) === 'user') return;
  const id = 'oc:' + messageId;
  // Separate text parts of one message with a blank line.
  const last = oc.msgOf.get(id);
  if (last && last !== partId) add = '\n\n' + add;
  oc.msgOf.set(id, partId);
  feed.delta(id, add, ocTitle(directory), 'opencode');
}

async function attachOpenCode(url) {
  const pw = flag('opencode-password', process.env.OPENCODE_SERVER_PASSWORD);
  const headers = { accept: 'text/event-stream' };
  if (pw) headers.authorization = 'Basic ' + Buffer.from('opencode:' + pw).toString('base64');
  const target = url.replace(/\/+$/, '') + '/event';
  for (;;) {
    try {
      const res = await fetch(target, { headers });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      log(`Attached to OpenCode at ${url}`);
      const dec = new TextDecoder(); let buf = '';
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          try { const ev = JSON.parse(line.slice(5)); ocEvent(ev.payload || ev, ev.directory); } catch {}
        }
      }
    } catch (e) { log(`OpenCode stream: ${e.message}. Retrying in 3s…`); }
    await new Promise((r) => setTimeout(r, 3000));
  }
}


/* ---------------- Read a web page (for the app's "Read a web page") ---------------- */
// Only public addresses: the bridge shouldn't become a way into your home network.
const FETCH_PRIVATE = !!flag('fetch-private') || process.env.AI_ABSORBER_FETCH_PRIVATE === '1';
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
async function publicUrl(u) {
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https links');
  if (FETCH_PRIVATE) return;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((x) => x.address);
  if (!addrs.length || addrs.some(privateIp)) throw new Error('that address is on a private network');
}
function charsetOf(type, bytes) {
  let m = /charset=["']?([\w-]+)/i.exec(type || '');
  if (!m) m = /<meta[^>]+charset=["']?\s*([\w-]+)/i.exec(bytes.subarray(0, 4096).toString('latin1'));
  const cs = (m ? m[1] : 'utf-8').toLowerCase();
  try { new TextDecoder(cs); return cs; } catch { return 'utf-8'; }
}
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
async function fetchPage(raw) {
  let u = new URL(raw);
  for (let hop = 0; hop < 6; hop++) {
    await publicUrl(u);
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: {
      'user-agent': UA, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'accept-language': 'en,ru;q=0.8,*;q=0.5' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue; }
    const type = r.headers.get('content-type') || '';
    const reader = r.body ? r.body.getReader() : null, parts = []; let n = 0;
    while (reader) {
      const { done: end, value } = await reader.read();
      if (end) break;
      n += value.length; if (n > 10 * 1024 * 1024) { reader.cancel(); throw new Error('page is larger than 10 MB'); }
      parts.push(value);
    }
    const bytes = Buffer.concat(parts);
    return { url: u.href, status: r.status, type, html: new TextDecoder(charsetOf(type, bytes)).decode(bytes) };
  }
  throw new Error('too many redirects');
}

/* ---------------- HTTP ---------------- */
const ALLOWED = new Set(['https://idevelopforu.github.io', `http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const extra = flag('allow-origin'); if (typeof extra === 'string') ALLOWED.add(extra.replace(/\/+$/, ''));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.md': 'text/markdown; charset=utf-8' };

function cors(req, res) {
  const o = req.headers.origin;
  if (o && ALLOWED.has(o)) {
    res.setHeader('access-control-allow-origin', o);
    res.setHeader('vary', 'origin');
    res.setHeader('access-control-allow-headers', 'content-type');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-allow-private-network', 'true');
  }
}
function body(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); }

const server = http.createServer(async (req, res) => {
  cors(req, res);
  const url = new URL(req.url, BASE);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  if (req.method === 'GET' && url.pathname === '/fetch') {
    // Only for the AI Absorber app: other sites can't use the bridge to fetch pages.
    const o = req.headers.origin;
    if (o ? !ALLOWED.has(o) : req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: 'not allowed' });
    const target = url.searchParams.get('url') || '';
    try {
      const page = await fetchPage(target);
      log(`Fetched ${page.url} (${page.status}, ${Math.round(page.html.length / 1024)} KB)`);
      return json(res, 200, page);
    } catch (e) {
      return json(res, 502, { error: e.name === 'TimeoutError' ? 'the site took too long to answer' : (e.cause && e.cause.code) || e.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'hello', version: VERSION })}\n\n`);
    const n = +(url.searchParams.get('backlog') || 0);
    for (const m of n > 0 ? done.slice(-n) : []) res.write(`data: ${JSON.stringify({ type: 'message', ...m })}\n\n`);
    for (const m of live.values()) {
      res.write(`data: ${JSON.stringify({ type: 'start', id: m.id, title: m.title, source: m.source })}\n\n`);
      if (m.text) res.write(`data: ${JSON.stringify({ type: 'delta', id: m.id, text: m.text })}\n\n`);
    }
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/status') {
    return json(res, 200, { ok: true, version: VERSION, clients: clients.size, messages: done.length, live: live.size });
  }

  if (req.method === 'POST') {
    let raw;
    try { raw = await body(req); } catch { return json(res, 413, { error: 'too large' }); }
    let j = {}; try { j = raw ? JSON.parse(raw) : {}; } catch { j = { text: raw }; }

    if (url.pathname === '/feed') {
      if (typeof j.delta === 'string' && j.id) { feed.delta(String(j.id), j.delta, j.title, j.source || 'api'); if (j.end) feed.end(String(j.id)); return json(res, 200, { ok: true }); }
      if (j.end && j.id) { feed.end(String(j.id)); return json(res, 200, { ok: true }); }
      const ok = feed.message(j.title || 'Text', String(j.text || ''), j.source || 'api', j.id);
      return json(res, 200, { ok: true, shown: ok });
    }
    if (url.pathname === '/hook/claude-code') {
      // Claude Code Stop / SubagentStop hook payload.
      const text = j.last_assistant_message;
      if (typeof text === 'string') feed.message('Claude Code · ' + (j.cwd ? path.basename(j.cwd) : 'session'), text, 'claude-code');
      res.writeHead(200); return res.end();
    }
    if (url.pathname === '/ingest/opencode') {
      const list = Array.isArray(j) ? j : [j];
      for (const item of list) ocEvent(item.event || item, item.directory);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'not found' });
  }

  if (req.method === 'GET') {
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.normalize(path.join(ROOT, p));
    // Check the requested path, not where the package lives (npx installs it under node_modules).
    if (!f.startsWith(ROOT + path.sep) || /[\\/]\./.test(p) || /(^|[\\/])node_modules([\\/]|$)/.test(path.relative(ROOT, f))) { res.writeHead(404); return res.end(); }
    try {
      const data = await fsp.readFile(f);
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      return res.end(data);
    } catch { res.writeHead(404); return res.end('Not found'); }
  }
  res.writeHead(405); res.end();
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.error(`Port ${PORT} is in use — is the bridge already running? Open ${BASE}`); process.exit(1); }
  throw e;
});
server.listen(PORT, '127.0.0.1', () => {
  log(`AI Absorber bridge ${VERSION} on ${BASE}`);
  if (!has('no-claude')) startClaudeWatcher();
  const ocUrl = flag('opencode');
  if (typeof ocUrl === 'string') attachOpenCode(ocUrl);
  if (!has('no-open')) {
    const opener = process.platform === 'darwin' ? ['open', [BASE]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', BASE]] : ['xdg-open', [BASE]];
    try { spawn(opener[0], opener[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {}
  }
});
