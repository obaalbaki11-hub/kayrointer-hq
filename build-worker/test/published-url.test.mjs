import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishedUrl } from '../../build/published-url.js';

test('published links use the browser site for local, staging and production', () => {
  for (const origin of ['http://127.0.0.1:8798', 'https://staging.kayrointer.com', 'https://kayrointer.com']) {
    assert.equal(publishedUrl('abc123def456', origin), `${origin}/s/abc123def456`);
  }
});

test('published links reject malformed IDs rather than creating unsafe URLs', () => {
  for (const id of ['', '../evil', 'abc123?x=1', 'abc123/other', 'ABC123', 123456, null]) {
    assert.equal(publishedUrl(id, 'https://kayrointer.com'), null);
  }
});
