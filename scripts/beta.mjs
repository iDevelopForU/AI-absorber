#!/usr/bin/env node
/*
 * Stable / Beta channels.
 *   node scripts/beta.mjs fork      copy Stable (root) → beta/   (start a new round of experiments)
 *   node scripts/beta.mjs promote   copy beta/ → Stable (root)   (ship what worked)
 * beta2/ is a second experiment channel (moving text), copied from beta/ and kept by hand.
 * The two copies differ only in the channel marker, title and badge, which this script applies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BETA = path.join(ROOT, 'beta');
const PARTS = ['css', 'js', 'data'];

function copyDir(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}
function toBeta(html) {
  return html
    .replace('<title>AI Absorber</title>', '<title>AI Absorber Beta</title>')
    .replace('<link rel="stylesheet" href="css/app.css">', '<link rel="stylesheet" href="css/app.css">\n<script>window.ABSORBER_CHANNEL = \'beta\';</script>')
    .replace('<div class="brand">AI Absorber ', '<div class="brand">AI Absorber <span class="betapill">Beta</span> ')
    .replace(/<p class="sub" id="channelNote">[\s\S]*?<\/p>/, '<p class="sub" id="channelNote">You\'re on <strong>Beta</strong>: new ideas being tested, with its own settings and Library. <a href="../">Back to Stable</a> · <a href="../beta2/">Beta 2</a> (moving text)</p>');
}
function toStable(html) {
  return html
    .replace('<title>AI Absorber Beta</title>', '<title>AI Absorber</title>')
    .replace(/\n<script>window\.ABSORBER_CHANNEL = 'beta';<\/script>/, '')
    .replace('<span class="betapill">Beta</span> ', '')
    .replace(/<p class="sub" id="channelNote">[\s\S]*?<\/p>/, '<p class="sub" id="channelNote">You\'re on <strong>Stable</strong>. <a href="beta/">Try Beta</a> or <a href="beta2/">Beta 2</a>: new ideas being tested, each with its own settings and Library.</p>');
}

const cmd = process.argv[2];
if (cmd === 'fork') {
  fs.mkdirSync(BETA, { recursive: true });
  for (const p of PARTS) if (fs.existsSync(path.join(ROOT, p))) copyDir(path.join(ROOT, p), path.join(BETA, p));
  fs.writeFileSync(path.join(BETA, 'index.html'), toBeta(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));
  console.log('Stable copied to beta/.');
} else if (cmd === 'promote') {
  for (const p of PARTS) if (fs.existsSync(path.join(BETA, p))) copyDir(path.join(BETA, p), path.join(ROOT, p));
  fs.writeFileSync(path.join(ROOT, 'index.html'), toStable(fs.readFileSync(path.join(BETA, 'index.html'), 'utf8')));
  console.log('beta/ promoted to Stable. Review the diff, then commit.');
} else {
  console.log('Usage: node scripts/beta.mjs fork | promote');
  process.exit(1);
}
