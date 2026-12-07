import test from 'node:test';
import assert from 'node:assert/strict';
import { createParser, newDoc, addSection, applyOp, parsePatch, scanElements, editInner, sanitizeInline, toMarkup, renderPage } from '../../build/doc.js';

function parseAll(text, chunk = 7) {
  const events = [];
  const p = createParser((e) => { if (e.type !== 'partial') events.push(e); });
  for (let i = 0; i < text.length; i += chunk) p.feed(text.slice(i, i + chunk));
  p.end();
  return events;
}

test('parser reads meta, head, sections and say across tiny chunks', () => {
  const src = 'noise <!--kb:meta {"title":"A","lang":"ar","dir":"rtl"}-->\n<!--kb:head--><style>x{}</style><!--/kb:head-->' +
    '<!--kb:section id="nav" label="Navigation"--><nav>n</nav><!--/kb:section-->' +
    '<!--kb:section id="hero" label="Hero"--><section id="hero"><h1>Hi</h1></section><!--/kb:section-->' +
    '<!--kb:say-->Done.<!--/kb:say-->';
  for (const size of [1, 3, 7, 50, 10000]) {
    const ev = parseAll(src, size);
    const meta = ev.find((e) => e.type === 'tag' && e.name === 'meta');
    assert.equal(meta.json.dir, 'rtl');
    const secs = ev.filter((e) => e.type === 'block' && e.name === 'section');
    assert.deepEqual(secs.map((s) => s.attrs.id), ['nav', 'hero']);
    assert.equal(secs[1].body, '<section id="hero"><h1>Hi</h1></section>');
    assert.equal(ev.find((e) => e.name === 'say' && e.type === 'block').body, 'Done.');
    assert.equal(ev.filter((e) => e.type === 'open' && e.name === 'section').length, 2);
  }
});

test('parser reports a truncated block', () => {
  const ev = parseAll('<!--kb:section id="a" label="A"--><div>half');
  assert.ok(ev.find((e) => e.type === 'truncated'));
  assert.ok(!ev.find((e) => e.type === 'block'));
});

function sample() {
  const d = newDoc({ title: 'T' });
  addSection(d, { id: 'nav', label: 'Nav' }, '<nav><a href="#hero">Home</a></nav>');
  addSection(d, { id: 'hero', label: 'Hero' }, '<section id="hero">\n  <h1 class="text-5xl">Fast brakes in Al Quoz</h1>\n  <p>From AED 280.</p>\n</section>');
  addSection(d, { id: 'footer', label: 'Footer' }, '<footer>f</footer>');
  return d;
}

test('patch op with exact and whitespace-tolerant matches', () => {
  const d = sample();
  const body = '<<<<<<< FIND\n<h1 class="text-5xl">Fast brakes in Al Quoz</h1>\n=======\n<h1 class="text-4xl">Brakes, fast</h1>\n>>>>>>> REPLACE';
  const r = applyOp(d, { words: ['patch'], attrs: { id: 'hero' }, body });
  assert.equal(r.error, undefined);
  assert.match(r.doc.pages[0].sections[1].html, /Brakes, fast/);
  assert.equal(d.pages[0].sections[1].html.includes('Brakes, fast'), false, 'original untouched');
  const loose = applyOp(d, { words: ['patch'], attrs: { id: 'hero' }, body: '<<<<<<< FIND\n<p>From   AED 280.</p>\n=======\n<p>From AED 250.</p>\n>>>>>>> REPLACE' });
  assert.match(loose.doc.pages[0].sections[1].html, /AED 250/);
  const miss = applyOp(d, { words: ['patch'], attrs: { id: 'hero' }, body: '<<<<<<< FIND\nnot there\n=======\nx\n>>>>>>> REPLACE' });
  assert.ok(miss.error);
});

test('parsePatch handles several pairs and an empty replacement', () => {
  const pairs = parsePatch('<<<<<<< FIND\na\n=======\nb\n>>>>>>> REPLACE\n<<<<<<< FIND\nc\n=======\n>>>>>>> REPLACE');
  assert.deepEqual(pairs, [['a', 'b'], ['c', '']]);
});

test('insert lands before the footer by default and after a named section', () => {
  const d = sample();
  const a = applyOp(d, { words: ['insert'], attrs: { id: 'pricing', label: 'Pricing' }, body: '<section id="pricing"></section>' });
  assert.deepEqual(a.doc.pages[0].sections.map((s) => s.id), ['nav', 'hero', 'pricing', 'footer']);
  const b = applyOp(d, { words: ['insert'], attrs: { id: 'top', label: 'Top', after: '^' }, body: '<div></div>' });
  assert.equal(b.doc.pages[0].sections[0].id, 'top');
  const c = applyOp(d, { words: ['move'], attrs: { id: 'footer', after: 'nav' } });
  assert.deepEqual(c.doc.pages[0].sections.map((s) => s.id), ['nav', 'footer', 'hero']);
  const r = applyOp(d, { words: ['remove'], attrs: { id: 'hero' } });
  assert.deepEqual(r.doc.pages[0].sections.map((s) => s.id), ['nav', 'footer']);
});

test('page-add copies nav and footer; ops can target the new page', () => {
  const d = sample();
  const a = applyOp(d, { words: ['page-add'], attrs: { slug: 'about', title: 'About' } });
  assert.equal(a.doc.pages.length, 2);
  assert.deepEqual(a.doc.pages[1].sections.map((s) => s.id), ['nav', 'footer']);
  const b = applyOp(a.doc, { words: ['insert'], attrs: { id: 'story', label: 'Story', page: 'about', after: 'nav' }, body: '<section id="story"></section>' });
  assert.deepEqual(b.doc.pages[1].sections.map((s) => s.id), ['nav', 'story', 'footer']);
  assert.equal(b.doc.pages[0].sections.length, 3);
});

test('scanElements gives the same child paths the browser would', () => {
  const html = '<section id="x"><div><h1>A <span>b</span></h1><img src="a"><p>c</p></div><script>if (a<b) {}</script></section>';
  const els = scanElements(html);
  const by = (tag) => els.find((e) => e.tag === tag);
  assert.deepEqual(by('section').path, [0]);
  assert.deepEqual(by('h1').path, [0, 0, 0]);
  assert.deepEqual(by('img').path, [0, 0, 1]);
  assert.deepEqual(by('p').path, [0, 0, 2]);
  assert.deepEqual(by('script').path, [0, 1]);
  assert.equal(html.slice(by('h1').innerStart, by('h1').innerEnd), 'A <span>b</span>');
});

test('text op edits by path, falls back to old text, and never lets markup through', () => {
  const d = sample();
  const r = applyOp(d, { words: ['text'], attrs: { id: 'hero', path: '0.0', tag: 'h1', was: 'Fast brakes in Al Quoz' }, body: 'Brakes <strong class="text-red-600">today</strong><img src=x onerror=alert(1)><script>x</script>' });
  assert.equal(r.error, undefined);
  const html = r.doc.pages[0].sections[1].html;
  assert.match(html, /<h1 class="text-5xl">Brakes <strong class="text-red-600">today<\/strong>x<\/h1>/);
  assert.doesNotMatch(html, /img|onerror|script/);
  // wrong path, right text: still found
  const r2 = applyOp(d, { words: ['text'], attrs: { id: 'hero', path: '9.9', tag: 'p', was: 'From AED 280.' }, body: 'From AED 199.' });
  assert.match(r2.doc.pages[0].sections[1].html, /<p>From AED 199.<\/p>/);
  // unknown text: refused
  assert.ok(applyOp(d, { words: ['text'], attrs: { id: 'hero', path: '9', tag: 'p', was: 'nope' }, body: 'x' }).error);
});

test('sanitizeInline escapes stray brackets and keeps entities', () => {
  assert.equal(sanitizeInline('a < b &amp; c > d'), 'a &lt; b &amp; c &gt; d');
  assert.equal(sanitizeInline('<a href="javascript:x">x</a>'), 'x');
  assert.equal(sanitizeInline('<span class="x" onclick="y">z</span>'), '<span class="x">z</span>');
  assert.equal(sanitizeInline('Tom & Jerry'), 'Tom &amp; Jerry');
});

test('toMarkup outlines omitted sections; renderPage wraps sections', () => {
  const d = sample();
  const m = toMarkup(d, new Set(['home/hero']));
  assert.match(m, /id="nav" label="Nav" page="home" omitted="true"/);
  assert.match(m, /<h1 class="text-5xl">/);
  const html = renderPage(d, 'home', { runtime: 'void 0' });
  assert.match(html, /<div data-kb-section="hero" data-kb-label="Hero" style="display:contents">/);
  assert.match(html, /cdn\.tailwindcss\.com\/3\.4\.16/);
});
