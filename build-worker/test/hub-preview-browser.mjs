import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
// Read-only full-product smoke check against a local development preview.
// State JSON stays outside the repository; supply HUB_PREVIEW_STATE with {project,run_id}.
// The project object may contain an owner key. It is seeded only in the top-level browser,
// never logged or injected into the generated iframe. No model or connector job is invoked.
const statePath = process.env.HUB_PREVIEW_STATE;
if (!statePath) throw new Error('Set HUB_PREVIEW_STATE to a private local preview-state JSON file. No preview check ran.');
const origin = new URL(process.env.HUB_PREVIEW_URL || 'http://127.0.0.1:8799');
if (!['127.0.0.1','localhost','[::1]'].includes(origin.hostname)) throw new Error('Use a loopback development preview. This check does not run against production.');
const state = JSON.parse(readFileSync(statePath, 'utf8'));
const screenshots = process.env.HUB_SCREENSHOTS;
function executable() {
 if(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
 if(existsSync(chromium.executablePath())) return chromium.executablePath();
 const cache = process.platform==='darwin'?join(homedir(),'Library/Caches/ms-playwright'):join(homedir(),'.cache/ms-playwright');
 if(existsSync(cache)) for(const name of readdirSync(cache).filter(n=>/^chromium-\d+$/.test(n)).sort().reverse()) for(const suffix of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing','chrome-linux64/chrome','chrome-linux/chrome']) {const path=join(cache,name,suffix);if(existsSync(path))return path;}
 throw new Error('No Chromium executable found. No browser verification occurred.');
}
const browser = await chromium.launch({executablePath:executable(),headless:true});
const context = await browser.newContext({viewport:{width:1440,height:1080},timezoneId:'Asia/Beirut',reducedMotion:'reduce'});
await context.addInitScript(({project})=>{if(window!==window.top)return;localStorage.setItem('kb_projects',JSON.stringify([{...project,at:Date.now()}]));}, {project:state.project});
const page=await context.newPage(), errors=[];page.setDefaultTimeout(15000);
page.on('pageerror',e=>errors.push(e.message));
try {
 await page.goto(`${origin.origin}/build?project=${encodeURIComponent(state.project.id)}#hub/run/${encodeURIComponent(state.run_id)}`,{waitUntil:'domcontentloaded'});
 await page.locator('#dlg-agent-hub[open]').waitFor({timeout:30000});
 await page.getByText('Outputs verified',{exact:false}).waitFor({timeout:30000});
 await page.locator('#hub-content').getByText('Real model',{exact:true}).waitFor();
 assert.equal(await page.locator('#hub-content').getByText('Fixture · no model used',{exact:true}).count(),0);
 assert.ok(await page.getByRole('link',{name:'Response draft:',exact:false}).getAttribute('href'));
 assert.ok(await page.getByRole('link',{name:'Follow-up task:',exact:false}).getAttribute('href'));
 if(screenshots){mkdirSync(screenshots,{recursive:true});await page.screenshot({path:join(screenshots,'real-run-full-builder-desktop.png')});}
 await page.getByRole('link',{name:'Response draft:',exact:false}).click();
 await page.getByText('Draft only. This reply has not been sent and the customer has not been contacted.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Inspect saved source',exact:true}).first().click();
 await page.locator('.hub-source-expanded').waitFor();
 await page.getByRole('link',{name:'Open originating run',exact:true}).click();
 await page.getByRole('link',{name:'Follow-up task:',exact:false}).click();
 await page.getByRole('button',{name:'Mark done',exact:true}).waitFor();
 await page.getByRole('button',{name:'Close agent workspace',exact:true}).click();
 await page.locator('#frame').waitFor();
 const sandbox=await page.locator('#frame').getAttribute('sandbox');
 assert.ok(sandbox.includes('allow-scripts'));assert.ok(!sandbox.includes('allow-same-origin'));
 const config=await page.evaluate(()=>fetch('/api/build/config').then(r=>r.json()));
 assert.equal(await page.locator('#builder-fixture-notice').isVisible(),config.mock===true);
 assert.ok(await page.locator('#knowledge-btn').isVisible());
 await page.locator('#knowledge-btn').click();await page.locator('#dlg-knowledge[open]').waitFor();
 await page.locator('#knowledge-revision').filter({hasText:/revision/}).waitFor();
 await page.locator('#dlg-knowledge').getByRole('button',{name:'Close',exact:true}).click();
 await page.locator('#enquiries-btn').click();await page.locator('#dlg-enquiries[open]').waitFor();
 await page.locator('#enquiries-list article').first().waitFor();
 await page.locator('#dlg-enquiries').getByRole('button',{name:'Close',exact:true}).click();
 await page.locator('#agents-btn').click();await page.getByRole('button',{name:'Create agent',exact:true}).waitFor();
 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});
  const g=await page.locator('#dlg-agent-hub').evaluate(d=>({width:d.getBoundingClientRect().width,scroll:d.scrollWidth,inner:innerWidth,main:d.querySelector('.hub-main').scrollWidth,client:d.querySelector('.hub-main').clientWidth}));
  assert.ok(g.width<=g.inner+1&&g.scroll<=g.inner+1&&g.main<=g.client+1,JSON.stringify(g));
  await page.getByRole('button',{name:'Create agent',exact:true}).click();
  await page.getByLabel('Template',{exact:true}).selectOption('enquiry_digest');
  await page.getByLabel('Read connected GitHub issues',{exact:true}).waitFor();
  await page.locator('.hub-form').getByRole('button',{name:'Cancel',exact:true}).click();
 }
 if(screenshots) await page.screenshot({path:join(screenshots,'real-hub-full-builder-mobile.png')});
 assert.deepEqual(errors,[]);
 console.log('PASS full Mac mini preview: real-model completed run, persisted draft/task links, unsent notice, existing knowledge/enquiries panels, isolated generated iframe, desktop + 390/320px layouts, zero browser exceptions. No model or connector action was invoked.');
}catch(error){if(screenshots)await page.screenshot({path:join(screenshots,'full-preview-failure.png'),timeout:10000}).catch(()=>{});throw error;}finally{await browser.close();}
