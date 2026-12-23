import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../../build/auth-callback.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

async function run(hash, response = {ok:true}) {
  const events = [], calls = [];
  const location = { hash, pathname:'/build/auth-callback.html', replace(url) { events.push(['redirect',url]); } };
  const history = { replaceState(_state,_title,url) { events.push(['strip',url]); location.hash = ''; } };
  const sandbox = { location, history, URLSearchParams, AbortController,
    setTimeout() { return 1; }, clearTimeout() {},
    fetch(url, opts) { events.push(['fetch',url]); calls.push({url,opts}); return response instanceof Error ? Promise.reject(response) : Promise.resolve(response); },
  };
  Object.defineProperty(sandbox, 'localStorage', { get() { throw new Error('must not use localStorage'); } });
  Object.defineProperty(sandbox, 'sessionStorage', { get() { throw new Error('must not use sessionStorage'); } });
  vm.runInNewContext(script, sandbox);
  await new Promise(resolve => setImmediate(resolve));
  return { events, calls };
}

test('callback strips fragment before exchanging token and redirects with status only', async () => {
  const secret = 'example_sign_in_token_1234567890';
  const { events, calls } = await run(`#kb-login=${secret}`);
  assert.deepEqual(events, [['strip','/build/auth-callback.html'],['fetch','/api/build/account/verify'],['redirect','/build?kb-login=success']]);
  assert.equal(calls[0].opts.method,'POST');
  assert.equal(calls[0].opts.credentials,'same-origin');
  assert.equal(JSON.parse(calls[0].opts.body).token,secret);
  assert.equal(JSON.stringify(events).includes(secret),false);
  assert.match(html,/name="referrer" content="no-referrer"/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
});

test('invalid, expired or failed sign-in links redirect without exposing tokens', async () => {
  const invalid = await run('#kb-login=short');
  assert.equal(invalid.calls.length,0);
  assert.deepEqual(invalid.events,[['strip','/build/auth-callback.html'],['redirect','/build?kb-login=failure']]);
  for (const response of [{ok:false},new Error('network down')]) {
    const r = await run('#kb-login=example_sign_in_token_1234567890',response);
    assert.equal(r.events.at(-1)[1],'/build?kb-login=failure');
  }
});
