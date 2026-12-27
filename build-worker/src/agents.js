/* Durable enquiry work. Every action is project scoped, leased, fenced and verified in D1. */
import { body, json, fail, rid, day } from './util.js';
import { getKnowledge } from './knowledge.js';
import { logCall, overCap } from './limits.js';
import { readGithub } from './connections.js';
import { sourceCatalog, retrieveSources, proposeWork, validateProposal } from './agent-model.js';

export const AGENT_TOOLS = Object.freeze(['enquiries.read', 'knowledge.read', 'drafts.create', 'tasks.create']);
export const AGENT_TEMPLATES = Object.freeze([
  { id: 'enquiry_reply', name: 'Enquiry reply', description: 'Use approved facts to save an unsent reply draft and a follow-up task.' },
  { id: 'enquiry_digest', name: 'Enquiry review', description: 'Prepare an internal evidence-based review and a task to resolve missing details.' },
]);
const AVAILABLE_TOOLS = [...AGENT_TOOLS, 'github.issues.read'];
const LEASE_MS = 90000, MAX_ATTEMPTS = 3;
const active = ['queued', 'running', 'retry_wait', 'awaiting_approval', 'blocked'];
const parse = value => value ? JSON.parse(value) : null;
const error = (status, code, message) => Object.assign(new Error(message), { status, code });
const blocked = (code, message) => Object.assign(new Error(message), { code, blocked: true });
const rows = async (env, sql, args = []) => (await env.DB.prepare(sql).bind(...args).all()).results || [];
const one = (env, sql, args = []) => env.DB.prepare(sql).bind(...args).first();
const runHref = (project, id) => `/build?project=${encodeURIComponent(project)}#hub/run/${encodeURIComponent(id)}`;
const itemHref = (project, kind, id) => `/build?project=${encodeURIComponent(project)}#hub/${kind}/${encodeURIComponent(id)}`;
function runView(run) {
  if (!run) return null;
  const { lease_token, source_snapshot, proposal, model_call, request_id, ...view } = run;
  return { ...view, href: runHref(run.project_id, run.id), proposal: parse(proposal),
    outputs_saved: run.checkpoint === 'outputs_saved' || run.status === 'completed' };
}
const outputView = (item, kind) => item ? { ...item, sources: parse(item.sources), href: itemHref(item.project_id, kind, item.id), run_href: runHref(item.project_id, item.run_id) } : null;
async function event(env, run, kind, detail, now = Date.now()) {
  await env.DB.prepare('INSERT INTO kb_agent_events (run_id, project_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(run.id, run.project_id, kind, detail, now).run();
}
function normalizeDefinition(input, prior = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw error(400, 'invalid', 'Supply an agent definition.');
  const value = { ...prior, ...input };
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 100) throw error(400, 'invalid', 'Give the agent a name of at most 100 characters.');
  if (!AGENT_TEMPLATES.some(t => t.id === value.template)) throw error(400, 'invalid', 'Choose an available agent template.');
  if (value.instructions !== undefined && (typeof value.instructions !== 'string' || value.instructions.length > 2000)) throw error(400, 'invalid', 'Agent instructions must be at most 2,000 characters.');
  const tools = value.tools ?? [...AGENT_TOOLS];
  if (!Array.isArray(tools) || new Set(tools).size !== tools.length || tools.some(t => !AVAILABLE_TOOLS.includes(t))) throw error(400, 'invalid', 'Choose only the available project tools.');
  const github = tools.includes('github.issues.read');
  if (github && value.template !== 'enquiry_digest') throw error(400, 'invalid', 'GitHub issue context is available only for internal enquiry review agents.');
  const connection_id = github ? value.connection_id : null;
  if (github && (typeof connection_id !== 'string' || !/^[a-zA-Z0-9_-]{6,32}$/.test(connection_id))) throw error(400, 'invalid', 'Choose a project GitHub connection for the issue-read tool.');
  if (!github && input.connection_id) throw error(400, 'invalid', 'A connection requires the explicit GitHub issue-read tool.');
  const trigger = value.trigger ?? 'manual';
  if (!['manual', 'new_enquiry', 'schedule'].includes(trigger)) throw error(400, 'invalid', 'Choose a supported trigger.');
  for (const key of ['approval_required', 'enabled']) if (value[key] !== undefined && typeof value[key] !== 'boolean') throw error(400, 'invalid', `${key} must be true or false.`);
  return { name: value.name.trim(), template: value.template, instructions: (value.instructions || '').trim(), tools,
    trigger, connection_id, approval_required: value.approval_required ?? false, enabled: value.enabled ?? true };
}
async function agentRecord(env, projectId, id) {
  return one(env, `SELECT a.*, v.definition FROM kb_agents a JOIN kb_agent_versions v ON v.agent_id=a.id AND v.project_id=a.project_id AND v.version=a.version WHERE a.id=? AND a.project_id=?`, [id, projectId]);
}
const agentView = row => row ? { ...parse(row.definition), id: row.id, project_id: row.project_id, version: row.version, enabled: !!row.enabled, created_at: row.created_at, updated_at: row.updated_at } : null;
async function saveAgent(env, projectId, input, id) {
  const prior = id ? await agentRecord(env, projectId, id) : null;
  if (id && !prior) throw error(404, 'not_found', 'This agent was not found.');
  if (prior && input.expected_version !== prior.version) throw error(409, 'agent_conflict', 'This agent changed elsewhere. Reload its current version.');
  const definition = normalizeDefinition(input, prior ? parse(prior.definition) : null), now = Date.now();
  if (definition.connection_id) {
    // Revocation must never prevent an owner from disabling an existing agent.
    // Creating/changing a connection or enabling work still requires an active connection.
    const disablingExisting = prior && !definition.enabled && parse(prior.definition).connection_id === definition.connection_id;
    const connection = await one(env, `SELECT id FROM kb_connections WHERE id=? AND project_id=? AND provider='github' AND scope='github.issues.read'${disablingExisting ? '' : " AND status!='revoked'"}`, [definition.connection_id, projectId]);
    if (!connection) throw error(400, 'connection_scope', 'Choose an active GitHub connection owned by this project.');
  }
  if (!prior) {
    id = rid(16);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO kb_agents (id,project_id,name,version,enabled,created_at,updated_at) VALUES (?,?,?,1,?,?,?)').bind(id, projectId, definition.name, Number(definition.enabled), now, now),
      env.DB.prepare('INSERT INTO kb_agent_versions (agent_id,project_id,version,definition,created_at) VALUES (?,?,1,?,?)').bind(id, projectId, JSON.stringify(definition), now),
    ]);
  } else {
    const results = await env.DB.batch([
      env.DB.prepare(`INSERT INTO kb_agent_versions (agent_id,project_id,version,definition,created_at)
        SELECT id,project_id,version+1,?,? FROM kb_agents WHERE id=? AND project_id=? AND version=?`)
        .bind(JSON.stringify(definition), now, id, projectId, prior.version),
      env.DB.prepare('UPDATE kb_agents SET name=?,version=version+1,enabled=?,updated_at=? WHERE id=? AND project_id=? AND version=?')
        .bind(definition.name, Number(definition.enabled), now, id, projectId, prior.version),
    ]);
    if (!results[0].meta?.changes) throw error(409, 'agent_conflict', 'This agent changed elsewhere. Reload its current version.');
  }
  return agentView(await agentRecord(env, projectId, id));
}

export async function enqueueRun(env, projectId, input, now = Date.now()) {
  if (!input || typeof input.agent_id !== 'string' || typeof input.enquiry_id !== 'string' || typeof input.request_id !== 'string' || !/^[a-zA-Z0-9_:\-]{8,120}$/.test(input.request_id)) throw error(400, 'invalid', 'Choose an agent, an enquiry and a unique request_id.');
  const previous = await one(env, 'SELECT * FROM kb_agent_runs WHERE project_id=? AND agent_id=? AND request_id=?', [projectId, input.agent_id, input.request_id]);
  if (previous) {
    if (previous.enquiry_id !== input.enquiry_id) throw error(409, 'run_conflict', 'This request_id was already used for another enquiry.');
    return previous;
  }
  const agent = await agentRecord(env, projectId, input.agent_id);
  if (!agent) throw error(404, 'not_found', 'This agent was not found.');
  if (!agent.enabled) throw error(409, 'agent_disabled', 'Enable the agent before starting work.');
  const enquiry = await one(env, 'SELECT id FROM enquiries WHERE id=? AND project_id=?', [input.enquiry_id, projectId]);
  if (!enquiry) throw error(404, 'not_found', 'This enquiry was not found in this project.');
  const fence = input.schedule_fence;
  if (fence && (typeof fence.id !== 'string' || !Number.isSafeInteger(fence.revision) || typeof fence.lease_token !== 'string')) throw error(400, 'invalid', 'The schedule claim is invalid.');
  const scheduleGuard = fence ? ' AND EXISTS (SELECT 1 FROM kb_agent_schedules WHERE id=? AND project_id=? AND revision=? AND enabled=1 AND lease_token=?)' : '';
  const scheduleArgs = fence ? [fence.id, projectId, fence.revision, fence.lease_token] : [];
  const id = rid(20), mode = env.AGENT_MOCK === '1' ? 'fixture' : 'real_model';
  const result = await env.DB.prepare(`INSERT OR IGNORE INTO kb_agent_runs
    (id,project_id,agent_id,agent_version,enquiry_id,request_id,status,checkpoint,next_at,mode,created_at,updated_at)
    SELECT ?,?,?,?,?,?,'queued','queued',?,?,?,? WHERE EXISTS (SELECT 1 FROM kb_agents WHERE id=? AND project_id=? AND enabled=1 AND version=?)${scheduleGuard}`)
    .bind(id, projectId, agent.id, agent.version, enquiry.id, input.request_id, now, mode, now, now, agent.id, projectId, agent.version, ...scheduleArgs).run();
  const run = await one(env, 'SELECT * FROM kb_agent_runs WHERE project_id=? AND agent_id=? AND request_id=?', [projectId, agent.id, input.request_id]);
  if (!run) throw error(409, 'agent_conflict', 'The agent changed before this run could start. Try again.');
  if (run.enquiry_id !== input.enquiry_id) throw error(409, 'run_conflict', 'This request_id was already used for another enquiry.');
  if (result.meta?.changes) await event(env, run, 'queued', `Queued from ${['manual','new_enquiry','schedule'].includes(input.trigger) ? input.trigger : 'manual'} using agent version ${agent.version}.`, now);
  return run;
}
export async function enqueueEnquiryAgents(env, projectId, enquiryId) {
  if (env.AGENTS_ENABLED !== '1') return [];
  const agents = await rows(env, `SELECT a.id FROM kb_agents a JOIN kb_agent_versions v ON v.agent_id=a.id AND v.version=a.version
    WHERE a.project_id=? AND a.enabled=1 AND json_extract(v.definition,'$.trigger')='new_enquiry'`, [projectId]);
  const runs = [];
  for (const agent of agents) runs.push(await enqueueRun(env, projectId, { agent_id: agent.id, enquiry_id: enquiryId, request_id: `enquiry:${enquiryId}`, trigger: 'new_enquiry' }));
  return runs;
}

async function permitted(env, run) {
  const current = await agentRecord(env, run.project_id, run.agent_id);
  if (!current?.enabled) throw blocked('agent_disabled', 'The agent is disabled. Enable it and retry to resume.');
  const pinned = await one(env, 'SELECT definition FROM kb_agent_versions WHERE agent_id=? AND project_id=? AND version=?', [run.agent_id, run.project_id, run.agent_version]);
  if (!pinned) throw blocked('definition_missing', 'The pinned agent definition is unavailable.');
  const definition = parse(pinned.definition), latest = parse(current.definition);
  if (AGENT_TOOLS.some(tool => !definition.tools.includes(tool) || !latest.tools.includes(tool))) throw blocked('permission_revoked', 'A required project tool is not permitted. Review the agent tools before retrying.');
  if (definition.tools.includes('github.issues.read')) {
    if (!latest.tools.includes('github.issues.read') || latest.connection_id !== definition.connection_id) throw blocked('connection_scope_revoked', 'The agent no longer has permission to use its pinned GitHub connection.');
    const connection = await one(env, "SELECT id FROM kb_connections WHERE id=? AND project_id=? AND provider='github' AND scope='github.issues.read' AND status!='revoked'", [definition.connection_id, run.project_id]);
    if (!connection) throw blocked('connection_revoked', 'The scoped GitHub connection is unavailable or revoked.');
  }
  return { definition, currentVersion: current.version, approval: definition.approval_required || latest.approval_required };
}
const leaseWhere = 'id=? AND project_id=? AND status=\'running\' AND lease_token=? AND lease_until>?';
const leaseArgs = (run, now = Date.now()) => [run.id, run.project_id, run.lease_token, now];
async function checkpoint(env, run, name, values = {}) {
  const now = Date.now();
  const fields = Object.keys(values);
  const result = await env.DB.prepare(`UPDATE kb_agent_runs SET checkpoint=?,updated_at=?${fields.map(k => `,${k}=?`).join('')} WHERE ${leaseWhere}`)
    .bind(name, now, ...fields.map(k => values[k]), ...leaseArgs(run, now)).run();
  if (!result.meta?.changes) throw blocked('lease_lost', 'This execution no longer owns the run.');
  Object.assign(run, values, { checkpoint: name });
  await event(env, run, name, name === 'context_saved' ? 'Saved the enquiry and approved context snapshot.' : name === 'proposal_saved' ? 'Validated exact source quotations and proposed an unsent draft and task.' : 'Saved output records; verifying their contents.', now);
}
async function contextFor(env, run, definition) {
  const enquiry = await one(env, 'SELECT id,name,email,phone,message,created_at FROM enquiries WHERE id=? AND project_id=?', [run.enquiry_id, run.project_id]);
  if (!enquiry) throw blocked('source_missing', 'The source enquiry is unavailable.');
  const knowledge = await getKnowledge(env, run.project_id);
  if (!knowledge.revision || (!knowledge.facts.length && !knowledge.notes && !knowledge.sources.length && !knowledge.decisions.length)) throw blocked('knowledge_missing', 'Save approved business knowledge before running this agent.');
  // Memory is optional for existing installations, but any other database failure must surface.
  let memory = [];
  try { memory = await rows(env, 'SELECT id,key,value,revision FROM kb_agent_memory WHERE project_id=? AND (agent_id IS NULL OR agent_id=?) ORDER BY key LIMIT 100', [run.project_id, run.agent_id]); }
  catch (err) { if (!/no such table: (?:main\.)?kb_agent_memory/.test(err.message)) throw err; }
  const catalog = sourceCatalog(knowledge, memory);
  let github = null;
  if (definition.tools.includes('github.issues.read')) {
    try { github = await readGithub(env, run.project_id, definition.connection_id, run.id); }
    catch (err) {
      if (['connection_revoked','connection_missing','github_denied','github_missing','credential_unavailable','connection_secret'].includes(err.code)) throw blocked(err.code, err.message);
      throw err;
    }
    catalog.push(...github.issues.slice(0, 20).map(issue => ({ id: `github:${github.read.id}:issue:${issue.number}`, kind: 'github_issue',
      title: `GitHub issue #${issue.number}: ${issue.title}`, text: (issue.body || issue.title).slice(0, 1800),
      url: issue.html_url, read_id: github.read.id, connection_id: definition.connection_id, number: issue.number })));
  }
  return { enquiry, knowledge, memory, github, retrieved: retrieveSources(catalog, enquiry.message), captured_at: Date.now(),
    references: [{ id: `enquiry:${enquiry.id}`, kind: 'enquiry', record_id: enquiry.id, href: `/api/build/project/${run.project_id}/enquiries` },
      { id: `knowledge:${knowledge.revision}`, kind: 'knowledge', revision: knowledge.revision, href: `/api/build/project/${run.project_id}/knowledge/history` },
      ...catalog.map(s => ({ id: s.id, kind: s.kind, title: s.title, text: s.text, ...(s.kind === 'github_issue' ? {url:s.url,read_id:s.read_id,connection_id:s.connection_id,number:s.number,authority:'external_report'} : {}),
        href: s.kind === 'github_issue' ? `/api/build/project/${run.project_id}/hub/connections/${s.connection_id}/reads/${s.read_id}` : s.kind === 'memory' ? `/api/build/project/${run.project_id}/hub/memory/${s.id.split(':')[1]}/history?revision=${s.id.split(':')[2]}` : `/api/build/project/${run.project_id}/knowledge/history` }))] };
}
async function accountProposal(env, run) {
  if (!run.model_call || run.accounted_at) return;
  const call = parse(run.model_call), now = Date.now();
  const guard = `${leaseWhere} AND accounted_at IS NULL AND model_call IS NOT NULL`;
  const args = leaseArgs(run, now);
  // The usage rows and receipt marker are one transaction. A replay or stale lease cannot bill twice.
  const results = await env.DB.batch([
    env.DB.prepare(`INSERT INTO ai_calls (project_id,purpose,model,speed,input_tokens,output_tokens,cache_read,cache_write,cost_usd,ms,stop_reason,created_at)
      SELECT project_id,?,?,?,?,?,?,?,?,?,?,? FROM kb_agent_runs WHERE ${guard}`)
      .bind(call.purpose, call.model, call.speed, call.input_tokens, call.output_tokens, call.cache_read, call.cache_write, call.cost_usd, call.ms, call.stop_reason, now, ...args),
    env.DB.prepare(`INSERT INTO spend_daily (day,usd,calls) SELECT ?,?,1 FROM kb_agent_runs WHERE ${guard}
      ON CONFLICT(day) DO UPDATE SET usd=usd+excluded.usd,calls=calls+1`)
      .bind(day(now), call.cost_usd, ...args),
    env.DB.prepare(`UPDATE projects SET cost_usd=cost_usd+?,tokens_in=tokens_in+?,tokens_out=tokens_out+? WHERE id=? AND EXISTS (SELECT 1 FROM kb_agent_runs WHERE ${guard})`)
      .bind(call.cost_usd, call.input_tokens+call.cache_read+call.cache_write, call.output_tokens, run.project_id, ...args),
    env.DB.prepare(`UPDATE kb_agent_runs SET accounted_at=? WHERE ${guard}`).bind(now, ...args),
  ]);
  if (!results[3].meta?.changes) throw blocked('lease_lost', 'This execution no longer owns the accounting receipt.');
  run.accounted_at = now;
}

async function finishOutputs(env, run, permission) {
  const snapshot = parse(run.source_snapshot), proposal = parse(run.proposal), now = Date.now();
  const sources = snapshot.references.filter(s => proposal.source_ids.includes(s.id));
  const refs = JSON.stringify(sources), draftId = `d${run.id}`, taskId = `t${run.id}`;
  const connectionGuard = permission.definition.connection_id ? " AND EXISTS (SELECT 1 FROM kb_connections c WHERE c.id=? AND c.project_id=? AND c.provider='github' AND c.scope='github.issues.read' AND c.status!='revoked')" : '';
  const guard = `${leaseWhere} AND EXISTS (SELECT 1 FROM kb_agents a WHERE a.id=kb_agent_runs.agent_id AND a.project_id=kb_agent_runs.project_id AND a.enabled=1 AND a.version=?)${connectionGuard}`;
  const guardArgs = [...leaseArgs(run, now), permission.currentVersion, ...(permission.definition.connection_id ? [permission.definition.connection_id,run.project_id] : [])];
  // Both effects and their checkpoint commit together. A stale lease/cancel/revocation inserts nothing.
  const result = await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO kb_agent_drafts (id,project_id,run_id,enquiry_id,subject,body,sources,mode,created_at)
      SELECT ?,?,?,?,?,?,?,?,? FROM kb_agent_runs WHERE ${guard}`)
      .bind(draftId, run.project_id, run.id, run.enquiry_id, proposal.draft.subject, proposal.draft.body, refs, run.mode, now, ...guardArgs),
    env.DB.prepare(`INSERT OR IGNORE INTO kb_agent_tasks (id,project_id,run_id,enquiry_id,title,body,due_at,sources,mode,created_at,updated_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,? FROM kb_agent_runs WHERE ${guard}`)
      .bind(taskId, run.project_id, run.id, run.enquiry_id, proposal.task.title, proposal.task.body, snapshot.captured_at + proposal.task.due_in_hours * 3600000, refs, run.mode, now, now, ...guardArgs),
    env.DB.prepare(`UPDATE kb_agent_runs SET checkpoint='outputs_saved',updated_at=? WHERE ${guard}`).bind(now, ...guardArgs),
  ]);
  if (!result[2].meta?.changes) throw blocked('lease_lost', 'The run was canceled, disabled, changed or claimed by another execution before its output write.');
  const draft = await one(env, 'SELECT * FROM kb_agent_drafts WHERE run_id=? AND project_id=?', [run.id, run.project_id]);
  const task = await one(env, 'SELECT * FROM kb_agent_tasks WHERE run_id=? AND project_id=?', [run.id, run.project_id]);
  if (!draft || !task || draft.enquiry_id !== run.enquiry_id || task.enquiry_id !== run.enquiry_id || draft.id !== draftId || task.id !== taskId || draft.subject !== proposal.draft.subject || task.title !== proposal.task.title || draft.body !== proposal.draft.body || task.body !== proposal.task.body || draft.sources !== refs || task.sources !== refs || draft.status !== 'draft' || draft.mode !== run.mode || task.mode !== run.mode || task.due_at !== snapshot.captured_at + proposal.task.due_in_hours * 3600000) throw blocked('verification_failed', 'Saved records did not match the proposed outputs. Review this run before proceeding.');
  const done = await env.DB.prepare(`UPDATE kb_agent_runs SET status='completed',checkpoint='verified',verified_at=?,updated_at=?,lease_token=NULL,lease_until=NULL,reason=NULL WHERE ${leaseWhere}`)
    .bind(Date.now(), Date.now(), ...leaseArgs(run)).run();
  if (done.meta?.changes) await event(env, run, 'completed', `Verified persisted draft ${draft.id} and follow-up task ${task.id}. No message was sent.`);
}

export async function processRun(env, id, now = Date.now()) {
  if (env.AGENTS_ENABLED !== '1') return null;
  const lease = rid(24);
  const run = await env.DB.prepare(`UPDATE kb_agent_runs SET status='running',attempts=attempts+CASE WHEN proposal IS NULL THEN 1 ELSE 0 END,continuation_attempts=continuation_attempts+CASE WHEN proposal IS NOT NULL THEN 1 ELSE 0 END,lease_token=?,lease_until=?,updated_at=?,reason=NULL
    WHERE id=? AND ((proposal IS NULL AND attempts<max_attempts) OR (proposal IS NOT NULL AND continuation_attempts<3)) AND ((status IN ('queued','retry_wait') AND next_at<=?) OR (status='running' AND lease_until<=?)) RETURNING *`)
    .bind(lease, now + LEASE_MS, now, id, now, now).first();
  if (!run) return null;
  try {
    await event(env, run, 'started', `Execution attempt ${run.attempts} of ${run.max_attempts}; continuation ${run.continuation_attempts} of 3; checkpoint ${run.checkpoint}.`, now);
    let permission = await permitted(env, run);
    if (!run.source_snapshot) {
      const snapshot = await contextFor(env, run, permission.definition);
      await checkpoint(env, run, 'context_saved', { source_snapshot: JSON.stringify(snapshot) });
    }
    if (!run.proposal) {
      if (run.mode === 'real_model' && !env.ANTHROPIC_API_KEY) throw blocked('model_unavailable', 'ANTHROPIC_API_KEY is not configured for this environment. No outputs were created.');
      if ((run.mode === 'fixture') !== (env.AGENT_MOCK === '1')) throw blocked('model_mode_changed', 'This run cannot switch between fixture and real-model execution. Start a new run in the intended environment.');
      if (run.mode === 'real_model' && await overCap(env)) throw blocked('capacity', 'The daily AI spend cap has been reached. Retry after capacity is available.');
      const result = await proposeWork(env, parse(run.source_snapshot), permission.definition);
      let proposal;
      try { proposal = validateProposal(result.data, parse(run.source_snapshot), permission.definition); }
      catch (err) { if (result.call) err.call = result.call; throw err; }
      // The validated result and its accounting receipt survive together before any accounting I/O.
      await checkpoint(env, run, 'proposal_saved', { proposal: JSON.stringify(proposal), model_call: result.call ? JSON.stringify(result.call) : null });
    }
    await accountProposal(env, run);
    permission = await permitted(env, run);
    if (permission.approval && !run.approved_at) {
      const held = await env.DB.prepare(`UPDATE kb_agent_runs SET status='awaiting_approval',reason=?,lease_token=NULL,lease_until=NULL,updated_at=? WHERE ${leaseWhere}`)
        .bind('Review the proposed draft and follow-up task. Approval saves these records; it does not send a message.', Date.now(), ...leaseArgs(run)).run();
      if (held.meta?.changes) await event(env, run, 'awaiting_approval', 'Owner approval is required before the proposed records are saved.');
      return runView(await one(env, 'SELECT * FROM kb_agent_runs WHERE id=?', [id]));
    }
    await finishOutputs(env, run, permission);
  } catch (err) {
    if (err.call) await logCall(env, run.project_id, err.call).catch(() => {});
    const providerReasons = {
      400: 'The agent model request was rejected. Check the configured model and structured-output support before retrying.',
      401: 'Anthropic rejected the configured API credential. Update ANTHROPIC_API_KEY before retrying.',
      403: 'The configured Anthropic account does not have permission to use this model. Review model access before retrying.',
      404: 'The configured agent model is unavailable to this Anthropic account. Review MODEL_AGENT and model access before retrying.',
    };
    if (!err.blocked && !err.code && providerReasons[err.status]) Object.assign(err, { blocked: true, code: `model_setup_${err.status}`, message: providerReasons[err.status] });
    const retry = !err.blocked && (run.proposal ? run.continuation_attempts < 3 : run.attempts < MAX_ATTEMPTS);
    const status = retry ? 'retry_wait' : 'blocked';
    const reason = err.blocked ? err.message : !retry ? 'The bounded execution attempts are exhausted. Review the run and start a new run after resolving the issue.' : 'The model or storage step failed. The saved checkpoint will retry automatically.';
    const nowFailed = Date.now();
    const result = await env.DB.prepare(`UPDATE kb_agent_runs SET status=?,reason=?,next_at=?,lease_token=NULL,lease_until=NULL,updated_at=? WHERE ${leaseWhere}`)
      .bind(status, reason, nowFailed + (retry ? 1000 * 2 ** run.attempts : 0), nowFailed, ...leaseArgs(run, nowFailed)).run();
    if (result.meta?.changes) await event(env, run, status, `${err.code || 'execution_error'}: ${reason}`, nowFailed);
  }
  return runView(await one(env, 'SELECT * FROM kb_agent_runs WHERE id=?', [id]));
}

export async function tickAgents(env, now = Date.now()) {
  if (env.AGENTS_ENABLED !== '1') return { enabled: false, processed: 0 };
  // Recover enquiry delivery without relying on an in-memory callback or an open browser.
  const waiting = await rows(env, `SELECT e.id,e.project_id,a.id AS agent_id FROM enquiries e JOIN kb_agents a ON a.project_id=e.project_id
    JOIN kb_agent_versions v ON v.agent_id=a.id AND v.version=a.version
    WHERE a.enabled=1 AND json_extract(v.definition,'$.trigger')='new_enquiry' AND e.created_at>=a.created_at
    AND NOT EXISTS (SELECT 1 FROM kb_agent_runs r WHERE r.project_id=e.project_id AND r.agent_id=a.id AND r.request_id='enquiry:'||e.id)
    ORDER BY e.created_at LIMIT 25`);
  for (const item of waiting) {
    try { await enqueueRun(env, item.project_id, { agent_id: item.agent_id, enquiry_id: item.id, request_id: `enquiry:${item.id}`, trigger: 'new_enquiry' }, now); }
    catch (err) { if (![404,409].includes(err.status)) throw err; }
  }
  await env.DB.prepare(`UPDATE kb_agent_runs SET status='blocked',reason='Execution attempts exhausted after an interrupted worker. Review the saved checkpoints before starting new work.',lease_token=NULL,lease_until=NULL,updated_at=?
    WHERE ((proposal IS NULL AND attempts>=max_attempts) OR (proposal IS NOT NULL AND continuation_attempts>=3)) AND ((status='running' AND lease_until<=?) OR status IN ('queued','retry_wait'))`).bind(now, now).run();
  const due = await rows(env, `SELECT id FROM kb_agent_runs WHERE ((proposal IS NULL AND attempts<max_attempts) OR (proposal IS NOT NULL AND continuation_attempts<3)) AND ((status IN ('queued','retry_wait') AND next_at<=?) OR (status='running' AND lease_until<=?)) ORDER BY created_at LIMIT 5`, [now, now]);
  // Bounded parallelism: model proposals do not perform effects; each run owns its independent lease.
  await Promise.all(due.map(run => processRun(env, run.id, now)));
  return { enabled: true, processed: due.length, enqueued: waiting.length };
}
function kick(env, ctx, id) {
  if (ctx?.waitUntil) ctx.waitUntil(processRun(env, id).catch(err => console.error('agent execution failed', err.code || 'storage')));
}
export async function agentRoute(request, env, ctx, project, tail) {
  tail = tail.replace(/^\/+|\/+$/g, '');
  const method = request.method, parts = tail.split('/'), [resource, id, action] = parts;
  if (!['agents','runs','drafts','tasks'].includes(resource)) return null;
  if (env.AGENTS_ENABLED !== '1') return fail(404, 'disabled', 'The agent hub is not enabled in this environment.');
  try {
    if (resource === 'agents') {
      if (method === 'GET' && !id) return json({ agents: (await rows(env, `SELECT a.*,v.definition FROM kb_agents a JOIN kb_agent_versions v ON v.agent_id=a.id AND v.version=a.version WHERE a.project_id=? ORDER BY a.created_at DESC`, [project.id])).map(agentView), templates: AGENT_TEMPLATES, tools: AVAILABLE_TOOLS });
      if (method === 'GET' && id && !action) { const agent = await agentRecord(env, project.id, id); return agent ? json({ agent: agentView(agent), versions: (await rows(env, 'SELECT version,definition,created_at FROM kb_agent_versions WHERE agent_id=? AND project_id=? ORDER BY version DESC', [id, project.id])).map(v => ({ ...v, definition: parse(v.definition) })) }) : fail(404,'not_found','This agent was not found.'); }
      if (method === 'POST' && !action) return json({ agent: await saveAgent(env, project.id, await body(request, 10000), id) }, id ? 200 : 201);
    }
    if (resource === 'runs') {
      if (method === 'GET' && !id) return json({ runs: (await rows(env, 'SELECT * FROM kb_agent_runs WHERE project_id=? ORDER BY created_at DESC,id DESC LIMIT 100', [project.id])).map(runView) });
      if (method === 'POST' && !id) {
        const input = await body(request, 4000);
        const run = await enqueueRun(env, project.id, { agent_id: input.agent_id, enquiry_id: input.enquiry_id, request_id: input.request_id, trigger: 'manual' }); kick(env, ctx, run.id); return json({ run: runView(run) }, 202);
      }
      const run = id ? await one(env, 'SELECT * FROM kb_agent_runs WHERE id=? AND project_id=?', [id, project.id]) : null;
      if (id && !run) return fail(404, 'not_found', 'This run was not found.');
      if (method === 'GET' && id && !action) return json({ run: runView(run),
        events: await rows(env, 'SELECT id,kind,detail,created_at FROM kb_agent_events WHERE run_id=? AND project_id=? ORDER BY id', [id, project.id]),
        drafts: (await rows(env, 'SELECT * FROM kb_agent_drafts WHERE run_id=? AND project_id=?', [id, project.id])).map(x => outputView(x,'draft')),
        tasks: (await rows(env, 'SELECT * FROM kb_agent_tasks WHERE run_id=? AND project_id=?', [id, project.id])).map(x => outputView(x,'task')),
        sources: parse(run.source_snapshot)?.references || [], context: parse(run.source_snapshot) });
      if (method === 'POST' && id && ['cancel','retry','approve'].includes(action)) {
        const input = await body(request, 2000), now = Date.now();
        let result;
        if (action === 'cancel' || (action === 'approve' && input.decision === 'reject')) {
          result = await env.DB.prepare(`UPDATE kb_agent_runs SET status='canceled',reason=?,lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=? AND project_id=? AND status IN ('queued','running','retry_wait','awaiting_approval','blocked')`)
            .bind(action === 'approve' ? 'The owner rejected the proposed outputs.' : 'Canceled by the owner. Any records already saved remain in the run history.', now, id, project.id).run();
        } else if (action === 'approve') {
          if (input.decision !== 'approve') return fail(400,'invalid','Choose approve or reject.');
          result = await env.DB.prepare(`UPDATE kb_agent_runs SET status='queued',approved_at=?,next_at=?,updated_at=?,reason=NULL WHERE id=? AND project_id=? AND status='awaiting_approval' AND proposal IS NOT NULL AND continuation_attempts<3`)
            .bind(now, now, now, id, project.id).run();
        } else {
          result = await env.DB.prepare(`UPDATE kb_agent_runs SET status='queued',next_at=?,updated_at=?,reason=NULL WHERE id=? AND project_id=? AND status IN ('blocked','retry_wait') AND ((proposal IS NULL AND attempts<max_attempts) OR (proposal IS NOT NULL AND continuation_attempts<3))`)
            .bind(now, now, id, project.id).run();
        }
        if (!result.meta?.changes) return fail(409,'run_conflict','The run changed, is already finished, or has no attempts remaining. Reload its current state.');
        await event(env, run, action, action === 'approve' ? `Owner decision: ${input.decision}.` : `Owner requested ${action}.`, now);
        if (action !== 'cancel' && input.decision !== 'reject') kick(env, ctx, id);
        return json({ run: runView(await one(env, 'SELECT * FROM kb_agent_runs WHERE id=? AND project_id=?', [id, project.id])) });
      }
    }
    if (['drafts','tasks'].includes(resource) && !action) {
      const table = resource === 'drafts' ? 'kb_agent_drafts' : 'kb_agent_tasks', singular = resource === 'drafts' ? 'draft' : 'task';
      if (method === 'GET' && !id) return json({ [resource]: (await rows(env, `SELECT * FROM ${table} WHERE project_id=? ORDER BY created_at DESC LIMIT 100`, [project.id])).map(x => outputView(x,singular)) });
      if (method === 'GET' && id) { const item = await one(env, `SELECT * FROM ${table} WHERE id=? AND project_id=?`, [id, project.id]); return item ? json({ [singular]: outputView(item,singular) }) : fail(404,'not_found','This output was not found.'); }
      if (method === 'POST' && id && resource === 'tasks') {
        const input = await body(request, 2000);
        if (!['open','done'].includes(input.status) || !Number.isSafeInteger(input.expected_updated_at)) return fail(400,'invalid','Choose a task status and its current version.');
        const now = Math.max(Date.now(), input.expected_updated_at + 1);
        const result = await env.DB.prepare('UPDATE kb_agent_tasks SET status=?,updated_at=? WHERE id=? AND project_id=? AND updated_at=?').bind(input.status, now, id, project.id, input.expected_updated_at).run();
        if (!result.meta?.changes) return fail(409,'task_conflict','This task changed elsewhere or does not exist. Reload it.');
        return json({ task: outputView(await one(env, 'SELECT * FROM kb_agent_tasks WHERE id=? AND project_id=?', [id,project.id]),'task') });
      }
    }
    return fail(404,'not_found','This agent route was not found.');
  } catch (err) {
    if (err.status) return fail(err.status, err.code || 'invalid', err.message);
    throw err;
  }
}
