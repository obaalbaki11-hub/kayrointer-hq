/* HTTP checkpoint recovery across an externally restarted, isolated review Worker.
 * Prepare: AGENT_FLOW_STATE=/private/seed.json AGENT_RECOVERY_STATE=/private/recovery.json node test/agent-recovery-flow.mjs prepare
 * Restart that exact Worker process with its existing local D1 persistence, then run verify.
 * State contains the browser owner capability; it must remain outside the repository.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const mode=process.argv[2];
assert.ok(['prepare','verify'].includes(mode),'Choose prepare or verify.');
const BASE=(process.env.BASE || 'http://127.0.0.1:8799').replace(/\/$/,'');
const origin=new URL(BASE);
assert.ok(['localhost','127.0.0.1'].includes(origin.hostname),'This test only writes to a loopback review Worker.');
assert.ok(!origin.username && !origin.password && origin.pathname==='/' && !origin.search && !origin.hash,'BASE must be a loopback origin.');
const repository=realpathSync(fileURLToPath(new URL('../..',import.meta.url)));
function privatePath(value,label) {
  assert.ok(value,`${label} is required.`);
  const candidate=resolve(value), resolved=resolve(realpathSync(dirname(candidate)),candidate.split('/').at(-1));
  const rel=relative(repository,resolved);
  assert.ok(rel && (rel.startsWith('..'+ '/') || isAbsolute(rel)),`${label} must be outside the repository.`);
  return resolved;
}
const recoveryPath=privatePath(process.env.AGENT_RECOVERY_STATE,'AGENT_RECOVERY_STATE');
const reportPath=process.env.AGENT_RECOVERY_REPORT ? resolve(process.env.AGENT_RECOVERY_REPORT) : null;
assert.notEqual(reportPath,recoveryPath,'The sanitized report must not overwrite private state.');
let state;
if(mode==='prepare') {
  assert.ok(!existsSync(recoveryPath),'Recovery state already exists; verify it or choose a fresh private path.');
  const seedPath=privatePath(process.env.AGENT_FLOW_STATE,'AGENT_FLOW_STATE');
  assert.notEqual(seedPath,recoveryPath,'Recovery state must not overwrite the seed state.');
  const seed=JSON.parse(readFileSync(seedPath,'utf8'));
  assert.ok(seed.owner && seed.project?.id && seed.enquiry_id,'The seed must come from agent-flow.mjs.');
  state={owner:seed.owner,project_id:seed.project.id,enquiry_id:seed.enquiry_id,base:BASE};
} else {
  state=JSON.parse(readFileSync(recoveryPath,'utf8'));
  assert.equal(state.base,BASE,'Verify against the same review Worker origin.');
}
const prefix=`project/${state.project_id}/hub`;
async function call(path,value) {
  const response=await fetch(`${BASE}/api/build/${path}`,{
    method:value===undefined?'GET':'POST',headers:{'content-type':'application/json',origin:BASE,'x-kb-owner':state.owner},
    ...(value===undefined?{}:{body:JSON.stringify(value)}),signal:AbortSignal.timeout(15000),
  });
  const data=await response.json();
  assert.ok(response.ok,`${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
async function detail() { return call(`${prefix}/runs/${state.run_id}`); }
async function waitFor(status) {
  for(let i=0;i<90;i++) {
    const saved=await detail();
    if(saved.run.status===status)return saved;
    assert.ok(!['completed','blocked','canceled','awaiting_approval'].includes(saved.run.status),`Run stopped at ${saved.run.status}: ${saved.run.reason || ''}`);
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.fail(`The run did not reach ${status} in 90 seconds.`);
}
function unchanged(saved) {
  assert.equal(saved.run.mode,'real_model','This recovery proof requires a real Anthropic proposal.');
  assert.equal(saved.run.attempts,1,'Recovery must not make another model attempt.');
  assert.deepEqual(saved.run.proposal,state.proposal,'The saved validated proposal must remain unchanged.');
  assert.equal(saved.run.accounted_at,state.accounted_at,'Recovery must retain the original model accounting receipt.');
  assert.equal(saved.events.filter(event=>event.kind==='proposal_saved').length,1,'There must be exactly one proposal checkpoint.');
}
let report;
if(mode==='prepare') {
  const config=await call('config');assert.equal(config.features.agents,true);
  const {agent}=await call(`${prefix}/agents`,{name:'Checkpoint recovery review',template:'enquiry_reply',trigger:'manual',approval_required:true,instructions:'Use approved facts and leave unavailable details as questions.'});
  state.agent_id=agent.id;
  const {run}=await call(`${prefix}/runs`,{agent_id:agent.id,enquiry_id:state.enquiry_id,request_id:`recovery_${crypto.randomUUID().replaceAll('-','')}`});
  state.run_id=run.id;
  const saved=await waitFor('awaiting_approval');
  assert.equal(saved.run.mode,'real_model','Start the review Worker with AGENT_MOCK=0 for this proof.');
  assert.equal(saved.run.attempts,1);assert.ok(saved.run.proposal);assert.ok(saved.run.accounted_at);
  assert.equal(saved.drafts.length,0);assert.equal(saved.tasks.length,0);
  Object.assign(state,{proposal:saved.run.proposal,accounted_at:saved.run.accounted_at,prepared_at:new Date().toISOString()});
  unchanged(saved);
  writeFileSync(recoveryPath,JSON.stringify(state,null,2)+'\n',{mode:0o600,flag:'wx'});
  report={verification:'approval_checkpoint_prepared',project_id:state.project_id,agent_id:state.agent_id,run_id:state.run_id,status:saved.run.status,mode:saved.run.mode,attempts:saved.run.attempts,accounted_at:state.accounted_at,proposal:saved.run.proposal,draft_count:0,task_count:0,customer_contacted:false,prepared_at:state.prepared_at,next_step:'Restart the exact review Worker process with the same local D1 persistence, then run verify.'};
} else {
  const held=await detail();
  assert.equal(held.run.status,'awaiting_approval','Approval must still be pending after the external Worker restart.');
  unchanged(held);assert.equal(held.drafts.length,0);assert.equal(held.tasks.length,0);
  await call(`${prefix}/runs/${state.run_id}/approve`,{decision:'approve'});
  const saved=await waitFor('completed');unchanged(saved);assert.ok(saved.run.verified_at);
  assert.equal(saved.drafts.length,1);assert.equal(saved.tasks.length,1);
  const draft=(await call(`${prefix}/drafts/${saved.drafts[0].id}`)).draft;
  const task=(await call(`${prefix}/tasks/${saved.tasks[0].id}`)).task;
  assert.equal(draft.run_id,state.run_id);assert.equal(task.run_id,state.run_id);assert.equal(draft.status,'draft');
  assert.ok(draft.sources.some(source=>source.kind==='enquiry' && source.record_id===state.enquiry_id));
  assert.ok(draft.sources.some(source=>source.kind==='knowledge'));
  const allDrafts=(await call(`${prefix}/drafts`)).drafts,allTasks=(await call(`${prefix}/tasks`)).tasks;
  assert.equal(allDrafts.filter(record=>record.run_id===state.run_id).length,1);
  assert.equal(allTasks.filter(record=>record.run_id===state.run_id).length,1);
  const enquiry=(await call(`project/${state.project_id}/enquiries`)).enquiries.find(record=>record.id===state.enquiry_id);
  assert.ok(enquiry);assert.equal(enquiry.status,'new','Saving the draft must never mark the customer contacted.');
  report={verification:'approval_checkpoint_resumed_after_external_worker_restart',project_id:state.project_id,agent_id:state.agent_id,run_id:state.run_id,status:saved.run.status,mode:saved.run.mode,attempts:saved.run.attempts,continuation_attempts:saved.run.continuation_attempts,accounted_at:saved.run.accounted_at,proposal_unchanged:true,accounting_timestamp_unchanged:true,draft_count:1,task_count:1,draft,task,events:saved.events,customer_contacted:false,prepared_at:state.prepared_at,verified_at:new Date().toISOString()};
}
if(reportPath)writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({verification:report.verification,project_id:state.project_id,run_id:state.run_id,status:report.status,mode:report.mode,attempts:report.attempts,draft_count:report.draft_count,task_count:report.task_count,customer_contacted:false}));
