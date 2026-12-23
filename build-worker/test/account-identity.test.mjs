import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdentityMonitor } from '../../build/account-identity.js';

test('shared-cookie identity transitions reconcile once and unchanged identities do not refresh state', async () => {
  let displayed = null;
  let cookieAccount = null;
  let reads = 0;
  const changes = [];
  const refresh = createIdentityMonitor({
    read: async () => { reads++; return cookieAccount; },
    current: () => displayed,
    transition: async (before, after) => { changes.push([before?.email || null, after?.email || null]); displayed = after; },
  });
  await refresh();
  assert.deepEqual(changes, [], 'remaining anonymous does not reload account state');
  cookieAccount = { email: 'first@example.com' };
  await Promise.all([refresh(), refresh()]);
  assert.equal(reads, 2, 'concurrent focus/action checks share the same read');
  await refresh();
  assert.deepEqual(changes, [[null, 'first@example.com']], 'the same account does not reload state');
  cookieAccount = { email: 'second@example.com' };
  await refresh();
  cookieAccount = null;
  await refresh();
  assert.deepEqual(changes, [[null, 'first@example.com'], ['first@example.com', 'second@example.com'], ['second@example.com', null]]);
});

test('a failed identity check does not replace the known identity or run a transition', async () => {
  const displayed = { email: 'first@example.com' };
  let changes = 0;
  const refresh = createIdentityMonitor({ read: async () => { throw new Error('offline'); }, current: () => displayed, transition: async () => { changes++; } });
  await assert.rejects(refresh(), /offline/);
  assert.equal(displayed.email, 'first@example.com');
  assert.equal(changes, 0);
});
