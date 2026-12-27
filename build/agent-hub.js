/** Owner-only agent workspace. All saved text is rendered as text, outside preview frames. */
export function createAgentHub({ api, getState, toast }) {
  const $ = (selector) => document.querySelector(selector);
  const dialog = $('#dlg-agent-hub'), content = $('#hub-content'), status = $('#hub-status');
  const tabs = [['agents', 'Agents'], ['runs', 'Work inbox'], ['drafts', 'Response drafts'], ['tasks', 'Tasks'], ['approvals', 'Approvals'], ['connections', 'Connections'], ['memory', 'Memory'], ['schedules', 'Schedules']];
  const scopes = ['enquiries.read', 'knowledge.read', 'drafts.create', 'tasks.create'];
  const scopeLabels = { 'enquiries.read': 'Read website enquiries', 'knowledge.read': 'Read approved business knowledge', 'drafts.create': 'Save response drafts', 'tasks.create': 'Create follow-up tasks' };
  let epoch = 0, request = 0, tab = 'agents', selected = null, project = null, polling = null, lastDeepLink = '', activeMutation = false;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = String(text); return n; };
  const date = (value) => { if (!value) return '—'; const d = new Date(value); return Number.isFinite(d.getTime()) ? d.toLocaleString() : '—'; };
  const title = (value) => String(value || '').replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
  const context = () => ({ project: getState().project?.id, account: getState().account?.email || null, epoch });
  const current = (c) => c.epoch === epoch && c.project === getState().project?.id && c.account === (getState().account?.email || null);
  const path = (suffix, c = context()) => `project/${encodeURIComponent(c.project)}/hub/${suffix}`;
  const apiGet = (suffix, c) => api(path(suffix, c));
  const apiPost = (suffix, body = {}, c) => api(path(suffix, c), { method: 'POST', body });
  const badge = (value, text) => el('span', `hub-badge ${/^[a-z_]+$/.test(value || '') ? value : ''}`, text || title(value));
  function message(text = '', error = false) { status.textContent = text; status.dataset.error = String(error); }
  function button(text, fn, primary = false, extra = '') { const b = el('button', `btn ${primary ? 'pri' : 'ghost'} sm ${extra}`, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function actions(...buttons) { const d = el('div', 'hub-actions'); d.append(...buttons); return d; }
  function note(text, warn = false) { return el('p', `hub-banner${warn ? ' warn' : ''}`, text); }
  function head(name, description, ...buttons) { const h = el('div', 'hub-section-head'), text = el('div'); text.append(el('h3', '', name), el('p', 'hub-muted', description)); h.append(text, actions(...buttons)); return h; }
  function empty(name, description, ...buttons) { const d = el('section', 'hub-empty'); d.append(el('h4', '', name), el('p', '', description)); if (buttons.length) d.append(actions(...buttons)); return d; }
  function field(label, type = 'text', value = '', opts = []) { const wrap = el('label', '', label), input = document.createElement(type === 'textarea' ? 'textarea' : type === 'select' ? 'select' : 'input'); if (!['textarea', 'select'].includes(type)) input.type = type; if (type === 'select') for (const [v, label] of opts) { const o = el('option', '', label); o.value = v; input.append(o); } input.value = value ?? ''; input.setAttribute('aria-label', label); wrap.append(input); return { wrap, input }; }
  function check(label, checked = false) { const wrap = el('label', 'hub-check'), input = document.createElement('input'); input.type = 'checkbox'; input.checked = checked; wrap.append(input, document.createTextNode(label)); return { wrap, input }; }
  function form(titleText, submitText, save) { const f = el('form', 'hub-form'), err = el('p', 'hub-form-error'), fields = el('div', 'hub-list'), submit = el('button', 'btn pri sm', submitText); submit.type = 'submit'; f.append(el('h4', '', titleText), fields, err, actions(submit, button('Cancel', () => f.remove()))); f.addEventListener('submit', async e => { e.preventDefault(); if (activeMutation) return; const ctx = context(); activeMutation = true; err.textContent = ''; const controls = [...f.querySelectorAll('button,input,textarea,select')], disabled = new Set(controls.filter(n => n.disabled)); controls.forEach(n => { n.disabled = true; }); try { await save(ctx); } catch (e) { if (current(ctx)) err.textContent = e.status === 409 ? 'This record changed in another session. Your changes are still here. Refresh before saving again.' : e.message || 'Could not save. Please try again.'; } finally { activeMutation = false; if (current(ctx)) controls.forEach(n => { n.disabled = disabled.has(n); }); } }); return { node: f, fields, error: err }; }
  function showForm(f) { content.querySelector('.hub-form')?.remove(); content.insertBefore(f.node, content.children[1] || null); f.node.querySelector('input,select,textarea')?.focus(); f.node.scrollIntoView({ block: 'nearest' }); }
  function setHash(kind, id) { const hash = `#hub/${kind}${id ? `/${encodeURIComponent(id)}` : ''}`; lastDeepLink = hash; history.replaceState(null, '', `${location.pathname}${location.search}${hash}`); }
  function navigate(kind, id = null) { tab = kind === 'run' ? 'runs' : kind === 'draft' ? 'drafts' : kind === 'task' ? 'tasks' : kind; selected = id; setHash(kind, id); refresh(); }
  function link(text, kind, id) { const a = el('a', 'hub-link', text); a.href = `/build?project=${encodeURIComponent(getState().project.id)}#hub/${kind}/${encodeURIComponent(id)}`; a.addEventListener('click', e => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigate(kind, id); } }); return a; }
  function renderNav() { const nav = $('#hub-nav'); nav.replaceChildren(el('p', 'hub-nav-label', 'BUSINESS WORK')); for (const [key, name] of tabs) { const b = el('button', '', name); b.type = 'button'; if (key === tab) b.setAttribute('aria-current', 'page'); b.addEventListener('click', () => navigate(key)); nav.append(b); } const knowledge = el('button', 'hub-mobile-knowledge', 'Knowledge'); knowledge.type = 'button'; knowledge.addEventListener('click', () => { dialog.close(); $('#knowledge-btn').click(); }); nav.append(knowledge); }
  function metadata(values) { const dl = el('dl', 'hub-detail-meta'); for (const [name, value] of values) { const d = el('div'); d.append(el('dt', '', name), el('dd', '', value ?? '—')); dl.append(d); } return dl; }
  function sources(items) {
    const box = el('section', 'hub-card'); box.append(el('h4', '', 'Source references'));
    const list = el('ul', 'hub-source-list');
    if (!items?.length) list.append(el('li', '', 'No source references recorded.'));
    for (const source of items || []) {
      const li = el('li');
      if (typeof source === 'string') li.textContent = source;
      else {
        li.append(el('strong', '', source.title || source.key || source.type || source.kind || 'Source'));
        li.append(el('p', '', [source.id || source.ref || source.source_id, source.revision ? `revision ${source.revision}` : '', source.text || source.value || source.excerpt || ''].filter(Boolean).join(' · ')));
        const raw = source.href || source.url;
        if (raw) {
          try {
            const url = new URL(raw, location.origin), own = `/api/build/project/${encodeURIComponent(getState().project.id)}/`;
            if (url.origin === location.origin && url.pathname.startsWith(own) && /^(enquiries|knowledge\/history|hub\/memory\/[a-z0-9]+\/history|hub\/connections\/[a-z0-9]+\/reads\/[a-z0-9]+)$/.test(url.pathname.slice(own.length))) {
              const b = button('Inspect saved source', () => inspectSource(source, li, b)); b.className = 'hub-link'; li.append(b);
            } else if ((url.origin === location.origin && /^\/build(?:\?|$)/.test(url.pathname + url.search)) || (url.protocol === 'https:' && url.hostname === 'github.com')) {
              const a = el('a', 'hub-link', url.hostname === 'github.com' ? 'Open on GitHub' : 'Open source'); a.href = url.href;
              if (url.origin !== location.origin) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } li.append(a);
            }
          } catch { /* Invalid source links remain plain text. */ }
        }
      }
      list.append(li);
    }
    box.append(list); return box;
  }
  async function inspectSource(source, container, control) {
    if (container.querySelector('.hub-source-expanded')) { container.querySelector('.hub-source-expanded').remove(); control.textContent = 'Inspect saved source'; return; }
    const ctx = context(), url = new URL(source.href || source.url, location.origin), detail = el('div', 'hub-source-expanded');
    control.disabled = true; detail.textContent = 'Loading saved source…'; container.append(detail);
    try {
      const data = await api(url.pathname.slice('/api/build/'.length) + url.search);
      if (!current(ctx) || !detail.isConnected) return;
      detail.replaceChildren();
      if (url.pathname.endsWith('/enquiries')) {
        const record = (data.enquiries || []).find(e => e.id === (source.record_id || source.id?.replace(/^enquiry:/, '')));
        if (!record) detail.textContent = 'This enquiry is outside the available history. The run retains its captured reference.';
        else detail.append(el('p', 'hub-muted', [record.name, record.email, record.phone].filter(Boolean).join(' · ')), el('p', 'hub-prose', record.message), el('p', 'hub-muted', `Received ${date(record.created_at)}`));
      } else if (/\/hub\/memory\/[a-z0-9]+\/history$/.test(url.pathname)) {
        const revision = Number(url.searchParams.get('revision')) || source.revision || Number(/^memory:[^:]+:(\d+)/.exec(source.id || '')?.[1]);
        const record = (data.history || []).find(item => item.revision === revision);
        if (!record) detail.textContent = 'The exact captured memory revision is unavailable. The run’s source text remains above.';
        else detail.append(el('h4', '', `Approved memory · revision ${record.revision}`), el('p', 'hub-muted', `${record.key} · ${record.agent_id ? 'Agent-scoped' : 'Project-wide'}`), el('p', 'hub-prose', record.value), el('p', 'hub-muted', record.deleted ? 'This revision records the owner’s removal of this memory.' : `Approved ${date(record.updated_at)}`));
      } else if (url.pathname.endsWith('/knowledge/history')) {
        const revision = source.revision || Number(/^knowledge:(\d+)/.exec(source.id || '')?.[1]);
        const record = (data.revisions || []).find(r => r.revision === revision);
        if (!record) detail.textContent = 'This revision is outside the available history. The captured source text above remains part of this run.';
        else {
          detail.append(el('h4', '', `Approved knowledge · revision ${record.revision}`));
          for (const fact of record.facts || []) detail.append(el('p', 'hub-prose', `${fact.key}: ${fact.value}`));
          if (record.notes) detail.append(el('p', 'hub-prose', record.notes));
          for (const item of record.sources || []) detail.append(el('p', 'hub-prose', `${item.title}\n${item.text}`));
          for (const item of record.decisions || []) detail.append(el('p', 'hub-prose', item));
        }
      } else {
        const read = data.read;
        if (!read) detail.textContent = 'The saved connector read is unavailable.';
        else { detail.append(el('p', 'hub-muted', `${read.repository?.full_name || read.repository || 'GitHub'} · ${date(read.checked_at || read.created_at)}`)); for (const issue of read.issues || []) detail.append(el('p', 'hub-prose', `#${issue.number} ${issue.title}\n${issue.body || ''}`)); }
      }
      control.textContent = 'Hide source';
    } catch (error) { if (current(ctx) && detail.isConnected) detail.textContent = error.message || 'Could not load this saved source.'; }
    finally { if (current(ctx)) control.disabled = false; }
  }
  function mode(run) { return badge(run.mode, run.mode === 'fixture' ? 'Fixture · no model used' : run.mode === 'real_model' ? 'Real model' : 'Model not recorded'); }
  async function perform(suffix, body, success) { if (activeMutation) return; const ctx = context(); activeMutation = true; message('Saving…'); try { await apiPost(suffix, body, ctx); if (current(ctx)) { toast(success); await refresh(); } } catch (e) { if (current(ctx)) message(e.message || 'Action failed. Please retry.', true); } finally { activeMutation = false; } }
  async function refresh(quiet = false) {
    clearTimeout(polling); if (!dialog.open || !getState().project) return;
    const ctx = context(), seq = ++request, detail = selected, target = tab;
    renderNav(); if (!quiet) { content.replaceChildren(el('p', 'hub-loading', 'Loading saved workspace…')); message(); }
    try {
      let data;
      if (detail && ['runs', 'drafts', 'tasks'].includes(target)) data = await apiGet(`${target}/${encodeURIComponent(detail)}`, ctx);
      else if (target === 'approvals') data = await apiGet('runs', ctx);
      else data = await apiGet(target, ctx);
      if (!current(ctx) || seq !== request || !dialog.open) return;
      content.replaceChildren(); message();
      if (detail && target === 'runs') renderRun(data);
      else if (detail && ['drafts', 'tasks'].includes(target)) renderOutput(data[target === 'drafts' ? 'draft' : 'task'], target);
      else if (target === 'agents') renderAgents(data.agents || []);
      else if (target === 'runs' || target === 'approvals') renderRuns(data.runs || [], target === 'approvals');
      else if (target === 'drafts' || target === 'tasks') renderOutputs(data[target] || [], target);
      else if (target === 'connections') renderConnections(data.connections || []);
      else if (target === 'memory') renderMemory(data.memories || []);
      else if (target === 'schedules') renderSchedules(data.schedules || []);
      const running = detail ? ['queued', 'running', 'retry_wait'].includes(data.run?.status) : (data.runs || []).some(r => ['queued', 'running', 'retry_wait'].includes(r.status));
      if (running) polling = setTimeout(() => { if (!content.querySelector('form')) refresh(true); }, 5000);
    } catch (e) { if (current(ctx) && seq === request) { if (!quiet) content.replaceChildren(empty('Workspace could not load', e.message || 'Please check your connection.', button('Try again', () => refresh()))); message(e.message || 'Could not refresh this workspace.', true); } }
  }
  function renderAgents(agents) {
    content.append(head('Agents', 'Give an agent a job, a clear scope and the facts it needs.', button('Create agent', () => agentForm(), true)));
    if (!agents.length) { content.append(empty('Start with your first enquiry.', 'Your agent reads a website enquiry, uses approved knowledge and saves a response draft and follow-up task.', button('Create enquiry agent', () => agentForm(), true))); return; }
    const grid = el('div', 'hub-grid');
    for (const a of agents) { const card = el('article', 'hub-card'), top = el('div', 'hub-card-top'); top.append(el('h4', '', a.name), badge(a.enabled ? 'active' : 'paused', a.enabled ? 'Enabled' : 'Paused')); card.append(top, el('p', 'hub-muted', a.template === 'enquiry_digest' ? 'Enquiry triage & follow-up plan' : 'Enquiry response & follow-up'), el('p', 'hub-note', `Version ${a.version || a.current_version || 1} · ${a.trigger === 'new_enquiry' ? 'New website enquiries' : 'Manual runs'}`)); card.append(el('p', 'hub-muted', a.instructions || 'Use confirmed facts. Ask when information is missing.')); card.append(actions(button('Run agent', () => runForm(a), true), button('Configure', () => agentForm(a)))); grid.append(card); } content.append(grid);
  }
  function agentForm(agent = {}) {
    const editing = Boolean(agent.id), ctx = context();
    const name = field('Agent name', 'text', agent.name || 'Enquiry assistant');
    const template = field('Template', 'select', agent.template || 'enquiry_reply', [['enquiry_reply', 'Enquiry response + follow-up'], ['enquiry_digest', 'Enquiry triage + follow-up plan']]);
    const instructions = field('Instructions', 'textarea', agent.instructions || 'Use confirmed business facts. Answer the enquiry clearly. Flag missing information for the owner.');
    const trigger = field('Trigger', 'select', agent.trigger || 'manual', [['manual', 'Run manually'], ['new_enquiry', 'Every new website enquiry']]);
    const approval = check('Ask for approval before saving outputs', Boolean(agent.approval_required)), enabled = check('Agent enabled', agent.enabled !== false);
    name.input.required = true; name.input.maxLength = 100; instructions.input.maxLength = 2000;
    const selectedScopes = scopes.map(scope => [scope, check(scopeLabels[scope], (agent.tools || scopes).includes(scope))]);
    const github = check('Read connected GitHub issues', Boolean(agent.tools?.includes('github.issues.read')));
    const connection = field('GitHub connection', 'select', '', [['', 'Choose a connected repository']]);
    const connectionStatus = el('p', 'hub-muted'), external = el('fieldset');
    external.append(el('legend', '', 'Optional internal issue context'), github.wrap, connection.wrap, connectionStatus, el('p', 'hub-muted', 'Read-only issue context is available only for internal triage. No issues are changed and no customer message is sent.'));
    let connectionsLoaded = false, connectionsLoading = false;
    const f = form(editing ? `Configure ${agent.name}` : 'Create an agent', editing ? 'Save new version' : 'Create agent', async c => {
      const internal = template.input.value === 'enquiry_digest', useGithub = internal && github.input.checked;
      if (useGithub && !connection.input.value) throw new Error('Choose a healthy GitHub connection, or turn off issue access.');
      const tools = selectedScopes.filter(([, check]) => check.input.checked).map(([scope]) => scope);
      if (useGithub) tools.push('github.issues.read');
      await apiPost(editing ? `agents/${agent.id}` : 'agents', {
        name: name.input.value, template: template.input.value, instructions: instructions.input.value,
        trigger: trigger.input.value, tools, approval_required: approval.input.checked, enabled: enabled.input.checked,
        ...(internal ? { connection_id: useGithub ? connection.input.value : null } : {}),
        ...(editing ? { expected_version: agent.version || agent.current_version } : {}),
      }, c);
      if (current(c)) { toast(editing ? 'Agent version saved. Existing runs retain their original version.' : 'Agent created.'); await refresh(); }
    });
    async function loadConnections() {
      if (connectionsLoaded || connectionsLoading) return;
      connectionsLoading = true; connection.input.disabled = true; connectionStatus.textContent = 'Loading this project’s connections…';
      try {
        const result = await apiGet('connections', ctx);
        if (!current(ctx) || !f.node.isConnected) return;
        const available = (result.connections || []).filter(c => c.provider === 'github' && c.status === 'healthy' && !c.revoked_at);
        for (const c of available) { const option = el('option', '', c.repository); option.value = c.id; connection.input.append(option); }
        connection.input.value = agent.connection_id || '';
        connectionsLoaded = true;
        connectionStatus.textContent = available.length ? 'Only healthy connections from this project are available.' : 'No healthy GitHub connection yet. Connect and check a repository in Connections, then return here.';
      } catch (error) { if (current(ctx) && f.node.isConnected) connectionStatus.textContent = error.message || 'Connections could not load. You can save this agent without GitHub access.'; }
      finally { connectionsLoading = false; if (current(ctx) && f.node.isConnected) connection.input.disabled = !github.input.checked || !connectionsLoaded; }
    }
    function toggleGithub() {
      const internal = template.input.value === 'enquiry_digest';
      external.hidden = !internal;
      connection.wrap.hidden = !github.input.checked;
      connection.input.required = internal && github.input.checked;
      connection.input.disabled = !internal || !github.input.checked || !connectionsLoaded;
      if (internal) loadConnections();
    }
    template.input.addEventListener('change', toggleGithub); github.input.addEventListener('change', toggleGithub);
    const row = el('div', 'hub-form-cols'); row.append(name.wrap, template.wrap);
    const toolset = el('fieldset'); toolset.append(el('legend', '', 'Allowed tools')); selectedScopes.forEach(([, c]) => toolset.append(c.wrap));
    f.fields.append(row, instructions.wrap, trigger.wrap, toolset, external, approval.wrap, enabled.wrap, el('p', 'hub-muted', 'Drafts stay private. This agent cannot send messages or contact customers. Each run keeps its original agent version.'));
    showForm(f); toggleGithub();
  }
  async function runForm(agent) {
    const ctx = context(); message('Loading website enquiries…');
    try { const [enquiriesData, agentsData] = await Promise.all([api(`project/${ctx.project}/enquiries`), agent ? Promise.resolve({ agents: [agent] }) : apiGet('agents', ctx)]); if (!current(ctx)) return; message(); const agents = (agentsData.agents || []).filter(a => a.enabled !== false), enquiries = enquiriesData.enquiries || []; if (!agents.length || !enquiries.length) { message(!agents.length ? 'Create and enable an agent first.' : 'No website enquiries yet. Publish your website and submit an enquiry through its form.', true); return; }
      const chosen = field('Agent', 'select', agent?.id || agents[0].id, agents.map(a => [a.id, a.name])), enquiry = field('Website enquiry', 'select', enquiries[0].id, enquiries.map(e => [e.id, `${e.name || e.email || 'Visitor'} · ${(e.message || '').slice(0, 90)}`])), preview = el('p', 'hub-prose'); const updatePreview = () => { preview.textContent = enquiries.find(e => e.id === enquiry.input.value)?.message || ''; }; enquiry.input.addEventListener('change', updatePreview); updatePreview(); const requestId = crypto.randomUUID();
      const f = form('Run against a saved enquiry', 'Start run', async c => { const result = await apiPost('runs', { agent_id: chosen.input.value, enquiry_id: enquiry.input.value, request_id: requestId }, c); if (current(c)) { toast('Run queued. You can close this workspace while it runs.'); navigate('run', result.run?.id || result.id); } }); f.fields.append(chosen.wrap, enquiry.wrap, preview, el('p', 'hub-muted', 'This creates saved records. It does not send a reply to the customer.')); showForm(f);
    } catch (e) { if (current(ctx)) message(e.message || 'Could not load enquiries.', true); }
  }
  function renderRuns(runs, approvals) {
    content.append(head(approvals ? 'Approvals' : 'Work inbox', approvals ? 'Review the proposed outputs before they are saved.' : 'Inspect work, resolve blockers and follow every saved result.', button('Refresh', () => refresh()), ...(!approvals ? [button('New run', () => runForm(), true)] : [])));
    const visible = approvals ? runs.filter(r => r.status === 'awaiting_approval') : runs;
    if (!visible.length) { content.append(empty(approvals ? 'No approvals waiting.' : 'No work yet.', approvals ? 'Runs that need your decision appear here.' : 'Run an agent on a real website enquiry to see its progress and outputs.')); return; }
    const list = el('div', 'hub-list'); for (const run of visible) { const row = el('article', 'hub-row'), text = el('div'); text.append(el('strong', '', run.agent_name || `Run ${run.id.slice(0, 8)}`), el('p', 'hub-muted', `${date(run.created_at)} · ${title(run.checkpoint || 'queued')}`)); const badges = el('div', 'hub-badges'); badges.append(badge(run.status), mode(run)); text.append(badges); if (run.reason) text.append(el('p', 'hub-muted', run.reason)); row.append(text, actions(button(approvals ? 'Review proposal' : 'View run', () => navigate('run', run.id), approvals))); list.append(row); } content.append(list);
  }
  function renderRun(data) {
    const { run, events = [], drafts = [], tasks = [] } = data; if (!run) { content.append(empty('Run unavailable', 'The server did not return a run record.')); return; }
    content.append(button('← Work inbox', () => navigate('runs'), false, 'hub-back'), head(run.agent_name || 'Agent run', `Run ${run.id}`)); const detail = el('div', 'hub-detail'), badges = el('div', 'hub-badges'); badges.append(badge(run.status), mode(run)); detail.append(badges);
    if (run.mode === 'fixture') detail.append(note('Fixture execution: application workflow exercised without a real model. This is not real-model verification.', true));
    if (run.status === 'completed') detail.append(note(run.verified_at ? `Outputs verified ${date(run.verified_at)}. The reply remains a draft; no customer was contacted.` : 'Completion has no verification timestamp. Inspect the saved records before relying on it.', !run.verified_at));
    if (run.reason) detail.append(note(run.reason, true));
    detail.append(metadata([['Agent version', run.agent_version], ['Checkpoint', title(run.checkpoint)], ['Attempts', run.attempts], ['Created', date(run.created_at)], ['Updated', date(run.updated_at)], ['Enquiry', run.enquiry_id]]));
    if (data.context?.enquiry) { const source = data.context.enquiry, card = el('section', 'hub-card'); card.append(el('h4', '', 'Original website enquiry'), el('p', 'hub-muted', [source.name, source.email, source.phone].filter(Boolean).join(' · ')), el('p', 'hub-prose', source.message), el('p', 'hub-note', `Captured for this run ${date(data.context.captured_at)}`)); detail.append(card); }
    if (run.status === 'awaiting_approval') { const proposed = data.proposal || run.proposal || run.plan; if (proposed) { const p = el('section', 'hub-card'); p.append(el('h4', '', 'Proposed response draft'), el('p', 'hub-prose', proposed.draft?.subject || ''), el('p', 'hub-prose', proposed.draft?.body || ''), el('h4', 'hub-proposal-task', 'Proposed follow-up task'), el('p', 'hub-prose', proposed.task?.title || ''), el('p', 'hub-prose', proposed.task?.body || ''), el('p', 'hub-muted', proposed.task?.due_in_hours ? `Due in ${proposed.task.due_in_hours} hours` : '')); detail.append(p); } detail.append(note('Approval allows this run to save its response draft and follow-up task. It does not send a message.')); detail.append(actions(button('Approve outputs', () => perform(`runs/${run.id}/approve`, { decision: 'approve' }, 'Approved. The run will continue.'), true), button('Reject', () => perform(`runs/${run.id}/approve`, { decision: 'reject' }, 'Proposal rejected.')))); }
    if (['queued', 'running', 'retry_wait', 'blocked', 'awaiting_approval'].includes(run.status)) detail.append(actions(button('Cancel run', () => perform(`runs/${run.id}/cancel`, {}, 'Cancellation requested.'), false, 'hub-button-danger')));
    if (['blocked', 'retry_wait'].includes(run.status)) detail.append(actions(button('Retry from checkpoint', () => perform(`runs/${run.id}/retry`, {}, 'Retry queued.'), true)));
    const outputs = el('section', 'hub-card'); outputs.append(el('h4', '', 'Saved outputs')); if (!drafts.length && !tasks.length) outputs.append(el('p', 'hub-muted', 'No saved output records yet.')); for (const d of drafts) { const p = el('p'); p.append(link(`Response draft: ${d.subject || d.id}`, 'draft', d.id)); outputs.append(p); } for (const t of tasks) { const p = el('p'); p.append(link(`Follow-up task: ${t.title || t.id}`, 'task', t.id)); outputs.append(p); } detail.append(outputs, sources(data.sources || []));
    const timeline = el('section', 'hub-card'), list = el('ol', 'hub-timeline'); timeline.append(el('h4', '', 'Activity')); for (const event of events) { const item = el('li'); item.append(el('strong', '', event.message || title(event.type || event.kind)), el('p', '', date(event.created_at))); const details = event.details || event.detail; if (details) item.append(el('p', '', typeof details === 'string' ? details : JSON.stringify(details))); list.append(item); } if (!events.length) timeline.append(el('p', 'hub-muted', 'No activity recorded.')); timeline.append(list); detail.append(timeline); content.append(detail);
  }
  function renderOutputs(records, kind) {
    const drafts = kind === 'drafts'; content.append(head(drafts ? 'Response drafts' : 'Tasks', drafts ? 'Saved replies for your review. A draft has not been sent.' : 'Persisted follow-up work, linked to its enquiry and agent run.', button('Refresh', () => refresh())));
    if (!records.length) { content.append(empty(drafts ? 'No response drafts yet.' : 'No tasks yet.', 'Completed enquiry agents save their work here, with source references.')); return; } const list = el('div', 'hub-list'); for (const r of records) { const row = el('article', 'hub-row'), text = el('div'); text.append(el('strong', '', drafts ? r.subject : r.title), el('p', 'hub-muted', `${date(r.created_at)}${!drafts && r.due_at ? ` · Due ${date(r.due_at)}` : ''}`)); row.append(text, actions(badge(r.status), button('Open', () => navigate(drafts ? 'draft' : 'task', r.id)))); list.append(row); } content.append(list);
  }
  function renderOutput(record, kind) {
    if (!record) { content.append(empty('Record unavailable', 'No saved record was returned.')); return; } const draft = kind === 'drafts'; content.append(button(`← ${draft ? 'Response drafts' : 'Tasks'}`, () => navigate(kind), false, 'hub-back'), head(draft ? record.subject : record.title, `Saved record ${record.id}`)); const detail = el('div', 'hub-detail'); detail.append(note(draft ? 'Draft only. This reply has not been sent and the customer has not been contacted.' : `Task status: ${title(record.status)}.`), metadata([['Created', date(record.created_at)], ['Enquiry', record.enquiry_id], [draft ? 'Status' : 'Due', draft ? 'Draft · not sent' : date(record.due_at)]]), el('div', 'hub-card hub-prose', record.body)); if (record.run_id) detail.append(link('Open originating run', 'run', record.run_id)); if (!draft) detail.append(actions(button(record.status === 'done' ? 'Reopen task' : 'Mark done', () => perform(`tasks/${record.id}`, { status: record.status === 'done' ? 'open' : 'done', expected_updated_at: record.updated_at }, 'Task updated.'), true))); detail.append(sources(record.sources || [])); content.append(detail);
  }
  function renderConnections(connections) {
    content.append(head('Connections', 'Connect a scoped service. Credentials stay on the server.', button('Connect GitHub', () => connectionForm(), true)), note('GitHub is read-only: read repository details and open issues. A connection here belongs to this project; assistant-side integrations are separate.'));
    if (!connections.length) { content.append(empty('Bring your tools into this project.', 'Connect a public GitHub repository without credentials, or supply a read-only token for a private repository.')); return; }
    const list = el('div', 'hub-list'); for (const c of connections) { const card = el('article', 'hub-card'), top = el('div', 'hub-card-top'); top.append(el('h4', '', c.repository || 'GitHub'), badge(c.status)); card.append(top, el('p', 'hub-muted', `GitHub · read-only · ${c.credential_kind || 'public'}`), el('p', 'hub-note', c.checked_at ? `Last checked ${date(c.checked_at)}` : 'Not checked yet.')); if (c.last_error) card.append(el('p', 'hub-muted', c.last_error)); card.append(actions(button('Check connection', () => perform(`connections/${c.id}/check`, {}, 'Connection check finished.')), button('Read open issues', () => readConnection(c), true), button('Saved reads', () => connectionReads(c)), button('Revoke', () => revokeConnection(c), false, 'hub-button-danger'))); if (c.revoked_at || c.status === 'revoked') card.querySelectorAll('button').forEach(b => { if (b.textContent !== 'Saved reads') b.disabled = true; }); list.append(card); } content.append(list);
  }
  function connectionForm() {
    const repo = field('Repository (owner/repository)', 'text', ''), token = field('Read-only GitHub token (optional for public repositories)', 'password', ''); repo.input.required = true; repo.input.placeholder = 'your-business/customer-requests'; token.input.autocomplete = 'new-password'; token.input.maxLength = 512; const f = form('Connect a GitHub repository', 'Save connection', async ctx => { await apiPost('connections', { provider: 'github', repository: repo.input.value.trim(), ...(token.input.value ? { token: token.input.value } : {}) }, ctx); token.input.value = ''; if (current(ctx)) { toast('Connection saved. Check access before using it.'); await refresh(); } }); f.fields.append(repo.wrap, token.wrap, el('p', 'hub-muted', 'For private repositories use a fine-grained token limited to this repository, with read access to metadata and issues. Tokens are never displayed again.')); showForm(f);
  }
  function revokeConnection(connection) { const f = form(`Revoke ${connection.repository}`, 'Revoke connection', async ctx => { await apiPost(`connections/${connection.id}/revoke`, {}, ctx); if (current(ctx)) { toast('Connection revoked.'); await refresh(); } }); f.fields.append(el('p', 'hub-muted', 'This removes this project’s access. Saved read records remain available for inspection.')); showForm(f); }
  async function readConnection(connection) { const ctx = context(); message('Reading repository and open issues…'); try { const result = await apiPost(`connections/${connection.id}/read`, {}, ctx); if (current(ctx)) { message(); renderConnectionRead(connection, result.read || result, result); } } catch (e) { if (current(ctx)) message(e.message || 'Repository read failed.', true); } }
  async function connectionReads(connection) { const ctx = context(); message('Loading saved reads…'); try { const result = await apiGet(`connections/${connection.id}/reads`, ctx); if (!current(ctx)) return; content.replaceChildren(button('← Connections', () => navigate('connections'), false, 'hub-back'), head('Saved repository reads', connection.repository)); const list = el('div', 'hub-list'); for (const read of result.reads || []) { const row = el('article', 'hub-row'); row.append(el('strong', '', date(read.created_at || read.checked_at)), button('Open saved read', async () => { try { const result = await apiGet(`connections/${connection.id}/reads/${read.id}`, ctx); if (current(ctx)) renderConnectionRead(connection, result.read); } catch (e) { if (current(ctx)) message(e.message, true); } })); list.append(row); } content.append(list.children.length ? list : empty('No saved reads yet.', 'Read this repository to create a persisted snapshot.')); message(); } catch (e) { if (current(ctx)) message(e.message, true); } }
  function renderConnectionRead(connection, read, result = {}) { content.replaceChildren(button('← Connections', () => navigate('connections'), false, 'hub-back'), head('Repository snapshot', connection.repository)); const snapshot = read.snapshot || read.data || read.payload || result, issues = read.issues || snapshot.issues || result.issues || []; content.append(note('Read-only operation. No issue was created and no external message was sent.'), metadata([['Saved read', read.id], ['Read at', date(read.created_at || read.checked_at || result.checked_at)], ['Open issues returned', issues.length]])); const list = el('div', 'hub-list'); for (const issue of issues) { const card = el('article', 'hub-card'); card.append(el('h4', '', `#${issue.number} ${issue.title}`), el('p', 'hub-prose', (issue.body || '').slice(0, 4000))); const raw = issue.html_url || issue.url; if (raw) { try { const url = new URL(raw); if (url.protocol === 'https:' && url.hostname === 'github.com') { const a = el('a', 'hub-link', 'Open on GitHub'); a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; card.append(a); } } catch { /* no unsafe link */ } } list.append(card); } content.append(list.children.length ? list : empty('No open issues returned.', 'The saved read record is still available above.'), sources(read.source_refs || [])); }
  function renderMemory(memories) {
    content.append(head('Memory', 'Owner-approved context for this project or one agent. Confirmed business knowledge remains the source of facts.', button('Add memory', () => memoryForm(), true)));
    if (!memories.length) { content.append(empty('Keep useful context.', 'Save a tone preference or an agreed way of working. Memories are scoped and editable by the project owner.')); return; }
    const list = el('div', 'hub-list'); for (const m of memories) { const card = el('article', 'hub-card'); card.append(el('h4', '', m.key), el('p', 'hub-prose', m.value), el('p', 'hub-note', `${m.agent_id ? `Agent ${m.agent_id}` : 'Project-wide'} · revision ${m.revision} · ${date(m.updated_at)}`), actions(button('Edit', () => memoryForm(m)), button('Remove', () => removeMemory(m), false, 'hub-button-danger'))); list.append(card); } content.append(list);
  }
  async function memoryForm(memory = {}) {
    const ctx = context(); try { const { agents = [] } = await apiGet('agents', ctx); if (!current(ctx)) return; const key = field('Memory name', 'text', memory.key || ''), value = field('Approved context', 'textarea', memory.value || ''), scope = field('Scope', 'select', memory.agent_id || '', [['', 'This project'], ...agents.map(a => [a.id, a.name])]); key.input.required = value.input.required = true; key.input.maxLength = 80; value.input.maxLength = 2000; const f = form(memory.id ? 'Edit memory' : 'Add approved memory', 'Save memory', async c => { await apiPost(memory.id ? `memory/${memory.id}` : 'memory', { key: key.input.value, value: value.input.value, agent_id: scope.input.value || null, ...(memory.id ? { expected_revision: memory.revision } : {}) }, c); if (current(c)) { toast('Approved memory saved.'); await refresh(); } }); f.fields.append(key.wrap, value.wrap, scope.wrap); showForm(f); } catch (e) { if (current(ctx)) message(e.message || 'Could not load memory scopes.', true); }
  }
  function removeMemory(memory) { const f = form(`Remove ${memory.key}`, 'Remove memory', async ctx => { await api(path(`memory/${memory.id}?revision=${memory.revision}`, ctx), { method: 'DELETE' }); if (current(ctx)) { toast('Memory removed.'); await refresh(); } }); f.fields.append(el('p', 'hub-muted', 'Future runs will no longer retrieve this memory. Historical run snapshots are retained.')); showForm(f); }
  function renderSchedules(schedules) {
    content.append(head('Schedules', 'Run once a day in your business timezone. Each run selects the oldest open enquiry still needing this agent’s work.', button('New schedule', () => scheduleForm(), true)), note('New-enquiry triggers are configured on each agent. Daily schedules continue on the server while this workspace is closed.'));
    if (!schedules.length) { content.append(empty('No schedules yet.', 'Choose a daily time and a timezone. A schedule with no eligible enquiry records that there was no work to do.')); return; }
    const list = el('div', 'hub-list'); for (const s of schedules) { const card = el('article', 'hub-card'), top = el('div', 'hub-card-top'); top.append(el('h4', '', `${s.time} · ${s.timezone}`), badge(s.enabled ? 'active' : 'paused', s.enabled ? 'Enabled' : 'Paused')); card.append(top, el('p', 'hub-muted', s.agent_name || `Agent ${s.agent_id}`), el('p', 'hub-note', `Next: ${date(s.next_run_at)} · Last: ${date(s.last_run_at)}${s.last_status ? ` · ${title(s.last_status)}` : ''}`), actions(button('Edit schedule', () => scheduleForm(s)))); list.append(card); } content.append(list);
  }
  async function scheduleForm(schedule = {}) {
    const ctx = context(); try { const { agents = [] } = await apiGet('agents', ctx); if (!current(ctx)) return; if (!agents.length) { message('Create an agent before scheduling it.', true); return; } const agent = field('Agent', 'select', schedule.agent_id || agents[0].id, agents.map(a => [a.id, a.name])), time = field('Daily time', 'time', schedule.time || '09:00'), zone = field('Timezone', 'text', schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Dubai'), enabled = check('Schedule enabled', schedule.enabled !== false); time.input.required = zone.input.required = true; zone.input.placeholder = 'Asia/Dubai'; zone.input.maxLength = 80; const f = form(schedule.id ? 'Edit daily schedule' : 'Create daily schedule', 'Save schedule', async c => { try { new Intl.DateTimeFormat('en', { timeZone: zone.input.value }).format(); } catch { throw new Error('Enter a valid timezone such as Asia/Dubai or Europe/London.'); } await apiPost(schedule.id ? `schedules/${schedule.id}` : 'schedules', { agent_id: agent.input.value, time: time.input.value, timezone: zone.input.value, enabled: enabled.input.checked, ...(schedule.id ? { expected_revision: schedule.revision } : {}) }, c); if (current(c)) { toast('Schedule saved.'); await refresh(); } }); const row = el('div', 'hub-form-cols'); row.append(time.wrap, zone.wrap); f.fields.append(agent.wrap, row, enabled.wrap, el('p', 'hub-muted', 'Times follow the selected timezone, including daylight saving changes.')); showForm(f); } catch (e) { if (current(ctx)) message(e.message || 'Could not load agents.', true); }
  }
  function readDeepLink() { const match = /^#hub\/(agents|runs|run|drafts|draft|tasks|task|approvals|connections|memory|schedules)(?:\/([^/]+))?$/.exec(location.hash); if (!match || !getState().project || !getState().headN) return false; let id = null; try { id = match[2] ? decodeURIComponent(match[2]) : null; } catch { return false; } tab = match[1] === 'run' ? 'runs' : match[1] === 'draft' ? 'drafts' : match[1] === 'task' ? 'tasks' : match[1]; selected = id; lastDeepLink = location.hash; return true; }
  function open() { if (!getState().project || !getState().headN || !getState().cfg?.features?.agents || getState().busy) return; project = getState().project.id; $('#hub-project').textContent = getState().project.title || project; if (!dialog.open) dialog.showModal(); if (!readDeepLink()) { tab = 'agents'; selected = null; setHash(tab); } refresh(); }
  function update() { const state = getState(), ready = Boolean(state.project && state.headN && state.cfg?.features?.agents); $('#agents-btn').hidden = !ready; $('#agents-btn').disabled = state.busy; if (project && project !== state.project?.id) reset(); if (ready && location.hash.startsWith('#hub/') && location.hash !== lastDeepLink && !state.busy) open(); }
  function reset() { epoch++; request++; clearTimeout(polling); project = null; selected = null; lastDeepLink = ''; activeMutation = false; content.replaceChildren(); message(); if (dialog.open) dialog.close(); }
  $('#agents-btn').addEventListener('click', open);
  $('#hub-close').addEventListener('click', () => dialog.close());
  $('#hub-knowledge').addEventListener('click', () => { dialog.close(); $('#knowledge-btn').click(); });
  dialog.addEventListener('close', () => { clearTimeout(polling); if (location.hash.startsWith('#hub/')) history.replaceState(null, '', `${location.pathname}${location.search}`); lastDeepLink = ''; });
  window.addEventListener('hashchange', () => { if (location.hash.startsWith('#hub/')) open(); });
  return { update, reset, open };
}
