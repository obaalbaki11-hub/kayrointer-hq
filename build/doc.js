/* Kayro Build: the page document, shared by the builder page (browser) and the Worker.
 *
 * A document is plain JSON:
 *   { v: 1, title, lang, dir, head, pages: [{ slug, title, sections: [{ id, label, html }] }] }
 * `head` holds font links, the Tailwind config and a small <style>. Each section is one block of
 * HTML (one top-level element plus an optional <script>). Pages are assembled by renderPage().
 *
 * The model writes documents and edits as marked blocks (see the contract in the Worker's prompts):
 *   <!--kb:meta {"title":"…","lang":"en","dir":"ltr"}-->
 *   <!--kb:head-->…<!--/kb:head-->
 *   <!--kb:section id="hero" label="Hero"-->…<!--/kb:section-->
 *   <!--kb:op replace id="hero"-->…<!--/kb:op-->
 *   <!--kb:say-->…<!--/kb:say-->
 * createParser() reads that format while it streams, block by block.
 */

export const TAILWIND_SRC = 'https://cdn.tailwindcss.com/3.4.16';
export const BLOCKS = ['head', 'section', 'say', 'op', 'refuse'];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function newDoc(meta = {}) {
  return {
    v: 1,
    title: meta.title || 'Untitled',
    lang: meta.lang || 'en',
    dir: meta.dir === 'rtl' ? 'rtl' : 'ltr',
    head: '',
    pages: [{ slug: 'home', title: 'Home', sections: [] }],
  };
}

export function clone(doc) { return JSON.parse(JSON.stringify(doc)); }
export function docSize(doc) { return JSON.stringify(doc).length; }
export function page(doc, slug) { return doc.pages.find((p) => p.slug === slug) || doc.pages[0]; }
export function cleanId(s) {
  const id = String(s || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return ID_RE.test(id) ? id : '';
}

/* ---------- tags ---------- */

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Parses the inside of a marker: `op replace id="hero" after="nav"` or `meta {"a":1}`. */
export function parseTag(inner) {
  const m = /^kb:([a-z][a-z-]*)\s*([\s\S]*)$/.exec(inner.trim());
  if (!m) return null;
  const name = m[1];
  let rest = m[2].trim();
  let json = null;
  const brace = rest.indexOf('{');
  if (brace !== -1 && !/="[^"]*\{/.test(rest.slice(0, brace + 1))) {
    try { json = JSON.parse(rest.slice(brace)); rest = rest.slice(0, brace).trim(); } catch { /* not JSON */ }
  }
  const attrs = {};
  const words = [];
  const re = /([a-zA-Z][\w-]*)="([^"]*)"|([a-zA-Z^][\w-]*)/g;
  let a;
  while ((a = re.exec(rest))) {
    if (a[1]) attrs[a[1]] = decode(a[2]);
    else if (a[3]) words.push(a[3]);
  }
  return { name, attrs, words, json };
}

/* ---------- streaming parser ---------- */

/**
 * createParser(onEvent) -> { feed(text), end() }
 * Events: { type: 'tag', name, attrs, words, json }            (meta, page, … self-closing)
 *         { type: 'open', name, attrs, words }                 (a block started: progress)
 *         { type: 'block', name, attrs, words, body }          (a block closed)
 *         { type: 'partial', name, attrs, length }             (bytes inside the open block so far)
 *         { type: 'truncated', name, attrs }                   (end() with a block still open)
 */
export function createParser(onEvent) {
  let buf = '';
  let open = null; // { name, attrs, words, start }
  let total = 0;

  function pump() {
    for (;;) {
      if (open) {
        const close = `<!--/kb:${open.name}-->`;
        const end = buf.indexOf(close, open.start);
        if (end === -1) {
          onEvent({ type: 'partial', name: open.name, attrs: open.attrs, length: buf.length - open.start });
          return;
        }
        onEvent({ type: 'block', name: open.name, attrs: open.attrs, words: open.words, body: buf.slice(open.start, end).trim() });
        buf = buf.slice(end + close.length);
        open = null;
        continue;
      }
      const at = buf.indexOf('<!--kb:');
      if (at === -1) {
        // keep a short tail in case a marker is split across chunks
        if (buf.length > 16) buf = buf.slice(-16);
        return;
      }
      const shut = buf.indexOf('-->', at);
      if (shut === -1) { buf = buf.slice(at); return; }
      const tag = parseTag(buf.slice(at + 4, shut));
      buf = buf.slice(shut + 3);
      if (!tag) continue;
      if (BLOCKS.includes(tag.name)) {
        open = { ...tag, start: 0 };
        onEvent({ type: 'open', name: tag.name, attrs: tag.attrs, words: tag.words });
      } else {
        onEvent({ type: 'tag', ...tag });
      }
    }
  }

  return {
    feed(text) { total += text.length; buf += text; pump(); },
    end() { if (open) onEvent({ type: 'truncated', name: open.name, attrs: open.attrs }); open = null; buf = ''; },
    get size() { return total; },
  };
}

/* ---------- applying generated blocks ---------- */

/** Adds a generated section (from a `section` block) to the document. Returns the section or null. */
export function addSection(doc, attrs, html) {
  const id = cleanId(attrs.id);
  if (!id || !html) return null;
  const pg = attrs.page ? page(doc, attrs.page) : doc.pages[0];
  const sec = { id, label: String(attrs.label || id).slice(0, 60), html };
  const i = pg.sections.findIndex((s) => s.id === id);
  if (i === -1) pg.sections.push(sec); else pg.sections[i] = sec;
  return sec;
}

/* ---------- edit operations ---------- */

/**
 * Applies one `op` block to a copy of the document.
 * Ops: replace | insert | remove | move | patch | head | page-add | page-remove | title
 * Returns { doc, effects, error } where effects tell a live preview what to change:
 *   { t: 'upsert', page, id, label, html, after }  { t: 'remove', page, id }  { t: 'order', page, ids }
 *   { t: 'head', html }  { t: 'pages' }  { t: 'meta' }
 */
export function applyOp(doc, op, currentPage = 'home') {
  const d = clone(doc);
  const a = op.attrs || {};
  const kind = (op.words && op.words[0]) || a.type || '';
  const slug = a.page || currentPage;
  const pg = d.pages.find((p) => p.slug === slug) || d.pages[0];
  const body = op.body || '';
  const idx = (id) => pg.sections.findIndex((s) => s.id === id);
  const fail = (error) => ({ doc, effects: [], error });
  const id = cleanId(a.id);

  switch (kind) {
    case 'replace': {
      const i = idx(id);
      if (i === -1) return fail(`no section "${a.id}"`);
      if (!body) return fail('empty replace');
      pg.sections[i] = { id, label: a.label ? a.label.slice(0, 60) : pg.sections[i].label, html: body };
      return { doc: d, effects: [{ t: 'upsert', page: pg.slug, id, label: pg.sections[i].label, html: body }] };
    }
    case 'insert': {
      if (!id) return fail('insert needs an id');
      if (!body) return fail('empty insert');
      if (idx(id) !== -1) return applyOp(doc, { ...op, words: ['replace'] }, currentPage);
      let at = pg.sections.length;
      if (a.after === '^' || a.before === '^') at = 0;
      else if (a.after && idx(cleanId(a.after)) !== -1) at = idx(cleanId(a.after)) + 1;
      else if (a.before && idx(cleanId(a.before)) !== -1) at = idx(cleanId(a.before));
      else if (pg.sections.length && /footer/.test(pg.sections[pg.sections.length - 1].id)) at = pg.sections.length - 1;
      const sec = { id, label: (a.label || id).slice(0, 60), html: body };
      pg.sections.splice(at, 0, sec);
      return { doc: d, effects: [{ t: 'upsert', page: pg.slug, id, label: sec.label, html: body, after: at > 0 ? pg.sections[at - 1].id : '^' }] };
    }
    case 'remove': {
      const i = idx(id);
      if (i === -1) return fail(`no section "${a.id}"`);
      pg.sections.splice(i, 1);
      return { doc: d, effects: [{ t: 'remove', page: pg.slug, id }] };
    }
    case 'move': {
      const i = idx(id);
      if (i === -1) return fail(`no section "${a.id}"`);
      const [sec] = pg.sections.splice(i, 1);
      let at = pg.sections.length;
      if (a.after === '^' || a.before === '^') at = 0;
      else if (a.after && idx(cleanId(a.after)) !== -1) at = idx(cleanId(a.after)) + 1;
      else if (a.before && idx(cleanId(a.before)) !== -1) at = idx(cleanId(a.before));
      pg.sections.splice(at, 0, sec);
      return { doc: d, effects: [{ t: 'order', page: pg.slug, ids: pg.sections.map((s) => s.id) }] };
    }
    case 'patch': {
      const target = a.id === '@head' || a.id === 'head' ? 'head' : 'section';
      const i = target === 'section' ? idx(id) : -1;
      if (target === 'section' && i === -1) return fail(`no section "${a.id}"`);
      const pairs = parsePatch(body);
      if (!pairs.length) return fail('patch has no FIND/REPLACE pairs');
      let text = target === 'head' ? d.head : pg.sections[i].html;
      for (const [find, repl] of pairs) {
        const next = replaceOnce(text, find, repl);
        if (next === null) return fail(`patch text not found in "${a.id}"`);
        text = next;
      }
      if (target === 'head') { d.head = text; return { doc: d, effects: [{ t: 'head', html: text }] }; }
      pg.sections[i] = { ...pg.sections[i], html: text };
      return { doc: d, effects: [{ t: 'upsert', page: pg.slug, id: pg.sections[i].id, label: pg.sections[i].label, html: text }] };
    }
    case 'head': {
      if (!body) return fail('empty head');
      d.head = body;
      return { doc: d, effects: [{ t: 'head', html: body }] };
    }
    case 'page-add': {
      const s = cleanId(a.slug);
      if (!s) return fail('page-add needs a slug');
      if (!d.pages.find((p) => p.slug === s)) {
        const src = d.pages[0].sections;
        // a new page starts with the home page's nav and footer, so it is navigable at once
        const keep = src.filter((x) => /^(nav|header|footer)/.test(x.id)).map((x) => ({ ...x }));
        const nav = keep.filter((x) => !/^footer/.test(x.id));
        const foot = keep.filter((x) => /^footer/.test(x.id));
        d.pages.push({ slug: s, title: (a.title || s).slice(0, 40), sections: [...nav, ...foot] });
      }
      return { doc: d, effects: [{ t: 'pages' }] };
    }
    case 'page-remove': {
      const s = cleanId(a.slug);
      if (!s || s === 'home') return fail('cannot remove that page');
      d.pages = d.pages.filter((p) => p.slug !== s);
      return { doc: d, effects: [{ t: 'pages' }] };
    }
    case 'title': {
      if (a.title) d.title = a.title.slice(0, 80);
      return { doc: d, effects: [{ t: 'meta' }] };
    }
    case 'text': {
      // An inline text edit typed into the preview. The only op a browser may send: the new content is
      // reduced to text and a few inline tags, so no one can store arbitrary HTML through it.
      const i = idx(id);
      if (i === -1) return fail(`no section "${a.id}"`);
      const path = String(a.path || '').split('.').filter((x) => x !== '').map(Number);
      const next = editInner(pg.sections[i].html, { path, tag: a.tag, was: a.was }, sanitizeInline(body));
      if (next === null) return fail('could not find that text');
      pg.sections[i] = { ...pg.sections[i], html: next };
      return { doc: d, effects: [] };
    }
    default:
      return fail(`unknown op "${kind}"`);
  }
}

/** FIND/REPLACE pairs in git-conflict style. */
export function parsePatch(body) {
  const out = [];
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let mode = null; let find = []; let repl = [];
  for (const line of lines) {
    if (/^<{7}\s*FIND\s*$/.test(line)) { mode = 'find'; find = []; repl = []; continue; }
    if (mode === 'find' && /^={7}\s*$/.test(line)) { mode = 'repl'; continue; }
    if (mode === 'repl' && /^>{7}\s*REPLACE\s*$/.test(line)) { out.push([find.join('\n'), repl.join('\n')]); mode = null; continue; }
    if (mode === 'find') find.push(line); else if (mode === 'repl') repl.push(line);
  }
  return out.filter(([f]) => f.trim().length > 0);
}

/** Replaces the first match; falls back to a whitespace-tolerant match. null when not found. */
export function replaceOnce(text, find, repl) {
  const i = text.indexOf(find);
  if (i !== -1) return text.slice(0, i) + repl + text.slice(i + find.length);
  const trimmed = find.trim();
  if (!trimmed) return null;
  const pattern = trimmed.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const m = new RegExp(pattern).exec(text);
  if (!m) return null;
  return text.slice(0, m.index) + repl.trim() + text.slice(m.index + m[0].length);
}

/* ---------- a small HTML scanner (no DOM needed, so it runs in the Worker too) ---------- */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use', 'stop']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const TAG_RE = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/gi;

/**
 * Lists the elements of an HTML fragment with their child-index path from the fragment root
 * (the same path the preview computes from a section's wrapper) and their inner offsets.
 */
export function scanElements(html) {
  const root = { path: [], kids: 0 };
  const stack = [root];
  const els = [];
  TAG_RE.lastIndex = 0;
  let m;
  while ((m = TAG_RE.exec(html))) {
    if (m[1]) {
      const tag = m[1].toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === tag) {
          for (let j = stack.length - 1; j >= k; j--) stack[j].innerEnd = m.index;
          stack.length = k;
          break;
        }
      }
      continue;
    }
    if (!m[2]) continue; // comment or doctype
    const tag = m[2].toLowerCase();
    const parent = stack[stack.length - 1];
    const el = { tag, path: [...parent.path, parent.kids++], start: m.index, innerStart: m.index + m[0].length, innerEnd: -1, kids: 0 };
    els.push(el);
    if (VOID.has(tag) || m[4] === '/') { el.innerEnd = el.innerStart; continue; }
    if (RAW.has(tag)) {
      const close = html.toLowerCase().indexOf(`</${tag}`, el.innerStart);
      el.innerEnd = close === -1 ? html.length : close;
      TAG_RE.lastIndex = el.innerEnd;
      continue;
    }
    stack.push(el);
  }
  for (const el of stack.slice(1)) el.innerEnd = html.length;
  return els;
}

const norm = (s) => textOf(String(s || ''), 400).toLowerCase();

/** Replaces the inner HTML of one element, found by path (checked by tag and text) or by its old text. */
export function editInner(html, { path, tag, was }, inner) {
  const els = scanElements(html);
  const t = String(tag || '').toLowerCase();
  const same = (el) => !was || norm(html.slice(el.innerStart, el.innerEnd)) === norm(was);
  let hit = els.find((el) => el.tag === t && el.path.join('.') === (path || []).join('.') && same(el));
  if (!hit && was) {
    const byText = els.filter((el) => el.tag === t && same(el));
    if (byText.length === 1) hit = byText[0];
  }
  if (!hit || hit.innerEnd < hit.innerStart) return null;
  return html.slice(0, hit.innerStart) + inner + html.slice(hit.innerEnd);
}

const INLINE_OK = new Set(['strong', 'em', 'b', 'i', 'br', 'span', 'small', 'mark', 'u', 's', 'sup', 'sub', 'code']);

/** Text plus a few inline tags with a class attribute, nothing else. */
export function sanitizeInline(html) {
  const s = String(html || '').slice(0, 4000);
  let out = '';
  let last = 0;
  const re = /<\/?([a-zA-Z][\w-]*)([^>]*)>/g;
  let m;
  const text = (t) => t.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  while ((m = re.exec(s))) {
    out += text(s.slice(last, m.index));
    last = m.index + m[0].length;
    const tag = m[1].toLowerCase();
    if (!INLINE_OK.has(tag)) continue;
    if (m[0].startsWith('</')) { if (tag !== 'br') out += `</${tag}>`; continue; }
    if (tag === 'br') { out += '<br>'; continue; }
    const cls = /\bclass\s*=\s*"([^"]*)"/i.exec(m[2]);
    const safe = cls ? cls[1].replace(/[^\w\s:/\-[\].#%]/g, '').slice(0, 300) : '';
    out += safe ? `<${tag} class="${safe}">` : `<${tag}>`;
  }
  out += text(s.slice(last));
  return out.replace(/&(?![a-zA-Z]+;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;');
}

/* ---------- writing a document back out (for edit prompts) ---------- */

export function textOf(html, n = 160) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, n);
}

/**
 * The document in the same marked format the model writes.
 * full: Set of "page/id" keys written out in full; every other section is a one-line outline.
 * Pass full = null to write everything out.
 */
export function toMarkup(doc, full = null) {
  const out = [];
  out.push(`<!--kb:meta ${JSON.stringify({ title: doc.title, lang: doc.lang, dir: doc.dir })}-->`);
  out.push(`<!--kb:head-->\n${doc.head}\n<!--/kb:head-->`);
  for (const pg of doc.pages) {
    out.push(`<!--kb:page slug="${pg.slug}" title="${esc(pg.title)}"-->`);
    for (const s of pg.sections) {
      const key = `${pg.slug}/${s.id}`;
      if (!full || full.has(key)) out.push(`<!--kb:section id="${s.id}" label="${esc(s.label)}" page="${pg.slug}"-->\n${s.html}\n<!--/kb:section-->`);
      else out.push(`<!--kb:section id="${s.id}" label="${esc(s.label)}" page="${pg.slug}" omitted="true"--> ${textOf(s.html, 140)} <!--/kb:section-->`);
    }
  }
  return out.join('\n');
}

/* ---------- rendering ---------- */

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function wrapSection(s) {
  return `<div data-kb-section="${esc(s.id)}" data-kb-label="${esc(s.label)}" style="display:contents">${s.html}</div>`;
}

/**
 * The full HTML of one page. `runtime` is inlined JS for the preview frame (or '' for none).
 * The result only ever runs inside a sandboxed iframe (no allow-same-origin).
 */
export function renderPage(doc, slug = 'home', { runtime = '', bodyExtra = '', tailwindAsync = false } = {}) {
  const pg = page(doc, slug);
  const title = doc.pages.length > 1 && pg.slug !== 'home' ? `${pg.title} · ${doc.title}` : doc.title;
  return `<!doctype html>
<html lang="${esc(doc.lang)}" dir="${doc.dir === 'rtl' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${runtime ? `<script>${runtime}</script>` : ''}
<script id="kb-tw" src="${TAILWIND_SRC}"${tailwindAsync ? ' async' : ''}></script>
${doc.head || ''}
</head>
<body>
${pg.sections.map(wrapSection).join('\n')}
${bodyExtra}
</body>
</html>`;
}

/** Safe to drop inside <script type="application/json"> or an inline script. */
export function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(new RegExp('\\u2028', 'g'), '\\u2028').replace(new RegExp('\\u2029', 'g'), '\\u2029');
}
