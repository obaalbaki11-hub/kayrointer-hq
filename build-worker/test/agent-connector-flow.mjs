/* Actual HTTP verification against the isolated review Worker only.
 * Reads a private seed-state file; never prints or copies its owner credential.
 * Actual public GitHub reads + the configured agent model; no message is sent.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const BASE=(process.env.BASE || 'http://127.0.0.1:8799').replace(/\/$/,'');
assert.ok(['localhost','127.0.0.1'].includes(new URL(BASE).hostname),'Only an isolated loopback review Worker is allowed.');
assert.ok(process.env.AGENT_FLOW_STATE,'Set AGENT_FLOW_STATE to the private seed-state file.');
const state=JSON.parse(readFileSync(process.env.AGENT_FLOW_STATE,'utf8'));
const projectId=state.project?.id,owner=state.owner;
assert.ok(projectId && owner && state.enquiry_id,'Seed state needs project, owner, and a persisted enquiry.');
const progressPath=process.env.AGENT_CONNECTOR_STATE || (process.env.AGENT_CONNECTOR_REPORT ? process.env.AGENT_CONNECTOR_REPORT+'.state.json' : null);
const progress=progressPath && existsSync(progressPath) ? JSON.parse(readFileSync(progressPath,'utf8')) : {project_id:projectId};
assert.equal(progress.project_id,projectId,'Verifier checkpoint belongs to another project.');
function saveProgress(values){Object.assign(progress,values);if(progressPath)writeFileSync(progressPath,JSON.stringify(progress,null,2)+'\n',{mode:0o600});}
const prefix=`project/${projectId}/hub`,coreTools=['enquiries.read','knowledge.read','drafts.create','tasks.create'];
async function call(path,data,expected=200) {
  let response;
  try { response=await fetch(`${BASE}/api/build/${path}`,{method:data===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{'content-type':'application/json',origin:BASE,'x-kb-owner':owner},...(data===undefined?{}:{body:JSON.stringify(data)})}); }
  catch(error) { throw new Error(`${path}: ${error.name || 'NetworkError'}; no endpoint result received. Resume with the same verifier checkpoint.`); }
  const result=await response.json();
  assert.equal(response.status,expected,`${path}: HTTP ${response.status} ${result.error?.code || ''} ${result.error?.message || ''}`);
  return result;
}
const sourceList=await call(`project/${projectId}/enquiries`);
const enquiry=sourceList.enquiries.find(x=>x.id===state.enquiry_id);
assert.ok(enquiry,'Existing published-website enquiry must be present.');
assert.equal(enquiry.status,'new','This verification must start with an uncontacted enquiry.');
const connection=progress.connection_id
  ? (await call(`${prefix}/connections`)).connections.find(x=>x.id===progress.connection_id)
  : (await call(`${prefix}/connections`,{provider:'github',repository:'cloudflare/workers-sdk'},201)).connection;
assert.ok(connection,'Checkpoint connection no longer exists.');saveProgress({connection_id:connection.id});
assert.equal(connection.status,'healthy');assert.equal(connection.credential_kind,'public');assert.equal(connection.scope,'github.issues.read');
const agent=progress.agent_id ? (await call(`${prefix}/agents/${progress.agent_id}`)).agent : (await call(`${prefix}/agents`,{
  name:'GitHub context · internal enquiry review',template:'enquiry_digest',trigger:'manual',enabled:true,approval_required:false,
  tools:[...coreTools,'github.issues.read'],connection_id:connection.id,
  instructions:'Prepare a useful internal review of this customer enquiry using the approved business facts. The connected public GitHub repository is unrelated unless the enquiry explicitly discusses it; do not introduce irrelevant GitHub reports or treat them as business facts. Identify unanswered booking details for the owner. Never contact the customer.',
},201)).agent;
saveProgress({agent_id:agent.id});
const requestId=progress.request_id || `github_http_${crypto.randomUUID().replaceAll('-','')}`;saveProgress({request_id:requestId});
const {run}=await call(`${prefix}/runs`,{agent_id:agent.id,enquiry_id:state.enquiry_id,request_id:requestId},202);saveProgress({run_id:run.id});
async function settled(id) {
  let detail;
  for(let n=0;n<100;n++) {
    detail=await call(`${prefix}/runs/${id}`);
    if(['completed','blocked','canceled','awaiting_approval'].includes(detail.run.status))return detail;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  throw new Error(`Run ${id} did not settle; last status ${detail?.run.status}.`);
}
const detail=await settled(run.id);
assert.equal(detail.run.status,'completed',`Connected review blocked: ${detail.run.reason || detail.run.status}`);
assert.equal(detail.run.mode,process.env.EXPECT_MODEL_MODE || 'real_model','Do not label a fixture proposal as real-model verified.');
assert.ok(detail.run.verified_at);assert.equal(detail.drafts.length,1);assert.equal(detail.tasks.length,1);
const draft=(await call(`${prefix}/drafts/${detail.drafts[0].id}`)).draft;
const task=(await call(`${prefix}/tasks/${detail.tasks[0].id}`)).task;
assert.equal(draft.run_id,run.id);assert.equal(task.run_id,run.id);assert.equal(draft.enquiry_id,state.enquiry_id);assert.equal(task.enquiry_id,state.enquiry_id);
assert.equal(draft.status,'draft');assert.match(draft.subject,/Enquiry review/);assert.match(task.body,/No message has been sent/);
assert.ok(draft.sources.some(x=>x.kind==='enquiry' && x.record_id===state.enquiry_id));
assert.ok(draft.sources.some(x=>x.kind==='knowledge' && x.revision===state.knowledge_revision));
assert.match(draft.body,/AED 650/,'Internal triage must retain the relevant approved portrait price.');
assert.ok(draft.sources.some(x=>x.kind==='fact'),'Internal triage needs useful approved evidence.');
assert.ok(!draft.sources.some(x=>x.kind==='github_issue'),'Unrelated software repository issues must not be quoted as an answer to this portrait enquiry.');
const fetched=detail.context?.github;
assert.ok(fetched?.read?.id,'Run context must identify its persisted GitHub snapshot.');
assert.equal(fetched.connection.id,connection.id);assert.equal(fetched.repository.full_name,'cloudflare/workers-sdk');
const readPath=`${prefix}/connections/${connection.id}/reads/${fetched.read.id}`;
const saved=(await call(readPath)).read;
assert.equal(saved.id,fetched.read.id);assert.equal(saved.connection_id,connection.id);assert.equal(saved.external_writes,false);assert.equal(saved.issue_count,saved.issues.length);
assert.ok(saved.source_refs.some(x=>x.kind==='github_repository' && x.url==='https://github.com/cloudflare/workers-sdk'));
assert.ok(saved.issue_count>0,'Public integration fixture expects actual open issue records.');
const history=(await call(`${prefix}/connections/${connection.id}/reads`)).reads;
assert.equal(history.filter(x=>x.id===saved.id).length,1);
const links=detail.sources.filter(x=>x.kind==='github_issue' && x.read_id===saved.id);
assert.ok(links.length>0,'Run history must link the persisted external issue sources.');
for(const source of links.slice(0,3)) {
  assert.equal(source.authority,'external_report');
  assert.equal(source.href,`/api/build/${readPath}`);
  assert.equal((await call(source.href.slice('/api/build/'.length))).read.id,saved.id);
}
const repeated=await call(`${prefix}/runs`,{agent_id:agent.id,enquiry_id:state.enquiry_id,request_id:requestId},202);
assert.equal(repeated.run.id,run.id,'HTTP retry must return the same durable run.');
assert.equal((await call(`${prefix}/connections/${connection.id}/reads`)).reads.length,1,'HTTP retry must not produce duplicate external snapshots.');
const refreshed=await call(`${prefix}/runs/${run.id}`);assert.equal(refreshed.drafts.length,1);assert.equal(refreshed.tasks.length,1);
assert.equal((await call(`project/${projectId}/enquiries`)).enquiries.find(x=>x.id===state.enquiry_id).status,'new');

// Use a separate read-only connection so the completed example remains runnable
// for review while revocation is also proved through the actual Worker routes.
const probe=progress.probe_connection_id ? (await call(`${prefix}/connections`)).connections.find(x=>x.id===progress.probe_connection_id) : (await call(`${prefix}/connections`,{provider:'github',repository:'cloudflare/workers-sdk'},201)).connection;
assert.ok(probe);saveProgress({probe_connection_id:probe.id});
const probeAgent=progress.probe_agent_id ? (await call(`${prefix}/agents/${progress.probe_agent_id}`)).agent : (await call(`${prefix}/agents`,{name:'Revocation verification',template:'enquiry_digest',trigger:'manual',enabled:true,tools:[...coreTools,'github.issues.read'],connection_id:probe.id},201)).agent;saveProgress({probe_agent_id:probeAgent.id});
assert.equal((await call(`${prefix}/connections/${probe.id}/revoke`,{})).connection.status,'revoked');
const probeRequest=progress.probe_request_id || `revoked_${crypto.randomUUID().replaceAll('-','')}`;saveProgress({probe_request_id:probeRequest});
const blockedRun=progress.probe_run_id ? (await call(`${prefix}/runs/${progress.probe_run_id}`)).run : (await call(`${prefix}/runs`,{agent_id:probeAgent.id,enquiry_id:state.enquiry_id,request_id:probeRequest},202)).run;saveProgress({probe_run_id:blockedRun.id});
const blocked=await settled(blockedRun.id);assert.equal(blocked.run.status,'blocked');assert.match(blocked.run.reason,/revoked|unavailable/i);
assert.equal(blocked.run.proposal,null);assert.equal(blocked.drafts.length,0);assert.equal(blocked.tasks.length,0);
assert.equal((await call(`${prefix}/connections/${probe.id}/reads`)).reads.length,0);
if(probeAgent.enabled)await call(`${prefix}/agents/${probeAgent.id}`,{expected_version:probeAgent.version,enabled:false,tools:coreTools,connection_id:null});
const report={
  verification:'live_http_connected_internal_review',model_mode:detail.run.mode,external_integration:'live public GitHub HTTPS via isolated Worker',
  storage:'isolated local D1 persisted records reread through authenticated HTTP',project_id:projectId,agent_id:agent.id,
  run:{id:run.id,status:detail.run.status,verified_at:detail.run.verified_at,href:detail.run.href},
  connection:{id:connection.id,repository:connection.repository,status:connection.status,scope:connection.scope,credential_kind:'public'},
  saved_read:{id:saved.id,issue_count:saved.issue_count,truncated:saved.truncated,checked_at:saved.checked_at,href:`/api/build/${readPath}`,source_links:links.slice(0,3).map(({id,kind,href,url,authority})=>({id,kind,href,url,authority}))},
  outputs:{draft_id:draft.id,draft_status:draft.status,task_id:task.id,task_status:task.status,source_ids:draft.sources.map(x=>x.id),approved_price_preserved:true,unrelated_issue_claims:false},
  retry_verified:{same_run:true,snapshot_count:history.length,draft_count:refreshed.drafts.length,task_count:refreshed.tasks.length},
  revocation_verified:{connection_id:probe.id,run_id:blocked.run.id,status:blocked.run.status,proposal_created:false,outputs_created:0,source_reads_created:0},
  customer_contacted:false,external_writes:false,checked_at:new Date().toISOString(),
};
if(process.env.AGENT_CONNECTOR_REPORT)writeFileSync(process.env.AGENT_CONNECTOR_REPORT,JSON.stringify(report,null,2)+'\n',{mode:0o600});
console.log(JSON.stringify(report));
