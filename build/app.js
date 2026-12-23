/* Kayro Build: the builder page. Talks to the kayro-build Worker at /api/build/*.
 * Generated pages only ever run inside the sandboxed #frame (allow-scripts allow-forms, no same-origin). */
import { newDoc, addSection, applyOp, renderPage, page as pageOf, textOf } from './doc.js?v=3';
import { runtimeSource } from './frame.js?v=7';
import { publishedUrl } from './published-url.js?v=1';
import { consumeLoginLink } from './login-link.js?v=1';
import { projectClaimHeaders, accountOnlyHeaders } from './account-headers.js?v=1';
import { rememberPurchasedWallet } from './wallet-state.js?v=1';
import { canSkipPass } from './pass-policy.js?v=1';
import { createIdentityMonitor } from './account-identity.js?v=1';
import { boundedAssistantHistory, isAssistantRequestCurrent } from './assistant-chat.js?v=1';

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
  published: null,
  account: null,
  claimedProjects: new Set(),
  pendingClaims: [],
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

const seenLoginLinks = new Set();
const pendingLoginLinks = [];
let accountReady = false;
let processingLogin = false;
const assistantChat = { project: null, account: null, history: [], epoch: 0, abort: null, pending: false };
const revalidateAccount = createIdentityMonitor({
  read: async () => {
    if (!accountReady || !S.cfg?.features?.accounts) return S.account;
    try { return (await api('account', { owner: null })).account; }
    catch (err) { if (err.status === 401) return null; throw err; }
  },
  current: () => S.account,
  transition: applyAccountTransition,
});

init();

async function init() {
  queueLoginLink();
  window.addEventListener('hashchange', queueLoginLink);
  S.fp = store.get('kb_fp', null);
  if (!S.fp) { S.fp = crypto.getRandomValues(new Uint32Array(4)).join('').slice(0, 32); store.set('kb_fp', S.fp); }
  S.pass = store.sget('kb_pass');
  S.wallet = store.get('kb_wallet', null);
  store.set('kb_account', null); // Remove bearer credentials from older versions.
  const params = new URLSearchParams(location.search);
  const loginStatus = params.get('kb-login');
  if (loginStatus) { params.delete('kb-login'); history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`); }
  if (params.get('admin')) { store.set('kb_admin', params.get('admin')); params.delete('admin'); history.replaceState(null, '', `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`); }
  S.admin = store.get('kb_admin', null);

  wireHome();
  wireStudio();
  wireDialogs();
  wireAccount();
  wireNetwork();

  try { S.cfg = await api('config'); } catch { S.cfg = { enabled: false, limits: { gens: 3, edits: 10 } }; }
  if (!S.cfg.enabled) {
    $('#soon').hidden = false;
    $('#start').querySelectorAll('textarea,button').forEach((x) => { x.disabled = true; });
    $$('.chip').forEach((x) => { x.disabled = true; });
    return;
  }
  const features = S.cfg.features || {};
  $('#account-home').hidden = $('#account-studio').hidden = !features.accounts;
  $('#publish-btn').hidden = $('#enquiries-btn').hidden = !features.publishing;
  if (features.accounts && !pendingLoginLinks.length) await restoreAccount(null);
  accountReady = true;
  await processLoginLinks();
  if (loginStatus === 'success' && S.account) toast('Signed in. Your projects are ready.', 5000);
  else if (loginStatus === 'failure') toast('That sign-in link could not be used. Please request a new one.', 7000);
  showRecent();

  const pid = params.get('project');
  const from = params.get('from');
  if (pid) {
    const mine = myProjects().find((p) => p.id === pid);
    if (mine) await openProject(mine);
    else toast('Project not found here. Sign in to open projects from another device.');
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
    else if (sid && (S.wallet || S.account)) {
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

async function api(path, { method = 'GET', body, owner, omitWallet = false } = {}) {
  if (/^(project\/|claim$|plan\/cancel$)/.test(path)) {
    const projectId = S.project?.id;
    await revalidateAccount();
    if (projectId && !S.project && path.startsWith('project/')) throw new Error('This project is not available to the current account.');
  }
  const h = omitWallet ? projectClaimHeaders(headers()) : headers();
  if (owner !== undefined) { if (owner) h['x-kb-owner'] = owner; else delete h['x-kb-owner']; }
  const r = await fetch(API + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error);
  return data;
}

/** POST that answers with server-sent events. onEvent(name, data). */
async function stream(path, body, onEvent, signal) {
  const assistantProject = /^project\/([a-z0-9]{6,16})\/assistant$/.exec(path)?.[1];
  if (path === 'generate' || path === 'edit' || assistantProject) await revalidateAccount();
  if (assistantProject && (signal?.aborted || S.project?.id !== assistantProject)) throw new DOMException('Project changed', 'AbortError');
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

function ensurePass({ requireHuman = false } = {}) {
  if (canSkipPass(passValid(), S.admin, requireHuman)) return Promise.resolve();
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

function allProjects() { return store.get('kb_projects', []); }
function myProjects() { return allProjects().filter((p) => p.owner || (S.account && p.account === S.account.email)); }
function rememberProject(p) {
  const list = allProjects().filter((x) => x.id !== p.id);
  const old = allProjects().find((x) => x.id === p.id);
  list.unshift({ id: p.id, owner: p.owner || old?.owner || null, account: S.account?.email || old?.account || null, title: p.title || 'Untitled', share: p.share || old?.share || null, at: Date.now() });
  store.set('kb_projects', list);
}

/* ---------- accounts ---------- */

async function applyAccountTransition(previous, next) {
  resetAssistant();
  await Promise.allSettled(S.pendingClaims);
  S.account = next;
  S.claimedProjects.clear();
  S.walletView = null; sizeLeft(); accountUI(); showRecent();
  const project = S.project;
  if (project && !project.owner) {
    let accessible = false;
    if (next) {
      try { accessible = (await fetch(API + `project/${project.id}`, { headers: accountOnlyHeaders() })).ok; }
      catch { /* Do not retain another account's project without confirming access. */ }
    }
    if (!accessible && S.project === project) clearAccountProject();
  }
  const inbox = $('#dlg-enquiries');
  if (inbox.open) inbox.close();
  $('#enquiries-list').replaceChildren();
  if (next) {
    try { await syncProjects(); }
    catch { toast('Signed in, but projects could not be loaded. Please try again.', 7000); }
  }
  await refreshWallet();
}

function queueLoginLink() {
  const token = consumeLoginLink(location, history, seenLoginLinks);
  if (!token) return;
  pendingLoginLinks.push(token);
  if (accountReady) processLoginLinks();
}

async function processLoginLinks() {
  if (processingLogin) return;
  processingLogin = true;
  try {
    while (pendingLoginLinks.length) {
      const token = pendingLoginLinks.shift();
      if (!S.cfg?.features?.accounts) { toast('Account sign-in is not available right now.', 6000); continue; }
      await restoreAccount(token);
    }
  } finally { processingLogin = false; }
}

function clearAccountProject() {
  resetAssistant();
  if (S.abort) S.abort.abort();
  S.project = null; S.doc = null; S.plan = null; S.published = null; S.versions = []; S.headN = 0; S.firstPrompt = '';
  S.queue = []; S.selection = null; S.mount++;
  $('#log').replaceChildren();
  const frame = $('#frame'); if (frame) frame.removeAttribute('srcdoc');
  history.replaceState(null, '', '/build'); showHome();
}

function accountUI() {
  const signedIn = Boolean(S.account);
  $('#account-signed-out').hidden = signedIn;
  $('#account-signed-in').hidden = !signedIn;
  $('#account-who').textContent = signedIn ? `Signed in as ${S.account.email}` : '';
  $('#account-home').textContent = signedIn ? 'Account' : 'Sign in';
  $('#account-studio').textContent = signedIn ? 'Account' : 'Sign in';
}

async function syncProjects() {
  const errors = [];
  if (S.wallet) {
    try {
      const email = S.account?.email;
      const claim = await trackAccountOperation(api('account/claim', { method: 'POST', body: { expected_account: email }, owner: null }));
      if (!claim.wallet_claimed || !email || claim.account?.email !== email || S.account?.email !== email) throw new Error('Could not confirm which account received this wallet.');
      S.wallet = null; store.set('kb_wallet', null);
    }
    catch (err) { errors.push(err.message); }
  }
  for (const p of myProjects()) {
    if (!p.owner) continue;
    try { await claimProject(p); }
    catch (err) { errors.push(err.message); }
  }
  const result = await api('account/projects', { owner: null });
  const local = allProjects();
  for (const p of result.projects || []) {
    const old = local.find((x) => x.id === p.id);
    if (!old) local.push({ id: p.id, title: p.title || 'Untitled', owner: null, account: S.account.email, share: null, at: p.updated_at || 0 });
    else { old.account = S.account.email; if (p.title) old.title = p.title; }
  }
  store.set('kb_projects', local);
  showRecent();
  if (errors.length) toast(`Could not link some items: ${errors[0]}`, 9000);
  return errors.length === 0;
}

function claimProject(p) {
  const email = S.account?.email;
  const promise = api('account/claim', { method: 'POST', body: { project: p.id, expected_account: email }, owner: p.owner, omitWallet: true })
    .then((result) => {
      if (!result.claimed || !email || result.account?.email !== email || S.account?.email !== email) throw new Error('Could not confirm which account received this project.');
      S.claimedProjects.add(p.id);
      store.set('kb_projects', allProjects().map((item) => item.id === p.id && item.owner === p.owner ? { ...item, owner: null, account: S.account.email } : item));
      if (S.project?.id === p.id && S.project.owner === p.owner) S.project.owner = null;
    });
  return trackAccountOperation(promise);
}

function trackAccountOperation(promise) {
  S.pendingClaims.push(promise);
  promise.finally(() => { S.pendingClaims = S.pendingClaims.filter((item) => item !== promise); }).catch(() => {});
  return promise;
}

async function restoreAccount(loginToken) {
  try {
    if (loginToken) {
      const result = await api('account/verify', { method: 'POST', body: { token: loginToken }, owner: null });
      if ((S.account?.email || null) !== result.account.email) resetAssistant();
      const changedAccount = S.account && S.account.email !== result.account.email;
      if (changedAccount) {
        await Promise.allSettled(S.pendingClaims);
        const projectId = S.project?.id;
        if (projectId) {
          const h = accountOnlyHeaders();
          let accessible = false;
          try { accessible = (await fetch(API + `project/${projectId}`, { headers: h })).ok; } catch { /* close if access cannot be confirmed */ }
          if (!accessible && S.project?.id === projectId) clearAccountProject();
        }
        S.claimedProjects.clear();
      }
      S.account = result.account;
      S.walletView = null; sizeLeft();
      if ($('#dlg-account').open) $('#dlg-account').close();
    } else {
      const result = await api('account', { owner: null });
      S.account = result.account;
    }
  } catch (err) {
    if (!loginToken && (err.status === 401 || err.status === 403)) {
      S.account = null; accountUI();
      if (err.status === 401) return;
    }
    toast(loginToken ? 'That sign-in link could not be used. Please request a new one.' : 'Could not load your account. Please try again.', 7000);
    return;
  }
  accountUI();
  showRecent();
  if (S.account) {
    try { const synced = await syncProjects(); if (loginToken && synced) toast('Signed in. Your projects are ready.', 5000); }
    catch { toast('Signed in, but projects could not be loaded. Please try again.', 7000); }
  }
  await refreshWallet();
}

async function refreshWallet() {
  S.walletView = null;
  try { S.walletView = (await api('wallet')).wallet; } catch { /* Keep stale credits out of the UI. */ }
  sizeLeft();
}

async function openAccount() {
  try { await revalidateAccount(); } catch { toast('Could not confirm your account. Please try again.'); return; }
  $('#account-message').textContent = ''; accountUI(); $('#dlg-account').showModal();
}

function wireAccount() {
  const checkAccount = () => { if (document.visibilityState === 'visible') revalidateAccount().catch(() => {}); };
  window.addEventListener('focus', checkAccount);
  document.addEventListener('visibilitychange', checkAccount);
  $('#account-home').addEventListener('click', openAccount);
  $('#account-studio').addEventListener('click', openAccount);
  $('#account-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $('#account-form button'); button.disabled = true;
    try {
      await ensurePass({ requireHuman: true });
      await api('account/request', { method: 'POST', body: { email: $('#account-email').value.trim(), fp: S.fp }, owner: null });
      $('#account-message').textContent = 'Check your email for your sign-in link.';
    } catch (err) { $('#account-message').textContent = err.message; }
    finally { button.disabled = false; }
  });
  $('#account-logout').addEventListener('click', async () => {
    try { await revalidateAccount(); } catch { $('#account-message').textContent = 'Could not confirm your account. Please try again.'; return; }
    if (!S.account) { $('#dlg-account').close(); accountUI(); return; }
    await Promise.allSettled(S.pendingClaims);
    try { await api('account/logout', { method: 'POST', owner: null }); }
    catch (err) { $('#account-message').textContent = err.message; return; }
    resetAssistant();
    const closeProject = S.project && (!S.project.owner || S.claimedProjects.has(S.project.id));
    store.set('kb_projects', allProjects().map((p) => S.claimedProjects.has(p.id) ? { ...p, owner: null, account: S.account.email } : p));
    S.claimedProjects.clear();
    S.account = null; S.walletView = null; sizeLeft(); accountUI();
    $('#dlg-account').close();
    if (closeProject) {
      clearAccountProject();
    } else showRecent();
    await refreshWallet();
    toast('Signed out.');
  });
}

function showRecent() {
  const list = myProjects();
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
  resetAssistant();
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
  updateAssistantButton();
}

/* ---------- real assistant test ---------- */

function updateAssistantButton() {
  const button = $('#assistant-btn');
  button.hidden = !(S.project && S.headN && S.service === 'ai_agent');
  button.disabled = S.busy;
}

function resetAssistant(close = true) {
  assistantChat.epoch++;
  if (assistantChat.abort) assistantChat.abort.abort();
  assistantChat.abort = null;
  assistantChat.pending = false;
  assistantChat.project = null;
  assistantChat.account = null;
  assistantChat.history = [];
  $('#assistant-log').replaceChildren();
  $('#assistant-message').value = '';
  $('#assistant-status').textContent = '';
  $('#assistant-send').disabled = false;
  if (close && $('#dlg-assistant').open) $('#dlg-assistant').close();
}

async function openAssistant() {
  if (S.busy || !S.project || !S.headN || S.service !== 'ai_agent') return;
  const project = S.project.id;
  try { await revalidateAccount(); } catch { toast('Could not confirm your account. Please try again.'); return; }
  if (S.project?.id !== project || S.service !== 'ai_agent') return;
  const account = S.account?.email || null;
  if (assistantChat.project !== project || assistantChat.account !== account) resetAssistant();
  assistantChat.project = project;
  assistantChat.account = account;
  if (!$('#dlg-assistant').open) $('#dlg-assistant').showModal();
  $('#assistant-message').focus();
}

function assistantMessage(role, text) {
  const item = document.createElement('div');
  item.className = `assistant-msg ${role === 'user' ? 'user' : 'assistant'}`;
  item.dir = 'auto';
  const label = document.createElement('strong'); label.textContent = role === 'user' ? 'You' : 'Assistant';
  const content = document.createElement('span'); content.textContent = text;
  item.append(label, content);
  const log = $('#assistant-log'); log.appendChild(item); log.scrollTop = log.scrollHeight;
  return content;
}

async function sendAssistant() {
  const field = $('#assistant-message');
  const message = field.value.trim();
  if (!message || assistantChat.pending || !assistantChat.project || !$('#dlg-assistant').open) return;
  const project = assistantChat.project;
  const account = assistantChat.account;
  const epoch = assistantChat.epoch;
  const stillCurrent = () => isAssistantRequestCurrent(assistantChat, project, account, epoch, S.project, S.account);
  const controller = new AbortController();
  assistantChat.abort = controller; assistantChat.pending = true;
  $('#assistant-send').disabled = true;
  $('#assistant-status').textContent = 'Preparing your assistant…';
  let answer = '';
  let reply = null;
  let done = false;
  let failed = false;
  try {
    await revalidateAccount();
    if (!stillCurrent()) return;
    await ensurePass();
    if (!stillCurrent() || controller.signal.aborted) return;
    const history = boundedAssistantHistory(assistantChat.history);
    field.value = '';
    assistantMessage('user', message);
    reply = assistantMessage('assistant', '');
    $('#assistant-status').textContent = 'Thinking…';
    await stream(`project/${project}/assistant`, { message, history, fp: S.fp }, (event, data) => {
      if (!stillCurrent() || controller.signal.aborted || failed || done) return;
      if (event === 'delta' && typeof data.text === 'string') {
        answer += data.text;
        reply.textContent = answer;
        const log = $('#assistant-log'); log.scrollTop = log.scrollHeight;
      } else if (event === 'step') {
        $('#assistant-status').textContent = String(data.text || 'Thinking…');
      } else if (event === 'done') {
        done = true;
        if (data.usage) S.usage = data.usage;
        if (data.wallet !== undefined) S.walletView = data.wallet;
        sizeLeft();
        assistantChat.history.push({ role: 'user', content: message }, { role: 'assistant', content: answer });
        $('#assistant-status').textContent = '';
      } else if (event === 'error' || event === 'refused') {
        failed = true;
        if (data.code === 'payment' || data.code === 'limit') {
          $('#dlg-assistant').close(); setTab('chat'); paywall('edit');
        } else $('#assistant-status').textContent = event === 'refused' ? (data.message || 'The assistant could not answer that request.') : (data.message || 'The assistant could not answer. Please try again.');
      }
    }, controller.signal);
    if (stillCurrent() && !done && !failed) $('#assistant-status').textContent = 'The reply was interrupted. Please try again.';
  } catch (err) {
    if (!stillCurrent() || err.name === 'AbortError') return;
    if (err.code === 'payment' || err.code === 'limit') {
      S.usage = err.usage || S.usage;
      if (err.wallet !== undefined) S.walletView = err.wallet;
      sizeLeft(); $('#dlg-assistant').close(); setTab('chat'); paywall('edit');
    } else {
      if (err.code === 'pass' || err.code === 'turnstile') { S.pass = null; store.sset('kb_pass', ''); }
      $('#assistant-status').textContent = err.message || 'The assistant could not answer. Please try again.';
    }
  } finally {
    if (stillCurrent()) {
      if (reply && answer && !done) reply.textContent = `${answer}\n\nReply incomplete. Please retry.`;
      if (reply && !answer) reply.parentElement.remove();
      assistantChat.abort = null; assistantChat.pending = false;
      $('#assistant-send').disabled = false;
    }
  }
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
    case 'contact-preview': toast('Publish your website to receive enquiries through its contact form.', 5000); break;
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
  S.published = info.published || null;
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
    await revalidateAccount();
    const email = S.account?.email || null;
    await ensurePass();
    const r = await trackAccountOperation(api('buy', { method: 'POST', body: { kind, project: S.project?.id, fp: S.fp, expected_account: email } }).then((result) => {
      rememberPurchasedWallet(S, store, result);
      return result;
    }));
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
          const r = await api('plan/cancel', { method: 'POST', body: { expected_account: S.account?.email || null } });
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
  try { await revalidateAccount(); } catch { $('#home-err').textContent = 'Could not confirm your account. Please try again.'; return; }
  if (S.busy) return;
  track('prompt_submitted', { length: prompt.length, chip: chip || null });
  setBusy(true);
  const passReady = ensurePass();

  // fresh studio
  resetAssistant();
  history.pushState(null, '', '/build');
  S.project = null; S.published = null; S.doc = null; S.plan = null; S.pageSlug = 'home'; S.headN = 0; S.versions = []; S.firstPrompt = prompt; S.service = 'website';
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
          revalidateAccount().then(() => {
            if (S.account && S.project?.id === d.id && S.project.owner === d.owner) return claimProject({ id: d.id, owner: d.owner });
          }).catch((err) => toast(`Could not add project to your account: ${err.message}`, 8000));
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
          store.set('kb_projects', allProjects().filter((x) => x.id !== S.project?.id));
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
          if (d.repaired) mountFrame(S.doc); else toFrame({ t: 'done' });
          addVersion(d.version);
          setTitle(d.doc.title, S.plan?.summary || '');
          say('ai', d.say, { version: d.version.n });
          if (!showQuality(d.quality) && d.truncated) card({ tone: 'warn', text: 'The page was cut a little short. Ask for anything that is missing.' });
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

function showQuality(quality) {
  if (!quality || !['needs_review', 'incomplete'].includes(quality.status)) return false;
  const issues = (Array.isArray(quality.issues) ? quality.issues : []).map((item) => typeof item?.problem === 'string' ? item.problem.trim() : '').filter(Boolean).slice(0, 2);
  const summary = typeof quality.summary === 'string' ? quality.summary.trim() : '';
  card({ tone: 'warn', title: 'Automated review', text: [summary || 'Please review this result before using it.', ...issues].join(' ') });
  return true;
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
  try { await revalidateAccount(); } catch { toast('Could not confirm your account. Please try again.'); return; }
  if (S.busy || !S.project || !S.headN) return;
  const projectAtStart = S.project;
  const accountAtStart = S.account?.email || null;
  const docBefore = JSON.parse(JSON.stringify(S.doc));
  const pageBefore = S.pageSlug;
  let completed = false;
  let failed = false;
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
      if (S.project !== projectAtStart || (S.account?.email || null) !== accountAtStart) return;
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
        case 'refused': failed = true; wait.remove(); card({ tone: 'warn', text: d.message }); break;
        case 'error':
          failed = true;
          wait.remove();
          if (d.code === 'payment') { paywall('edit'); break; }
          card({ tone: 'bad', title: 'That did not work', text: d.message, actions: [{ label: 'Try again', primary: true, onClick: () => sendEdit(text) }] });
          break;
        case 'done':
          completed = true;
          wait.remove();
          if (d.version) {
            const pagesBefore = (S.doc?.pages || []).map((p) => p.slug).join();
            S.doc = d.doc;
            addVersion(d.version);
            if (!S.doc.pages.find((p) => p.slug === S.pageSlug)) S.pageSlug = 'home';
            mountFrame(S.doc, { keepScroll: true });
            if (pagesBefore !== S.doc.pages.map((p) => p.slug).join()) renderPages();
            setTitle(S.doc.title, S.plan?.summary || $('#p-sub').textContent);
            say('ai', d.say, { version: d.version.n });
            track('edit_made', { ms: Math.round(performance.now() - started), selection: !!sel });
          }
          showQuality(d.quality);
          if (d.usage) { S.usage = d.usage; S.walletView = d.wallet ?? S.walletView; sizeLeft(); }
          break;
      }
    });
    clearSelection();
  } catch (err) {
    failed = true;
    wait.remove();
    handleCallError(err, () => sendEdit(text));
  } finally {
    if ((failed || !completed) && S.project === projectAtStart && (S.account?.email || null) === accountAtStart) {
      S.doc = docBefore;
      S.pageSlug = S.doc.pages.find((p) => p.slug === pageBefore) ? pageBefore : 'home';
      mountFrame(S.doc, { keepScroll: true });
      renderPages();
      if (failed) toast('Previous view restored. Reload the project to check for newer saved changes.', 6000);
    }
    wait.remove();
    rail(false);
    setBusy(false);
  }
}

/* ---------- open an existing project ---------- */

async function openProject(p) {
  if (assistantChat.project !== p.id) resetAssistant();
  $('#assistant-btn').hidden = true;
  S.project = { id: p.id, owner: p.owner, title: p.title, share: p.share };
  S.published = null;
  showStudio();
  setTitle(p.title || 'Loading…');
  $('#log').innerHTML = '';
  rail(true, 'Opening your preview');
  try {
    const info = await api(`project/${p.id}`);
    S.doc = info.doc;
    S.versions = info.versions;
    S.headN = info.project.head_n;
    S.published = info.published || null;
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
      showHome();
      toast(err.status === 403 ? 'Sign in to the account that owns this project, or use its original browser.' : 'That preview is no longer available.');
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
  $('#assistant-btn').addEventListener('click', openAssistant);
  $('#assistant-form').addEventListener('submit', (event) => { event.preventDefault(); sendAssistant(); });
  $('#assistant-clear').addEventListener('click', () => {
    resetAssistant(false);
    assistantChat.project = S.project?.id || null;
    assistantChat.account = S.account?.email || null;
    $('#assistant-message').focus();
  });
  $('#publish-btn').addEventListener('click', openPublish);
  $('#enquiries-btn').addEventListener('click', openEnquiries);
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

/* ---------- published website and enquiries ---------- */

function renderPublished() {
  const published = S.published;
  const url = published && publishedUrl(published.id, location.origin);
  const active = !!published && published.active !== false;
  const current = published && published.n === S.headN;
  $('#publish-status').textContent = !published ? 'Publish this version to give your customers a website link.'
    : !active ? 'Your website is offline. Your drafts and enquiries are saved.'
    : current ? `Version ${published.n} is published.`
      : `Version ${published.n} is published. Your latest changes are still a draft.`;
  $('#publish-confirm').textContent = active ? 'Publish latest version' : 'Publish website';
  $('#publish-confirm').disabled = !S.headN || S.busy;
  $('#unpublish-confirm').hidden = !active;
  $('#unpublish-confirm').disabled = S.busy;
  $('#publish-link-wrap').hidden = !url || !active;
  if (url) { $('#publish-url').value = url; $('#publish-open').href = url; }
  else if (published) $('#publish-error').textContent = 'The published link could not be displayed. Please try publishing again.';
}

function openPublish() {
  if (!S.project || !S.headN) { toast('Build a preview first.'); return; }
  $('#publish-error').textContent = '';
  renderPublished();
  $('#dlg-publish').showModal();
}

async function openEnquiries() {
  if (!S.project || !S.headN) { toast('Build a preview first.'); return; }
  const projectId = S.project.id;
  const list = $('#enquiries-list');
  list.textContent = 'Loading enquiries…';
  $('#dlg-enquiries').showModal();
  try {
    const result = await api(`project/${projectId}/enquiries`);
    if (S.project?.id !== projectId) return;
    list.replaceChildren();
    if (!result.enquiries?.length) { list.textContent = 'No enquiries yet.'; return; }
    for (const enquiry of result.enquiries) {
      const card = document.createElement('article'); card.className = 'enquiry';
      const name = document.createElement('strong'); name.textContent = enquiry.name || 'Website visitor'; card.appendChild(name);
      const date = document.createElement('time'); date.dateTime = new Date(enquiry.created_at).toISOString(); date.textContent = new Date(enquiry.created_at).toLocaleString(); card.appendChild(date);
      const contact = document.createElement('div'); contact.className = 'contact'; contact.textContent = [enquiry.email, enquiry.phone].filter(Boolean).join(' · '); card.appendChild(contact);
      const message = document.createElement('p'); message.textContent = enquiry.message || ''; card.appendChild(message);
      list.appendChild(card);
    }
  } catch (err) { if (S.project?.id === projectId) list.textContent = err.message; }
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
  $('#unpublish-confirm').addEventListener('click', async () => {
    if (!S.project || !S.published || S.published.active === false || S.busy) return;
    if (!window.confirm('Take your website offline? Visitors will no longer be able to open it or send enquiries. Your drafts and existing enquiries will remain.')) return;
    const projectId = S.project.id;
    const button = $('#unpublish-confirm'); button.disabled = true; $('#publish-confirm').disabled = true; $('#publish-error').textContent = '';
    try {
      const published = await api(`project/${projectId}/unpublish`, { method: 'POST' });
      if (S.project?.id !== projectId) return;
      S.published = published;
      renderPublished();
      toast('Your website is offline.');
    } catch (err) { $('#publish-error').textContent = err.message; }
    finally { if (S.project?.id === projectId) { button.disabled = false; $('#publish-confirm').disabled = false; } }
  });
  $('#publish-confirm').addEventListener('click', async () => {
    if (!S.project || !S.headN || S.busy) return;
    const projectId = S.project.id; const version = S.headN;
    const button = $('#publish-confirm'); button.disabled = true; $('#publish-error').textContent = '';
    try {
      const published = await api(`project/${projectId}/publish`, { method: 'POST', body: { n: version } });
      if (S.project?.id !== projectId) return;
      if (!publishedUrl(published.id, location.origin)) throw new Error('The published link could not be displayed. Please try again.');
      S.published = published;
      renderPublished();
      toast('Your website is published.');
    } catch (err) { $('#publish-error').textContent = err.message; }
    finally { if (S.project?.id === projectId) button.disabled = false; }
  });
  $('#publish-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#publish-url').value); toast('Link copied'); }
    catch { $('#publish-url').select(); toast('Press Ctrl+C or Cmd+C to copy'); }
  });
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
