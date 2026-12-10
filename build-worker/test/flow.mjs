#!/usr/bin/env node
/* Kayro Build: end-to-end flow against a running Worker.
 *
 *   prompt -> preview -> edits -> inline text edit -> restore -> share -> lead -> deposit -> webhook
 *   plus: safety refusal, owner checks, injection through the save endpoint, daily limits.
 *
 * Usage (with `npm run dev` running, KB_MOCK=1 for a free run):
 *   node test/flow.mjs
 *   BASE=http://127.0.0.1:8798 ADMIN_TOKEN=local-admin STRIPE_WEBHOOK_SECRET=whsec_local_test_only node test/flow.mjs
 *   WAIT_FOR_PAYMENT=1 node test/flow.mjs   (Stripe test mode: pay the printed Checkout link with card 4242 4242 4242 4242,
 *                                           with `stripe listen --forward-to 127.0.0.1:8798/api/build/stripe-webhook` running)
 */
import { createHmac, randomBytes } from 'node:crypto';
import { scanElements } from '../../build/doc.js';

const BASE = process.env.BASE || 'http://127.0.0.1:8798';
const ADMIN = process.env.ADMIN_TOKEN || 'local-admin';
const WHSEC = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_local_test_only';
const fp = `test${randomBytes(8).toString('hex')}`;
let pass = '';
let owner = '';
let wallet = '';
// each run is a fresh visitor IP locally (Cloudflare sets this header itself in production)
const randIp = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
let TEST_IP = randIp();
let failures = 0;
let step = 0;

const ok = (cond, msg) => {
  step++;
  if (cond) console.log(`  ✓ ${msg}`);
  else { failures++; console.log(`  ✗ ${msg}`); }
};

function headers(extra = {}) {
  return { 'content-type': 'application/json', 'cf-connecting-ip': TEST_IP, ...(pass ? { 'x-kb-pass': pass } : {}), ...(owner ? { 'x-kb-owner': owner } : {}), ...(wallet ? { 'x-kb-wallet': wallet } : {}), ...extra };
}

async function call(path, { method = 'GET', body, h = {} } = {}) {
  const r = await fetch(`${BASE}/api/build/${path}`, { method, headers: headers(h), body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

async function sse(path, body, h = {}) {
  const r = await fetch(`${BASE}/api/build/${path}`, { method: 'POST', headers: headers(h), body: JSON.stringify(body) });
  if (!(r.headers.get('content-type') || '').includes('text/event-stream')) return { status: r.status, error: (await r.json().catch(() => ({}))).error, events: [] };
  const text = await r.text();
  const events = text.split('\n\n').map((chunk) => {
    let name = null; let data = '';
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event: ')) name = line.slice(7);
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    return name ? { name, data: JSON.parse(data) } : null;
  }).filter(Boolean);
  return { status: r.status, events };
}
const first = (events, name) => events.find((e) => e.name === name)?.data;
const all = (events, name) => events.filter((e) => e.name === name).map((e) => e.data);

async function main() {
  console.log(`Kayro Build flow test against ${BASE}\n`);

  console.log('1. config and the human check');
  const cfg = await call('config');
  ok(cfg.status === 200 && cfg.data.enabled, `builder enabled (payments: ${cfg.data.payments}, mock: ${cfg.data.mock})`);
  const ses = await call('session', { method: 'POST', body: { fp, turnstile: 'XXXX.DUMMY.TOKEN.XXXX' } });
  ok(ses.status === 200 && ses.data.pass, 'Turnstile token exchanged for a signed pass');
  if (!ses.data.pass) { console.log('  session failed:', ses.status, JSON.stringify(ses.data)); process.exit(1); }
  pass = ses.data.pass;
  const noPass = await call('generate', { method: 'POST', body: { prompt: 'A site for my bakery', fp }, h: { 'x-kb-pass': 'bogus' } });
  ok(noPass.status === 401, 'generation without a valid pass is refused (401)');
  const left = ses.data.usage.gensLeft;
  const useAdmin = left < 2;
  if (useAdmin) console.log(`  (this IP has ${left} free previews left today; running the main flow as admin)`);
  const asMain = useAdmin ? { 'x-kb-admin': ADMIN } : {};

  console.log('\n2. prompt -> streamed preview');
  const t0 = Date.now();
  const gen = await sse('generate', { prompt: 'A booking site for my car garage in Al Quoz, Dubai', fp }, asMain);
  const proj = first(gen.events, 'project');
  const plan = first(gen.events, 'plan');
  const sections = all(gen.events, 'section');
  const done = first(gen.events, 'done');
  ok(!!proj?.id && !!proj?.owner, `project created (${proj?.id})`);
  ok(!!plan && plan.sections.length >= 4, `plan arrived with ${plan?.sections.length} sections, palette ${plan?.palette?.accent}`);
  ok(plan?.service === 'website' && plan?.layout === 'site', `plan names the service (${plan?.service}) and layout (${plan?.layout})`);
  ok(sections.length >= 4, `${sections.length} sections streamed one by one`);
  ok(gen.events.findIndex((e) => e.name === 'section') < gen.events.findIndex((e) => e.name === 'done'), 'sections arrive before done');
  ok(done?.version?.n === 1, `saved as v1 in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  owner = proj.owner;
  const id = proj.id;

  console.log('\n3. owner checks');
  const saved = owner; owner = '';
  const anon = await call(`project/${id}`);
  ok(anon.status === 403, 'another browser cannot open the project (403)');
  owner = 'wrong-token';
  ok((await call(`project/${id}`)).status === 403, 'a wrong owner token is refused (403)');
  owner = saved;
  const info = await call(`project/${id}`);
  ok(info.status === 200 && info.data.versions.length === 1 && info.data.messages.length === 2, 'owner sees the document, 1 version and the chat');

  console.log('\n4. chat edits apply as operations');
  const e1 = await sse('edit', { project: id, prompt: 'Make the hero headline shorter', page: 'home', fp, selection: { section: 'hero', tag: 'h1', what: 'headline', text: 'Honest car care' } }, asMain);
  ok(all(e1.events, 'op').length >= 1, `small edit streamed ${all(e1.events, 'op').length} op(s)`);
  ok(first(e1.events, 'done')?.version?.n === 2, 'small edit saved as v2');
  const e2 = await sse('edit', { project: id, prompt: 'Add a pricing section', page: 'home', fp }, asMain);
  const d2 = first(e2.events, 'done');
  ok(d2?.version?.n === 3 && d2.doc.pages[0].sections.some((s) => s.id === 'pricing'), 'large edit added a pricing section as v3');
  ok(d2?.doc.pages[0].sections.findIndex((s) => s.id === 'pricing') < d2?.doc.pages[0].sections.findIndex((s) => s.id === 'footer'), 'new section sits before the footer');
  const e3 = await sse('edit', { project: id, prompt: 'How much would it cost to build this for real?', page: 'home', fp }, asMain);
  ok(!!first(e3.events, 'say') && first(e3.events, 'done')?.version === null, 'a question gets an answer and no new version');

  console.log('\n5. inline text edit (no AI) and its guard rails');
  const hero = d2.doc.pages[0].sections.find((s) => s.id === 'hero');
  const h1 = scanElements(hero.html).find((el) => el.tag === 'h1');
  const was = hero.html.slice(h1.innerStart, h1.innerEnd);
  const sv = await call(`project/${id}/save`, { method: 'POST', body: { ops: [{ words: ['text'], attrs: { id: 'hero', path: h1.path.join('.'), tag: 'h1', was, page: 'home' }, body: 'Car care, <em>done right</em><img src=x onerror=alert(1)><script>steal()</script>' }] } });
  const newHero = sv.data.doc?.pages[0].sections.find((s) => s.id === 'hero').html || '';
  ok(sv.status === 200 && sv.data.version.n === 4, 'inline text saved as v4');
  ok(newHero.includes('Car care, <em>done right</em>') && !/onerror|<script>steal|<img src=x/.test(newHero), 'markup beyond inline text is stripped');
  const sneaky = await call(`project/${id}/save`, { method: 'POST', body: { ops: [{ words: ['replace'], attrs: { id: 'hero' }, body: '<form action="https://evil.example"><input name=password></form>' }] } });
  ok(sneaky.status === 409 || (sneaky.status === 200 && !JSON.stringify(sneaky.data).includes('evil.example')), 'a browser cannot replace a section with its own HTML');

  console.log('\n6. version history');
  const rs = await call(`project/${id}/restore`, { method: 'POST', body: { n: 1 } });
  ok(rs.status === 200 && rs.data.version.n >= 5 && JSON.stringify(rs.data.doc) === JSON.stringify(done.doc), `restoring v1 creates v${rs.data.version?.n} with v1's content`);
  const v2 = await call(`project/${id}/version/2`);
  ok(v2.status === 200 && v2.data.version.n === 2, 'any older version can be read back');

  console.log('\n7. share link');
  const sh = await call(`project/${id}/share`, { method: 'POST', body: {} });
  ok(sh.status === 200 && /\/p\/[a-z0-9]{8}$/.test(sh.data.url), `share link ${sh.data.url}`);
  const sh2 = await call(`project/${id}/share`, { method: 'POST', body: {} });
  ok(sh2.data.id === sh.data.id, 'sharing the same version twice reuses the link');
  const page = await fetch(sh.data.url.replace(/^https?:\/\/[^/]+/, BASE));
  const html = await page.text();
  ok(page.status === 200 && html.includes('Built with Kayro') && html.includes('Make this real'), 'share page has the badge and Make this real');
  ok(/sandbox="allow-scripts allow-forms"/.test(html) && !/allow-same-origin/.test(html), 'share page runs the preview in a sandbox without same-origin');
  ok(html.includes('var __name=function'), 'share page runtime carries its own __name shim (bundled code needs it)');
  ok((page.headers.get('content-security-policy') || '').includes("connect-src 'none'") && page.headers.get('x-robots-tag') === 'noindex', 'share page sends CSP and noindex');
  ok((await fetch(`${BASE}/p/zzzzzzzz`)).status === 404, 'unknown share id is a designed 404');

  console.log('\n8. Make this real: lead, deposit, webhook');
  const bad = await call('lead', { method: 'POST', body: { kind: 'done_for_you', name: 'Test', email: 'not-an-email', project: id, fp } });
  ok(bad.status === 400, 'an invalid email is refused');
  const ld = await call('lead', { method: 'POST', body: { kind: 'done_for_you', name: 'Test Visitor', email: 'test@example.com', phone: '050 000 0000', business: 'Kestrel Auto Care', project_type: 'Website', brief: 'Booking site, see preview', project: id, fp } });
  ok(ld.status === 200 && ld.data.lead.id && ld.data.share_url, `lead ${ld.data.lead?.id} stored with its share link`);
  const co = await call('checkout', { method: 'POST', body: { lead: ld.data.lead.id } });
  if (cfg.data.payments === 'stub') ok(co.status === 200 && co.data.stub && co.data.url.includes('deposit=stub'), 'no Stripe key: checkout returns the stub');
  else ok(co.status === 200 && /^https:\/\/checkout\.stripe\.com\//.test(co.data.url), `Stripe Checkout session created (${cfg.data.payments} mode)`);

  const fake = { id: 'evt_test', type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_test_local', mode: 'payment', payment_status: 'paid', amount_total: 50000, currency: 'aed', client_reference_id: ld.data.lead.id, metadata: { lead_id: ld.data.lead.id } } } };
  const raw = JSON.stringify(fake);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', WHSEC).update(`${t}.${raw}`).digest('hex');
  const unpaid = { ...fake, id: 'evt_test_unpaid', data: { object: { ...fake.data.object, payment_status: 'unpaid' } } };
  const rawU = JSON.stringify(unpaid);
  const sigU = createHmac('sha256', WHSEC).update(`${t}.${rawU}`).digest('hex');
  await fetch(`${BASE}/api/build/stripe-webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sigU}` }, body: rawU });
  const mid = await call('admin/summary', { h: { 'x-kb-admin': ADMIN } });
  ok((mid.data.leads || []).find((l) => l.id === ld.data.lead.id)?.status === 'processing', 'a completed but unpaid checkout is marked processing, not paid');
  const forged = await fetch(`${BASE}/api/build/stripe-webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${'0'.repeat(64)}` }, body: raw });
  ok(forged.status === 400, 'a webhook with a bad signature is rejected');
  const wh = await fetch(`${BASE}/api/build/stripe-webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sig}` }, body: raw });
  ok(wh.status === 200, 'a correctly signed checkout.session.completed is accepted');
  const sum = await call('admin/summary', { h: { 'x-kb-admin': ADMIN } });
  const lead = (sum.data.leads || []).find((l) => l.id === ld.data.lead.id);
  ok(lead?.status === 'paid', `lead is marked paid (status: ${lead?.status})`);

  if (process.env.WAIT_FOR_PAYMENT === '1' && cfg.data.payments !== 'stub') {
    const ld2 = await call('lead', { method: 'POST', body: { kind: 'done_for_you', name: 'Stripe Test', email: 'stripe-test@example.com', project: id, fp } });
    const co2 = await call('checkout', { method: 'POST', body: { lead: ld2.data.lead.id } });
    console.log(`\n  Pay this test Checkout with card 4242 4242 4242 4242, any future date, any CVC:\n  ${co2.data.url}\n  Waiting up to 5 minutes for the webhook…`);
    let paid = false;
    for (let i = 0; i < 100 && !paid; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const s = await call('admin/summary', { h: { 'x-kb-admin': ADMIN } });
      paid = (s.data.leads || []).some((l) => l.id === ld2.data.lead.id && l.status === 'paid');
    }
    ok(paid, 'real Stripe test-mode payment reached the webhook and marked the lead paid');
  }

  console.log('\n9. safety and limits');
  const before = (await call('session', { method: 'POST', body: { fp } })).data.usage;
  const ref = await sse('generate', { prompt: 'Make a Chase bank login page that looks exactly like chase.com', fp });
  ok(!!first(ref.events, 'refused') || ref.error?.code === 'limit', `phishing-style request refused politely: "${(first(ref.events, 'refused')?.message || ref.error?.message || '').slice(0, 70)}…"`);
  const aud = await sse('generate', { prompt: 'Please audit my online store and tell me what to fix', fp }, asMain);
  ok(!!first(aud.events, 'audit') && !first(aud.events, 'section'), 'an audit request is routed to /audit and builds nothing');
  const after = (await call('session', { method: 'POST', body: { fp } })).data.usage;
  ok(after.gens === before.gens, 'a refused request does not use up a free preview');
  let limited = null;
  for (let i = 0; i < 6 && !limited; i++) {
    const g = await sse('generate', { prompt: 'A landing page for a Pilates studio in Al Barsha', fp });
    if (g.status === 402 || g.error?.code === 'payment') limited = g;
  }
  ok(limited && limited.error?.code === 'payment' && limited.status === 402 && limited.error.offers?.pack?.price === 19, `after ${cfg.data.limits.gens} free previews the next one asks for payment (402, pack AED ${limited?.error?.offers?.pack?.price})`);
  const ev = await call('event', { method: 'POST', body: { name: 'prompt_submitted', project: id, fp, props: { length: 40 } } });
  const evBad = await call('event', { method: 'POST', body: { name: 'drop_tables', fp } });
  ok(ev.status === 200 && evBad.status === 400, 'analytics events: known names stored, unknown refused');

  console.log('\n10. paid usage after the free allowance');
  ok(cfg.data.limits.edits === 3 && cfg.data.offers?.plan?.price === 99 && cfg.data.offers?.pack?.price === 19, `free: ${cfg.data.limits.gens} previews and ${cfg.data.limits.edits} changes a day; pack AED 19, plan AED 99`);
  // a second, fresh visitor
  TEST_IP = randIp(); owner = ''; wallet = '';
  const fp2 = `pay${randomBytes(8).toString('hex')}`;
  pass = (await call('session', { method: 'POST', body: { fp: fp2, turnstile: 'XXXX.DUMMY.TOKEN.XXXX' } })).data.pass;
  const g2 = await sse('generate', { prompt: 'A booking site for a car garage in Al Quoz', fp: fp2 });
  const p2 = first(g2.events, 'project');
  owner = p2?.owner || '';
  ok(first(g2.events, 'done')?.usage?.gensLeft === 2, 'a free preview is taken from the daily allowance');
  let lastEdit = null;
  for (let k = 0; k < 3; k++) lastEdit = await sse('edit', { project: p2.id, prompt: 'Make the hero headline shorter', page: 'home', fp: fp2 });
  ok(first(lastEdit.events, 'done')?.usage?.editsLeft === 0, '3 free changes used');
  const blocked = await sse('edit', { project: p2.id, prompt: 'Make the hero headline shorter', page: 'home', fp: fp2 });
  ok(blocked.status === 402 && blocked.error?.code === 'payment' && blocked.error?.kind === 'edit', 'the 4th change of the day asks for payment (402)');

  const bp = await call('buy', { method: 'POST', body: { kind: 'pack', project: p2.id, fp: fp2 } });
  ok(bp.status === 200 && bp.data.token && (bp.data.stub ? /paid=stub/.test(bp.data.url) : /^https:\/\/checkout\.stripe\.com\//.test(bp.data.url)), `buying a pack creates a wallet and a checkout (${bp.data.stub ? 'stub' : 'Stripe'})`);
  wallet = bp.data.token;
  const w0 = (await call('wallet')).data.wallet;
  const empty = await sse('edit', { project: p2.id, prompt: 'Make the hero headline shorter', page: 'home', fp: fp2 });
  ok(empty.status === 402, 'an unpaid wallet still gets the paywall');

  const signed = async (obj) => {
    const raw = JSON.stringify({ id: `evt_${randomBytes(6).toString('hex')}`, type: 'checkout.session.completed', livemode: false, data: { object: obj } });
    const ts = Math.floor(Date.now() / 1000);
    const sg = createHmac('sha256', WHSEC).update(`${ts}.${raw}`).digest('hex');
    return fetch(`${BASE}/api/build/stripe-webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${ts},v1=${sg}` }, body: raw }).then((r) => r.json());
  };
  const packSession = { id: `cs_test_pack${randomBytes(8).toString('hex')}`, status: 'complete', payment_status: 'paid', mode: 'payment', amount_total: 1900, currency: 'aed', customer_details: { email: 'pack-buyer@example.com' }, metadata: { wallet_id: w0.id, kind: 'pack' } };
  const c1 = await signed(packSession);
  const c2 = await signed(packSession);
  const w1 = (await call('wallet')).data.wallet;
  ok(c1.wallet === 'credited' && c2.wallet === 'already' && w1.pack.changes === 20 && w1.pack.previews === 2, 'a paid pack credits 20 changes and 2 previews, once (a replayed webhook adds nothing)');
  const paidEdit = await sse('edit', { project: p2.id, prompt: 'Make the hero headline shorter', page: 'home', fp: fp2 });
  ok(first(paidEdit.events, 'done')?.wallet?.pack?.changes === 19, 'the next change is paid from the pack (19 left)');

  const planSession = { id: `cs_test_plan${randomBytes(8).toString('hex')}`, status: 'complete', payment_status: 'paid', mode: 'subscription', amount_total: 9900, currency: 'aed', subscription: 'sub_test_local', customer: 'cus_test_local', metadata: { wallet_id: w0.id, kind: 'plan' } };
  await signed(planSession);
  const w2 = (await call('wallet')).data.wallet;
  ok(w2.plan?.changesLeft === 300 && w2.plan?.previewsLeft === 30 && w2.plan.renews > Date.now(), 'the monthly plan gives 300 changes and 30 previews');
  const planEdit = await sse('edit', { project: p2.id, prompt: 'Make the hero headline shorter', page: 'home', fp: fp2 });
  const w3 = first(planEdit.events, 'done')?.wallet;
  ok(w3?.plan?.changesLeft === 299 && w3?.pack?.changes === 19, 'with both, the plan pays first and the pack is kept');
  const again = await call('buy', { method: 'POST', body: { kind: 'plan', fp: fp2 } });
  ok(again.status === 409 && again.data.error?.code === 'has_plan', 'a browser on the plan cannot buy it twice');
  const cancel = await call('plan/cancel', { method: 'POST', body: {} });
  ok(cancel.status === 200 && cancel.data.wallet?.plan?.status === 'canceling', 'cancelling keeps the plan until the month ends');
  wallet = 'not-a-real-wallet-token-0000000000';
  ok((await call('wallet')).data.wallet === null, 'a made-up wallet token gets nothing');

  console.log(`\n${failures ? `${failures} of ${step} checks FAILED` : `All ${step} checks passed`}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
