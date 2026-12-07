// Copies the static site into build-worker/public so `wrangler dev` (and a staging deploy on workers.dev)
// serves the pages and the API from one origin. Production pages stay on GitHub Pages.
import { cpSync, mkdirSync, rmSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(here, '..', 'public');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// top-level pages and files the site serves; the old HQ app (app.*), the old backend and tooling stay out
const SKIP = new Set(['app.html', 'app.js', 'app.css', 'worker.js', 'wrangler.toml', 'set-key.sh', 'CNAME']);
for (const name of readdirSync(root)) {
  const p = join(root, name);
  if (statSync(p).isFile() && !SKIP.has(name) && /\.(html|xml|txt)$/.test(name)) cpSync(p, join(out, name));
}
for (const dir of ['assets', 'build']) cpSync(join(root, dir), join(out, dir), { recursive: true });

// staging copies are never indexed
writeFileSync(join(out, '_headers'), '/*\n  X-Robots-Tag: noindex\n');
console.log(`site copied to ${out}`);
