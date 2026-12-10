/* Stripe Checkout (deposit and self-serve plan), webhook verification, and lead emails. */
import { hmacHex, safeEqual } from './util.js';

export const DEPOSIT = { amount: 50000, currency: 'aed' }; // AED 500.00, in fils

async function stripeGet(env, path) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, { headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}` } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data?.error?.message || `Stripe ${r.status}`), { status: r.status === 404 ? 404 : 502 });
  return data;
}

async function stripe(env, path, params) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data?.error?.message || `Stripe ${r.status}`), { status: 502 });
  return data;
}

export const stripeReady = (env) => !!env.STRIPE_SECRET_KEY;
export const stripeTestMode = (env) => /^(sk|rk)_test_/.test(String(env.STRIPE_SECRET_KEY || ''));

/** Checkout for the refundable AED 500 deposit. */
export async function depositCheckout(env, { lead, origin }) {
  const back = `${origin}/build?project=${encodeURIComponent(lead.project_id || '')}`;
  return stripe(env, 'checkout/sessions', {
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': DEPOSIT.currency,
    'line_items[0][price_data][unit_amount]': String(DEPOSIT.amount),
    'line_items[0][price_data][product_data][name]': 'Kayro build deposit (refundable)',
    'line_items[0][price_data][product_data][description]': 'Credited to your project. Fully refunded if you do not approve the preview Kayro builds for you.',
    ...(lead.email ? { customer_email: lead.email } : {}),
    client_reference_id: lead.id,
    'metadata[lead_id]': lead.id,
    'metadata[kind]': 'deposit',
    'payment_intent_data[metadata][lead_id]': lead.id,
    'payment_intent_data[description]': `Kayro build deposit for ${lead.business || lead.name || lead.id}`,
    success_url: `${back}&deposit=paid&lead=${lead.id}`,
    cancel_url: `${back}&deposit=cancelled&lead=${lead.id}`,
  });
}

/** Checkout for a pack (one payment) or the monthly plan (a subscription), credited to a wallet. */
export async function walletCheckout(env, { kind, wallet, offer, origin, project }) {
  const back = `${origin}/build?${project ? `project=${encodeURIComponent(project)}&` : ''}`;
  const common = {
    client_reference_id: wallet.id,
    'metadata[wallet_id]': wallet.id,
    'metadata[kind]': kind,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'aed',
    'line_items[0][price_data][unit_amount]': String(offer.price * 100),
    ...(wallet.email ? { customer_email: wallet.email } : {}),
    success_url: `${back}paid=${kind}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${back}paid=cancelled`,
  };
  if (kind === 'pack') {
    return stripe(env, 'checkout/sessions', {
      ...common,
      mode: 'payment',
      'line_items[0][price_data][product_data][name]': `Kayro Build: ${offer.changes} changes and ${offer.previews} new previews`,
      'line_items[0][price_data][product_data][description]': 'One-off credit for kayrointer.com/build. Never expires.',
      'payment_intent_data[metadata][wallet_id]': wallet.id,
      'payment_intent_data[description]': 'Kayro Build credit pack',
    });
  }
  return stripe(env, 'checkout/sessions', {
    ...common,
    mode: 'subscription',
    'line_items[0][price_data][recurring][interval]': 'month',
    'line_items[0][price_data][product_data][name]': 'Kayro Build plan',
    'line_items[0][price_data][product_data][description]': `${offer.changes} changes and ${offer.previews} new previews a month on kayrointer.com/build. Cancel any time.`,
    'subscription_data[metadata][wallet_id]': wallet.id,
    'subscription_data[description]': 'Kayro Build plan',
  });
}

export const retrieveCheckout = (env, id) => stripeGet(env, `checkout/sessions/${encodeURIComponent(id)}`);
export const getSubscription = (env, id) => stripeGet(env, `subscriptions/${encodeURIComponent(id)}`);
export const cancelSubscription = (env, id) => stripe(env, `subscriptions/${encodeURIComponent(id)}`, { cancel_at_period_end: 'true' });

/** Verifies a Stripe webhook signature (v1 scheme, 5-minute tolerance). Returns the event or null. */
export async function verifyWebhook(env, raw, header) {
  if (!env.STRIPE_WEBHOOK_SECRET || !header) return null;
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=').map((s) => s.trim())).filter((p) => p.length === 2 && p[0] !== 'v1'));
  const sigs = header.split(',').map((s) => s.trim()).filter((s) => s.startsWith('v1=')).map((s) => s.slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return null;
  const expected = await hmacHex(env.STRIPE_WEBHOOK_SECRET, `${t}.${raw}`);
  if (!sigs.some((s) => safeEqual(s, expected))) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/* ---------- email ---------- */

export async function sendEmail(env, { to, subject, text, replyTo }) {
  if (!env.RESEND_KEY) {
    console.log(`[email not sent: RESEND_KEY unset] to=${to} subject=${subject}\n${text}`);
    return { ok: false, skipped: true };
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM || 'Kayro Build <onboarding@resend.dev>', to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    signal: AbortSignal.timeout(15000),
  }).catch((e) => ({ ok: false, statusText: String(e) }));
  if (!r.ok) console.error('email failed', r.status, r.statusText);
  return { ok: !!r.ok };
}

const KIND_NAMES = {
  done_for_you: 'Kayro builds it',
  self_serve: 'Build it yourself (AED 99/month)',
  save: 'Saved their preview',
  waitlist: 'Waitlist (builder at capacity)',
};

export function leadEmail({ lead, project, shareUrl, chat, costUsd, status }) {
  const lines = [
    `${KIND_NAMES[lead.kind] || lead.kind}${status ? ` · ${status}` : ''}`,
    '',
    `Name:      ${lead.name || '-'}`,
    `Email:     ${lead.email || '-'}`,
    `Phone:     ${lead.phone || '-'}`,
    `Business:  ${lead.business || '-'}`,
    `Type:      ${lead.project_type || '-'}`,
    '',
    'Brief:',
    lead.brief || '-',
    '',
    `Preview:   ${shareUrl || '-'}`,
  ];
  if (project) {
    lines.push(`Project:   ${project.id} · ${project.title || ''} · ${project.head_n} versions · AI cost $${Number(costUsd ?? project.cost_usd ?? 0).toFixed(3)}`);
    lines.push('', 'First prompt:', project.prompt);
  }
  if (chat && chat.length) {
    lines.push('', 'Chat:');
    for (const m of chat.slice(-30)) lines.push(`${m.role === 'user' ? 'Visitor' : 'Kayro  '}: ${m.text}`);
  }
  lines.push('', `Lead id: ${lead.id}`);
  return lines.join('\n');
}
