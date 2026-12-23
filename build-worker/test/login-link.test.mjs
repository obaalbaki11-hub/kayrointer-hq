import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consumeLoginLink } from '../../build/login-link.js';

test('sign-in fragments are stripped immediately and verified only once', () => {
  const seen = new Set();
  const location = { pathname: '/build', search: '?project=abc123', hash: '#kb-login=one-time-token' };
  const replacements = [];
  const history = { replaceState: (...args) => replacements.push(args) };
  assert.equal(consumeLoginLink(location, history, seen), 'one-time-token');
  assert.deepEqual(replacements[0], [null, '', '/build?project=abc123']);
  // Repeated hashchange events carrying the same link must not verify twice.
  assert.equal(consumeLoginLink(location, history, seen), null);
  location.hash = '#kb-login=another-token';
  assert.equal(consumeLoginLink(location, history, seen), 'another-token');
  location.hash = '#make-real';
  assert.equal(consumeLoginLink(location, history, seen), null);
  assert.equal(replacements.length, 3);
});
