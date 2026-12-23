export function rememberPurchasedWallet(state, store, purchase) {
  if (purchase.wallet_linked === true) {
    state.wallet = null;
    store.set('kb_wallet', null);
    return;
  }
  if (!purchase.token) return;
  state.wallet = purchase.token;
  store.set('kb_wallet', purchase.token);
}
