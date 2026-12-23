#!/usr/bin/env node
// Real Chromium checks of the published renderer. No production URL, AI call, lead or email.
// npm run test:browser; optional PLAYWRIGHT_CHROMIUM_EXECUTABLE for an existing local Chromium.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { runBrowserCheck } from '../src/browser-check.js';
import { renderPublishedPage } from '../src/publish.js';
import { plan as mockPlan, stream as mockStream } from '../src/mock.js';
import { newDoc, addSection, createParser, renderPage, TAILWIND_SRC } from '../../build/doc.js';
import { runtimeSource } from '../../build/frame.js';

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

if (!process.argv.includes('--theme-only')) {
  console.log('Real browser: checking the published website at desktop and phone widths.');
  const passed = await runBrowserCheck({}, { doc, plan, n: 7 }, factory);
  assert.equal(passed.status, 'passed', JSON.stringify(passed.checks.filter(check => check.status === 'failed'), null, 2));
  assert.equal(passed.n, 7);
  for (const width of ['Desktop', 'Phone']) {
    assert.ok(passed.checks.some(check => check.name === `${width} enquiry form UI` && check.status === 'passed' && check.detail.includes('No enquiry was stored')));
    assert.ok(passed.checks.some(check => check.name === `${width} contact validation` && check.status === 'passed'));
    assert.ok(passed.checks.some(check => check.name.startsWith(width) && check.name.endsWith('internal navigation') && check.status === 'passed'));
    assert.ok(passed.checks.some(check => check.name.startsWith(width) && check.name.endsWith('utility styling') && check.status === 'passed'));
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

  // A loaded Tailwind script whose stylesheet is disabled must not pass the browser check.
  const withoutCss = async () => {
    const browser = await factory(), newContext = browser.newContext.bind(browser);
    browser.newContext = async options => {
      const context = await newContext(options);
      await context.addInitScript(() => {
        new MutationObserver(() => {
          for (const style of document.querySelectorAll('style')) if (style.textContent.includes('--tw-border-spacing-x') && style.sheet) style.sheet.disabled = true;
        }).observe(document, { childList: true, subtree: true, characterData: true });
      });
      return context;
    };
    return browser;
  };
  const cssFailure = await runBrowserCheck({}, { doc, plan, n: 10 }, withoutCss);
  assert.equal(cssFailure.status, 'failed');
  assert.ok(cssFailure.checks.filter(check => check.name.endsWith('utility styling')).every(check => check.status === 'failed'), JSON.stringify(cssFailure.checks, null, 2));
  assert.ok(cssFailure.checks.filter(check => check.name.endsWith('runtime')).every(check => check.status === 'passed'));
  console.log('PASS: a loaded Tailwind script with no generated CSS fails computed-style checks.');
}

// Exercise the actual garage mock, including theme colors/fonts and the streaming preview's mutations.
const garage = newDoc(), garagePlan = mockPlan('A website for my garage');
const parser = createParser(event => {
  if (event.type === 'tag' && event.name === 'meta') Object.assign(garage, event.json);
  if (event.type === 'block' && event.name === 'head') garage.head = event.body;
  if (event.type === 'block' && event.name === 'section') addSection(garage, event.attrs, event.body);
});
await mockStream({ KB_MOCK_DELAY: 0 }, { purpose: 'generate', user: '', onText: text => parser.feed(text) });
parser.end();
garage.pages.push({ ...structuredClone(garage.pages[0]), slug: 'second', title: 'Second' });
const publication = await renderPublishedPage(garage, garagePlan, 'stylecheck');
const publishedHtml = await publication.text();
const emptyPreview = renderPage(newDoc(), 'home', { runtime: runtimeSource({ inspect: true }), tailwindAsync: true });
const browser = await factory();
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    try {
      const origin = 'https://kayro-style-check.invalid';
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.href === `${origin}/published`) return route.fulfill({ status: 200, headers: Object.fromEntries(publication.headers), body: publishedHtml });
        if (url.href === `${origin}/preview`) return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><iframe id="site" style="position:fixed;inset:0;width:100%;height:100%;border:0" sandbox="allow-scripts allow-forms"></iframe>' });
        if (route.request().method() === 'GET' && (url.href === TAILWIND_SRC || ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'].includes(url.origin))) return route.continue();
        return route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      async function assertTheme(frame, expectedAccent = 'rgb(217, 83, 30)') {
        await frame.waitForFunction(({ expectedSize, expectedAccent }) => {
          const headline = document.querySelector('h1'), accent = document.querySelector('.bg-accent');
          return headline && accent && getComputedStyle(headline).fontSize === expectedSize && getComputedStyle(headline).fontFamily.includes('Manrope') && getComputedStyle(accent).backgroundColor === expectedAccent;
        }, { expectedSize: width >= 768 ? '48px' : '36px', expectedAccent }, { timeout: 10000 });
        await frame.evaluate(() => document.fonts.ready);
        const theme = await frame.evaluate(() => ({ body: getComputedStyle(document.body).fontFamily, color: getComputedStyle(document.querySelector('h1')).color, font: document.fonts.check('800 48px Manrope') }));
        assert.match(theme.body, /Inter/);
        assert.equal(theme.color, 'rgb(13, 27, 42)');
        assert.equal(theme.font, true);
      }
      await page.goto(`${origin}/published`, { waitUntil: 'load' });
      let frame = page.frames().find(frame => frame.parentFrame());
      await assertTheme(frame);
      await frame.evaluate(() => parent.postMessage({ kb: 1, t: 'nav', slug: 'second' }, '*'));
      await frame.waitForFunction(() => document.title.startsWith('Second ·'));
      await assertTheme(frame);
      await page.goto(`${origin}/preview`, { waitUntil: 'load' });
      await page.locator('#site').evaluate((element, content) => { element.srcdoc = content; }, emptyPreview);
      frame = page.frames().find(frame => frame.parentFrame());
      await frame.waitForFunction(() => document.getElementById('kb-tw'));
      await frame.waitForLoadState('load');
      await page.evaluate(document => {
        const target = window.document.querySelector('#site').contentWindow;
        target.postMessage({ kb: 1, t: 'head', html: document.head }, '*');
        for (const section of document.pages[0].sections) target.postMessage({ kb: 1, t: 'upsert', ...section }, '*');
        target.postMessage({ kb: 1, t: 'done' }, '*');
      }, garage);
      await assertTheme(frame);
      await page.evaluate(head => window.document.querySelector('#site').contentWindow.postMessage({ kb: 1, t: 'head', html: head }, '*'), garage.head.replace('#d9531e', '#125c48'));
      await assertTheme(frame, 'rgb(18, 92, 72)');
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
console.log('PASS: actual mock colors and fonts apply at both widths, after published page changes and streamed preview head/section updates.');
