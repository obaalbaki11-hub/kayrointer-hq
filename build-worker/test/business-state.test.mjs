import { test } from 'node:test';
import assert from 'node:assert/strict';
import { knowledgePayload, filteredEnquiries, workflowRequestCurrent, websiteCheckState } from '../../build/business-state.js';

const draft = () => ({ facts: [{ key: ' Opening hours ', value: ' 9am–6pm ' }], notes: ' Do not promise same-day delivery. ', sources: [{ title: 'Price list', text: 'A consultation costs AED 100.' }], decisions: ['Use a friendly tone.'] });

test('knowledge saves all owner fields with a revision and preserves the unsaved form data', () => {
  const input = draft(), original = structuredClone(input);
  const body = knowledgePayload(input, 2);
  assert.equal(body.expected_revision, 2);
  assert.deepEqual(body.facts, [{ key: 'Opening hours', value: '9am–6pm' }]);
  assert.equal(body.notes, 'Do not promise same-day delivery.');
  assert.deepEqual(body.sources, input.sources);
  assert.deepEqual(body.decisions, input.decisions);
  assert.deepEqual(input, original, 'saving/validation does not mutate unsaved form state');
  assert.deepEqual(knowledgePayload({ facts: [], notes: '', sources: [], decisions: [] }, 0), { expected_revision: 0, facts: [], notes: '', sources: [], decisions: [] });
});

test('knowledge rejects ambiguous facts and oversized or incomplete inputs before a write', () => {
  const duplicate = draft(); duplicate.facts = [{ key: 'Price', value: '100' }, { key: 'ＰＲＩＣＥ', value: '200' }];
  assert.throws(() => knowledgePayload(duplicate, 0), /unique name/);
  const incomplete = draft(); incomplete.sources[0].text = '';
  assert.throws(() => knowledgePayload(incomplete, 0), /Source text cannot be empty/);
  const long = draft(); long.notes = 'a'.repeat(4001);
  assert.throws(() => knowledgePayload(long, 0), /4000 characters/);
  const many = draft(); many.decisions = Array(21).fill('No discounts');
  assert.throws(() => knowledgePayload(many, 0), /20 decisions/);
  assert.throws(() => knowledgePayload(draft(), -1), /Reload/);
});

test('enquiry filters retain legacy new enquiries and do not discard the saved inbox', () => {
  const enquiries = [{ id: 1 }, { id: 2, status: 'contacted' }, { id: 3, status: 'closed' }];
  assert.deepEqual(filteredEnquiries(enquiries, 'new').map((item) => item.id), [1]);
  assert.deepEqual(filteredEnquiries(enquiries, 'contacted').map((item) => item.id), [2]);
  assert.equal(filteredEnquiries(enquiries, 'all'), enquiries);
  assert.equal(enquiries.length, 3);
});

test('private workflow responses must match project, account and navigation epoch', () => {
  const request = { project: 'project-a', account: 'one@example.com', epoch: 3 };
  const state = { project: { id: 'project-a' }, account: { email: 'one@example.com' } };
  assert.equal(workflowRequestCurrent(request, state, 3), true);
  assert.equal(workflowRequestCurrent(request, state, 4), false);
  assert.equal(workflowRequestCurrent(request, { ...state, project: { id: 'project-b' } }, 3), false);
  assert.equal(workflowRequestCurrent(request, { ...state, account: null }, 3), false);
  assert.equal(workflowRequestCurrent(request, { ...state, account: { email: 'two@example.com' } }, 3), false);
});

test('browser results cannot count stale, empty or unavailable checks as a current pass', () => {
  const passed = { n: 2, status: 'passed', checks: [{ name: 'Layout', status: 'passed' }, { name: 'Navigation', status: 'skipped' }] };
  assert.equal(websiteCheckState(passed, 2).passed, true);
  assert.equal(websiteCheckState(passed, 3).passed, false);
  assert.equal(websiteCheckState(passed, 3).stale, true);
  assert.match(websiteCheckState(passed, 3).detail, /Check version 3/);
  assert.equal(websiteCheckState({ ...passed, status: 'unavailable' }, 2).passed, false);
  assert.equal(websiteCheckState({ ...passed, checks: [] }, 2).passed, false);
  assert.equal(websiteCheckState({ ...passed, checks: [{ status: 'skipped' }] }, 2).passed, false);
  assert.equal(websiteCheckState({ ...passed, checks: [{ status: 'failed' }] }, 2).passed, false);
  assert.equal(websiteCheckState(null, 2).title, 'No browser check saved');
});
