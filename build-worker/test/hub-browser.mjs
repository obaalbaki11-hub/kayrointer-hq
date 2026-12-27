#!/usr/bin/env node
// Actual Chromium UI + Worker routes + SQLite. All business/model inputs are fixtures.
// No production services, external API calls, messages or customer contacts.
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import worker from '../src/index.js';
import { hubFixture } from './hub-fixture.mjs';

function executable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  if (existsSync(chromium.executablePath())) return chromium.executablePath();
  const cache = process.platform === 'darwin' ? join(homedir(), 'Library/Caches/ms-playwright') : join(homedir(), '.cache/ms-playwright');
  if (!existsSync(cache)) throw new Error('No Chromium executable. Install with npx playwright install chromium.');
  for (const name of readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort().reverse()) {
    for (const suffix of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-linux64/chrome', 'chrome-linux/chrome']) { const path = join(cache, name, suffix); if (existsSync(path)) return path; }
  }
  throw new Error('No Chromium executable. No browser verification occurred.');
}
const f = await hubFixture(), origin = 'https://hub-fixture.invalid';
const realFetch = globalThis.fetch;
globalThis.fetch = async url => { assert.equal(new URL(url).hostname, 'api.github.com', 'Fixture test must not access another external host.'); return new Response(JSON.stringify(String(url).includes('/issues?') ? [{id:7,number:7,title:'Consultation enquiry follow-up',body:'Review the studio consultation workflow.',state:'open',updated_at:'2026-12-27T10:00:00Z',labels:[]}] : {id:123,full_name:'fixture/studio',name:'studio',private:false,open_issues_count:1,default_branch:'main'})); };
async function dispatch(path, data, method = data === undefined ? 'GET' : 'POST') {
  const response = await worker.fetch(new Request(`${origin}/api/build/${path}`, { method, headers: { 'content-type': 'application/json', 'x-kb-owner': 'owner-one', origin }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) }), f.env, f.ctx);
  const result = await response.json(); assert.ok(response.ok, JSON.stringify(result)); await f.drain(); return result;
}
await dispatch('project/project1/knowledge', { expected_revision: 0, facts: [{ key: 'Studio consultation price', value: 'A studio consultation costs AED 250.' }, { key: 'Opening hours', value: 'Monday to Friday, 09:00 to 17:00.' }], notes: 'Availability must be confirmed by the studio.', sources: [], decisions: [] });
const publication = await dispatch('project/project1/publish', { n: 1 });
await dispatch(`public/${publication.id}/enquiry`, { name: 'Browser Fixture', email: 'fixture@example.test', message: 'What does a studio consultation cost?', request_id: 'hub_browser_enquiry_0001' });
const markup = readFileSync(new URL('../../build.html', import.meta.url), 'utf8');
const dialog = markup.match(/<dialog id="dlg-agent-hub"[\s\S]*?<\/dialog>/)?.[0]; assert.ok(dialog);
const bootstrap = `import { createAgentHub } from '/build/agent-hub.js';
window.testState = {project:{id:'project1',title:'Cedar Studio · Browser fixture'},headN:1,busy:false,cfg:{features:{agents:true}},account:null};
window.api = async(path, options={}) => { const r=await fetch('/api/build/'+path,{method:options.method||'GET',headers:{'content-type':'application/json','x-kb-owner':'owner-one'},body:options.body?JSON.stringify(options.body):undefined});const d=await r.json();if(!r.ok)throw Object.assign(new Error(d.error?.message||'Request failed'),{status:r.status});return d; };
window.hub=createAgentHub({api:window.api,getState:()=>window.testState,toast:(t)=>{document.querySelector('#test-toast').textContent=t;}});window.hub.update();`;
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/build/build.css"><link rel="stylesheet" href="/build/agent-hub.css"><button id="agents-btn">Agents</button><button id="knowledge-btn">Knowledge</button><p id="test-toast"></p>${dialog}<script type="module" src="/test-boot.js"></script>`;
const browser = await chromium.launch({ executablePath: executable(), headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: 'reduce' });
const errors = []; let apiCount = 0;
await context.route('**/*', async route => {
  const req = route.request(), url = new URL(req.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname.startsWith('/api/build/')) {
    apiCount++;
    const response = await worker.fetch(new Request(req.url(), { method: req.method(), headers: req.headers(), ...(req.postData() ? { body: req.postData() } : {}) }), f.env, f.ctx);
    await f.drain(); return route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  }
  if (url.pathname === '/test-boot.js') return route.fulfill({ contentType: 'text/javascript', body: bootstrap });
  if (['/build', '/'].includes(url.pathname)) return route.fulfill({ contentType: 'text/html', body: html });
  if (['/build/agent-hub.js', '/build/agent-hub.css', '/build/build.css', '/assets/fonts/inter-latin.woff2'].includes(url.pathname)) return route.fulfill({ path: new URL(`../..${url.pathname}`, import.meta.url).pathname });
  return route.abort();
});
const page = await context.newPage(); page.on('pageerror', err => errors.push(err.message));
async function nav(name) { await page.locator('#hub-nav').getByRole('button', { name, exact: true }).click(); }
async function saveForm(name) { await page.locator('.hub-form').getByRole('button', { name, exact: true }).click(); await page.locator('.hub-form').waitFor({ state: 'hidden' }); }
try {
  await page.goto(`${origin}/build?project=project1`); await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await page.getByRole('button', { name: 'Create enquiry agent', exact: true }).click();
  await page.getByLabel('Agent name', { exact: true }).fill('Enquiry specialist'); await saveForm('Create agent');
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM kb_agents').get().n, 1);
  await page.getByRole('button', { name: 'Run agent', exact: true }).click(); await saveForm('Start run');
  await page.getByText('Fixture execution:', { exact: false }).waitFor();
  await page.getByText('Outputs verified', { exact: false }).waitFor();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM kb_agent_drafts').get().n, 1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM kb_agent_tasks').get().n, 1);
  const runId = f.db.prepare('SELECT id FROM kb_agent_runs').get().id;
  assert.equal(f.db.prepare('SELECT status FROM kb_agent_runs').get().status, 'completed');
  await page.getByRole('link', { name: 'Response draft:', exact: false }).click();
  await page.getByText('Draft only. This reply has not been sent and the customer has not been contacted.', { exact: true }).waitFor();
  await page.getByText('A studio consultation costs AED 250.', { exact: false }).first().waitFor();
  assert.ok(await page.getByRole('link', { name: 'Open originating run', exact: true }).getAttribute('href'));
  await page.getByRole('button', {name:'Inspect saved source',exact:true}).first().click();
  await page.locator('.hub-source-expanded').filter({hasText:'What does a studio consultation cost?'}).waitFor();
  await page.getByRole('link', { name: 'Open originating run', exact: true }).click();
  await page.getByRole('link', { name: 'Follow-up task:', exact: false }).click();
  await page.getByRole('button', { name: 'Mark done', exact: true }).click();
  await page.getByRole('button', { name: 'Reopen task', exact: true }).waitFor();
  assert.equal(f.db.prepare('SELECT status FROM kb_agent_tasks').get().status, 'done');
  console.log('PASS fixture UI: create agent → run published enquiry → verified draft/task records → source-linked details → task update.');

  await nav('Agents'); await page.getByRole('button', { name: 'Configure', exact: true }).click();
  await page.getByLabel('Ask for approval before saving outputs', { exact: true }).check(); await saveForm('Save new version');
  await page.getByRole('button', { name: 'Run agent', exact: true }).click(); await saveForm('Start run');
  await page.getByRole('button', { name: 'Approve outputs', exact: true }).waitFor();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM kb_agent_drafts').get().n, 1, 'Approval must precede output writes.');
  await page.getByText('Proposed response draft', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Approve outputs', exact: true }).click();
  await page.getByText('Outputs verified', { exact: false }).waitFor();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM kb_agent_drafts').get().n, 2);
  console.log('PASS fixture UI: versioned agent configuration and actionable approval gate, with no draft written before approval.');

  await nav('Memory'); await page.getByRole('button', { name: 'Add memory', exact: true }).click();
  await page.getByLabel('Memory name', { exact: true }).fill('Tone');
  await page.getByLabel('Approved context', { exact: true }).fill('<img src=x onerror="window.hubInjected=true"> Be concise.'); await saveForm('Save memory');
  await page.getByText('<img src=x onerror="window.hubInjected=true"> Be concise.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => Boolean(window.hubInjected)), false);
  assert.equal(await page.locator('#hub-content img').count(), 0);
  await page.getByRole('button', { name: 'Edit', exact: true }).click(); await page.getByLabel('Approved context', { exact: true }).fill('Use concise, warm language.'); await saveForm('Save memory');
  assert.equal(f.db.prepare('SELECT revision FROM kb_agent_memory').get().revision, 2);
  const memory = f.db.prepare('SELECT * FROM kb_agent_memory').get();
  const firstAgent = f.db.prepare("SELECT id FROM kb_agents WHERE name='Enquiry specialist'").get();
  const enquiryId = f.db.prepare('SELECT id FROM enquiries LIMIT 1').get().id;
  const historyRun = await dispatch('project/project1/hub/runs', {agent_id:firstAgent.id,enquiry_id:enquiryId,request_id:'memory_history_browser_run'});
  await dispatch(`project/project1/hub/memory/${memory.id}`, {key:memory.key,value:'A later owner preference.',agent_id:null,expected_revision:2});
  await page.goto(`${origin}/build?project=project1#hub/run/${historyRun.run.id}`);
  const memorySource = page.locator('.hub-source-list li').filter({hasText:`memory:${memory.id}:2`});
  await memorySource.getByRole('button', {name:'Inspect saved source',exact:true}).click();
  await memorySource.getByText('Approved memory · revision 2', {exact:true}).waitFor();
  assert.equal(await memorySource.locator('.hub-source-expanded').getByText('Use concise, warm language.', {exact:true}).count(),1);
  assert.equal(await memorySource.locator('.hub-source-expanded').getByText('A later owner preference.', {exact:true}).count(),0);
  console.log('PASS fixture UI: authenticated memory history inspection shows the exact captured revision after later owner edits.');

  await nav('Schedules'); await page.getByRole('button', { name: 'New schedule', exact: true }).click();
  await page.getByLabel('Timezone', { exact: true }).fill('Asia/Beirut'); await saveForm('Save schedule');
  assert.equal(f.db.prepare('SELECT timezone FROM kb_agent_schedules').get().timezone, 'Asia/Beirut');
  await nav('Connections'); await page.getByRole('button', { name: 'Connect GitHub', exact: true }).click();
  await page.getByLabel('Repository (owner/repository)', { exact: true }).fill('bad repository');
  await page.locator('.hub-form').getByRole('button', { name: 'Save connection', exact: true }).click();
  await page.locator('.hub-form-error').filter({ hasText: /repository/i }).waitFor();
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM kb_connections').get().n, 0, 'Invalid connector setup must not appear connected.');
  console.log('PASS fixture UI: scoped editable memory, inert saved HTML, timezone schedule, honest connector validation error.');
  await page.locator('.hub-form').getByRole('button', {name:'Cancel',exact:true}).click();
  await page.getByRole('button', {name:'Connect GitHub',exact:true}).click();
  await page.getByLabel('Repository (owner/repository)', {exact:true}).fill('fixture/studio');
  await saveForm('Save connection');
  const connected = f.db.prepare('SELECT id FROM kb_connections').get(); assert.ok(connected.id);
  await nav('Agents'); await page.getByRole('button', {name:'Create agent',exact:true}).click();
  await page.getByLabel('Agent name', {exact:true}).fill('Issue triage');
  await page.getByLabel('Template', {exact:true}).selectOption('enquiry_digest');
  await page.getByLabel('Read connected GitHub issues', {exact:true}).check();
  await page.getByLabel('GitHub connection', {exact:true}).selectOption(connected.id);
  await saveForm('Create agent');
  const triage = f.db.prepare("SELECT a.id,v.definition FROM kb_agents a JOIN kb_agent_versions v ON v.agent_id=a.id AND v.version=a.version WHERE a.name='Issue triage'").get();
  const definition = JSON.parse(triage.definition); assert.equal(definition.connection_id,connected.id); assert.ok(definition.tools.includes('github.issues.read'));
  await page.locator('article.hub-card').filter({has:page.getByRole('heading',{name:'Issue triage',exact:true})}).getByRole('button',{name:'Configure',exact:true}).click();
  await page.getByLabel('GitHub connection', {exact:true}).waitFor();
  await page.getByLabel('Template', {exact:true}).selectOption('enquiry_reply');
  assert.equal(await page.getByLabel('Read connected GitHub issues', {exact:true}).isVisible(),false);
  await saveForm('Save new version');
  const changed = JSON.parse(f.db.prepare('SELECT definition FROM kb_agent_versions WHERE agent_id=? AND version=2').get(triage.id).definition);
  assert.equal(changed.connection_id,null); assert.ok(!changed.tools.includes('github.issues.read'));
  console.log('PASS fixture UI: explicit read-only GitHub triage permission, connection selection, persisted definition and removal on switching to reply.');


  await page.getByRole('button', { name: 'Close agent workspace', exact: true }).click();
  await page.goto(`${origin}/build?project=project1#hub/run/${runId}`);
  await page.getByText('Outputs verified', { exact: false }).waitFor();
  assert.ok(await page.locator('#dlg-agent-hub').evaluate(d => d.open));
  const screenshots = process.env.HUB_SCREENSHOTS;
  if (screenshots) { mkdirSync(screenshots, { recursive: true }); await page.screenshot({ path: join(screenshots, 'agent-run-desktop.png') }); }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const geometry = await page.locator('#dlg-agent-hub').evaluate(d => ({ width: d.getBoundingClientRect().width, scroll: d.scrollWidth, inner: innerWidth, main: d.querySelector('.hub-main').scrollWidth, client: d.querySelector('.hub-main').clientWidth }));
    assert.ok(geometry.width <= geometry.inner + 1 && geometry.scroll <= geometry.inner + 1 && geometry.main <= geometry.client + 1, JSON.stringify(geometry));
    await page.locator('#hub-nav').getByRole('button', { name: 'Agents', exact: true }).click();
    await page.getByRole('button', { name: 'Create agent', exact: true }).waitFor();
  }
  if (screenshots) await page.screenshot({ path: join(screenshots, 'agent-hub-mobile.png') });
  await page.evaluate(() => { window.testState.project = null; window.hub.reset(); window.hub.update(); });
  assert.equal(await page.locator('#dlg-agent-hub').evaluate(d => d.open), false);
  assert.equal(await page.locator('#hub-content').textContent(), '');
  assert.deepEqual(errors, []);
  console.log(`PASS fixture UI: run deep link, 390px/320px overflow checks, account reset clearing, no browser exceptions; ${apiCount} actual Worker route requests.`);
} finally { await browser.close(); f.db.close(); globalThis.fetch = realFetch; }
