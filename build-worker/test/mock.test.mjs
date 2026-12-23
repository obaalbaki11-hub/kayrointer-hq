import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as mock from '../src/mock.js';
import { normalizePlan } from '../src/planning.js';
import { generateUser } from '../src/prompts.js';
import { createParser, newDoc, addSection, applyOp } from '../../build/doc.js';

async function generate(prompt) {
  const plan = normalizePlan(mock.plan(prompt));
  const events = [];
  const parser = createParser((event) => events.push(event));
  const result = await mock.stream({ KB_MOCK_DELAY: 0 }, { purpose: 'generate', user: generateUser(prompt, plan, '2026-12-23'), onText: (chunk) => parser.feed(chunk) });
  parser.end();
  return { plan, result, events };
}

test('agent prompts produce a matching assistant workspace, without a scripted chatbot', async () => {
  for (const prompt of ['An AI agent for my dental practice', 'A helpful assistant for my business', 'A customer-service chatbot']) {
    const { plan, result, events } = await generate(prompt);
    assert.equal(plan.service, 'ai_agent');
    assert.equal(plan.layout, 'app');
    assert.deepEqual(events.filter((event) => event.type === 'block' && event.name === 'section').map((event) => event.attrs.id), plan.sections.map((section) => section.id));
    assert.match(result.text, /Test assistant/);
    assert.doesNotMatch(result.text, /<script\b|on(?:click|submit)\s*=/i);
  }
});

test('the garage prompt retains its existing fixture and section ids', async () => {
  const { plan, result, events } = await generate('A booking site for my car garage');
  assert.equal(plan.service, 'website');
  assert.match(result.text, /Honest car care in Al Quoz/);
  assert.deepEqual(events.filter((event) => event.type === 'block' && event.name === 'section').map((event) => event.attrs.id), plan.sections.map((section) => section.id));
});

test('mock routing recognizes polite change requests and includes scope', () => {
  const route = (text, prefix = '') => mock.route(`${prefix}<message>\n${text}\n</message>`);
  assert.equal(route('Could you make the hero darker?').route, 'large');
  assert.equal(route('Can you shorten the headline?').route, 'small');
  assert.equal(route('Can you apply this on all pages?').route, 'large');
  assert.equal(route('Can you apply this on all pages?').scope, 'project');
  assert.equal(route('Change this label', 'Selected element: headline\n').scope, 'selection');
  assert.equal(route('How much does Kayro charge?').route, 'answer');
  assert.equal(route('How much does Kayro charge?').scope, 'page');
});

test('agent mock edits apply to its own hero, while quality repair makes no changes', async () => {
  const { events } = await generate('Build an AI assistant');
  const doc = newDoc();
  for (const event of events) if (event.type === 'block' && event.name === 'section') addSection(doc, event.attrs, event.body);
  const ops = [];
  const parser = createParser((event) => { if (event.type === 'block' && event.name === 'op') ops.push(event); });
  await mock.stream({ KB_MOCK_DELAY: 0 }, { purpose: 'small-edit', user: '<document>Support assistant workspace</document>\n<request>Shorten the headline</request>', onText: (chunk) => parser.feed(chunk) });
  parser.end();
  assert.equal(ops.length, 1);
  assert.equal(applyOp(doc, { words: ops[0].words, attrs: ops[0].attrs, body: ops[0].body }, 'home').error, undefined);
  const repair = await mock.stream({ KB_MOCK_DELAY: 0 }, { purpose: 'quality-repair', user: '<request>Add a pricing section</request>' });
  assert.equal(repair.text, '');
});
