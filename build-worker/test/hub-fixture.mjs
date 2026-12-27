import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/util.js';

export async function hubFixture() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['schema.sql','agent-schema.sql','hub-schema.sql','connection-schema.sql']) {
    const schema = readFileSync(new URL(`../${file}`, import.meta.url),'utf8');
    db.exec(schema); db.exec(schema);
  }
  const DB = { prepare(sql) {
    const make = args => ({
      bind(...next) { return make(next); },
      async first(column) { const row = db.prepare(sql).get(...args); return column ? row?.[column] ?? null : row ?? null; },
      async all() { return {results:db.prepare(sql).all(...args)}; },
      async run() { return {success:true,meta:{changes:Number(db.prepare(sql).run(...args).changes)}}; },
    });
    return make([]);
  }, async batch(items) {
    db.exec('BEGIN');
    try { const rows=[]; for (const item of items) rows.push(await item.run()); db.exec('COMMIT'); return rows; }
    catch(e) { db.exec('ROLLBACK'); throw e; }
  }};
  const env = {DB,AGENTS_ENABLED:'1',BUILD_ENABLED:'1',PUBLISHING_ENABLED:'1',AGENT_MOCK:'1',KB_MOCK:'1',IP_SALT:'fixture',PASS_SECRET:'fixture',DAILY_SPEND_CAP_USD:'5'};
  const now=Date.now();
  for (const [id, owner] of [['project1','owner-one'],['project2','owner-two']]) {
    db.prepare('INSERT INTO projects(id,owner_hash,prompt,title,plan,head_n,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id,await sha256(owner),'A studio website','Cedar Studio',JSON.stringify({service:'website'}),1,now,now);
    db.prepare('INSERT INTO versions(project_id,n,kind,doc,created_at) VALUES(?,?,?,?,?)').run(id,1,'generate',JSON.stringify({title:'Cedar Studio',lang:'en',dir:'ltr',head:'',pages:[{slug:'home',title:'Home',sections:[{id:'home',label:'Studio',html:'<section><h1>Cedar Studio</h1><p>Welcome to Cedar Studio.</p><a href="#kb-contact">Contact us</a></section>'}]}]}),now);
  }
  const pending=[];
  const ctx={waitUntil(p){pending.push(p);}};
  const request=(tail,data,method=data === undefined ? 'GET':'POST',owner='owner-one')=>new Request(`https://example.test/api/build/project/project1/hub/${tail}`,{method,headers:{'content-type':'application/json','x-kb-owner':owner,origin:'https://example.test'},...(data === undefined ? {}:{body:JSON.stringify(data)})});
  return {db,DB,env,ctx,pending,request,project:{id:'project1'},async drain(){while(pending.length) await Promise.all(pending.splice(0));}};
}
