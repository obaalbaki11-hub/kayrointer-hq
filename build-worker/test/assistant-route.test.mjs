import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { sha256 } from '../src/util.js';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    db,
    prepare(sql) { return { bind(...params) { return {
      async first() { return db.prepare(sql).get(...params) || null; },
      async all() { return { results:db.prepare(sql).all(...params) }; },
      async run() { return { meta:{ changes:Number(db.prepare(sql).run(...params).changes) } }; },
    }; } }; },
    async batch(stmts) { db.exec('BEGIN'); try { const values=[]; for (const stmt of stmts) values.push(await stmt.run()); db.exec('COMMIT'); return values; } catch (err) { db.exec('ROLLBACK'); throw err; } },
  };
}
function fixture() {
  const DB=database();
  const env={DB, BUILD_ENABLED:'1', PUBLISHING_ENABLED:'1', KB_MOCK:'1', PASS_SECRET:'local-test-secret', IP_SALT:'local-test-salt', ANON_EDIT_LIMIT:'1'};
  const ctx={ waitUntil() {} };
  async function request(route,{body,headers={},method='POST'}={}) {
    const init={method, headers:{origin:'https://example.com','cf-connecting-ip':'192.0.2.55',...headers}};
    if (method!=='GET') { init.headers['content-type']='application/json'; init.body=JSON.stringify(body || {}); }
    return worker.fetch(new Request(`https://example.com/api/build/${route}`,init),env,ctx);
  }
  return {DB,env,request};
}
async function seedProject(DB,id,owner,plan,doc) {
  const now=Date.now();
  await DB.prepare('INSERT INTO projects (id,owner_hash,prompt,plan,head_n,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .bind(id,await sha256(owner),'An assistant for a bakery',JSON.stringify(plan),1,now,now).run();
  await DB.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)')
    .bind(id,1,'generate',JSON.stringify(doc || {title:'Test',lang:'en',dir:'ltr',head:'',pages:[{slug:'home',title:'Home',sections:[]}]}),now).run();
}
async function events(response) {
  assert.equal(response.headers.get('content-type'),'text/event-stream; charset=utf-8');
  return (await response.text()).split('\n\n').filter(s=>s.startsWith('event: ')).map(s=>{
    const name=/^event: (.+)$/m.exec(s)[1], data=/^data: (.+)$/m.exec(s)[1]; return {name,data:JSON.parse(data)};
  });
}
const val = (events,name)=>events.find(e=>e.name===name)?.data;

test('assistant route checks ownership, project service, input, human pass, and per-edit quota', async () => {
  const {DB,env,request}=fixture(), fp='assistant-device';
  await seedProject(DB,'agentone','owner-token',{service:'ai_agent'});
  await seedProject(DB,'website1','owner-token',{service:'website'});
  const session=await (await request('session',{body:{fp}})).json();
  const valid={'x-kb-owner':'owner-token','x-kb-pass':session.pass};
  const input={fp,message:'What are your opening hours?',history:[]};
  assert.equal((await request('project/absent1/assistant',{body:input,headers:valid})).status,404);
  assert.equal((await request('project/agentone/assistant',{body:input})).status,403);
  assert.equal((await request('project/agentone/assistant',{body:input,headers:{...valid,'x-kb-owner':'wrong'}})).status,403);
  assert.equal((await request('project/website1/assistant',{body:input,headers:valid})).status,400);
  assert.equal((await request('project/agentone/assistant',{body:{...input,message:''},headers:valid})).status,400);
  assert.equal((await request('project/agentone/assistant',{body:input,headers:{'x-kb-owner':'owner-token','x-kb-pass':'invalid'}})).status,401);
  assert.equal(DB.db.prepare('SELECT COUNT(*) n FROM usage_daily WHERE edits > 0').get().n,0,'rejected requests consume nothing');
  const reply=await events(await request('project/agentone/assistant',{body:input,headers:valid}));
  assert.match(val(reply,'delta').text,/mock test response/i);
  assert.equal(val(reply,'done').usage.editsLeft,0);
  assert.equal(DB.db.prepare('SELECT COUNT(*) n FROM ai_calls WHERE project_id = ? AND purpose = ?').get('agentone','assistant').n,1);
  assert.equal((await request('project/agentone/assistant',{body:input,headers:valid})).status,402);
  assert.equal(DB.db.prepare('SELECT COUNT(*) n FROM ai_calls WHERE purpose = ?').get('assistant').n,1,'paywall does not invoke the assistant');
  DB.db.close();
});

test('failed model calls refund both free edits and purchased changes', async () => {
  const {DB,env,request}=fixture(), fp='refund-device', owner='owner-token';
  await seedProject(DB,'agenttwo',owner,{service:'ai_agent'});
  const session=await (await request('session',{body:{fp}})).json(), input={fp,message:'Hello'};
  const headers={'x-kb-owner':owner,'x-kb-pass':session.pass};
  // Without an API key, client creation fails locally before any network call.
  env.KB_MOCK='0';
  const failed=await events(await request('project/agenttwo/assistant',{body:input,headers}));
  assert.ok(val(failed,'error')); assert.equal(val(failed,'done'),undefined);
  assert.equal(DB.db.prepare('SELECT MAX(edits) n FROM usage_daily').get().n,0,'failed free test is refunded');
  env.KB_MOCK='1';
  assert.ok(val(await events(await request('project/agenttwo/assistant',{body:input,headers})),'done'));
  const walletToken='wallet-token-that-is-long-enough';
  await DB.prepare('INSERT INTO wallets (id,token_hash,pack_changes,created_at,updated_at) VALUES (?,?,?,?,?)').bind('wallet1',await sha256(walletToken),1,Date.now(),Date.now()).run();
  const paid={...headers,'x-kb-wallet':walletToken};
  env.KB_MOCK='0';
  const paidFailed=await events(await request('project/agenttwo/assistant',{body:input,headers:paid}));
  assert.ok(val(paidFailed,'error')); assert.equal(DB.db.prepare('SELECT pack_changes FROM wallets WHERE id = ?').get('wallet1').pack_changes,1,'failed paid test is refunded');
  env.KB_MOCK='1';
  assert.ok(val(await events(await request('project/agenttwo/assistant',{body:input,headers:paid})),'done'));
  assert.equal(DB.db.prepare('SELECT pack_changes FROM wallets WHERE id = ?').get('wallet1').pack_changes,0,'successful paid test uses one change');
  DB.db.close();
});

test('an account-linked owner can test an assistant across devices; another account cannot', async () => {
  const {DB,env,request}=fixture(), fp='account-device', now=Date.now();
  env.ACCOUNTS_ENABLED='1'; env.RESEND_KEY='unused-test-key';
  await seedProject(DB,'agentthr','browser-owner',{service:'ai_agent'});
  for (const [id,email] of [['acctone','owner@example.test'],['accttwo','other@example.test']]) await DB.prepare('INSERT INTO kb_accounts (id,email,created_at) VALUES (?,?,?)').bind(id,email,now).run();
  for (const [id,secret] of [['acctone','A'.repeat(32)],['accttwo','B'.repeat(32)]]) await DB.prepare('INSERT INTO kb_sessions (token_hash,account_id,expires_at,created_at) VALUES (?,?,?,?)').bind(await sha256(secret),id,now+60000,now).run();
  await DB.prepare('INSERT INTO kb_account_projects (project_id,account_id,created_at) VALUES (?,?,?)').bind('agentthr','acctone',now).run();
  const session=await (await request('session',{body:{fp}})).json(), input={fp,message:'Hello'};
  const cookie = value => ({cookie:`__Host-kb_session=${value}`,'x-kb-pass':session.pass});
  assert.equal((await request('project/agentthr/assistant',{body:input,headers:cookie('B'.repeat(32))})).status,403);
  const answer=await events(await request('project/agentthr/assistant',{body:input,headers:cookie('A'.repeat(32))}));
  assert.ok(val(answer,'done'));
  DB.db.close();
});

test('incomplete drafts cannot replace a published version; complete and legacy versions remain publishable', async () => {
  const {DB,request}=fixture(), owner='owner-token', now=Date.now();
  const doc={title:'Site',lang:'en',dir:'ltr',head:'',pages:[{slug:'home',title:'Home',sections:[{id:'hero',label:'Hero',html:'<h1>Hello</h1>'}]}]};
  await seedProject(DB,'website2',owner,{service:'website'},{...doc,quality:{status:'complete'}});
  await DB.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)').bind('website2',2,'edit',JSON.stringify({...doc,quality:{status:'incomplete',missing:['services']}}),now).run();
  await DB.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)').bind('website2',3,'edit',JSON.stringify(doc),now).run();
  const headers={'x-kb-owner':owner};
  const good=await request('project/website2/publish',{body:{n:1},headers});
  assert.equal(good.status,200); const published=await good.json();
  const blocked=await request('project/website2/publish',{body:{n:2},headers});
  assert.equal(blocked.status,409); assert.equal((await blocked.json()).error.code,'incomplete');
  const current=DB.db.prepare('SELECT id,version_n FROM publications WHERE project_id = ?').get('website2');
  assert.equal(current.id,published.id); assert.equal(current.version_n,1,'rejection leaves the published site intact');
  const legacy=await request('project/website2/publish',{body:{n:3},headers});
  assert.equal(legacy.status,200); assert.equal((await legacy.json()).n,3,'documents created before quality metadata remain publishable');
  DB.db.close();
});

test('a project question consumes one change credit without creating a version', async () => {
  const {DB,request}=fixture(), fp='question-device', owner='owner-token';
  await seedProject(DB,'question1',owner,{service:'website'});
  const pass=(await (await request('session',{body:{fp}})).json()).pass;
  const response=await events(await request('edit',{body:{project:'question1',fp,prompt:'How could this website better serve customers?'},headers:{'x-kb-owner':owner,'x-kb-pass':pass}}));
  assert.match(val(response,'say').text,/mock project answer/i);
  assert.equal(val(response,'done').version,null);
  assert.equal(val(response,'done').usage.editsLeft,0);
  assert.equal(DB.db.prepare('SELECT head_n FROM projects WHERE id=?').get('question1').head_n,1);
  assert.equal(DB.db.prepare('SELECT COUNT(*) n FROM versions WHERE project_id=?').get('question1').n,1);
  assert.equal((await request('edit',{body:{project:'question1',fp,prompt:'What next?'},headers:{'x-kb-owner':owner,'x-kb-pass':pass}})).status,402);
  DB.db.close();
});

test('a newer version committed during an edit is not overwritten and the edit credit is refunded', async () => {
  const {DB,env,request}=fixture(), fp='conflict-device', owner='owner-token';
  env.KB_MOCK_DELAY='0';
  const original={title:'Garage',lang:'en',dir:'ltr',head:'',pages:[{slug:'home',title:'Home',sections:[{id:'hero',label:'Hero',html:'<h1>Honest car care in Al Quoz, booked in a minute.</h1>'}]}]};
  const newer={...original,title:'Changed elsewhere',pages:[{slug:'home',title:'Home',sections:[{id:'hero',label:'Hero',html:'<h1>Changes from another session</h1>'}]}]};
  await seedProject(DB,'conflict1',owner,{service:'website'},original);
  const pass=(await (await request('session',{body:{fp}})).json()).pass;
  const prepare=DB.prepare.bind(DB); let injected=false;
  DB.prepare=(sql) => {
    const statement=prepare(sql);
    if (sql !== 'SELECT head_n FROM projects WHERE id = ?') return statement;
    return {bind(...args) { const bound=statement.bind(...args); return {...bound, async first() {
      if (!injected) {
        injected=true; const now=Date.now();
        DB.db.prepare('INSERT INTO versions (project_id,n,kind,doc,created_at) VALUES (?,?,?,?,?)').run('conflict1',2,'manual',JSON.stringify(newer),now);
        DB.db.prepare('UPDATE projects SET head_n=?,title=?,updated_at=? WHERE id=?').run(2,newer.title,now,'conflict1');
      }
      return bound.first();
    }}; }};
  };
  const reply=await events(await request('edit',{body:{project:'conflict1',fp,prompt:'Make the hero headline shorter'},headers:{'x-kb-owner':owner,'x-kb-pass':pass}}));
  assert.ok(injected,'a separate session committed version 2 before this edit saved');
  assert.equal(val(reply,'error').code,'conflict');
  assert.equal(val(reply,'done'),undefined);
  assert.equal(DB.db.prepare('SELECT head_n FROM projects WHERE id=?').get('conflict1').head_n,2);
  const versions=DB.db.prepare('SELECT n,doc FROM versions WHERE project_id=? ORDER BY n').all('conflict1');
  assert.equal(versions.length,2); assert.deepEqual(JSON.parse(versions[1].doc),newer);
  assert.equal(DB.db.prepare('SELECT MAX(edits) n FROM usage_daily').get().n,0,'conflicted edit refunded');
  DB.db.close();
});
