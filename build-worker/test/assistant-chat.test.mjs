import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedAssistantHistory, isAssistantRequestCurrent } from '../../build/assistant-chat.js';

test('assistant sends at most eight prior messages within the history size limit', () => {
  const history = Array.from({ length: 12 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `${index}:` + 'x'.repeat(2000) }));
  const bounded = boundedAssistantHistory(history);
  assert.equal(bounded.length, 8);
  assert.ok(bounded[0].content.startsWith('4:'));
  assert.ok(bounded.every((message) => message.content.length <= 1500));
  assert.ok(bounded.reduce((total, message) => total + message.content.length, 0) <= 12000);
  assert.equal(history[4].content.length, 2002, 'original conversation stays intact');
});

test('late assistant responses are ignored after a project, account or conversation change', () => {
  const state = { epoch: 3, project: 'project123' };
  const current = (project, account, epoch, selected, signedIn) => isAssistantRequestCurrent(state, project, account, epoch, selected, signedIn);
  assert.equal(current('project123', 'one@example.com', 3, { id: 'project123' }, { email: 'one@example.com' }), true);
  assert.equal(current('project123', 'one@example.com', 2, { id: 'project123' }, { email: 'one@example.com' }), false);
  assert.equal(current('project123', 'one@example.com', 3, { id: 'another' }, { email: 'one@example.com' }), false);
  assert.equal(current('project123', 'one@example.com', 3, { id: 'project123' }, { email: 'two@example.com' }), false);
  assert.equal(current('project123', 'one@example.com', 3, { id: 'project123' }, null), false);
});
