import test from 'node:test';
import assert from 'node:assert/strict';
import { createTurnstileClient } from '../../build/turnstile-client.js';

function fixture({ preloaded = true, render, scriptTimeout = 100, challengeTimeout = 100 } = {}) {
  let opts, widgets = 0, removed = [], scripts = [];
  const box = { hidden: true, replaceChildren() {} };
  const api = {
    render(target, options) {
      assert.equal(target, box);
      opts = options;
      widgets++;
      return render ? render(options) : widgets;
    },
    remove(id) { removed.push(id); },
  };
  const win = preloaded ? { turnstile: api } : {};
  const doc = {
    createElement() { return { remove() { this.removed = true; } }; },
    head: { appendChild(script) { scripts.push(script); } },
  };
  const verify = createTurnstileClient({ win, doc, box, makeError: message => new Error(message), scriptTimeout, challengeTimeout });
  return { box, api, win, verify, scripts, removed, options: () => opts };
}
const tick = () => new Promise(resolve => queueMicrotask(resolve));

test('real provider callback supplies token once; stale errors do not change result', async () => {
  const x = fixture();
  const pending = x.verify('sitekey');
  await tick();
  assert.equal(x.box.hidden, false);
  assert.equal(x.options().appearance, 'always');
  assert.equal(x.options().retry, 'never');
  x.options().callback('provider-token');
  x.options()['error-callback']('300001');
  assert.equal(await pending, 'provider-token');
  await tick();
  assert.equal(x.box.hidden, true);
  assert.deepEqual(x.removed, [1]);
});
for (const [cb,msg] of [
  ['error-callback', /reference 110200/],
  ['expired-callback', /expired/],
  ['timeout-callback', /timed out/],
  ['unsupported-callback', /does not support/],
]) test(cb + ' rejects, cleans up, and permits a fresh explicit retry', async () => {
  const x = fixture();
  const pending = x.verify('sitekey');
  await tick();
  const stale = x.options();
  stale[cb]('110200');
  await assert.rejects(pending, msg);
  assert.equal(x.box.hidden, true);
  assert.deepEqual(x.removed, [1]);
  const retry = x.verify('sitekey');
  await tick();
  assert.equal(x.box.hidden, false);
  stale.callback('stale-token');
  x.options().callback('fresh-provider-token');
  assert.equal(await retry, 'fresh-provider-token');
  assert.deepEqual(x.removed, [1,2]);
});
test('failure loading script does not poison future explicit attempts', async () => {
  const x = fixture({ preloaded: false });
  const p = x.verify('sitekey');
  x.scripts[0].onerror();
  await assert.rejects(p, /could not load/);
  assert.equal(x.scripts[0].removed, true);
  const retry = x.verify('sitekey');
  assert.equal(x.scripts.length, 2);
  x.win.turnstile = x.api;
  x.scripts[1].onload();
  while (!x.options()) await tick();
  x.options().callback('provider-token');
  assert.equal(await retry, 'provider-token');
});
test('script that never loads settles; no verification token', async () => {
  const x = fixture({ preloaded: false, scriptTimeout: 5 });
  await assert.rejects(x.verify('sitekey'), /time/);
  assert.equal(x.scripts[0].removed, true);
  assert.equal(x.options(), undefined);
});
test('widget silence settles instead of leaving the builder busy indefinitely', async () => {
  const x = fixture({ challengeTimeout: 5 });
  await assert.rejects(x.verify('sitekey'), /timed out/);
  assert.equal(x.box.hidden, true);
  assert.deepEqual(x.removed, [1]);
});
test('render failure rejects and hides widget without generating token', async () => {
  const x = fixture({ render() { throw new Error('render failure'); } });
  await assert.rejects(x.verify('sitekey'), /could not start/);
  assert.equal(x.box.hidden, true);
});
test('empty callback token is rejected', async () => {
  const x = fixture();
  const p = x.verify('sitekey');
  await tick();
  x.options().callback('');
  await assert.rejects(p, /did not return/);
});
