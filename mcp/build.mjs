// Bundles the MCP App view into one self-contained HTML file: mcp/dist/reader.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');

const bundle = await build({
  entryPoints: [path.join(DIR, 'ui', 'main.js')],
  bundle: true, format: 'iife', minify: true, write: false, target: 'es2020'
});
const shared = ['js/parse.js', 'js/reader.js'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
const js = shared + '\n' + bundle.outputFiles[0].text;
const page = fs.readFileSync(path.join(DIR, 'ui', 'reader.html'), 'utf8')
  .replace('<!--SCRIPTS-->', () => '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>');
fs.mkdirSync(path.join(DIR, 'dist'), { recursive: true });
fs.writeFileSync(path.join(DIR, 'dist', 'reader.html'), page);
console.log(`mcp/dist/reader.html — ${(page.length / 1024).toFixed(0)} KB`);
