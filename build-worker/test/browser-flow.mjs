#!/usr/bin/env node
// Real Chromium checks of the published renderer. No production URL, AI call, lead or email.
// npm run test:browser; optional PLAYWRIGHT_CHROMIUM_EXECUTABLE for an existing local Chromium.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { runBrowserCheck } from '../src/browser-check.js';

function executable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  const standard = chromium.executablePath();
  if (existsSync(standard)) return standard;
  const cache = process.platform === 'darwin' ? join(homedir(), 'Library/Caches/ms-playwright') : join(homedir(), '.cache/ms-playwright');
  if (!existsSync(cache)) return null;
  for (const name of readdirSync(cache).filter(name => /^chromium-\d+$/.test(name)).sort().reverse()) {
    for (const suffix of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-linux/chrome', 'chrome-linux64/chrome']) {
      const candidate = join(cache, name, suffix);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}
const executablePath = executable();
if (!executablePath) {
  console.log('SKIPPED: no local Chromium executable. Install it with npx playwright install chromium. No browser checks ran.');
  process.exit(0);
}
const factory = () => chromium.launch({ executablePath, headless: true });
const plan = { service: 'website', palette: { background: '#faf7f0', accent: '#41664a' }, fonts: { heading: 'Arial', body: 'Arial' } };
const nav = '<nav><a href="#/home">Home</a> <a href="#care">Care</a> <a href="#/about">About</a> <a href="#kb-contact">Contact</a><details><summary>More</summary><a href="#care">Care details</a></details></nav>';
const doc = { v: 1, title: 'Synthetic Browser Check', lang: 'en', dir: 'ltr',
  head: '<style>body{margin:0;font-family:Arial}nav{display:flex;gap:20px;flex-wrap:wrap;padding:20px}main,section,footer{padding:32px}section{min-height:700px}h1{font-size:clamp(30px,6vw,68px)}@media(max-width:600px){nav>a{display:none}nav details{display:block}nav details a{display:block}}</style>',
  pages: [
    { slug: 'home', title: 'Home', sections: [
      { id: 'nav', label: 'Navigation', html: nav },
      { id: 'hero', label: 'Hero', html: '<main class="bg-green-50"><h1>Useful textiles for everyday living</h1><p>A synthetic site for checking browser behavior.</p><a href="#kb-contact">Ask a question</a></main>' },
      { id: 'care', label: 'Care', html: '<section id="care"><h2>Care guidance</h2><p>Cold gentle wash and air dry.</p></section>' },
      { id: 'footer', label: 'Footer', html: '<footer><a href="#/about">About the studio</a></footer>' },
    ] },
    { slug: 'about', title: 'About', sections: [
      { id: 'nav', label: 'Navigation', html: '<nav><a href="#/home">Home</a><details><summary>Menu</summary><a href="#/home">Home page</a></details></nav>' },
      { id: 'about', label: 'About', html: '<main><h1>About this synthetic studio</h1><p>Made only for a local check.</p><a href="#kb-contact">Contact the studio</a></main>' },
    ] },
  ],
};

console.log('Real browser: checking the published website at desktop and phone widths.');
const passed = await runBrowserCheck({}, { doc, plan, n: 7 }, factory);
assert.equal(passed.status, 'passed', JSON.stringify(passed.checks.filter(check => check.status === 'failed'), null, 2));
assert.equal(passed.n, 7);
for (const width of ['Desktop', 'Phone']) {
  assert.ok(passed.checks.some(check => check.name === `${width} enquiry form UI` && check.status === 'passed' && check.detail.includes('No enquiry was stored')));
  assert.ok(passed.checks.some(check => check.name === `${width} contact validation` && check.status === 'passed'));
  assert.ok(passed.checks.some(check => check.name.startsWith(width) && check.name.endsWith('internal navigation') && check.status === 'passed'));
}
console.log(`PASS: ${passed.checks.length} actual browser checks, with intercepted form UI submissions only.`);

const broken = structuredClone(doc);
broken.pages = [broken.pages[0]];
broken.pages[0].sections[0].html = '<nav><a href="#missing-section">Missing section</a></nav>';
broken.pages[0].sections[1].html += '<div style="width:1900px;height:20px">Deliberate overflow</div>';
broken.pages[0].sections[3].html = '<footer>End</footer>';
const failed = await runBrowserCheck({}, { doc: broken, plan, n: 8 }, factory);
assert.equal(failed.status, 'failed');
assert.ok(failed.checks.some(check => check.name.endsWith('overflow') && check.status === 'failed'));
assert.ok(failed.checks.some(check => check.name.endsWith('internal navigation') && check.status === 'failed'));
console.log('PASS: real browser detects missing navigation targets and horizontal overflow.');

const isolated = structuredClone(doc);
isolated.pages[0].sections[1].html += '<img src="https://outside-check.example/private.png" alt="Unavailable external asset"><script>throw new Error("Generated code must not execute")</script>';
const restricted = await runBrowserCheck({}, { doc: isolated, plan, n: 9 }, factory);
assert.equal(restricted.status, 'failed');
assert.ok(restricted.checks.some(check => check.name.endsWith('external assets') && check.status === 'failed'));
assert.ok(restricted.checks.filter(check => check.name.endsWith('runtime')).every(check => !check.detail.includes('runtime error occurred')));
console.log('PASS: external assets are blocked; deliberately blocked generated scripts are not false runtime failures.');
