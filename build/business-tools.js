import { KNOWLEDGE_LIMITS as LIMITS, ENQUIRY_STATUSES, knowledgePayload, enquiryStatus, filteredEnquiries, workflowRequestCurrent, websiteCheckState } from './business-state.js?v=1';

/** Owner-only workflows. Nothing from these panels is inserted into the public page. */
export function createBusinessTools({ api, getState, toast, onKnowledgeSaved, onFixCheck }) {
  const $ = (selector, root = document) => root.querySelector(selector);
  let epoch = 0;
  let knowledge = null;
  let knowledgeProject = null;
  let knowledgeBusy = false;
  let enquiries = [];
  let enquiryRequest = 0;
  let report = null;
  let checkRequest = 0;
  let checkBusy = false;
  const context = () => ({ project: getState().project?.id, account: getState().account?.email || null, epoch });
  const current = (request) => workflowRequestCurrent(request, getState(), epoch);
  const status = (id, text) => { $(id).textContent = text; };
  const dateText = (value) => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleString() : '';
  const element = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const show = (id) => { if (!$(id).open) $(id).showModal(); };

  function update() {
    const state = getState(), ready = Boolean(state.project && state.headN), website = state.service === 'website';
    $('#knowledge-btn').hidden = !(ready && state.cfg?.features?.knowledge);
    $('#knowledge-btn').disabled = state.busy;
    $('#check-btn').hidden = !(ready && website && state.cfg?.features?.browserChecks);
    $('#check-btn').disabled = state.busy;
    $('#check-run').disabled = checkBusy || state.busy || !ready;
    $('#check-fix').disabled = checkBusy || state.busy || !ready;
    if ($('#dlg-check').open) renderCheck();
  }

  function reset() {
    epoch++; enquiryRequest++; checkRequest++;
    knowledge = null; knowledgeProject = null; knowledgeBusy = false; enquiries = []; report = null; checkBusy = false;
    for (const id of ['#dlg-knowledge', '#dlg-enquiries', '#dlg-check']) if ($(id).open) $(id).close();
    $('#knowledge-facts').replaceChildren(); $('#knowledge-sources').replaceChildren(); $('#knowledge-decisions').replaceChildren();
    $('#knowledge-notes').value = ''; $('#knowledge-conflict').hidden = true;
    $('#knowledge-fields').disabled = false; $('#knowledge-save').disabled = true;
    $('#enquiries-list').replaceChildren(); $('#check-results').replaceChildren();
    for (const id of ['#knowledge-status', '#knowledge-revision', '#enquiries-status', '#check-status', '#check-summary', '#check-version']) status(id, '');
  }

  function makeField(labelText, name, inputValue, max, multiline = false) {
    const label = element('label', 'business-field'); label.appendChild(element('span', 'lab', labelText));
    const input = document.createElement(multiline ? 'textarea' : 'input'); input.dataset.field = name; input.maxLength = max; input.value = inputValue || ''; input.required = true;
    if (multiline) input.rows = 3;
    label.appendChild(input); return label;
  }

  function addRow(kind, value = {}) {
    const list = $(`#knowledge-${kind}`), max = LIMITS[kind];
    if (list.children.length >= max) { status('#knowledge-status', `You can save up to ${max} ${kind}.`); return; }
    const row = element('div', `knowledge-row knowledge-${kind}`);
    if (kind === 'facts') row.append(makeField('Fact name', 'key', value.key, LIMITS.factKey), makeField('Confirmed value', 'value', value.value, LIMITS.factValue, true));
    else if (kind === 'sources') row.append(makeField('Source title', 'title', value.title, LIMITS.sourceTitle), makeField('Source text', 'text', value.text, LIMITS.sourceText, true));
    else row.append(makeField('Decision', 'decision', typeof value === 'string' ? value : '', LIMITS.decision, true));
    const remove = element('button', 'btn ghost sm', 'Remove'); remove.type = 'button'; remove.setAttribute('aria-label', `Remove ${kind === 'facts' ? 'fact' : kind === 'sources' ? 'source' : 'decision'}`);
    remove.addEventListener('click', () => { row.remove(); knowledgeDirty(); }); row.appendChild(remove); list.appendChild(row);
    return row;
  }

  function knowledgeDirty() {
    if (!knowledgeBusy && knowledge) status('#knowledge-status', 'Unsaved changes.');
  }
  function renderKnowledge(snapshot) {
    knowledge = snapshot;
    for (const kind of ['facts', 'sources', 'decisions']) { $(`#knowledge-${kind}`).replaceChildren(); for (const item of snapshot[kind] || []) addRow(kind, item); }
    $('#knowledge-notes').value = snapshot.notes || '';
    status('#knowledge-revision', snapshot.revision ? `Saved revision ${snapshot.revision}${dateText(snapshot.updated_at) ? ` · ${dateText(snapshot.updated_at)}` : ''}` : 'No business knowledge saved yet.');
    $('#knowledge-conflict').hidden = true;
  }
  function knowledgeDraft() {
    const rows = (kind) => [...$(`#knowledge-${kind}`).children].map((row) => Object.fromEntries([...row.querySelectorAll('[data-field]')].map((field) => [field.dataset.field, field.value])));
    return { facts: rows('facts'), notes: $('#knowledge-notes').value, sources: rows('sources'), decisions: rows('decisions').map((item) => item.decision) };
  }
  function setKnowledgeBusy(value) {
    knowledgeBusy = value; $('#knowledge-fields').disabled = value; $('#knowledge-save').disabled = value || !knowledge; $('#knowledge-reload').disabled = value;
  }
  async function loadKnowledge() {
    if (knowledgeBusy) return;
    const request = context();
    if (!request.project) return;
    setKnowledgeBusy(true); status('#knowledge-status', 'Loading saved knowledge…');
    try {
      const snapshot = await api(`project/${request.project}/knowledge`);
      if (!current(request)) return;
      renderKnowledge(snapshot); knowledgeProject = request.project; status('#knowledge-status', '');
    } catch (err) { if (current(request)) status('#knowledge-status', err.message || 'Could not load business knowledge.'); }
    finally { if (current(request)) setKnowledgeBusy(false); }
  }
  async function openKnowledge() {
    if (!getState().project || getState().busy || !getState().cfg?.features?.knowledge) return;
    show('#dlg-knowledge');
    if (knowledgeProject !== getState().project.id || !knowledge) await loadKnowledge();
  }
  async function saveKnowledge(event) {
    event.preventDefault();
    if (knowledgeBusy || !knowledge) return;
    const request = context();
    let body;
    try { body = knowledgePayload(knowledgeDraft(), knowledge.revision); }
    catch (err) { status('#knowledge-status', err.message); return; }
    setKnowledgeBusy(true); status('#knowledge-status', 'Saving business knowledge…');
    try {
      const snapshot = await api(`project/${request.project}/knowledge`, { method: 'POST', body });
      if (!current(request)) return;
      renderKnowledge(snapshot); status('#knowledge-status', 'Saved. Your assistant and future edits will use this knowledge.'); onKnowledgeSaved();
    } catch (err) {
      if (!current(request)) return;
      if (err.status === 409) {
        $('#knowledge-conflict').hidden = false;
        status('#knowledge-status', 'Another session saved newer knowledge. Your unsaved text is still here.');
      } else status('#knowledge-status', err.message || 'Could not save. Your unsaved text is still here.');
    } finally { if (current(request)) setKnowledgeBusy(false); }
  }

  function renderEnquiries() {
    const list = $('#enquiries-list'), filter = $('#enquiries-filter').value;
    list.replaceChildren();
    const visible = filteredEnquiries(enquiries, filter);
    if (!visible.length) { list.textContent = filter === 'all' ? 'No enquiries yet.' : `No ${filter} enquiries.`; return; }
    for (const enquiry of visible) {
      const card = element('article', 'enquiry');
      card.appendChild(element('strong', '', enquiry.name || 'Website visitor'));
      const date = element('time', '', dateText(enquiry.created_at)); if (dateText(enquiry.created_at)) date.dateTime = new Date(enquiry.created_at).toISOString(); card.appendChild(date);
      card.append(element('div', 'contact', [enquiry.email, enquiry.phone].filter(Boolean).join(' · ')), element('p', '', enquiry.message || ''));
      const controls = element('div', 'enquiry-controls');
      const label = element('label', 'business-field'); label.appendChild(element('span', 'lab', 'Status'));
      const select = document.createElement('select'); select.setAttribute('aria-label', `Status for ${enquiry.name || 'website visitor'}`);
      for (const value of ENQUIRY_STATUSES) { const option = element('option', '', value[0].toUpperCase() + value.slice(1)); option.value = value; select.appendChild(option); }
      select.value = enquiryStatus(enquiry); label.appendChild(select);
      const save = element('button', 'btn ghost sm', 'Save status'); save.type = 'button'; save.disabled = true;
      select.addEventListener('change', () => { save.disabled = select.value === enquiryStatus(enquiry); });
      const message = element('p', 'business-status'); message.setAttribute('role', 'status');
      save.addEventListener('click', async () => {
        const request = context(); const loadId = enquiryRequest;
        select.disabled = true; save.disabled = true; message.textContent = 'Saving…';
        try {
          const result = await api(`project/${request.project}/enquiries/${encodeURIComponent(enquiry.id)}`, { method: 'POST', body: { status: select.value, expected_updated_at: enquiry.updated_at } });
          if (!current(request) || loadId !== enquiryRequest) return;
          enquiries = enquiries.map((item) => item.id === result.enquiry.id ? result.enquiry : item); renderEnquiries(); status('#enquiries-status', 'Enquiry status saved.');
        } catch (err) {
          if (!current(request) || loadId !== enquiryRequest) return;
          message.textContent = err.status === 409 ? 'This enquiry changed in another session. Refresh the inbox before saving again.' : err.message || 'Could not save the status.';
          select.disabled = err.status === 409; save.disabled = err.status === 409;
        }
      });
      controls.append(label, save); card.append(controls, message); list.appendChild(card);
    }
  }
  async function loadEnquiries() {
    const request = context(), loadId = ++enquiryRequest;
    status('#enquiries-status', 'Loading enquiries…'); $('#enquiries-refresh').disabled = true;
    try {
      const result = await api(`project/${request.project}/enquiries`);
      if (!current(request) || loadId !== enquiryRequest) return;
      enquiries = result.enquiries || []; renderEnquiries(); status('#enquiries-status', '');
    } catch (err) { if (current(request) && loadId === enquiryRequest) status('#enquiries-status', err.message || 'Could not load enquiries.'); }
    finally { if (current(request) && loadId === enquiryRequest) $('#enquiries-refresh').disabled = false; }
  }
  async function openEnquiries() {
    if (!getState().project || !getState().headN || getState().busy) return;
    show('#dlg-enquiries'); await loadEnquiries();
  }

  function renderCheck() {
    const state = websiteCheckState(report, getState().headN);
    status('#check-summary', state.title); status('#check-version', `${state.detail}${report?.checked_at && dateText(report.checked_at) ? ` Checked ${dateText(report.checked_at)}.` : ''}`);
    $('#check-version').classList.toggle('check-stale', state.stale);
    const list = $('#check-results'); list.replaceChildren();
    for (const check of report?.checks || []) {
      const item = element('li', `check-item check-${['passed', 'failed', 'unavailable'].includes(check.status) ? check.status : 'unknown'}`);
      item.appendChild(element('strong', '', `${check.status === 'passed' ? 'Passed' : check.status === 'failed' ? 'Failed' : check.status === 'skipped' ? 'Skipped' : 'Not checked'} · ${check.name || 'Check'}`));
      item.appendChild(element('p', '', check.detail || '')); list.appendChild(item);
    }
    $('#check-run').textContent = report ? `Check version ${getState().headN} again` : `Check version ${getState().headN}`;
    $('#check-fix').hidden = !(report?.status === 'failed' && !state.stale);
  }
  async function openCheck() {
    if (!getState().project || !getState().headN || getState().busy || !getState().cfg?.features?.browserChecks || getState().service !== 'website') return;
    show('#dlg-check');
    if (checkBusy) return;
    const request = context(), loadId = ++checkRequest;
    report = null; renderCheck(); checkBusy = true; update(); status('#check-status', 'Loading previous checks…');
    try {
      const result = await api(`project/${request.project}/check`);
      if (!current(request) || loadId !== checkRequest) return;
      report = result.check ?? (result.n ? result : null); renderCheck(); status('#check-status', '');
    } catch (err) { if (current(request) && loadId === checkRequest) status('#check-status', err.status === 404 ? 'No browser check saved yet.' : err.message || 'Could not load browser checks.'); }
    finally { if (current(request) && loadId === checkRequest) { checkBusy = false; update(); } }
  }
  async function runCheck() {
    if (checkBusy || getState().busy || !getState().project) return;
    const request = context(), version = getState().headN, loadId = ++checkRequest;
    checkBusy = true; update(); status('#check-status', `Checking saved version ${version} in a browser…`);
    try {
      const result = await api(`project/${request.project}/check`, { method: 'POST', body: { n: version } });
      if (!current(request) || loadId !== checkRequest) return;
      report = result.check || result; renderCheck(); status('#check-status', report.status === 'unavailable' ? 'The browser check could not run. No pass is being claimed.' : 'Browser check finished.');
    } catch (err) { if (current(request) && loadId === checkRequest) status('#check-status', err.message || 'The browser check could not run. No new result was saved.'); }
    finally { if (current(request) && loadId === checkRequest) { checkBusy = false; update(); } }
  }

  $('#knowledge-btn').addEventListener('click', openKnowledge);
  $('#knowledge-form').addEventListener('submit', saveKnowledge);
  $('#knowledge-form').addEventListener('input', knowledgeDirty);
  $('#knowledge-reload').addEventListener('click', loadKnowledge);
  for (const kind of ['facts', 'sources', 'decisions']) $(`#knowledge-add-${kind}`).addEventListener('click', () => { const row = addRow(kind); if (row) { knowledgeDirty(); row.querySelector('input,textarea').focus(); } });
  $('#enquiries-filter').addEventListener('change', renderEnquiries);
  $('#enquiries-refresh').addEventListener('click', loadEnquiries);
  $('#check-btn').addEventListener('click', openCheck);
  $('#check-run').addEventListener('click', runCheck);
  $('#check-fix').addEventListener('click', () => {
    if (checkBusy || getState().busy || report?.status !== 'failed' || report.n !== getState().headN) return;
    $('#dlg-check').close(); onFixCheck('Fix the failures from the latest browser check. Keep the rest of the website unchanged.');
  });
  return { update, reset, openEnquiries };
}
