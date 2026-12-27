/* Full HTTP path: builder -> published website -> enquiry -> durable agent -> verified records.
 * Run only against the isolated review Worker. Site content and enquiry are explicitly test data.
 * AGENT_MOCK on the server determines whether the proposal uses a fixture or Anthropic.
 */
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
const BASE=process.env.BASE || 'http://127.0.0.1:8799';
if (!['localhost','127.0.0.1'].includes(new URL(BASE).hostname)) throw new Error('This test only writes to a loopback review Worker.');
let owner='',projectId='';
const headers=()=>({'content-type':'application/json',origin:BASE,...(owner?{'x-kb-owner':owner}:{})});
async function call(path,data,extra={}) {
  const r=await fetch(`${BASE}/api/build/${path}`,{method:data===undefined?'GET':'POST',headers:{...headers(),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const v=await r.json(); assert.ok(r.ok,`${path}: ${r.status} ${JSON.stringify(v)}`); return v;
}
let state;
if(process.env.VERIFY_STATE) {
  state=JSON.parse(readFileSync(process.env.VERIFY_STATE,'utf8')); owner=state.owner;projectId=state.project.id;
} else {
  const config=await call('config');assert.equal(config.features.agents,true);assert.equal(config.mock,true,'Test website generation must remain fixture-only.');
  const r=await fetch(`${BASE}/api/build/generate`,{method:'POST',headers:{...headers(),'x-kb-admin':process.env.ADMIN_TOKEN || 'local-review-admin'},body:JSON.stringify({prompt:'A website for Cedar Studio photography in Beirut. Add a clear contact enquiry form.',fp:`agentflow${crypto.randomUUID().replaceAll('-','')}`})});
  const text=await r.text();
  const events=text.split('\n\n').map(chunk=>{const name=/^event: (.+)$/m.exec(chunk)?.[1],value=/^data: (.+)$/m.exec(chunk)?.[1];return name&&value?{name,data:JSON.parse(value)}:null;}).filter(Boolean);
  const project=events.find(e=>e.name==='project')?.data,done=events.find(e=>e.name==='done')?.data;
  assert.ok(project?.id && project?.owner && done?.version,'Builder did not create a saved website.');
  projectId=project.id;owner=project.owner;
  const knowledge=await call(`project/${projectId}/knowledge`,{expected_revision:0,facts:[{key:'Portrait pricing',value:'A portrait session costs AED 650 and includes 12 edited photographs.'},{key:'Cancellation policy',value:'Cancel at least 48 hours before your session for a full refund.'},{key:'Booking policy',value:'The studio team must confirm requested dates and times.'}],notes:'',sources:[],decisions:[]});
  const publication=await call(`project/${projectId}/publish`,{n:done.version.n});
  const page=await fetch(publication.url);assert.equal(page.status,200);assert.match(await page.text(),/id="enquiry"/);
  const {agent}=await call(`project/${projectId}/hub/agents`,{name:'Cedar enquiry assistant',template:'enquiry_reply',trigger:'new_enquiry',instructions:'Answer from approved business facts, preserve availability uncertainty, and prepare the owner to follow up.',approval_required:false});
  const enquiry={name:'Review Customer',email:'review@example.test',phone:'',message:'How much does a portrait session cost, and can I book Friday at 3pm?',request_id:`review_${crypto.randomUUID().replaceAll('-','')}`};
  await call(`public/${publication.id}/enquiry`,enquiry,{'x-kb-owner':''});
  await call(`public/${publication.id}/enquiry`,enquiry,{'x-kb-owner':''});
  const source=(await call(`project/${projectId}/enquiries`)).enquiries;
  assert.equal(source.length,1,'Public retry must not duplicate the enquiry.');
  let detail;
  for(let i=0;i<70;i++) {
    const runs=(await call(`project/${projectId}/hub/runs`)).runs;
    if(runs.length) {
      detail=await call(`project/${projectId}/hub/runs/${runs[0].id}`);
      if(['completed','blocked','canceled','awaiting_approval'].includes(detail.run.status))break;
    }
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.equal(detail?.run.status,'completed',JSON.stringify(detail?.run));
  state={project:{id:projectId,title:'Cedar Studio · Agent review',owner},owner,publication,agent_id:agent.id,run_id:detail.run.id,enquiry_id:source[0].id,knowledge_revision:knowledge.revision};
  if(process.env.AGENT_FLOW_STATE) writeFileSync(process.env.AGENT_FLOW_STATE,JSON.stringify(state,null,2)+'\n',{mode:0o600});
}
const detail=await call(`project/${projectId}/hub/runs/${state.run_id}`);
assert.equal(detail.run.status,'completed');assert.ok(detail.run.verified_at);
assert.equal(detail.drafts.length,1);assert.equal(detail.tasks.length,1);
const draft=(await call(`project/${projectId}/hub/drafts/${detail.drafts[0].id}`)).draft;
const task=(await call(`project/${projectId}/hub/tasks/${detail.tasks[0].id}`)).task;
assert.equal(draft.run_id,state.run_id);assert.equal(task.run_id,state.run_id);
assert.equal(draft.status,'draft');assert.match(draft.body,/AED 650/);
assert.ok(draft.sources.some(s=>s.kind==='enquiry'&&s.record_id===state.enquiry_id));
assert.ok(draft.sources.some(s=>s.kind==='knowledge'&&s.revision===state.knowledge_revision));
const enquiries=(await call(`project/${projectId}/enquiries`)).enquiries;assert.equal(enquiries[0].status,'new','A saved draft must never mark the customer as contacted.');
const denied=await fetch(`${BASE}/api/build/project/${projectId}/hub/runs/${state.run_id}`,{headers:{'x-kb-owner':'unrelated-browser'}});assert.equal(denied.status,403);
const report={verification:process.env.VERIFY_STATE?'persisted_after_worker_restart':'full_http_workflow',model_mode:detail.run.mode,site_mode:'fixture website published on isolated local Worker',enquiry_mode:'test enquiry submitted through public website API',project_id:projectId,publication:state.publication,run:detail.run,draft,task,events:detail.events,source_references:detail.sources,customer_contacted:false,verified_at:new Date().toISOString()};
if(process.env.AGENT_FLOW_REPORT)writeFileSync(process.env.AGENT_FLOW_REPORT,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({verification:report.verification,mode:detail.run.mode,project_id:projectId,run_id:state.run_id,draft_id:draft.id,task_id:task.id,publication:state.publication.url,status:'completed',customer_contacted:false}));
