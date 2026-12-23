import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_SCHEMA } from '../src/prompts.js';
import { normalizePlan } from '../src/planning.js';

test('normalizing a long site plan retains navigation, introduction and footer within its bound', () => {
  const plan = normalizePlan({ service: 'website', sections: Array.from({ length: 15 }, (_, n) => ({ id: `section-${n}`, label: `Section ${n}` })) });
  assert.equal(plan.sections.length, 10);
  assert.deepEqual([plan.sections[0].id, plan.sections[1].id, plan.sections.at(-1).id], ['nav', 'hero', 'footer']);
});

test('brief keeps supplied requirements and capability boundaries without inventing facts', () => {
  const plan = normalizePlan({ service: 'ai_agent', sections: [{ id: 'nav' }, { id: 'knowledge' }], brief: {
    provided_facts: ['Open Monday to Friday'], assumptions: ['English replies'],
    requirements: [{ id: 'hours', description: 'Answer opening-hour questions', section_ids: ['knowledge', 'missing'], acceptance: 'Uses only the supplied hours' }],
    workflows: [{ name: 'Make a booking', steps: ['Request date'], implementation: 'connected_to_everything' }],
  } });
  assert.equal(plan.layout, 'app');
  assert.deepEqual(plan.brief.provided_facts, ['Open Monday to Friday']);
  assert.deepEqual(plan.brief.requirements[0].section_ids, ['knowledge']);
  assert.equal(plan.brief.workflows[0].implementation, 'integration_required');
  assert.ok(!plan.sections.some(s => s.id === 'footer'));
  assert.deepEqual(normalizePlan({}).brief.provided_facts, []);
});

test('model section content requirements survive normalization', () => {
  assert.equal(PLAN_SCHEMA.properties.sections.items.properties.content_requirements.type, 'array');
  const plan = normalizePlan({sections:[{id:'care',label:'Care',purpose:'Care guidance',content_requirements:['Cold gentle wash','Air dry']}]});
  assert.deepEqual(plan.sections.find(s=>s.id==='care').content_requirements,['Cold gentle wash','Air dry']);
});
