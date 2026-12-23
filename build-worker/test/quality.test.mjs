import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDoc, addSection } from '../../build/doc.js';
import { structuralIssues, qualityReport } from '../src/quality.js';

test('a two-section result cannot satisfy a six-section plan', () => {
  const plan = { sections: ['nav', 'hero', 'services', 'process', 'contact', 'footer'].map(id => ({ id })) };
  const doc = newDoc(); addSection(doc, { id: 'nav' }, '<nav>Navigation</nav>'); addSection(doc, { id: 'hero' }, '<h1>Heading</h1>');
  const issues = structuralIssues(doc, plan);
  assert.deepEqual(issues.map(i => i.section_id), ['services', 'process', 'contact', 'footer']);
  assert.equal(qualityReport(plan, null, issues).status, 'incomplete');
});

test('unexecuted model checks and unresolved integrations never claim complete', () => {
  const plan = { brief: { requirements: [{ id: 'booking' }] } };
  assert.equal(qualityReport(plan, null, []).status, 'needs_review');
  assert.equal(qualityReport(plan, { request_status: 'met', request_note: 'Checked.', requirements: [{ id: 'booking', status: 'integration_required', note: 'Calendar connection needed' }], issues: [] }, [], { checked: true }).status, 'needs_review');
  assert.equal(qualityReport(plan, { request_status: 'met', request_note: 'Checked.', requirements: [{ id: 'booking', status: 'met', note: 'Enquiry link present' }], issues: [] }, [], { checked: true }).status, 'complete');
});

test('duplicates, empty output and truncation remain explicit; later removals do not restore the original plan', () => {
  const doc = newDoc(); addSection(doc, { id: 'hero' }, ' ');
  assert.equal(structuralIssues(doc, null, { truncated: true, duplicateIds: ['hero', 'hero'] }).length, 3);
  const later = newDoc(); addSection(later, { id: 'nav' }, '<nav>Only the requested navigation</nav>');
  assert.deepEqual(structuralIssues(later, null), []);
});

test('latest request needs an explicit review outcome and incomplete requests remain visible', () => {
  const plan = { brief: { requirements: [] } };
  const noRequestStatus = qualityReport(plan, { requirements: [], issues: [] }, [], { checked: true });
  assert.equal(noRequestStatus.request_status, 'unchecked');
  assert.equal(noRequestStatus.status, 'needs_review');
  const partial = qualityReport(plan, { request_status: 'partial', request_note: 'The About page is unchanged', requirements: [], issues: [] }, [], { checked: true });
  assert.equal(partial.status, 'incomplete');
  assert.match(partial.issues[0].problem, /About page/);
  assert.equal(qualityReport(plan, { request_status: 'met', requirements: [], issues: [] }, [], { checked: true }).status, 'complete');
});
