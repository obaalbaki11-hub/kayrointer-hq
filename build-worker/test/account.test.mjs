import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { sha256, token } from '../src/util.js';

// Exercise the actual Worker routes with in-memory SQLite and a stubbed email provider.
function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    db,
    prepare(sql) {
      return { bind(...args) {
        const statement = db.prepare(sql);
        return {
          first: async () => statement.get(...args) || null,
          all: async () => ({ results: statement.all(...args) }),
          run: async () => statement.run(...args),
        };
      } };
    },
    batch: async (statements) => { for (const stmt of statements) await stmt.run(); },
  };
}

test('email login, single use, expiry, account and wallet isolation across devices', async () => {
  const DB = database();
  const env = { DB, BUILD_ENABLED: '1', ACCOUNTS_ENABLED: '1', RESEND_KEY: 'test-mail-key', PASS_SECRET: 'test-only-pass-secret', IP_SALT: 'test-salt', SELF_SERVE_ENABLED: '1' };
  const oldFetch = globalThis.fetch;
  let lastMail = null;
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, 'https://api.resend.com/emails');
    lastMail = JSON.parse(opts.body);
    return new Response('{}', { status: 200 });
  };
  const ctx = { waitUntil: () => {} };
  async function api(path, data, headers = {}, origin = 'https://kayrointer.com') {
    const req = new Request(`${origin}/api/build/${path}`, { method: data === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', origin, ...headers }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const response = await worker.fetch(req, env, ctx);
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie') };
  }
  async function issue(email) {
    const fp = 'test-device-id';
    const ses = await api('session', { fp, turnstile: 'unused' });
    const response = await api('account/request', { email, fp }, { 'x-kb-pass': ses.data.pass });
    assert.equal(response.status, 200);
    const link = lastMail.text.match(/https:\/\/kayrointer\.com\/build\/auth-callback\.html#kb-login=([\w-]+)/);
    assert.ok(link);
    return link[1];
  }
  try {
    const firstCode = await issue('owner@example.com');
    const first = await api('account/verify', { token: firstCode });
    assert.equal(first.status, 200);
    assert.equal(first.data.account.email, 'owner@example.com');
    assert.equal(first.data.token, undefined, 'session bearer is not exposed in JSON');
    assert.match(first.cookie, /^__Host-kb_session=[A-Za-z0-9_-]+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/);
    assert.equal((await api('account/verify', { token: firstCode })).status, 400, 'sign-in link is single-use');
    const expired = await issue('expired@example.com');
    DB.db.prepare('UPDATE kb_login_challenges SET expires_at = 0 WHERE token_hash = ?').run(await sha256(expired));
    assert.equal((await api('account/verify', { token: expired })).status, 400, 'expired link is rejected');
    const localCode = await issue('local@example.com');
    assert.equal((await api('account/verify', { token: localCode }, { origin: 'http://127.0.0.1:8798' }, 'http://kayrointer.com')).status, 403, 'route-rewritten host must not relax the origin check');
    assert.equal((await api('account/verify', { token: localCode }, {}, 'http://example.com')).status, 400, 'non-local HTTP cannot issue sessions');
    const local = await api('account/verify', { token: localCode }, {}, 'http://127.0.0.1:8798');
    assert.equal(local.status, 200);
    assert.match(local.cookie, /^kb_session_local=[A-Za-z0-9_-]+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax$/);
    assert.equal((await api('account', undefined, { cookie: local.cookie.split(';')[0] }, 'http://127.0.0.1:8798')).status, 200, 'localhost cookie works');

    const owner = token();
    const wallet = token();
    DB.db.prepare('INSERT INTO projects (id, owner_hash, prompt, title, head_n, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('projectabc', await sha256(owner), 'test', 'Test project', 0, 1, 1);
    DB.db.prepare('INSERT INTO wallets (id, token_hash, pack_changes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('walletabc', await sha256(wallet), 12, 1, 1);
    const signed = { cookie: first.cookie.split(';')[0] };
    assert.equal((await api('account/claim', { project: 'projectabc' }, { ...signed, 'x-kb-owner': owner, 'x-kb-wallet': wallet })).status, 200);
    const secondCode = await issue('owner@example.com');
    const second = await api('account/verify', { token: secondCode });
    const otherDevice = { cookie: second.cookie.split(';')[0] };
    assert.equal((await api('account/projects', undefined, otherDevice)).data.projects[0].id, 'projectabc');
    assert.equal((await api('project/projectabc', undefined, otherDevice)).status, 200, 'account grants cross-device project access');
    assert.equal((await api('wallet', undefined, otherDevice)).data.wallet.pack.changes, 12, 'account grants cross-device access to existing credits');
    const otherCode = await issue('other@example.com');
    const other = await api('account/verify', { token: otherCode });
    const otherAccount = { cookie: other.cookie.split(';')[0] };
    const raceOwner = token();
    const raceWallet = token();
    DB.db.prepare('INSERT INTO projects (id, owner_hash, prompt, title, head_n, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('projectrace', await sha256(raceOwner), 'test', 'Race project', 0, 1, 1);
    DB.db.prepare('INSERT INTO wallets (id, token_hash, pack_changes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('walletrace', await sha256(raceWallet), 3, 1, 1);
    const changed = await api('account/claim', { project: 'projectrace', expected_account: 'owner@example.com' }, { ...otherAccount, 'x-kb-owner': raceOwner, 'x-kb-wallet': raceWallet });
    assert.equal(changed.status, 409, 'a cookie change before claim is rejected');
    assert.equal(DB.db.prepare('SELECT 1 FROM kb_account_projects WHERE project_id = ?').get('projectrace'), undefined, 'the project is not transferred');
    assert.equal(DB.db.prepare('SELECT 1 FROM kb_account_wallets WHERE wallet_id = ?').get('walletrace'), undefined, 'the wallet is not transferred');
    assert.equal((await api('project/projectabc', undefined, otherAccount)).status, 403);
    assert.equal((await api('account/projects', undefined, otherAccount)).data.projects.length, 0);
    assert.equal((await api('wallet', undefined, otherAccount)).data.wallet, null);
    assert.equal((await api('account/claim', { project: 'projectabc' }, { ...otherAccount, 'x-kb-owner': owner })).status, 409);
    assert.equal((await api('account/claim', {}, { ...otherAccount, 'x-kb-wallet': wallet })).status, 409);
    const fp2 = 'test-device-id';
    const pass2 = (await api('session', { fp: fp2, turnstile: 'unused' })).data.pass;
    assert.equal((await api('buy', { kind: 'pack', fp: fp2, expected_account: 'owner@example.com' }, { ...otherAccount, 'x-kb-pass': pass2 })).status, 409, 'purchase cannot start under a different cookie account');
    assert.equal((await api('plan/cancel', { expected_account: 'owner@example.com' }, otherAccount)).status, 409, 'plan cancellation cannot target a different cookie account');
    assert.equal((await api('wallet', undefined, otherAccount)).data.wallet, null, 'a mismatched purchase creates no wallet');
    assert.equal((await api('buy', { kind: 'pack', fp: fp2 }, { ...otherAccount, 'x-kb-pass': pass2, 'x-kb-wallet': wallet })).status, 409, 'cannot silently replace an unclaimed browser wallet');
    const bought = await api('buy', { kind: 'pack', fp: fp2 }, { ...otherAccount, 'x-kb-pass': pass2 });
    assert.equal(bought.status, 200, 'signed-in buyer gets a linked new wallet');
    assert.ok((await api('wallet', undefined, otherAccount)).data.wallet, 'newly linked wallet works on account session');
    assert.notEqual((await api('wallet', undefined, otherAccount)).data.wallet.id, 'walletabc');
    assert.equal(bought.data.token, null, 'account-linked wallets never return a browser bearer');
    assert.equal((await api('account/claim', {}, { ...otherAccount, origin: 'https://evil.example' })).status, 403, 'cross-origin cookie-authenticated writes are rejected');
    assert.equal((await api('account/verify', { token: firstCode }, { origin: 'https://evil.example' })).status, 403, 'cross-origin login attempts are rejected');
    const logout = await api('account/logout', {}, otherDevice);
    assert.match(logout.cookie, /Max-Age=0; HttpOnly; SameSite=Lax; Secure/);
    assert.equal((await api('account', undefined, otherDevice)).status, 401);
    assert.equal((await api('project/projectabc', undefined, { 'x-kb-owner': owner })).status, 200, 'legacy browser access remains intact');
    const fp = 'test-device-id';
    const pass = (await api('session', { fp, turnstile: 'unused' })).data.pass;
    assert.equal((await api('account/request', { email: 'owner@example.com', fp }, { 'x-kb-pass': pass })).status, 200);
    assert.equal((await api('account/request', { email: 'owner@example.com', fp }, { 'x-kb-pass': pass })).status, 429, 'email requests are throttled');
    env.RESEND_KEY = '';
    const noMail = await api('account/request', { email: 'someone@example.com', fp }, { 'x-kb-pass': pass });
    assert.equal(noMail.status, 404, 'disabled without mail configuration');
  } finally { globalThis.fetch = oldFetch; DB.db.close(); }
});
