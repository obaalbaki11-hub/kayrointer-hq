import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectClaimHeaders, accountOnlyHeaders } from '../../build/account-headers.js';
import { rememberPurchasedWallet } from '../../build/wallet-state.js';
import { canSkipPass } from '../../build/pass-policy.js';

test('project linking excludes unrelated browser wallets and access checks use only the account cookie', () => {
  const headers = { 'content-type': 'application/json', 'x-kb-owner': 'owner', 'x-kb-wallet': 'wallet', 'x-kb-admin': 'admin' };
  assert.deepEqual(projectClaimHeaders(headers), { 'content-type': 'application/json', 'x-kb-owner': 'owner', 'x-kb-admin': 'admin' });
  assert.deepEqual(accountOnlyHeaders(), { 'content-type': 'application/json' });
  assert.equal(headers['x-kb-wallet'], 'wallet');
});

test('only confirmed account wallets are cleared; anonymous and unlinked credits remain', () => {
  const saved = new Map();
  const store = { set: (key, value) => saved.set(key, value) };
  const state = { wallet: 'unlinked-wallet' };
  rememberPurchasedWallet(state, store, { token: null, wallet_linked: false });
  assert.equal(state.wallet, 'unlinked-wallet');
  rememberPurchasedWallet(state, store, { token: 'anonymous-wallet', wallet_linked: false });
  assert.equal(state.wallet, 'anonymous-wallet');
  assert.equal(saved.get('kb_wallet'), 'anonymous-wallet');
  rememberPurchasedWallet(state, store, { token: null, wallet_linked: true });
  assert.equal(state.wallet, null);
  assert.equal(saved.get('kb_wallet'), null);
});

test('admins still obtain a human pass for account sign-in requests', () => {
  assert.equal(canSkipPass(false, true, false), true);
  assert.equal(canSkipPass(false, true, true), false);
  assert.equal(canSkipPass(true, true, true), true);
  assert.equal(canSkipPass(false, false, false), false);
});
