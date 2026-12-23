/* Small state rules shared by the private business tools and their tests. */
export const KNOWLEDGE_LIMITS = Object.freeze({ facts: 24, factKey: 80, factValue: 500, notes: 4000, sources: 6, sourceTitle: 120, sourceText: 4000, decisions: 20, decision: 300 });
export const ENQUIRY_STATUSES = ['new', 'contacted', 'closed'];

export function knowledgePayload(draft, revision) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Reload the saved knowledge before saving.');
  const value = (input, max, label, required = true) => {
    const text = String(input ?? '').trim();
    if (required && !text) throw new Error(`${label} cannot be empty. Remove unused rows.`);
    if (text.length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
    return text;
  };
  const array = (items, max, label) => {
    if (!Array.isArray(items) || items.length > max) throw new Error(`Use no more than ${max} ${label}.`);
    return items;
  };
  const seen = new Set();
  const facts = array(draft.facts, KNOWLEDGE_LIMITS.facts, 'facts').map((fact) => {
    const key = value(fact.key, KNOWLEDGE_LIMITS.factKey, 'Fact name');
    const normalized = key.normalize('NFKC').toLowerCase();
    if (seen.has(normalized)) throw new Error(`Give each fact a unique name: ${key}.`);
    seen.add(normalized);
    return { key, value: value(fact.value, KNOWLEDGE_LIMITS.factValue, 'Fact value') };
  });
  const result = {
    expected_revision: revision, facts,
    notes: value(draft.notes, KNOWLEDGE_LIMITS.notes, 'Notes', false),
    sources: array(draft.sources, KNOWLEDGE_LIMITS.sources, 'sources').map((source) => ({ title: value(source.title, KNOWLEDGE_LIMITS.sourceTitle, 'Source title'), text: value(source.text, KNOWLEDGE_LIMITS.sourceText, 'Source text') })),
    decisions: array(draft.decisions, KNOWLEDGE_LIMITS.decisions, 'decisions').map((decision) => value(decision, KNOWLEDGE_LIMITS.decision, 'Decision')),
  };
  if (new TextEncoder().encode(JSON.stringify(result)).length > 48000) throw new Error('Your knowledge is too long. Shorten the source text or notes.');
  return result;
}

export function enquiryStatus(enquiry) { return ENQUIRY_STATUSES.includes(enquiry?.status) ? enquiry.status : 'new'; }
export function filteredEnquiries(enquiries, filter) { return filter === 'all' ? enquiries : enquiries.filter((item) => enquiryStatus(item) === filter); }
export function workflowRequestCurrent(request, state, epoch) {
  return request.epoch === epoch && request.project === state.project?.id && request.account === (state.account?.email || null);
}
export function websiteCheckState(report, version) {
  if (!report) return { stale: false, title: 'No browser check saved', detail: 'Run a check on this saved website version.', passed: false };
  const stale = report.n !== version;
  const checks = Array.isArray(report.checks) ? report.checks : [];
  const passed = report.status === 'passed' && checks.some((item) => item.status === 'passed') && checks.every((item) => ['passed', 'skipped'].includes(item.status));
  const title = report.status === 'unavailable' ? 'Browser check unavailable' : passed ? 'Browser checks passed' : report.status === 'failed' ? 'Browser check found issues' : 'Browser check incomplete';
  return { stale, passed: passed && !stale, title, detail: stale ? `These results are for version ${report.n}. Check version ${version} before relying on them.` : `Results for version ${report.n}. These checks do not verify every business detail or connected service.` };
}
