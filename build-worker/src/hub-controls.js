/* Owner-controlled memory and daily local-time schedules. No browser timer executes jobs. */
import { body, json, fail, rid } from './util.js';
import { enqueueRun } from './agents.js';

function invalid(message) { throw Object.assign(new Error(message), { status: 400 }); }
function object(value) { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Expected an object.'); return value; }
function text(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) invalid(`${label} must be between 1 and ${max} characters.`);
  return value.trim();
}
function revision(value) { if (!Number.isSafeInteger(value) || value < 1) invalid('Reload this record before saving.'); return value; }
async function agent(env, projectId, agentId) {
  if (!agentId || !await env.DB.prepare('SELECT id FROM kb_agents WHERE id = ? AND project_id = ?').bind(agentId, projectId).first()) invalid('Choose an agent from this project.');
}
export function localDay(timezone, now) {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(now).map(p => [p.type, p.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
export function validateSchedule(input) {
  object(input);
  if (typeof input.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.time)) invalid('Choose a daily time in HH:MM format.');
  if (typeof input.timezone !== 'string' || input.timezone.length > 80) invalid('Choose an IANA timezone.');
  try { new Intl.DateTimeFormat('en', { timeZone: input.timezone }).format(); } catch { invalid('Choose a valid IANA timezone.'); }
  if (typeof input.enabled !== 'boolean') invalid('Schedule enabled must be true or false.');
  return { time: input.time, timezone: input.timezone, enabled: Number(input.enabled) };
}
/** DST: skip a nonexistent local time; repeated local times execute only once per local date. */
export function nextDaily(time, timezone, after, previousDay = null) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  for (let t = Math.floor(after / 60000) * 60000 + 60000, end = after + 73 * 3600000; t <= end; t += 60000) {
    if (format.format(t) === time && (!previousDay || localDay(timezone, t) !== previousDay)) return t;
  }
  invalid('Unable to find the next daily time.');
}
function viewSchedule(row) {
  if (!row) return null;
  const { lease_token, lease_until, ...safe } = row;
  return { ...safe, enabled: Boolean(row.enabled) };
}
export async function controlRoute(request, env, project, tail) {
  const method = request.method, parts = tail.split('/'), [kind, id, action] = parts;
  if (!['memory','schedules'].includes(kind)) return null;
  if (parts.length > 3 || (action && !(kind === 'memory' && action === 'history' && method === 'GET'))) return fail(404,'not_found','No such action.');
  const now = Date.now();
  if (kind === 'memory') {
    if (method === 'GET' && id && action === 'history') {
      const version = new URL(request.url).searchParams.get('revision');
      if (version !== null) revision(Number(version));
      const records = await env.DB.prepare(`SELECT data FROM kb_agent_memory_history WHERE id=? AND project_id=?${version === null ? '' : ' AND revision=?'} ORDER BY revision DESC LIMIT 100`)
        .bind(id,project.id,...(version === null ? [] : [Number(version)])).all();
      return records.results.length ? json({history:records.results.map(row => JSON.parse(row.data))}) : fail(404,'not_found','Memory history not found.');
    }
    if (method === 'GET' && !id) return json({ memories: (await env.DB.prepare('SELECT * FROM kb_agent_memory WHERE project_id = ? ORDER BY updated_at DESC LIMIT 100').bind(project.id).all()).results });
    const existing = id ? await env.DB.prepare('SELECT * FROM kb_agent_memory WHERE id = ? AND project_id = ?').bind(id, project.id).first() : null;
    if (id && !existing) return fail(404, 'not_found', 'Memory not found.');
    if (method === 'DELETE' && id) {
      const expected = revision(Number(new URL(request.url).searchParams.get('revision')));
      if (expected !== existing.revision) return fail(409,'conflict','Memory changed elsewhere. Reload before deleting.');
      const tombstone = {...existing,revision:expected+1,deleted:true,deleted_at:now,updated_at:now};
      const result = await env.DB.batch([
        env.DB.prepare('INSERT INTO kb_agent_memory_history(id,project_id,revision,data,created_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM kb_agent_memory WHERE id=? AND project_id=? AND revision=?)')
          .bind(id,project.id,tombstone.revision,JSON.stringify(tombstone),now,id,project.id,expected),
        env.DB.prepare('DELETE FROM kb_agent_memory WHERE id = ? AND project_id = ? AND revision = ?').bind(id, project.id, expected),
      ]);
      return result[1].meta.changes ? json({ deleted:true }) : fail(409,'conflict','Memory changed elsewhere. Reload before deleting.');
    }
    if (method !== 'POST') return fail(405,'method','Method not supported.');
    const b = object(await body(request, 5000)), key = text(b.key,80,'Memory name'), value = text(b.value,2000,'Memory'), agentId = b.agent_id || null;
    if (agentId !== null) await agent(env, project.id, agentId);
    if (id && revision(b.expected_revision) !== existing.revision) return fail(409,'conflict','Memory changed elsewhere. Reload before saving.');
    const duplicate = await env.DB.prepare("SELECT id FROM kb_agent_memory WHERE project_id = ? AND COALESCE(agent_id, '') = ? AND key = ? AND id != ?").bind(project.id, agentId || '', key, id || '').first();
    if (duplicate) return fail(409,'duplicate','This scope already has a memory with that name.');
    if (!id) {
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM kb_agent_memory WHERE project_id = ?').bind(project.id).first();
      if (count.n >= 100) return fail(409,'limit','Keep at most 100 memories per project.');
    }
    const memory = { id:id || rid(16), project_id:project.id, agent_id:agentId, key, value, revision:existing ? existing.revision + 1 : 1, created_at:existing?.created_at || now, updated_at:now };
    const save = id
      ? env.DB.prepare('UPDATE kb_agent_memory SET agent_id=?, key=?, value=?, revision=?, updated_at=? WHERE id=? AND project_id=? AND revision=?').bind(agentId,key,value,memory.revision,now,id,project.id,existing.revision)
      : env.DB.prepare(`INSERT INTO kb_agent_memory(id,project_id,agent_id,key,value,revision,created_at,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM kb_agent_memory WHERE project_id=?)<100 AND NOT EXISTS(SELECT 1 FROM kb_agent_memory WHERE project_id=? AND COALESCE(agent_id,'')=? AND key=?)`).bind(memory.id,project.id,agentId,key,value,1,now,now,project.id,project.id,agentId || '',key);
    let results;
    try { results = await env.DB.batch([save, env.DB.prepare('INSERT OR IGNORE INTO kb_agent_memory_history(id,project_id,revision,data,created_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM kb_agent_memory WHERE id=? AND project_id=? AND revision=? AND updated_at=?)').bind(memory.id,project.id,memory.revision,JSON.stringify(memory),now,memory.id,project.id,memory.revision,now)]); }
    catch(error) { if (/UNIQUE constraint failed/i.test(error.message)) return fail(409,'duplicate','This scope already has a memory with that name.'); throw error; }
    return results[0].meta.changes ? json({memory}, id ? 200 : 201) : fail(409,'conflict','Memory changed elsewhere. Reload before saving.');
  }
  if (method === 'GET' && !id) return json({ schedules:(await env.DB.prepare('SELECT * FROM kb_agent_schedules WHERE project_id = ? ORDER BY created_at DESC LIMIT 50').bind(project.id).all()).results.map(viewSchedule) });
  const existing = id ? await env.DB.prepare('SELECT * FROM kb_agent_schedules WHERE id=? AND project_id=?').bind(id,project.id).first() : null;
  if (id && !existing) return fail(404,'not_found','Schedule not found.');
  if (method !== 'POST') return fail(405,'method','Method not supported.');
  const b = object(await body(request,4000)), definition = validateSchedule(b);
  await agent(env,project.id,b.agent_id);
  if (id && revision(b.expected_revision) !== existing.revision) return fail(409,'conflict','Schedule changed elsewhere. Reload before saving.');
  if (!id) {
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM kb_agent_schedules WHERE project_id=?').bind(project.id).first();
    if (count.n >= 20) return fail(409,'limit','Keep at most 20 schedules per project.');
  }
  const sid = id || rid(16), next = nextDaily(definition.time,definition.timezone,now);
  const saved = id
    ? await env.DB.prepare('UPDATE kb_agent_schedules SET agent_id=?,time=?,timezone=?,enabled=?,revision=revision+1,next_run_at=?,lease_token=NULL,lease_until=NULL,attempts=0,updated_at=? WHERE id=? AND project_id=? AND revision=?').bind(b.agent_id,definition.time,definition.timezone,definition.enabled,next,now,id,project.id,existing.revision).run()
    : await env.DB.prepare('INSERT INTO kb_agent_schedules(id,project_id,agent_id,time,timezone,enabled,next_run_at,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM kb_agent_schedules WHERE project_id=?)<20').bind(sid,project.id,b.agent_id,definition.time,definition.timezone,definition.enabled,next,now,now,project.id).run();
  if (!saved.meta.changes) return fail(409,'conflict','Schedule changed elsewhere. Reload before saving.');
  return json({schedule:viewSchedule(await env.DB.prepare('SELECT * FROM kb_agent_schedules WHERE id=? AND project_id=?').bind(sid,project.id).first())},id ? 200 : 201);
}

export async function tickSchedules(env, now = Date.now()) {
  const rows = (await env.DB.prepare('SELECT * FROM kb_agent_schedules WHERE enabled=1 AND next_run_at<=? AND COALESCE(lease_until,0)<? ORDER BY next_run_at LIMIT 20').bind(now,now).all()).results;
  for (const s of rows) {
    const lease = rid(20), slot = s.next_run_at, attempt = (s.attempts || 0) + 1;
    const claim = await env.DB.prepare('UPDATE kb_agent_schedules SET lease_token=?,lease_until=?,attempts=attempts+1 WHERE id=? AND enabled=1 AND revision=? AND next_run_at=? AND COALESCE(lease_until,0)<?').bind(lease,now+60000,s.id,s.revision,slot,now).run();
    if (!claim.meta.changes) continue;
    let status = 'queued';
    try {
      let dispatch = await env.DB.prepare('SELECT * FROM kb_agent_schedule_dispatches WHERE schedule_id=? AND slot=?').bind(s.id,slot).first();
      if (!dispatch) {
        const enquiry = await env.DB.prepare(`SELECT e.id FROM enquiries e LEFT JOIN enquiry_state state ON state.enquiry_id=e.id AND state.project_id=e.project_id
          WHERE e.project_id=? AND COALESCE(state.status,'new')='new' AND NOT EXISTS
          (SELECT 1 FROM kb_agent_runs r WHERE r.project_id=e.project_id AND r.agent_id=? AND r.enquiry_id=e.id AND r.status NOT IN ('canceled','blocked'))
          ORDER BY e.created_at,e.id LIMIT 1`).bind(s.project_id,s.agent_id).first();
        await env.DB.prepare('INSERT OR IGNORE INTO kb_agent_schedule_dispatches(schedule_id,slot,project_id,enquiry_id,status,attempts,created_at) VALUES(?,?,?,?,?,?,?)').bind(s.id,slot,s.project_id,enquiry?.id || null,enquiry ? 'pending' : 'no_enquiry',attempt,now).run();
        dispatch = await env.DB.prepare('SELECT * FROM kb_agent_schedule_dispatches WHERE schedule_id=? AND slot=?').bind(s.id,slot).first();
      }
      if (!dispatch.enquiry_id) status = 'no_enquiry';
      else if (!(dispatch.status === 'queued' && dispatch.run_id)) {
        // The INSERT in enqueueRun repeats this fence atomically, so a schedule
        // disabled or edited between these awaits cannot launch an old job.
        const stillCurrent = await env.DB.prepare('SELECT id FROM kb_agent_schedules WHERE id=? AND enabled=1 AND revision=? AND lease_token=?').bind(s.id,s.revision,lease).first();
        if (!stillCurrent) continue;
        if (attempt > 3) throw Object.assign(new Error('Schedule recovery limit reached. Review and save this schedule to resume.'),{status:409});
        const run = await enqueueRun(env,s.project_id,{agent_id:s.agent_id,enquiry_id:dispatch.enquiry_id,request_id:`schedule:${s.id}:${slot}`,trigger:'schedule',schedule_fence:{id:s.id,revision:s.revision,lease_token:lease}},now);
        await env.DB.prepare('UPDATE kb_agent_schedule_dispatches SET run_id=?,status=?,attempts=?,last_error=NULL WHERE schedule_id=? AND slot=?').bind(run.id,'queued',attempt,s.id,slot).run();
      }
    } catch (error) {
      const permanent = error.status && error.status < 500;
      status = permanent || attempt >= 3 ? `blocked: ${permanent ? String(error.message).slice(0,200) : 'Schedule retry limit reached. Review and save this schedule to resume.'}` : 'retry_pending';
      // Keep a failure visible even if the worker died before a dispatch row was
      // written. The schedule's attempt counter fences repeated infrastructure failures.
      await env.DB.prepare('UPDATE kb_agent_schedule_dispatches SET status=?,attempts=?,last_error=? WHERE schedule_id=? AND slot=?').bind(status,attempt,String(error.message || 'Schedule dispatch failed').slice(0,200),s.id,slot).run();
      await env.DB.prepare('UPDATE kb_agent_schedules SET last_status=? WHERE id=? AND revision=? AND lease_token=?').bind(status,s.id,s.revision,lease).run();
      console.error(JSON.stringify({event:'agent_schedule_error',schedule_id:s.id,status}));
    }
    if (status === 'retry_pending') continue; // Expired lease retries the same durable slot, at most three times.
    const next = nextDaily(s.time,s.timezone,Math.max(now,slot),localDay(s.timezone,slot));
    await env.DB.prepare('UPDATE kb_agent_schedules SET next_run_at=?,last_run_at=?,last_status=?,enabled=CASE WHEN ? THEN 0 ELSE enabled END,lease_token=NULL,lease_until=NULL,attempts=0 WHERE id=? AND revision=? AND lease_token=?').bind(next,now,status,Number(status.startsWith('blocked:')),s.id,s.revision,lease).run();
  }
}
