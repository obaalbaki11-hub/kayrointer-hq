import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserChecksAvailable, runBrowserCheck } from '../src/browser-check.js';

const doc = { title: 'Test', head: '', lang: 'en', pages: [{ slug: 'home', title: 'Home', sections: [{ id: 'hero', html: '<main><h1>Test</h1></main>' }] }] };
const input = { doc, plan: { service: 'website' }, n: 3 };

test('an absent browser binding reports unavailable, including mock environments', async () => {
  assert.equal(browserChecksAvailable({}), false);
  assert.equal(browserChecksAvailable({ BROWSER: {} }), true);
  assert.equal(browserChecksAvailable({ BROWSER: {}, BROWSER_CHECKS_ENABLED: '0' }), false);
  const answer = await runBrowserCheck({ KB_MOCK: '1' }, input);
  assert.equal(answer.status, 'unavailable');
  assert.equal(answer.n, 3);
  assert.ok(answer.checked_at > 0);
  assert.equal(answer.checks.some(check => check.status === 'passed'), false);
});

test('the explicit browser kill switch prevents a launch', async () => {
  let launched = false;
  const answer = await runBrowserCheck({ BROWSER: {}, BROWSER_CHECKS_ENABLED: '0' }, input, async () => { launched = true; });
  assert.equal(answer.status, 'unavailable');
  assert.equal(launched, false);
});

test('unsupported or unbounded saved documents never launch a browser', async () => {
  let launches = 0;
  const launch = async () => { launches++; throw new Error('Do not launch'); };
  for (const change of [{ n: 0 }, { plan: { service: 'ai_agent' } }, { doc: { ...doc, pages: Array(5).fill(doc.pages[0]) } }, { doc: { ...doc, head: 'a'.repeat(400001) } }]) {
    assert.equal((await runBrowserCheck({}, { ...input, ...change }, launch)).status, 'failed');
  }
  assert.equal(launches, 0);
});

test('browser failures never become a pass and do not expose provider error details', async () => {
  const answer = await runBrowserCheck({}, input, async () => { throw new Error('secret-provider-detail'); });
  assert.equal(answer.status, 'failed');
  assert.doesNotMatch(JSON.stringify(answer), /secret-provider-detail/);
});

test('a launched browser is closed if context initialization fails', async () => {
  let closed = 0;
  const answer = await runBrowserCheck({}, input, async () => ({ newContext: async () => { throw new Error('context failure'); }, close: async () => { closed++; } }));
  assert.equal(answer.status, 'failed');
  assert.equal(closed, 1);
});
