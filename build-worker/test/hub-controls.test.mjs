import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hubFixture } from './hub-fixture.mjs';
import { controlRoute, nextDaily, localDay, validateSchedule } from '../src/hub-controls.js';

test('daily schedules use IANA local time and skip nonexistent DST time',()=>{
  const winter=nextDaily('09:00','Asia/Beirut',Date.parse('2026-12-27T05:00:00Z'));
  assert.equal(new Date(winter).toISOString(),'2026-12-27T07:00:00.000Z');
  const spring=nextDaily('02:30','America/New_York',Date.parse('2026-03-08T05:00:00Z'));
  assert.equal(new Date(spring).toISOString(),'2026-03-09T06:30:00.000Z');
  const fall=nextDaily('01:30','America/New_York',Date.parse('2026-11-01T05:30:00Z'),'2026-11-01');
  assert.equal(new Date(fall).toISOString(),'2026-11-02T06:30:00.000Z');
  assert.equal(localDay('Asia/Beirut',winter),'2026-12-27');
  assert.throws(()=>validateSchedule({time:'25:00',timezone:'UTC',enabled:true}));
  assert.throws(()=>validateSchedule({time:'09:00',timezone:'Invented/Zone',enabled:true}));
});

test('memory is project scoped, optimistic, editable and removed from retrieval on delete',async()=>{
  const f=await hubFixture(), route=(tail,data,method)=>controlRoute(f.request(tail,data,method),f.env,f.project,tail.split('?')[0]);
  const created=await route('memory',{key:'Tone',value:'Use a warm and concise tone',agent_id:null});
  assert.equal(created.status,201);
  const {memory}=await created.json();
  assert.equal(memory.revision,1);
  assert.equal((await route('memory',{key:'Tone',value:'duplicate'})).status,409);
  assert.equal((await route(`memory/${memory.id}`,{key:'Tone',value:'Short',expected_revision:99})).status,409);
  assert.equal((await route(`memory/${memory.id}`,{key:'Tone',value:'Short',expected_revision:1})).status,200);
  const other=await controlRoute(f.request(`memory/${memory.id}`),f.env,{id:'project2'},`memory/${memory.id}`);
  assert.equal(other.status,404);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM kb_agent_memory_history').get().n,2);
  assert.equal((await route(`memory/${memory.id}?revision=1`,undefined,'DELETE')).status,409);
  assert.equal((await route(`memory/${memory.id}?revision=2`,undefined,'DELETE')).status,200);
  assert.equal((await (await route('memory')).json()).memories.length,0);
  f.db.close();
});

test('schedule changes validate project ownership, timezone and stale revisions',async()=>{
  const f=await hubFixture();
  f.db.prepare('INSERT INTO kb_agents(id,project_id,name,version,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('agentone','project1','Enquiries',1,1,1,1);
  const route=(tail,data)=>controlRoute(f.request(tail,data),f.env,f.project,tail);
  const data={agent_id:'agentone',time:'09:00',timezone:'Asia/Beirut',enabled:true};
  const response=await route('schedules',data), {schedule}=await response.json();
  assert.equal(response.status,201);
  assert.equal(schedule.enabled,true);
  assert.equal('lease_token' in schedule,false);
  assert.ok(schedule.next_run_at > Date.now());
  assert.equal((await route(`schedules/${schedule.id}`,{...data,enabled:false,expected_revision:1})).status,200);
  assert.equal((await route(`schedules/${schedule.id}`,{...data,expected_revision:1})).status,409);
  await assert.rejects(()=>controlRoute(f.request('schedules',data),f.env,{id:'project2'},'schedules'),/this project/);
  f.db.close();
});

// Inject a concurrent database change between a read and its following mutation.
function intercept(env, predicate, method, action) {
  const original=env.DB.prepare.bind(env.DB);
  env.DB.prepare=sql=>{
    const wrap=stmt=>({
      ...stmt,
      bind(...args){return wrap(stmt.bind(...args));},
      async [method](...args){
        const result=await stmt[method](...args);
        if(predicate(sql))await action(sql,result);
        return result;
      },
    });
    return wrap(original(sql));
  };
  return ()=>{env.DB.prepare=original;};
}
function seedScheduled(f) {
  const now=Date.parse('2026-12-27T07:00:00Z');
  const definition={name:'Enquiries',template:'enquiry_reply',instructions:'',enabled:true,trigger:'schedule',approval_required:false,tools:['enquiries.read','knowledge.read','drafts.create','tasks.create']};
  f.db.prepare('INSERT INTO kb_agents(id,project_id,name,version,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('agentone','project1','Enquiries',1,1,now,now);
  f.db.prepare('INSERT INTO kb_agent_versions(agent_id,project_id,version,definition,created_at) VALUES(?,?,?,?,?)').run('agentone','project1',1,JSON.stringify(definition),now);
  f.db.prepare('INSERT INTO enquiries(id,project_id,name,email,phone,message,ip_hash,created_at) VALUES(?,?,?,?,?,?,?,?)').run('enquiry1','project1','Customer','customer@example.test','','Studio visit','test',now);
  f.db.prepare('INSERT INTO kb_agent_schedules(id,project_id,agent_id,time,timezone,enabled,next_run_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run('schedule1','project1','agentone','09:00','Asia/Beirut',1,now,now,now);
  return now;
}

test('memory history preserves exact revisions and a deletion tombstone while excluding other projects',async()=>{
  const f=await hubFixture(),route=(tail,data,method)=>controlRoute(f.request(tail,data,method),f.env,f.project,tail.split('?')[0]);
  const {memory}=await(await route('memory',{key:'Tone',value:'Original confirmed wording'})).json();
  await route(`memory/${memory.id}`,{key:'Tone',value:'Updated approved wording',expected_revision:1});
  await route(`memory/${memory.id}?revision=2`,undefined,'DELETE');
  const versions=await(await route(`memory/${memory.id}/history`)).json();
  assert.deepEqual(versions.history.map(x=>x.revision),[3,2,1]);assert.equal(versions.history[0].deleted,true);
  const exact=await(await route(`memory/${memory.id}/history?revision=1`)).json();assert.equal(exact.history[0].value,'Original confirmed wording');
  assert.equal((await controlRoute(f.request(`memory/${memory.id}/history`),f.env,{id:'project2'},`memory/${memory.id}/history`)).status,404);
  f.db.close();
});

test('memory and schedule limits are atomic when another request wins after a count check',async()=>{
  const f=await hubFixture();
  const insertMemory=f.db.prepare('INSERT INTO kb_agent_memory(id,project_id,key,value,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?)');
  for(let i=0;i<99;i++)insertMemory.run(`memory${i}`,'project1',`key${i}`,'value',1,1,1);
  const restore=intercept(f.env,sql=>sql==='SELECT COUNT(*) AS n FROM kb_agent_memory WHERE project_id = ?','first',()=>insertMemory.run('winner','project1','winner','value',1,1,1));
  const response=await controlRoute(f.request('memory',{key:'Last',value:'value'}),f.env,f.project,'memory');restore();
  assert.equal(response.status,409);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kb_agent_memory').get().n,100);
  seedScheduled(f);
  const insertSchedule=f.db.prepare('INSERT INTO kb_agent_schedules(id,project_id,agent_id,time,timezone,next_run_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)');
  for(let i=0;i<18;i++)insertSchedule.run(`schedule${i+2}`,'project1','agentone','09:00','UTC',1,1,1);
  const restore2=intercept(f.env,sql=>sql==='SELECT COUNT(*) AS n FROM kb_agent_schedules WHERE project_id=?','first',()=>insertSchedule.run('schedulewinner','project1','agentone','09:00','UTC',1,1,1));
  const scheduled=await controlRoute(f.request('schedules',{agent_id:'agentone',time:'09:00',timezone:'UTC',enabled:true}),f.env,f.project,'schedules');restore2();
  assert.equal(scheduled.status,409);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kb_agent_schedules').get().n,20);f.db.close();
});

test('concurrent memory rename collision returns a conflict without corrupting history',async()=>{
  const f=await hubFixture(),create=await controlRoute(f.request('memory',{key:'Before',value:'one'}),f.env,f.project,'memory'),{memory}=await create.json();
  const restore=intercept(f.env,sql=>sql.startsWith('SELECT id FROM kb_agent_memory WHERE'),'first',()=>{
    f.db.prepare('INSERT INTO kb_agent_memory(id,project_id,key,value,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run('competing','project1','After','other value',1,1,1);
  });
  const output=await controlRoute(f.request(`memory/${memory.id}`,{key:'After',value:'two',expected_revision:1}),f.env,f.project,`memory/${memory.id}`);restore();
  assert.equal(output.status,409);assert.equal(f.db.prepare('SELECT key FROM kb_agent_memory WHERE id=?').get(memory.id).key,'Before');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kb_agent_memory_history').get().n,1);f.db.close();
});

test('schedule recovery reuses its durable dispatch and never selects another enquiry after interrupted completion',async()=>{
  const {tickSchedules}=await import('../src/hub-controls.js');
  const f=await hubFixture(),now=seedScheduled(f);
  const original=f.DB.prepare.bind(f.DB);let failed=false;
  f.DB.prepare=sql=>{
    const stmt=original(sql);if(!sql.startsWith('UPDATE kb_agent_schedule_dispatches SET run_id'))return stmt;
    const wrap=item=>({...item,bind(...args){return wrap(item.bind(...args));},async run(){if(!failed){failed=true;throw new Error('Interrupted before recording dispatch completion');}return item.run();}});return wrap(stmt);
  };
  await tickSchedules(f.env,now);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kb_agent_runs').get().n,1);
  assert.equal(f.db.prepare('SELECT next_run_at FROM kb_agent_schedules').get().next_run_at,now);
  await tickSchedules(f.env,now+61000);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kb_agent_runs').get().n,1);const dispatch=f.db.prepare('SELECT * FROM kb_agent_schedule_dispatches').get();assert.equal(dispatch.status,'queued');assert.equal(dispatch.attempts,2);assert.ok(dispatch.run_id);
  assert.ok(f.db.prepare('SELECT next_run_at FROM kb_agent_schedules').get().next_run_at>now+61000);f.db.close();
});

test('schedule dispatch retries at most three times and exposes the blocked outcome',async()=>{
  const {tickSchedules}=await import('../src/hub-controls.js');const f=await hubFixture(),now=seedScheduled(f);
  const original=f.DB.prepare.bind(f.DB);let failures=0;
  f.DB.prepare=sql=>{
    const stmt=original(sql);if(!sql.startsWith('INSERT OR IGNORE INTO kb_agent_runs'))return stmt;
    const wrap=item=>({...item,bind(...args){return wrap(item.bind(...args));},async run(){failures++;throw new Error('Temporary storage error');}});return wrap(stmt);
  };
  for(let i=0;i<4;i++)await tickSchedules(f.env,now+i*61000);
  assert.equal(failures,3);const schedule=f.db.prepare('SELECT * FROM kb_agent_schedules').get();assert.match(schedule.last_status,/^blocked:/);assert.equal(schedule.enabled,0);assert.ok(schedule.next_run_at>now+3*61000);
  const dispatch=f.db.prepare('SELECT * FROM kb_agent_schedule_dispatches').get();assert.equal(dispatch.attempts,3);assert.match(dispatch.status,/^blocked:/);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kb_agent_runs').get().n,0);f.db.close();
});

test('disabling a schedule between its read check and enqueue atomically prevents the run',async()=>{
  const {tickSchedules}=await import('../src/hub-controls.js');const f=await hubFixture(),now=seedScheduled(f);
  const restore=intercept(f.env,sql=>sql==='SELECT id FROM kb_agent_schedules WHERE id=? AND enabled=1 AND revision=? AND lease_token=?','first',()=>{
    f.db.prepare('UPDATE kb_agent_schedules SET enabled=0,revision=revision+1,lease_token=NULL,lease_until=NULL WHERE id=?').run('schedule1');
  });
  await tickSchedules(f.env,now);restore();
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM kb_agent_runs').get().n,0);
  assert.equal(f.db.prepare('SELECT enabled FROM kb_agent_schedules').get().enabled,0);f.db.close();
});
