// Bundles server.mjs + its npm dependencies into one file inside the plugin,
// so the plugin's MCP server runs with plain `node` and no npm install.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(DIR, '..', 'plugin', 'server');
fs.mkdirSync(path.join(OUT, 'dist'), { recursive: true });
await build({
  entryPoints: [path.join(DIR, 'server.mjs')], bundle: true, platform: 'node', format: 'esm',
  target: 'node18', minify: true, outfile: path.join(OUT, 'server.mjs'),
  banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" }
});
fs.copyFileSync(path.join(DIR, 'dist', 'reader.html'), path.join(OUT, 'dist', 'reader.html'));
console.log('plugin/server ready');
