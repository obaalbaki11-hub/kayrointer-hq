/* Kayro Build: the builder page. Talks to the kayro-build Worker at /api/build/*.
 * Generated pages only ever run inside the sandboxed #frame (allow-scripts allow-forms, no same-origin). */
import { newDoc, addSection, applyOp, renderPage, page as pageOf, textOf } from './doc.js?v=3';
import { runtimeSource } from './frame.js?v=4';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const API = '/api/build/';
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  sget(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  sset(k, v) { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } },
};

const S = {
  cfg: null,
  fp: null,
  pass: null,
  admin: null,
  project: null,        // { id, owner, title }
  doc: null,
  plan: null,
  pageSlug: 'home',
  headN: 0,
  versions: [],         // [{ n, kind, label, created_at }] newest first
  busy: false,
  abort: null,
  inspect: false,
  selection: null,
  vp: 'desktop',
  frameReady: false,
  mount: 0,
  queue: [],
  scrollY: 0,
  restoreY: 0,
  usage: null,
  wallet: null,        // token for paid credits in this browser
  walletView: null,    // { plan: { changesLeft, previewsLeft, renews, status } | null, pack: { changes, previews } }
  firstPrompt: '',
};

/* ---------- boot ---------- */

init();

async function init() {
  S.fp = store.get('kb_fp', null);
  if (!S.fp) { S.fp = crypto.getRandomValues(new Uint32Array(4)).join('').slice(0, 32); store.set('kb_fp', S.fp); }
  S.pass = store.sget('kb_pass');
  S.wallet = store.get('kb_wallet', null);
  const params = new URLSearchParams(location.search);
  if (params.get('admin')) { store.set('kb_admin', params.get('admin')); params.delete('admin'); history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`); }
  S.admin = store.get('kb_admin', null);

  wireHome();
  wireStudio();
  wireDialogs();
  wireNetwork();

  try { S.cfg = await api('config'); } catch { S.cfg = { enabled: false, limits: { gens: 3, edits: 10 } }; }
  if (!S.cfg.enabled) {
    $('#soon').hidden = false;
    $('#start').querySelectorAll('textarea,button').forEach((x) => { x.disabled = true; });
    $$('.chip').forEach((x) => { x.disabled = true; });
    return;
  }
  showRecent();

  const pid = params.get('project');
  const from = params.get('from');
  if (pid) {
    const mine = myProjects().find((p) => p.id === pid);
    if (mine) await openProject(mine);
    else toast('That preview was made in another browser. Start a new one here.');
  } else if (from) {
    // came from a share page's "Make this real"
    const mine = myProjects().find((p) => p.share === from);
    if (mine) await openProject(mine);
    if (location.hash === '#make-real') openReal(from);
  }
  const dep = params.get('deposit');
  if (dep === 'paid') { toast('Deposit received. Thank you. We will be in touch within a working day.', 8000); track('deposit_return', {}); }
  else if (dep === 'cancelled') toast('Payment cancelled. Your brief is saved; you can pay the deposit any time.', 6000);
  else if (dep === 'stub') toast('Payments are not connected yet: this was a test of the flow. Your brief is saved.', 7000);
  const paid = params.get('paid');
  if (paid) {
    const sid = params.get('session_id');
    params.delete('paid'); params.delete('session_id');
    history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
    if (paid === 'cancelled') toast('Payment cancelled. Nothing was charged.', 5000);
    else if (paid === 'stub') toast('Payments are not connected here: that was a test of the flow.', 6000);
    else if (sid && S.wallet) {
      try {
        const r = await api('claim', { method: 'POST', body: { session_id: sid } });
        S.walletView = r.wallet;
        sizeLeft();
        track('purchase_done', { kind: paid });
        toast(paid === 'plan' ? 'You’re on the plan. Keep building.' : 'Your extra changes are ready. Keep building.', 6000);
      } catch (err) {
        toast(err.code === 'forbidden' ? err.message : 'Payment received. Your credit will appear in a moment.', 6000);
      }
    }
  }

  const q = params.get('q');
  if (q && !pid) { $('#prompt').value = q.slice(0, 2000); startBuild(q); }
}

/* ---------- API ---------- */

function headers(extra = {}) {
  const h = { 'content-type': 'application/json', ...extra };
  if (S.pass) h['x-kb-pass'] = S.pass;
  if (S.project?.owner) h['x-kb-owner'] = S.project.owner;
  if (S.admin) h['x-kb-admin'] = S.admin;
  if (S.wallet) h['x-kb-wallet'] = S.wallet;
  return h;
}

class ApiError extends Error {
  constructor(status, e) { super(e?.message || `HTTP ${status}`); this.status = status; this.code = e?.code || 'http'; this.usage = e?.usage; this.kind = e?.kind; this.wallet = e?.wallet; }
}

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(API + path, { method, headers: headers(), body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error);
  return data;
}

/** POST that answers with server-sent events. onEvent(name, data). */
async function stream(path, body, onEvent, signal) {
  const r = await fetch(API + path, { method: 'POST', headers: headers({ accept: 'text/event-stream' }), body: JSON.stringify(body), signal });
  if (!r.ok || !(r.headers.get('content-type') || '').includes('text/event-stream')) {
    const data = await r.json().catch(() => ({}));
    throw new ApiError(r.status, data.error);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let name = 'message'; let data = '';
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event: ')) name = line.slice(7);
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (data) onEvent(name, JSON.parse(data));
    }
  }
}

function track(name, props = {}) {
  const body = JSON.stringify({ name, props, project: S.project?.id, fp: S.fp });
  try { fetch(API + 'event', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {}); } catch { /* ignore */ }
  try { (window.dataLayer = window.dataLayer || []).push({ event: `kb_${name}`, ...props }); } catch { /* ignore */ }
}

/* ---------- the human check (Turnstile), once a day ---------- */

let passing = null;
function passValid() {
  const exp = Number(String(S.pass || '').split('.')[0]);
  return exp && exp > Date.now() + 60_000 && String(S.pass).split('.')[1] === S.fp;
}

function ensurePass() {
  if (passValid() || S.admin) return Promise.resolve();
  if (passing) return passing;
  passing = (async () => {
    let tok = '';
    if (S.cfg.turnstileSiteKey) tok = await turnstile(S.cfg.turnstileSiteKey);
    const r = await api('session', { method: 'POST', body: { fp: S.fp, turnstile: tok } });
    S.pass = r.pass;
    S.usage = r.usage;
    if (r.wallet !== undefined) S.walletView = r.wallet;
    store.sset('kb_pass', r.pass);
  })().finally(() => { passing = null; });
  return passing;
}

let tsLoaded = null;
function turnstile(sitekey) {
  tsLoaded ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true; s.onload = res; s.onerror = () => rej(new Error('turnstile'));
    document.head.appendChild(s);
  });
  return tsLoaded.then(() => new Promise((res, rej) => {
    const box = $('#ts');
    box.innerHTML = '';
    const id = window.turnstile.render(box, {
      sitekey,
      theme: 'dark',
      appearance: 'interaction-only',
      'before-interactive-callback': () => { box.hidden = false; },
      callback: (t) => { box.hidden = true; res(t); setTimeout(() => { try { window.turnstile.remove(id); } catch { /* gone */ } }, 0); },
      'error-callback': () => { box.hidden = true; rej(new ApiError(403, { code: 'turnstile', message: 'We could not confirm you are human. Please reload and try again.' })); },
    });
  }));
}

/* ---------- home ---------- */

const PLACEHOLDERS = [
  'A booking site for my Dubai car garage',
  'An AI agent that answers my WhatsApp leads',
  'An ERP for my trading company in Sharjah',
  'A clipping plan for my podcast',
  'A brand for my new coffee label',
  'A game for a mall summer campaign',
  'Online store for leather bags',
];

function wireHome() {
  const ta = $('#prompt');
  const box = $('#start');
  let k = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  setInterval(() => {
    if (ta.value || document.activeElement === ta || document.hidden || $('#home').hidden) return;
    k = (k + 1) % PLACEHOLDERS.length;
    if (reduce) { ta.placeholder = PLACEHOLDERS[k]; return; }
    box.classList.add('swap');
    setTimeout(() => { ta.placeholder = PLACEHOLDERS[k]; box.classList.remove('swap'); }, 260);
  }, 3200);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); box.requestSubmit(); }
  });
  ta.addEventListener('input', () => { $('#home-err').textContent = ''; });
  ta.addEventListener('focus', () => { if (S.cfg?.enabled) ensurePass().catch(() => {}); }, { once: true });
  box.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = ta.value.trim();
    if (v.length < 8) { $('#home-err').textContent = 'Add a few words about your business, like what you sell and where.'; ta.focus(); return; }
    startBuild(v);
  });
  $$('.chip').forEach((c) => c.addEventListener('click', () => { ta.value = c.dataset.p; startBuild(c.dataset.p, { chip: c.textContent }); }));
}

function myProjects() { return store.get('kb_projects', []); }
function rememberProject(p) {
  const list = myProjects().filter((x) => x.id !== p.id);
  list.unshift({ id: p.id, owner: p.owner, title: p.title || 'Untitled', share: p.share || null, at: Date.now() });
  store.set('kb_projects', list.slice(0, 20));
}

function showRecent() {
  const list = myProjects().slice(0, 3);
  const el = $('#recent');
  if (!list.length) { el.hidden = true; return; }
  el.innerHTML = '<span>Continue where you left off:</span>';
  for (const p of list) {
    const a = document.createElement('a');
    a.href = `/build?project=${encodeURIComponent(p.id)}`;
    a.textContent = p.title;
    a.addEventListener('click', (e) => { e.preventDefault(); history.pushState(null, '', a.href); openProject(p); });
    el.appendChild(a);
  }
  el.hidden = false;
}

/* ---------- views ---------- */

function ensureFrame() {
  if ($('#frame')) return;
  const f = document.createElement('iframe');
  f.id = 'frame';
  f.title = 'Live preview';
  f.setAttribute('sandbox', 'allow-scripts allow-forms'); // never allow-same-origin
  f.setAttribute('allow', 'clipboard-write');
  $('#fwrap').appendChild(f);
}

function showStudio() {
  ensureFrame();
  document.body.dataset.view = 'studio';
  leaveHome();
  $('#studio').hidden = false;
  if (!document.body.dataset.tab) setTab('preview');
  layoutFrame();
}

/** The opening scene finishes its tower over the studio, then fades away. The studio is already working underneath. */
let leaving = 0;
function leaveHome() {
  const h = $('#home');
  if (h.hidden || leaving) return;
  const gone = () => { leaving = 0; h.hidden = true; h.classList.remove('leaving'); window.dispatchEvent(new Event('kb:studio')); };
  if (!S.busy || matchMedia('(prefers-reduced-motion: reduce)').matches) { gone(); return; }
  h.classList.add('leaving');
  window.dispatchEvent(new Event('kb:launch'));
  leaving = setTimeout(gone, 1900);
}

function showHome() {
  clearTimeout(leaving); leaving = 0;
  $('#home').classList.remove('leaving');
  document.body.dataset.view = 'home';
  $('#studio').hidden = true;
  $('#home').hidden = false;
  window.dispatchEvent(new Event('kb:home'));
  showRecent();
}

function setTab(t) {
  document.body.dataset.tab = t;
  $('#tab-chat').setAttribute('aria-selected', String(t === 'chat'));
  $('#tab-prev').setAttribute('aria-selected', String(t === 'preview'));
  if (t === 'preview') layoutFrame();
}

function setTitle(t, sub = '') {
  $('#p-title').textContent = t || 'New preview';
  $('#p-sub').textContent = sub;
  document.title = t ? `${t} · Kayro Build` : 'Kayro Build';
}

/* ---------- chat log ---------- */

const AVATAR = '<svg class="av" viewBox="0 0 3 3" shape-rendering="crispEdges" aria-hidden="true"><rect x="1" y="0" width="2" height="2" fill="#0E61FF"/><rect x="0" y="1" width="1" height="1" fill="#07D4ED"/><rect x="1" y="2" width="1" height="1" fill="#07D4ED"/><rect x="1" y="1" width="1" height="1" fill="#00173A"/></svg>';

function say(role, text, { ctx, version } = {}) {
  const el = document.createElement('div');
  el.className = `msg ${role === 'user' ? 'user' : 'ai'}`;
  el.dir = 'auto';
  if (role === 'user') {
    if (ctx) { const c = document.createElement('span'); c.className = 'ctx'; c.textContent = ctx; el.appendChild(c); }
    el.appendChild(document.createTextNode(text));
  } else {
    el.innerHTML = AVATAR;
    const b = document.createElement('div');
    b.textContent = text;
    if (version) { const v = document.createElement('span'); v.className = 'ver'; v.textContent = `Saved as v${version}`; b.appendChild(document.createElement('br')); b.appendChild(v); }
    el.appendChild(b);
  }
  $('#log').appendChild(el);
  scrollLog();
  return el;
}

function typing() {
  const el = document.createElement('div');
  el.className = 'msg ai';
  el.innerHTML = `${AVATAR}<div><span class="typing" aria-label="Working"><i></i><i></i><i></i></span></div>`;
  $('#log').appendChild(el);
  scrollLog();
  return el;
}

/** A card in the chat with a title, text and optional actions [{ label, primary, onClick }]. */
function card({ tone = '', title, text, actions = [], email }) {
  const el = document.createElement('div');
  el.className = `card ${tone}`;
  if (title) { const h = document.createElement('h3'); h.textContent = title; el.appendChild(h); }
  if (text) { const p = document.createElement('p'); p.textContent = text; el.appendChild(p); }
  if (email) {
    const f = document.createElement('form');
    f.noValidate = true;
    f.innerHTML = '<label class="sr" for="cap-email">Email</label><input id="cap-email" type="email" autocomplete="email" placeholder="you@company.ae" style="min-height:40px;padding:8px 12px;border:1px solid var(--field);border-radius:8px"><button class="btn pri sm" type="submit">Notify me</button>';
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = f.querySelector('input').value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) { f.querySelector('input').setAttribute('aria-invalid', 'true'); return; }
      try {
        await ensurePass();
        await api('lead', { method: 'POST', body: { kind: email.kind, email: v, brief: email.brief || S.firstPrompt, project: S.project?.id, fp: S.fp } });
        f.replaceWith(Object.assign(document.createElement('p'), { textContent: 'Thanks. We will email you.' }));
      } catch (err) { toast(err.message); }
    });
    el.appendChild(f);
  }
  if (actions.length) {
    const a = document.createElement('div');
    a.className = 'acts';
    for (const x of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn sm ${x.primary ? 'pri' : 'ghost'}`;
      b.textContent = x.label;
      b.addEventListener('click', x.onClick);
      a.appendChild(b);
    }
    el.appendChild(a);
  }
  $('#log').appendChild(el);
  scrollLog();
  return el;
}

function scrollLog() { const l = $('#log'); requestAnimationFrame(() => { l.scrollTop = l.scrollHeight; }); }

/* ---------- progress rail ---------- */

let railTimer = null;
let railStart = 0;
function rail(on, text) {
  const r = $('#rail');
  if (on) {
    if (r.hidden) {
      r.hidden = false;
      railStart = Date.now();
      $('.rail-bar').classList.add('indet');
      $('#rail-fill').style.width = '';
      clearInterval(railTimer);
      railTimer = setInterval(() => { $('#rail-time').textContent = `${Math.round((Date.now() - railStart) / 1000)}s`; }, 500);
      layoutFrame();
    }
    if (text) $('#rail-text').textContent = `${text}…`;
  } else {
    r.hidden = true;
    clearInterval(railTimer);
    $('#rail-time').textContent = '';
    layoutFrame();
  }
}

function railProgress(done, total) {
  if (!total) return;
  $('.rail-bar').classList.remove('indet');
  $('#rail-fill').style.width = `${Math.min(100, Math.max(8, (done / total) * 100))}%`;
}

function setBusy(b) {
  S.busy = b;
  $('#send').disabled = b || !navigator.onLine;
  $('#undo').disabled = b || S.headN <= 1;
  $('#go').disabled = b;
}

/* ---------- the preview frame ---------- */

function mountFrame(doc, { keepScroll = false, streaming = false } = {}) {
  ensureFrame();
  S.frameReady = false;
  S.queue = [];
  S.mount += 1;
  S.restoreY = keepScroll ? S.scrollY : 0;
  $('#empty').hidden = true;
  // each render carries its own id, so a late message from the page it replaced is ignored
  $('#frame').srcdoc = renderPage(doc, S.pageSlug, { runtime: runtimeSource({ inspect: true, mount: S.mount }), tailwindAsync: streaming });
}

function toFrame(msg) {
  if (!S.frameReady) { S.queue.push(msg); return; }
  $('#frame').contentWindow.postMessage({ kb: 1, ...msg }, '*');
}

function applyEffects(effects, page) {
  for (const e of effects) {
    if (e.page && e.page !== S.pageSlug) continue;
    if (e.t === 'upsert') toFrame({ t: 'upsert', id: e.id, label: e.label, html: e.html, after: e.after, flash: true });
    else if (e.t === 'remove') toFrame({ t: 'remove', id: e.id });
    else if (e.t === 'order') toFrame({ t: 'order', ids: e.ids });
    else if (e.t === 'head') toFrame({ t: 'head', html: e.html });
    else if (e.t === 'pages') { renderPages(); if (page && page !== S.pageSlug) { /* new page elsewhere */ } }
    else if (e.t === 'meta') setTitle(S.doc.title);
  }
}

window.addEventListener('message', (e) => {
  const f = $('#frame');
  if (!f || e.source !== f.contentWindow) return;
  const m = e.data;
  if (!m || m.kb !== 1 || m.m !== S.mount) return;
  switch (m.t) {
    case 'ready':
      S.frameReady = true;
      for (const q of S.queue.splice(0)) $('#frame').contentWindow.postMessage({ kb: 1, ...q }, '*');
      if (S.inspect) toFrame({ t: 'inspect', on: true });
      if (S.restoreY) toFrame({ t: 'scrollY', y: S.restoreY });
      break;
    case 'scroll': S.scrollY = m.y; break;
    case 'select': onSelect(m); break;
    case 'editing': if (m.on) clearTimeout(S.focusT); break;
    case 'text': onInlineText(m); break;
    case 'nav': if (S.doc && S.doc.pages.find((p) => p.slug === m.slug)) switchPage(m.slug); break;
    case 'link': toast(/^(mailto:|tel:)/.test(m.href) ? 'Contact links work on the finished site.' : 'Links open on the finished site.'); break;
    case 'error': console.warn('[preview]', m.message); break;
  }
});

const VP = { desktop: 0, tablet: 820, mobile: 390 };
function layoutFrame() {
  const vpEl = $('#viewport');
  const w = $('#fwrap');
  const narrow = matchMedia('(max-width: 900px)').matches;
  const avail = vpEl.clientWidth - 28;
  const availH = vpEl.clientHeight - 28;
  // Desktop renders at a real desktop width (1280) and is scaled to fit, so pages show their lg: layout.
  const target = S.vp === 'desktop' ? (avail < 1240 ? 1280 : 0) : VP[S.vp];
  const reset = () => { w.style.width = ''; w.style.height = ''; w.style.transform = ''; w.style.marginLeft = ''; w.style.transformOrigin = ''; w.classList.remove('device'); };
  if (!target || narrow || avail <= 0) { reset(); return; }
  const scale = Math.min(1, avail / target);
  w.classList.toggle('device', S.vp !== 'desktop');
  w.style.width = `${target}px`;
  w.style.height = `${availH / scale}px`;
  if (scale < 1) {
    w.style.transformOrigin = 'top left';
    w.style.transform = `scale(${scale})`;
    w.style.marginLeft = `${Math.max(0, (avail - target * scale) / 2)}px`;
  } else {
    w.style.transform = ''; w.style.transformOrigin = ''; w.style.marginLeft = '';
  }
}

function renderPages() {
  const sel = $('#pages');
  const pages = S.doc?.pages || [];
  sel.hidden = pages.length < 2;
  sel.innerHTML = '';
  for (const p of pages) {
    const o = document.createElement('option');
    o.value = p.slug; o.textContent = p.title;
    if (p.slug === S.pageSlug) o.selected = true;
    sel.appendChild(o);
  }
}

function switchPage(slug) {
  if (!S.doc || slug === S.pageSlug) return;
  S.pageSlug = slug;
  clearSelection();
  mountFrame(S.doc);
  renderPages();
}

/* ---------- click to edit ---------- */

function setInspect(on) {
  S.inspect = on;
  $('#pick').setAttribute('aria-pressed', String(on));
  toFrame({ t: 'inspect', on });
  if (on) toast('Click an element to edit it. Double-click text to type over it.', 3500);
  else clearSelection();
}

function onSelect(m) {
  S.selection = m;
  $('#sel-text').textContent = `Editing: ${m.label || m.section} · ${m.what}${m.text ? ` “${m.text.slice(0, 40)}${m.text.length > 40 ? '…' : ''}”` : ''}`;
  $('#sel-chip').hidden = false;
  $('#msg').placeholder = `What should change about this ${m.what}?`;
  // wait a moment before moving focus to the chat: the click may be the start of a double-click (inline typing)
  clearTimeout(S.focusT);
  S.focusT = setTimeout(() => {
    if (matchMedia('(max-width: 900px)').matches) setTab('chat');
    $('#msg').focus({ preventScroll: true });
  }, 450);
}

function clearSelection() {
  S.selection = null;
  $('#sel-chip').hidden = true;
  $('#msg').placeholder = 'Ask for a change';
  toFrame({ t: 'clear' });
}

let saving = Promise.resolve();
function onInlineText(m) {
  if (!S.doc || !S.project) return;
  const op = { words: ['text'], attrs: { id: m.section, path: (m.path || []).join('.'), tag: m.tag, was: textOf(m.before || '', 400), page: S.pageSlug }, body: m.html };
  const r = applyOp(S.doc, op, S.pageSlug);
  if (r.error) { toast('That text could not be saved. Try asking in the chat instead.'); return; }
  S.doc = r.doc;
  saving = saving.then(async () => {
    try {
      const res = await api(`project/${S.project.id}/save`, { method: 'POST', body: { ops: [op], label: `Text: ${textOf(m.text || '', 24)}` } });
      S.doc = res.doc;
      addVersion(res.version);
      toast(`Saved as v${res.version.n}`);
      track('inline_edit', {});
    } catch (err) {
      toast(err.code === 'stale' ? 'That text changed meanwhile; reloading the preview.' : 'Could not save that edit.');
      await reloadHead();
    }
  });
}

/* ---------- versions ---------- */

function addVersion(v) {
  if (!v) return;
  S.headN = v.n;
  S.versions = [v, ...S.versions.filter((x) => x.n !== v.n)];
  $('#hist-label').textContent = `v${v.n}`;
  $('#undo').disabled = S.busy || S.headN <= 1;
  if (S.project) rememberProject({ ...S.project, title: S.doc?.title || S.project.title });
}

function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

function openHistory() {
  const pop = $('#hist');
  pop.innerHTML = '';
  if (!S.versions.length) {
    pop.innerHTML = '<p style="padding:10px;color:var(--mute);font-size:14px">No versions yet.</p>';
  }
  for (const v of S.versions) {
    const row = document.createElement('div');
    row.className = 'row';
    const b = document.createElement('b'); b.textContent = `v${v.n}`;
    const d = document.createElement('div');
    d.textContent = v.label || v.kind;
    const sm = document.createElement('small'); sm.textContent = ago(v.created_at); d.appendChild(sm);
    row.append(b, d);
    if (v.n === S.headN) { const s = document.createElement('span'); s.className = 'now'; s.textContent = 'Current'; row.appendChild(s); }
    else {
      const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Restore';
      btn.addEventListener('click', () => { closeHistory(); restore(v.n); });
      row.appendChild(btn);
    }
    pop.appendChild(row);
  }
  const r = $('#hist-btn').getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 308, r.right - 300))}px`;
  pop.hidden = false;
  $('#hist-btn').setAttribute('aria-expanded', 'true');
}
function closeHistory() { $('#hist').hidden = true; $('#hist-btn').setAttribute('aria-expanded', 'false'); }

async function restore(n) {
  if (S.busy || !S.project) return;
  setBusy(true);
  try {
    const r = await api(`project/${S.project.id}/restore`, { method: 'POST', body: { n } });
    S.doc = r.doc;
    if (!S.doc.pages.find((p) => p.slug === S.pageSlug)) S.pageSlug = 'home';
    addVersion(r.version);
    mountFrame(S.doc, { keepScroll: true });
    renderPages();
    setTitle(S.doc.title);
    say('ai', `Restored version ${n}.`, { version: r.version.n });
    track('version_restored', { n });
  } catch (err) { toast(err.message); }
  finally { setBusy(false); }
}

async function reloadHead() {
  if (!S.project) return;
  const info = await api(`project/${S.project.id}`);
  S.doc = info.doc;
  S.versions = info.versions;
  S.headN = info.project.head_n;
  mountFrame(S.doc, { keepScroll: true });
}

/* ---------- build a new page ---------- */

async function refreshUsage() {
  if (!S.usage && S.pass) {
    try { const r = await api('session', { method: 'POST', body: { fp: S.fp } }); S.usage = r.usage; S.walletView = r.wallet ?? S.walletView; } catch { /* shown later */ }
  }
  sizeLeft();
}

function sizeLeft() {
  const q = $('#quota');
  if (!S.usage || !S.cfg) { q.textContent = ''; return; }
  const parts = [];
  const free = S.usage.editsLeft;
  const w = S.walletView;
  if (free > 0) parts.push(`${free} free change${free === 1 ? '' : 's'} left today`);
  if (w?.plan) parts.push(`plan: ${w.plan.changesLeft} this month`);
  if (w?.pack?.changes) parts.push(`${w.pack.changes} paid change${w.pack.changes === 1 ? '' : 's'}`);
  if (!parts.length) parts.push('No changes left today');
  q.textContent = parts.join(' · ');
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'quota-link';
  more.textContent = w?.plan ? 'Your plan' : 'Get more';
  more.addEventListener('click', () => (w?.plan ? planCard() : paywall('edit', true)));
  q.append(' · ', more);
}

/* ---------- paid usage: packs and the monthly plan ---------- */

function paywall(kind, asked = false) {
  const o = S.cfg?.offers;
  if (!o) return;
  if (!asked) track('paywall_shown', { kind });
  const onPlan = !!S.walletView?.plan;
  const actions = [{ label: `${o.pack.changes} changes · AED ${o.pack.price}`, primary: true, onClick: () => buy('pack') }];
  if (!onPlan && S.cfg.selfServe) actions.push({ label: `Monthly plan · AED ${o.plan.price}`, onClick: () => buy('plan') });
  actions.push({ label: 'Let Kayro build it', onClick: () => openReal() });
  card({
    tone: asked ? '' : 'warn',
    title: asked ? 'Keep building' : kind === 'gen' ? 'That’s today’s free previews' : 'That’s today’s free changes',
    text: `Every day you get ${S.cfg.limits.gens} new previews and ${S.cfg.limits.edits} changes free. To keep going now: `
      + `${o.pack.changes} changes and ${o.pack.previews} new previews for AED ${o.pack.price}, once, never expiring`
      + (!onPlan && S.cfg.selfServe ? `; or the monthly plan, AED ${o.plan.price} for ${o.plan.changes} changes and ${o.plan.previews} new previews a month, cancel any time.` : '.'),
    actions,
  });
}

async function buy(kind) {
  track('purchase_started', { kind });
  try {
    await ensurePass();
    const r = await api('buy', { method: 'POST', body: { kind, project: S.project?.id, fp: S.fp } });
    if (r.token) { S.wallet = r.token; store.set('kb_wallet', r.token); }
    location.href = r.url;
  } catch (err) {
    toast(err.code === 'has_plan' ? 'This browser is already on the plan.' : err.message || 'Could not start the payment.', 5000);
  }
}

function planCard() {
  const p = S.walletView?.plan;
  if (!p) return;
  const date = new Date(p.renews).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  const canceling = p.status === 'canceling';
  card({
    title: 'Your plan',
    text: `${p.changesLeft} changes and ${p.previewsLeft} new previews left this month. `
      + (canceling ? `The plan ends on ${date}.` : `It renews on ${date}.`)
      + ' The plan lives in this browser; using another device? Message us and we will move it.',
    actions: canceling ? [] : [{ label: 'Cancel plan', onClick: () => card({
      tone: 'warn', title: 'Cancel your plan?', text: `You keep it until ${date}, then it stops and nothing more is charged.`,
      actions: [{ label: 'Yes, cancel', primary: true, onClick: async () => {
        try {
          const r = await api('plan/cancel', { method: 'POST', body: {} });
          S.walletView = r.wallet;
          sizeLeft();
          track('plan_canceled', {});
          toast(`Cancelled. Your plan runs until ${date}.`, 6000);
        } catch (err) { toast(err.message); }
      } }],
    }) }],
  });
}

async function startBuild(prompt, { chip } = {}) {
  if (S.busy) return;
  $('#home-err').textContent = '';
  if (!navigator.onLine) { $('#home-err').textContent = 'You are offline. Connect and try again.'; return; }
  track('prompt_submitted', { length: prompt.length, chip: chip || null });
  setBusy(true);
  const passReady = ensurePass();

  // fresh studio
  history.pushState(null, '', '/build');
  S.project = null; S.doc = null; S.plan = null; S.pageSlug = 'home'; S.headN = 0; S.versions = []; S.firstPrompt = prompt; S.service = 'website';
  $('#log').innerHTML = '';
  $('#hist-label').textContent = 'v0';
  setInspect(false);
  renderPages();
  setTitle('Building your preview');
  showStudio();
  setTab('preview');
  say('user', prompt);
  const wait = typing();
  rail(true, 'Reading your brief');

  // first pixels right away: a neutral skeleton, replaced by the real plan in a second or two
  const started = performance.now();
  S.doc = newDoc({ title: 'Preview' });
  mountFrame(S.doc, { streaming: true });
  toFrame({ t: 'skeleton', plan: { business_name: '', palette: { background: '#121214', surface: '#232428', ink: '#e4e4e6', accent: '#2f6bff' }, sections: [{ id: 'nav', label: 'Navigation' }, { id: 'hero', label: 'Hero' }, { id: 'a', label: 'Content' }] } });

  let planCount = 0;
  let got = 0;
  let firstSection = 0;
  const ctrl = new AbortController();
  S.abort = ctrl;
  try {
    await passReady;
    await stream('generate', { prompt, fp: S.fp }, (ev, d) => {
      switch (ev) {
        case 'project':
          S.project = { id: d.id, owner: d.owner, title: '' };
          rememberProject(S.project);
          history.replaceState(null, '', `/build?project=${d.id}`);
          break;
        case 'step': rail(true, d.text); break;
        case 'plan':
          S.plan = d;
          S.service = d.service || 'website';
          S.bizName = d.business_name;
          planCount = d.sections.length;
          setTitle(d.business_name, d.summary);
          S.project.title = d.business_name;
          rememberProject(S.project);
          S.doc = newDoc({ title: d.business_name, lang: d.language, dir: d.dir });
          mountFrame(S.doc, { streaming: true });
          toFrame({ t: 'skeleton', plan: d });
          railProgress(0.5, planCount + 1);
          break;
        case 'reset':
          S.doc = newDoc({ title: S.plan?.business_name, lang: S.plan?.language, dir: S.plan?.dir });
          mountFrame(S.doc, { streaming: true });
          toFrame({ t: 'skeleton', plan: S.plan });
          got = 0;
          break;
        case 'meta':
          Object.assign(S.doc, { title: d.title, lang: d.lang, dir: d.dir });
          toFrame({ t: 'meta', ...d });
          break;
        case 'head':
          S.doc.head = d.html;
          toFrame({ t: 'head', html: d.html });
          break;
        case 'writing': toFrame({ t: 'writing', id: d.id }); break;
        case 'section':
          addSection(S.doc, d, d.html);
          toFrame({ t: 'upsert', id: d.id, label: d.label, html: d.html, flash: true });
          got++;
          if (!firstSection) firstSection = Math.round(performance.now() - started);
          railProgress(got + 0.5, planCount + 1);
          break;
        case 'audit':
          wait.remove();
          store.set('kb_projects', myProjects().filter((x) => x.id !== S.project?.id));
          S.project = null;
          card({ title: 'That’s a website audit', text: d.message, actions: [{ label: 'Get an audit', primary: true, onClick: () => { location.href = '/audit'; } }, { label: 'Build something new', onClick: () => { showHome(); $('#prompt').focus(); } }] });
          $('#empty').hidden = false;
          setTitle('Website audit');
          break;
        case 'refused':
          wait.remove();
          card({ tone: 'warn', title: 'We can’t build that one', text: d.message, actions: [{ label: 'Try another idea', onClick: () => { showHome(); $('#prompt').focus(); } }] });
          $('#empty').hidden = false;
          break;
        case 'error':
          wait.remove();
          if (d.code === 'payment') { paywall('gen'); if (!S.headN) $('#empty').hidden = false; break; }
          card({ tone: 'bad', title: 'That did not work', text: d.message, actions: [{ label: 'Try again', primary: true, onClick: () => startBuild(prompt) }] });
          if (!S.headN) $('#empty').hidden = false;
          break;
        case 'done':
          wait.remove();
          S.doc = d.doc;
          toFrame({ t: 'done' });
          addVersion(d.version);
          setTitle(d.doc.title, S.plan?.summary || '');
          say('ai', d.say, { version: d.version.n });
          if (d.truncated) card({ tone: 'warn', text: 'The page was cut a little short. Ask for anything that is missing.' });
          if (d.usage) { S.usage = d.usage; S.walletView = d.wallet ?? S.walletView; sizeLeft(); }
          track('preview_completed', { ms: Math.round(performance.now() - started), first_section_ms: firstSection, sections: got });
          break;
      }
    }, ctrl.signal);
  } catch (err) {
    wait.remove();
    handleCallError(err, () => startBuild(prompt));
    if (!S.headN) $('#empty').hidden = false;
  } finally {
    rail(false);
    setBusy(false);
    S.abort = null;
  }
}

function handleCallError(err, retry) {
  if (err.name === 'AbortError') return;
  if (err.code === 'payment' || err.code === 'limit') {
    S.usage = err.usage || S.usage;
    if (err.wallet !== undefined) S.walletView = err.wallet;
    sizeLeft();
    paywall(err.kind || 'edit');
  } else if (err.code === 'capacity') {
    card({ tone: 'warn', title: 'We’re at capacity for today', text: 'So many people are building that we have paused new previews until tomorrow. Leave your email and we will send you a link as soon as it reopens.', email: { kind: 'waitlist' } });
  } else if (err.code === 'pass' || err.code === 'turnstile') {
    S.pass = null; store.sset('kb_pass', '');
    card({ tone: 'warn', text: err.message, actions: [{ label: 'Try again', primary: true, onClick: retry }] });
  } else if (!navigator.onLine) {
    card({ tone: 'warn', text: 'You went offline. Your last version is safe.', actions: [{ label: 'Try again', primary: true, onClick: retry }] });
  } else {
    card({ tone: 'bad', title: 'That did not work', text: err.status >= 500 || !err.status ? 'Something went wrong on our side. Your last version is safe.' : err.message, actions: [{ label: 'Try again', primary: true, onClick: retry }] });
  }
}

/* ---------- chat edits ---------- */

async function sendEdit(text) {
  if (S.busy || !text) return;
  if (!S.project || !S.headN) { startBuild(text); return; }
  if (!navigator.onLine) { toast('You are offline.'); return; }
  const sel = S.selection;
  say('user', text, { ctx: sel ? `${sel.label || sel.section} · ${sel.what}` : '' });
  $('#msg').value = '';
  autoGrow($('#msg'));
  const wait = typing();
  setBusy(true);
  rail(true, 'Reading your request');
  const started = performance.now();
  let scrolled = false;
  try {
    await ensurePass();
    await stream('edit', {
      project: S.project.id, prompt: text, page: S.pageSlug, fp: S.fp,
      selection: sel ? { section: sel.section, tag: sel.tag, what: sel.what, text: sel.text } : null,
    }, (ev, d) => {
      switch (ev) {
        case 'step': rail(true, d.text); break;
        case 'route': if (d.tier === 'strong') rail(true, 'Reworking the design'); break;
        case 'writing':
          if (!scrolled && d.id) { scrolled = true; toFrame({ t: 'scrollTo', id: d.id }); }
          break;
        case 'op': {
          const r = applyOp(S.doc, d.op, d.page || S.pageSlug);
          if (r.error) return;
          S.doc = r.doc;
          applyEffects(r.effects, d.op.attrs?.page);
          const up = r.effects.find((x) => x.t === 'upsert' && (!x.page || x.page === S.pageSlug));
          if (!scrolled && up) { scrolled = true; setTimeout(() => toFrame({ t: 'scrollTo', id: up.id }), 60); }
          break;
        }
        case 'say': wait.remove(); say('ai', d.text); break;
        case 'refused': wait.remove(); card({ tone: 'warn', text: d.message }); break;
        case 'error':
          wait.remove();
          if (d.code === 'payment') { paywall('edit'); break; }
          card({ tone: 'bad', title: 'That did not work', text: d.message, actions: [{ label: 'Try again', primary: true, onClick: () => sendEdit(text) }] });
          break;
        case 'done':
          wait.remove();
          if (d.version) {
            const pagesBefore = (S.doc?.pages || []).map((p) => p.slug).join();
            S.doc = d.doc;
            addVersion(d.version);
            if (!S.doc.pages.find((p) => p.slug === S.pageSlug)) { S.pageSlug = 'home'; mountFrame(S.doc); }
            if (pagesBefore !== S.doc.pages.map((p) => p.slug).join()) renderPages();
            setTitle(S.doc.title, S.plan?.summary || $('#p-sub').textContent);
            say('ai', d.say, { version: d.version.n });
            track('edit_made', { ms: Math.round(performance.now() - started), selection: !!sel });
          }
          if (d.usage) { S.usage = d.usage; S.walletView = d.wallet ?? S.walletView; sizeLeft(); }
          break;
      }
    });
    clearSelection();
  } catch (err) {
    wait.remove();
    handleCallError(err, () => sendEdit(text));
  } finally {
    wait.remove();
    rail(false);
    setBusy(false);
  }
}

/* ---------- open an existing project ---------- */

async function openProject(p) {
  S.project = { id: p.id, owner: p.owner, title: p.title, share: p.share };
  showStudio();
  setTitle(p.title || 'Loading…');
  $('#log').innerHTML = '';
  rail(true, 'Opening your preview');
  try {
    const info = await api(`project/${p.id}`);
    S.doc = info.doc;
    S.versions = info.versions;
    S.headN = info.project.head_n;
    S.firstPrompt = info.project.prompt;
    S.bizName = info.project.business_name;
    S.service = info.project.service || 'website';
    S.pageSlug = 'home';
    $('#hist-label').textContent = `v${S.headN}`;
    for (const m of info.messages) say(m.role === 'user' ? 'user' : 'ai', m.text, { version: m.role === 'user' ? null : m.version_n });
    if (S.doc) { mountFrame(S.doc); renderPages(); setTitle(S.doc.title, info.project.business_name !== S.doc.title ? '' : ''); }
    else $('#empty').hidden = false;
    rememberProject({ ...S.project, title: S.doc?.title || p.title });
    ensurePass().then(refreshUsage).catch(() => {});
  } catch (err) {
    if (err.status === 403 || err.status === 404) {
      store.set('kb_projects', myProjects().filter((x) => x.id !== p.id));
      showHome();
      toast('That preview is no longer available here.');
    } else {
      handleCallError(err, () => openProject(p));
    }
  } finally {
    rail(false);
    setBusy(false);
  }
}

/* ---------- studio wiring ---------- */

function autoGrow(t) { t.style.height = 'auto'; t.style.height = `${Math.min(180, t.scrollHeight)}px`; }

function wireStudio() {
  const msg = $('#msg');
  msg.addEventListener('input', () => autoGrow(msg));
  msg.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); }
  });
  $('#composer').addEventListener('submit', (e) => { e.preventDefault(); sendEdit(msg.value.trim()); });
  $('#sel-clear').addEventListener('click', clearSelection);
  $('#tab-chat').addEventListener('click', () => setTab('chat'));
  $('#tab-prev').addEventListener('click', () => setTab('preview'));
  $('#new-btn').addEventListener('click', () => { if (S.abort) S.abort.abort(); history.pushState(null, '', '/build'); showHome(); $('#prompt').value = ''; $('#prompt').focus(); });
  $('#real-btn').addEventListener('click', () => openReal());
  $('#pick').addEventListener('click', () => setInspect(!S.inspect));
  $('#undo').addEventListener('click', () => { if (S.headN > 1) restore(S.headN - 1); });
  $('#hist-btn').addEventListener('click', (e) => { e.stopPropagation(); if ($('#hist').hidden) openHistory(); else closeHistory(); });
  document.addEventListener('click', (e) => { if (!$('#hist').hidden && !e.target.closest('#hist')) closeHistory(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!$('#hist').hidden) closeHistory(); else if (S.inspect) setInspect(false); }
  });
  $('#share-btn').addEventListener('click', openShare);
  $('#full-btn').addEventListener('click', fullScreen);
  $('#pages').addEventListener('change', (e) => switchPage(e.target.value));
  $$('.seg button').forEach((b) => b.addEventListener('click', () => {
    S.vp = b.dataset.vp;
    $$('.seg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    layoutFrame();
  }));
  new ResizeObserver(() => layoutFrame()).observe($('#viewport'));
  window.addEventListener('popstate', () => {
    const pid = new URLSearchParams(location.search).get('project');
    if (!pid) { showHome(); return; }
    const mine = myProjects().find((p) => p.id === pid);
    if (mine && mine.id !== S.project?.id) openProject(mine);
  });
}

async function fullScreen() {
  const v = $('#viewport');
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  if (v.requestFullscreen) { try { await v.requestFullscreen(); return; } catch { /* fall through */ } }
  const link = await shareLink();
  if (link) window.open(link.url, '_blank', 'noopener');
}

/* ---------- share ---------- */

async function shareLink() {
  if (!S.project || !S.headN) { toast('Build a preview first.'); return null; }
  try {
    const r = await api(`project/${S.project.id}/share`, { method: 'POST', body: { n: S.headN } });
    S.project.share = r.id;
    rememberProject(S.project);
    return r;
  } catch (err) { toast(err.message); return null; }
}

async function openShare() {
  const r = await shareLink();
  if (!r) return;
  $('#share-url').value = r.url;
  $('#share-open').href = r.url;
  $('#save-err').textContent = '';
  $('#dlg-share').showModal();
  $('#share-url').select();
  track('share_created', { n: r.n });
}

/* ---------- make this real ---------- */

function step(name) {
  const d = $('#dlg-real');
  $$('[data-step]', d).forEach((x) => { x.hidden = x.dataset.step !== name; });
  const first = $(`[data-step="${name}"] input, [data-step="${name}"] button`, d);
  if (first) setTimeout(() => first.focus(), 30);
}

function openReal(fromShare) {
  track('make_real_clicked', { from: fromShare ? 'share' : 'studio' });
  const d = $('#dlg-real');
  $('#b-biz').value = S.bizName || S.doc?.title || '';
  const edits = $$('.msg.user', $('#log')).map((m) => m.textContent.trim()).slice(1, 6);
  $('#b-brief').value = [S.firstPrompt, edits.length ? `Changes I asked for: ${edits.join('; ')}` : '', fromShare ? `From shared preview ${location.origin}/p/${fromShare}` : ''].filter(Boolean).join('\n\n');
  $('#self-note').textContent = S.cfg?.selfServe ? '' : '· early access';
  // Building it yourself fits websites and web apps; agents, ERP, clipping, brands and games are done for you.
  const svc = S.service || 'website';
  $('#path-self').hidden = !['website', 'app'].includes(svc);
  const TYPE = { website: 'Website', app: 'Web app', ai_agent: 'AI agent', erp: 'ERP', clipping: 'Clipping', brand: 'Brand', game: 'Game' };
  const radio = $(`input[name="b-type"][value="${TYPE[svc] || 'Website'}"]`);
  if (radio) radio.checked = true;
  const po = S.cfg?.offers?.plan;
  $('#self-copy').textContent = po ? `${po.changes} changes and ${po.previews} new previews a month, for AED ${po.price}. Cancel any time; it keeps working until the end of the month you paid for.` : '';
  $('#self-btn').textContent = S.walletView?.plan ? 'You’re already on the plan' : 'Continue to payment';
  $('#self-btn').disabled = !!S.walletView?.plan;
  step('choose');
  if (!d.open) d.showModal();
}

function invalid(input, on) { input.setAttribute('aria-invalid', on ? 'true' : 'false'); return on; }
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

function wireDialogs() {
  $$('[data-go]').forEach((b) => b.addEventListener('click', () => step(b.dataset.go)));
  $('#share-copy').addEventListener('click', async () => {
    const v = $('#share-url').value;
    try { await navigator.clipboard.writeText(v); toast('Link copied'); } catch { $('#share-url').select(); toast('Press Ctrl+C or Cmd+C to copy'); }
  });
  $('#save-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const em = $('#save-email');
    if (invalid(em, !EMAIL.test(em.value.trim()))) { $('#save-err').textContent = 'Please enter a valid email.'; return; }
    try {
      await ensurePass();
      await api('lead', { method: 'POST', body: { kind: 'save', email: em.value.trim(), project: S.project?.id, brief: S.firstPrompt, fp: S.fp } });
      $('#save-err').textContent = '';
      toast('Sent. Check your inbox.');
      $('#dlg-share').close();
    } catch (err) { $('#save-err').textContent = err.message; }
  });

  let payIntent = true;
  $$('#brief-form [data-pay]').forEach((b) => b.addEventListener('click', () => { payIntent = b.dataset.pay === '1'; }));
  $('#brief-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#b-name'); const em = $('#b-email');
    const bad = [invalid(name, name.value.trim().length < 2), invalid(em, !EMAIL.test(em.value.trim()))];
    if (bad.some(Boolean)) { $('#brief-err').textContent = bad[0] ? 'Please add your name.' : 'Please enter a valid email.'; (bad[0] ? name : em).focus(); return; }
    $('#brief-err').textContent = '';
    const btns = $$('#brief-form button[type=submit]');
    btns.forEach((b) => { b.disabled = true; });
    try {
      await ensurePass();
      const r = await api('lead', { method: 'POST', body: {
        kind: 'done_for_you', name: name.value.trim(), email: em.value.trim(), phone: $('#b-phone').value.trim(), business: $('#b-biz').value.trim(),
        project_type: $('input[name="b-type"]:checked').value, brief: $('#b-brief').value.trim(), project: S.project?.id, fp: S.fp,
      } });
      track('lead_submitted', { kind: 'done_for_you', pay: payIntent });
      if (payIntent) {
        track('deposit_started', {});
        const c = await api('checkout', { method: 'POST', body: { lead: r.lead.id } });
        location.href = c.url;
        return;
      }
      $('#done-h').textContent = `Thank you, ${name.value.trim().split(' ')[0]}`;
      $('#done-p').textContent = 'We have your brief and this preview. We will reply within a working day with a written scope and a fixed price.';
      step('done');
    } catch (err) { $('#brief-err').textContent = err.message; }
    finally { btns.forEach((b) => { b.disabled = false; }); }
  });

  $('#self-form').addEventListener('submit', (e) => {
    e.preventDefault();
    track('lead_submitted', { kind: 'self_serve' });
    buy('plan');
  });
}

/* ---------- network, toasts ---------- */

function wireNetwork() {
  const upd = () => {
    $('#offline').hidden = navigator.onLine;
    $('#send').disabled = S.busy || !navigator.onLine;
  };
  window.addEventListener('online', upd);
  window.addEventListener('offline', upd);
  upd();
}

let toastT = null;
function toast(text, ms = 2800) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), ms);
}
