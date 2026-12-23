import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { publish, publishedInfo, publishedPage, submitEnquiry, listEnquiries } from '../src/publish.js';
import worker from '../src/index.js';
import { sha256 } from '../src/util.js';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return { async batch(statements) { db.exec('BEGIN'); try { const results = []; for (const stmt of statements) results.push(await stmt.run()); db.exec('COMMIT'); return results; } catch (err) { db.exec('ROLLBACK'); throw err; } }, prepare(sql) { return { bind(...args) { return {
    async first() { return db.prepare(sql).get(...args) || null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
  }; } }; } };
}
function req(body) { return new Request('https://example.com/api', { method:'POST', headers:{'content-type':'application/json','cf-connecting-ip':'192.0.2.1'}, body: JSON.stringify(body) }); }
const unwrap = async response => ({status:response.status, data:await response.json()});

test('publishing pins a version, keeps its address and safely accepts only bounded enquiries', async () => {
  const DB = database(), env = {DB,IP_SALT:'test'}, now = Date.now();
  const plan = JSON.stringify({service:'website',palette:{accent:'#ff0000'},fonts:{heading:'Inter'}});
  const doc = JSON.stringify({title:'Test site',lang:'en',dir:'ltr',head:'',pages:[{slug:'home',title:'Home',sections:[]}]});
  await DB.prepare('INSERT INTO projects (id, owner_hash, prompt, title, plan, head_n, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind('project1','hash','site','Site',plan,2,now,now).run();
  for (const n of [1,2]) await DB.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)').bind('project1',n,'generate',doc,now).run();
  const project = {id:'project1',head_n:2,plan};
  const first = await unwrap(await publish(req({n:1}),env,project,'https://example.com'));
  assert.equal(first.status,200); assert.equal(first.data.n,1);
  const id = first.data.id;
  const second = await unwrap(await publish(req({}),env,project,'https://example.com'));
  assert.equal(second.data.id,id); assert.equal(second.data.n,2);
  assert.equal((await publishedInfo(env,'project1','https://example.com')).url,`https://example.com/s/${id}`);
  assert.equal((await publish(req({n:99}),env,project,'https://example.com')).status,404);
  assert.equal((await publish(req({}),env,{...project,plan:'{"service":"game"}'},'https://example.com')).status,400);
  const page = await publishedPage(new Request(`https://example.com/s/${id}`),env,id);
  assert.equal(page.status,200); const html = await page.text();
  assert.match(html,/sandbox="allow-scripts allow-forms"/); assert.match(html,/sha256-/); assert.match(html,/Contact to send an enquiry/);
  assert.equal((await submitEnquiry(req({name:'',email:'broken',message:'hi'}),env,id)).status,400);
  assert.equal((await submitEnquiry(req({name:'Example',email:'x@example.com',message:'Hello'}),env,'missing')).status,404);
  for (let i=0;i<10;i++) assert.equal((await submitEnquiry(req({name:'Example',email:'x@example.com',message:'Hello'}),env,id)).status,201);
  assert.equal((await submitEnquiry(req({name:'Example',email:'x@example.com',message:'Hello'}),env,id)).status,429);
  const list = await unwrap(await listEnquiries(env,project)); assert.equal(list.data.enquiries.length,10); assert.equal(list.data.enquiries[0].email,'x@example.com');
  const unrelated = await unwrap(await listEnquiries(env,{id:'other'})); assert.equal(unrelated.data.enquiries.length,0);
  const invalidType = new Request('https://example.com',{method:'POST',body:'a'.repeat(9000)});
  assert.equal((await submitEnquiry(invalidType,env,id)).status,400);
});

test('publishing preserves saved literal theme edits and rejects unsafe or unsupported theme code', async () => {
  const DB = database(), env = {DB, IP_SALT:'test'}, now = Date.now();
  const plan = JSON.stringify({service:'website',palette:{accent:'#ff0000'},fonts:{heading:'Inter'}});
  await DB.prepare('INSERT INTO projects (id, owner_hash, prompt, plan, head_n, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind('project2','hash','site',plan,1,now,now).run();
  const head = `<link href="https://fonts.googleapis.com/css2?family=Roboto" rel="stylesheet"><script>
    // Saved theme after a user edit
    tailwind.config = { theme: { extend: { colors: {accent: '#123456', ocean: { 500: '#abcdef' }, line: 'transparent'},
      fontFamily: {display: ['Roboto', 'sans-serif'], body: 'Open Sans, sans-serif'} } } };
  </script>`;
  const doc = value => JSON.stringify({title:'Theme',lang:'en',dir:'ltr',head:value,pages:[{slug:'home',title:'Home',sections:[]}]});
  await DB.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)').bind('project2',1,'edit',doc(head),now).run();
  const project = {id:'project2',head_n:1,plan};
  const first = await unwrap(await publish(req({}),env,project,'https://example.com'));
  assert.equal(first.status,200);
  const page = await publishedPage(new Request(first.data.url),env,first.data.id);
  const html = await page.text();
  const match = /var pages=(.*?),f=document\.getElementById\('site'\)/s.exec(html);
  assert.ok(match, 'published page embeds the sandbox document');
  const child = JSON.parse(match[1]).home;
  const config = /<script>tailwind\.config=(.*?);<\/script>/s.exec(child);
  assert.ok(config, 'trusted theme config is injected');
  const theme = JSON.parse(config[1]).theme.extend;
  assert.equal(theme.colors.accent,'#123456');
  assert.equal(theme.colors.ocean['500'],'#abcdef');
  assert.deepEqual(theme.fontFamily.display,['Roboto','sans-serif']);
  assert.equal(theme.fontFamily.body,'Open Sans, sans-serif');
  assert.match(child, /script-src 'sha256-/);
  assert.match(child, /<script>\s*\/\/ Saved theme/, 'original script is present but remains blocked by CSP');
  const invalid = [
    `<script>tailwind.config = {theme:{extend:{colors:{accent: (globalThis.stolen = true, '#fff')}}}}</script>`,
    `<script>tailwind.config = {theme:{extend:{colors:{accent: 'red; background:url(https://evil.example)'}}}}</script>`,
    `<script>tailwind.config = {theme:{extend:{fontFamily:{display: ['x</script><script>alert(1)</script>']}}}}</script>`,
    `<script>tailwind.config = {theme:{extend:{colors:{__proto__: {polluted:'red'}}}}}</script>`,
    `<script>tailwind.config = {theme:{extend:{colors:{accent: '#fff'}}}}; alert(1)</script>`,
    `<script>tailwind.config = {theme:{extend:{colors:{accent: '#1234567'}}}}</script>`,
    `<script>tailwind.config = {theme:{extend:{spacing:{huge:'20px'}}}}</script>`,
    `<script>window['tail' + 'wind'].config = {theme:{extend:{colors:{accent:'#abc'}}}}</script>`,
    `<script src="https://evil.example/script.js"></script>`,
  ];
  let n = 1;
  for (const h of invalid) {
    n++;
    await DB.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)').bind('project2',n,'edit',doc(h),now).run();
    const r = await unwrap(await publish(req({n}),env,project,'https://example.com'));
    assert.equal(r.status,400, h);
    assert.equal(r.data.error.code,'unsupported_theme');
    assert.match(r.data.error.message,/literal hex colors and font names/);
    assert.equal((await publishedInfo(env,'project2','https://example.com')).n,1, 'rejected version must not replace the published site');
  }
});

test('only the owner can take a site offline and republish at the same URL without losing enquiries or drafts', async () => {
  const DB = database(), env = { DB, BUILD_ENABLED:'1', PUBLISHING_ENABLED:'1', IP_SALT:'test' }, now = Date.now();
  const owner = 'private-owner-token';
  const plan = JSON.stringify({service:'website'});
  const doc = JSON.stringify({title:'Offline test',lang:'en',dir:'ltr',head:'',pages:[{slug:'home',title:'Home',sections:[{id:'contact',label:'Contact',html:'<form><label>Name<input name="name"></label><button>Submit</button></form>'}]}]});
  await DB.prepare('INSERT INTO projects (id, owner_hash, prompt, plan, head_n, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind('project3',await sha256(owner),'site',plan,1,now,now).run();
  await DB.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)').bind('project3',1,'generate',doc,now).run();
  const ctx = { waitUntil() {} };
  const api = (path, token) => worker.fetch(new Request(`https://example.com/api/build/project/project3/${path}`,{method:'POST',headers:{'content-type':'application/json',...(token ? {'x-kb-owner':token} : {})},body:'{}'}),env,ctx);
  assert.equal((await api('unpublish',owner)).status,404,'never-published site has no address');
  const pub = await unwrap(await api('publish',owner));
  assert.equal(pub.status,200); assert.equal(pub.data.active,true);
  const id = pub.data.id;
  const page = await publishedPage(new Request(pub.data.url),env,id);
  const html = await page.text();
  const embedded = JSON.parse(/var pages=(.*?),f=document\.getElementById\('site'\)/s.exec(html)[1]).home;
  assert.match(embedded,/window\.addEventListener\('pointerdown',formField,true\)/);
  assert.match(embedded,/window\.addEventListener\('focusin',formField,true\)/);
  const enquiry = {name:'Customer',email:'person@example.com',message:'Interested'};
  assert.equal((await submitEnquiry(req(enquiry),env,id)).status,201);
  assert.equal((await api('unpublish')).status,403);
  assert.equal((await api('unpublish','incorrect')).status,403);
  assert.equal((await publishedPage(new Request(pub.data.url),env,id)).status,200,'unauthorized requests leave site online');
  const stopped = await unwrap(await api('unpublish',owner));
  assert.equal(stopped.status,200); assert.equal(stopped.data.active,false); assert.equal(stopped.data.url,pub.data.url);
  assert.equal((await publishedPage(new Request(pub.data.url),env,id)).status,404);
  assert.equal((await submitEnquiry(req(enquiry),env,id)).status,404,'an already-open form must not accept data while offline');
  assert.equal((await publishedInfo(env,'project3','https://example.com')).active,false);
  const inbox = await unwrap(await listEnquiries(env,{id:'project3'}));
  assert.equal(inbox.data.enquiries.length,1);
  assert.ok(await DB.prepare('SELECT doc FROM versions WHERE project_id = ? AND n = ?').bind('project3',1).first(),'draft retained');
  assert.equal((await api('unpublish',owner)).status,200,'unpublishing is idempotent');
  const resumed = await unwrap(await api('publish',owner));
  assert.equal(resumed.status,200); assert.equal(resumed.data.active,true);
  assert.equal(resumed.data.id,id); assert.equal(resumed.data.url,pub.data.url);
  assert.equal((await publishedPage(new Request(pub.data.url),env,id)).status,200);
  assert.equal((await submitEnquiry(req(enquiry),env,id)).status,201);
  assert.equal((await unwrap(await listEnquiries(env,{id:'project3'}))).data.enquiries.length,2);
});
