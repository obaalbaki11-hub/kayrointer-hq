/* Paid usage. After the free daily allowance (3 new previews, 3 changes), a visitor keeps going with
 *   a pack:  AED 19 once, 20 changes and 2 new previews, never expire;
 *   a plan:  AED 99 a month, 300 changes and 30 new previews each month.
 * Credits live in a wallet tied to one browser: the wallet's token sits in localStorage and comes back as
 * the X-KB-Wallet header. The wallet is created before Checkout and its id rides in the session's
 * metadata, so the Stripe webhook can credit it even if the visitor never returns to the page.
 * Each Checkout session credits once (the purchases table is keyed by session id). */
import { sha256, token, rid } from './util.js';
import { getSubscription, cancelSubscription, stripeReady } from './pay.js';
import { accountFrom, accountWallet } from './account.js';

export function offers(env) {
  return {
    pack: { price: Number(env.PACK_PRICE_AED || 19), changes: Number(env.PACK_CHANGES || 20), previews: Number(env.PACK_PREVIEWS || 2) },
    plan: { price: Number(env.PLAN_PRICE_AED || 99), changes: Number(env.PLAN_CHANGES || 300), previews: Number(env.PLAN_PREVIEWS || 30) },
  };
}

export async function walletFrom(env, request) {
  if (env.ACCOUNTS_ENABLED === '1' && await accountFrom(env, request)) return accountWallet(env, request);
  const t = request.headers.get('x-kb-wallet') || '';
  if (t.length < 20 || t.length > 100) return null;
  return env.DB.prepare('SELECT * FROM wallets WHERE token_hash = ?').bind(await sha256(t)).first();
}

export async function createWallet(env, fp) {
  const t = token();
  const id = rid(12);
  const now = Date.now();
  await env.DB.prepare('INSERT INTO wallets (id, token_hash, fp, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, await sha256(t), fp || null, now, now).run();
  return { wallet: await env.DB.prepare('SELECT * FROM wallets WHERE id = ?').bind(id).first(), token: t };
}

const planLive = (w) => !!w && ['active', 'canceling'].includes(w.plan_status) && Number(w.plan_period_end) > Date.now();

/** Stripe moved current_period_end onto subscription items in newer API versions; read either. */
function periodEnd(sub) {
  const s = sub?.current_period_end || sub?.items?.data?.[0]?.current_period_end;
  return s ? s * 1000 : null;
}

/**
 * Once a plan's month is over, asks Stripe whether the subscription renewed. If it did, the allowance
 * resets for the new period; if not, the plan ends. Returns the fresh wallet row.
 */
export async function refreshPlan(env, w) {
  if (!w || !w.plan_subscription || !['active', 'canceling'].includes(w.plan_status)) return w;
  if (Number(w.plan_period_end) > Date.now()) return w;
  if (!stripeReady(env)) return w;
  const sub = await getSubscription(env, w.plan_subscription).catch(() => null);
  if (!sub) return w;
  const end = periodEnd(sub);
  const now = Date.now();
  if (['active', 'trialing'].includes(sub.status) && end && end > now) {
    await env.DB.prepare('UPDATE wallets SET plan_status = ?, plan_period_end = ?, plan_changes_used = 0, plan_previews_used = 0, updated_at = ? WHERE id = ?')
      .bind(sub.cancel_at_period_end ? 'canceling' : 'active', end, now, w.id).run();
  } else {
    await env.DB.prepare("UPDATE wallets SET plan_status = 'canceled', updated_at = ? WHERE id = ?").bind(now, w.id).run();
  }
  return env.DB.prepare('SELECT * FROM wallets WHERE id = ?').bind(w.id).first();
}

/** What the builder page shows: plan allowance left this period and pack credits. */
export function walletView(env, w) {
  if (!w) return null;
  const o = offers(env);
  return {
    id: w.id,
    plan: planLive(w) ? {
      status: w.plan_status,
      changesLeft: Math.max(0, o.plan.changes - w.plan_changes_used),
      previewsLeft: Math.max(0, o.plan.previews - w.plan_previews_used),
      renews: Number(w.plan_period_end),
    } : null,
    pack: { changes: w.pack_changes, previews: w.pack_previews },
  };
}

/** True when the wallet can pay for one more preview ("gen") or change ("edit"). */
export async function canPay(env, w, kind) {
  w = await refreshPlan(env, w);
  const v = walletView(env, w);
  if (!v) return false;
  if (v.plan && (kind === 'gen' ? v.plan.previewsLeft : v.plan.changesLeft) > 0) return true;
  return (kind === 'gen' ? v.pack.previews : v.pack.changes) > 0;
}

/**
 * Takes one preview or change from the wallet: the plan's monthly allowance first, then pack credits.
 * Returns { source, give } (give() hands it back when nothing was built) or null when the wallet is empty.
 */
export async function payFrom(env, w, kind) {
  w = await refreshPlan(env, w);
  const o = offers(env);
  const now = Date.now();
  if (planLive(w)) {
    const col = kind === 'gen' ? 'plan_previews_used' : 'plan_changes_used';
    const lim = kind === 'gen' ? o.plan.previews : o.plan.changes;
    const r = await env.DB.prepare(`UPDATE wallets SET ${col} = ${col} + 1, updated_at = ? WHERE id = ? AND ${col} < ? RETURNING id`).bind(now, w.id, lim).first();
    if (r) {
      return {
        source: 'plan',
        give: () => env.DB.prepare(`UPDATE wallets SET ${col} = MAX(0, ${col} - 1) WHERE id = ?`).bind(w.id).run().catch(() => {}),
      };
    }
  }
  const col = kind === 'gen' ? 'pack_previews' : 'pack_changes';
  const r = await env.DB.prepare(`UPDATE wallets SET ${col} = ${col} - 1, updated_at = ? WHERE id = ? AND ${col} > 0 RETURNING id`).bind(now, w.id).first();
  if (r) {
    return {
      source: 'pack',
      give: () => env.DB.prepare(`UPDATE wallets SET ${col} = ${col} + 1 WHERE id = ?`).bind(w.id).run().catch(() => {}),
    };
  }
  return null;
}

/**
 * Credits a completed, paid Checkout session to its wallet, once. Used by the webhook and by the page when
 * the visitor comes back from Checkout (whichever arrives first wins; the other is a no-op).
 * Returns 'credited', 'already' or a reason it was not credited.
 */
export async function creditSession(env, s, livemode) {
  const walletId = s?.metadata?.wallet_id;
  const kind = s?.metadata?.kind;
  if (!walletId || !['pack', 'plan'].includes(kind)) return 'not a wallet purchase';
  if (s.status !== 'complete' || !['paid', 'no_payment_required'].includes(s.payment_status)) return 'not paid';
  const w = await env.DB.prepare('SELECT * FROM wallets WHERE id = ?').bind(walletId).first();
  if (!w) return 'no such wallet';
  const now = Date.now();
  const email = s.customer_details?.email || s.customer_email || null;
  const ins = await env.DB.prepare('INSERT OR IGNORE INTO purchases (session_id, wallet_id, kind, amount, currency, email, livemode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(s.id, walletId, kind, s.amount_total ?? null, s.currency || null, email, livemode ? 1 : 0, now).run();
  if (!ins.meta.changes) return 'already';
  const o = offers(env);
  if (kind === 'pack') {
    await env.DB.prepare('UPDATE wallets SET pack_changes = pack_changes + ?, pack_previews = pack_previews + ?, email = COALESCE(email, ?), updated_at = ? WHERE id = ?')
      .bind(o.pack.changes, o.pack.previews, email, now, walletId).run();
  } else {
    let end = null;
    if (stripeReady(env) && typeof s.subscription === 'string') {
      end = periodEnd(await getSubscription(env, s.subscription).catch(() => null));
    }
    if (!end) end = now + 31 * 86400_000;
    await env.DB.prepare(`UPDATE wallets SET plan_status = 'active', plan_subscription = ?, plan_customer = ?, plan_period_end = ?,
      plan_changes_used = 0, plan_previews_used = 0, email = COALESCE(email, ?), updated_at = ? WHERE id = ?`)
      .bind(typeof s.subscription === 'string' ? s.subscription : null, typeof s.customer === 'string' ? s.customer : null, end, email, now, walletId).run();
  }
  return 'credited';
}

/** Cancels the plan at the end of the paid month (it keeps working until then). */
export async function cancelPlan(env, w) {
  if (!w || !['active', 'canceling'].includes(w.plan_status)) return false;
  if (w.plan_subscription && stripeReady(env)) await cancelSubscription(env, w.plan_subscription);
  await env.DB.prepare("UPDATE wallets SET plan_status = 'canceling', updated_at = ? WHERE id = ?").bind(Date.now(), w.id).run();
  return true;
}
