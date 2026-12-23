import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDoc, addSection } from '../../build/doc.js';
import { improveDraft } from '../src/build-quality.js';

test('one bounded repair fills an omitted section and rechecks the saved candidate', async () => {
  const doc = newDoc(); addSection(doc, { id: 'hero' }, '<section id="hero">A real brief</section>');
  const plan = { sections: [{ id: 'hero' }, { id: 'contact' }], brief: { requirements: [{ id: 'contact' }] } };
  let reviews = 0, repairs = 0;
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc, plan, originalBrief: 'A contact link' }, {
    review: async () => { reviews++; return { data: { request_status: 'met', request_note: 'Checked the request.', requirements: [{ id: 'contact', status: reviews === 1 ? 'missing' : 'met' }], issues: [] } }; },
    stream: async (_env, { onText }) => { repairs++; onText('<!--kb:op insert id="contact" after="hero"--><section id="contact"><a href="#kb-contact">Contact</a></section><!--/kb:op-->'); return { stop: 'end_turn' }; },
  });
  assert.equal(repairs, 1); assert.equal(reviews, 2);
  assert.equal(result.repaired, true); assert.equal(result.quality.status, 'complete');
  assert.deepEqual(result.doc.pages[0].sections.map(s => s.id), ['hero', 'contact']);
});

test('failed or truncated repair preserves the original draft and does not retry indefinitely', async () => {
  const doc = newDoc(); addSection(doc, { id: 'hero' }, '<h1>Keep this</h1>');
  let attempts = 0;
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc, plan: { sections: [{ id: 'hero' }, { id: 'footer' }] } }, {
    review: async () => { throw new Error('review unavailable'); },
    stream: async (_env, { onText }) => { attempts++; onText('<!--kb:op remove id="hero"--><!--/kb:op-->'); return { cut: true }; },
  });
  assert.equal(attempts, 1); assert.equal(result.repaired, false);
  assert.equal(result.doc.pages[0].sections[0].html, '<h1>Keep this</h1>');
  assert.equal(result.quality.status, 'incomplete');
});

test('the spend cap prevents additional review and repair model calls', async () => {
  const doc = newDoc();
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc, plan: { sections: [{ id: 'hero' }] } }, {
    canCall: async () => false,
    review: async () => { throw new Error('must not call'); }, stream: async () => { throw new Error('must not call'); },
  });
  assert.equal(result.quality.status, 'incomplete');
  assert.equal(result.quality.checked, false);
});

const fullDoc = () => { const d = newDoc(); addSection(d, { id: 'hero' }, '<h1>Original</h1>'); return d; };
const harmlessRepair = async (_env, { onText }) => { onText('<!--kb:op replace id="hero"--><h1>Changed</h1><!--/kb:op-->'); return { stop: 'end_turn' }; };
const checklist = (request_status, requirements = [], issues = []) => ({ data: { request_status, request_note: 'Reviewed the request', requirements, issues } });

test('an arbitrary repair cannot erase truncation, duplicate output or failed edit flags without a real recheck', async () => {
  const doc = fullDoc(); let reviews = 0;
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc, plan: { brief: { requirements: [{ id: 'translation' }] } }, instruction: 'Translate both pages' }, {
    mode: 'edit', truncated: true, duplicateIds: ['hero'],
    extraIssues: [{ section_id: 'about/hero', problem: 'Could not update the second page.', fix: 'Translate the second page.' }],
    review: async () => { reviews++; if (reviews === 1) return checklist('partial', [{ id: 'translation', status: 'partial' }]); throw new Error('review unavailable'); },
    stream: harmlessRepair,
  });
  assert.equal(reviews, 2);
  assert.equal(result.quality.status, 'incomplete');
  assert.ok(result.quality.issues.some(i => i.problem.includes('ended before')));
  assert.ok(result.quality.issues.some(i => i.problem.includes('more than once')));
  assert.ok(result.quality.issues.some(i => i.section_id === 'about/hero'));
});

test('flags clear only after a post-repair review confirms the latest request and all requirements', async () => {
  const plan = { brief: { requirements: [{ id: 'translation' }] } };
  let reviews = 0;
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc: fullDoc(), plan, instruction: 'Translate both pages' }, {
    mode: 'edit', truncated: true, duplicateIds: ['hero'],
    extraIssues: [{ section_id: 'about/hero', problem: 'Failed edit', fix: 'Retry.' }],
    review: async () => { reviews++; return checklist(reviews === 1 ? 'partial' : 'met', [{ id: 'translation', status: reviews === 1 ? 'partial' : 'met' }]); },
    stream: harmlessRepair,
  });
  assert.equal(reviews, 2);
  assert.equal(result.repaired, true);
  assert.equal(result.quality.status, 'complete');
  assert.equal(result.quality.issues.length, 0);
  assert.match(result.quality.summary, /did not run the project/);
});

test('a clean-looking repair with unmet requirements cannot clear observed flags', async () => {
  const plan = { brief: { requirements: [{ id: 'translation' }] } };
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc: fullDoc(), plan, instruction: 'Translate both pages' }, {
    mode: 'edit', truncated: true,
    review: async () => checklist('met', [{ id: 'translation', status: 'partial' }]),
    stream: harmlessRepair,
  });
  assert.equal(result.quality.status, 'incomplete');
  assert.ok(result.quality.issues.some(i => i.problem.includes('ended before')));
});

test('repair that degrades a previously met requirement is rejected', async () => {
  const plan = { brief: { requirements: [{ id: 'style' }] } }; let reviews = 0;
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc: fullDoc(), plan, instruction: 'Update hero' }, {
    mode: 'edit', truncated: true,
    review: async () => { reviews++; return checklist('met', [{ id: 'style', status: reviews === 1 ? 'met' : 'missing' }]); },
    stream: harmlessRepair,
  });
  assert.equal(result.repaired, false);
  assert.equal(result.doc.pages[0].sections[0].html, '<h1>Original</h1>');
  assert.equal(result.quality.status, 'incomplete');
});

test('repair cannot remove existing content from another page', async () => {
  const doc = fullDoc();
  doc.pages.push({ slug: 'about', title: 'About', sections: [{ id: 'team', label: 'Team', html: '<p>Existing team</p>' }] });
  const result = await improveDraft({ AI_REVIEW_ENABLED: '1' }, { doc, plan: { brief: { requirements: [] } } }, {
    truncated: true,
    review: async () => checklist('met'),
    stream: async (_env, { onText }) => { onText('<!--kb:op remove id="team" page="about"--><!--/kb:op-->'); return { stop: 'end_turn' }; },
  });
  assert.equal(result.repaired, false);
  assert.equal(result.doc.pages.find(p => p.slug === 'about').sections[0].id, 'team');
  assert.equal(result.quality.status, 'incomplete');
});
