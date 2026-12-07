/* Abuse and cost guardrails: Turnstile, the signed "human" pass, per-visitor daily limits, the daily spend cap. */
import { hmacHex, safeEqual, sha256, day, clientIp } from './util.js';

const PASS_TTL = 24 * 3600 * 1000;

const passSecret = (env) => env.PASS_SECRET || 'dev-only-pass-secret';

export async function ipHash(env, request) {
  return (await sha256(`${env.IP_SALT || 'dev-salt'}|${clientIp(request)}`)).slice(0, 32);
}

/** A device id from the browser: short, plain characters only. */
export function cleanFp(fp) {
  const s = String(fp || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return s.length >= 8 ? s : '';
}

export function isAdmin(env, request) {
  const t = request.headers.get('x-kb-admin');
  return !!(env.ADMIN_TOKEN && t && safeEqual(t, env.ADMIN_TOKEN));
}

/** Checks a Turnstile token with Cloudflare. Without a secret (local dev) every token passes. */
export async function verifyTurnstile(env, request, tok) {
  if (!env.TURNSTILE_SECRET) return { ok: true, dev: true };
  if (!tok) return { ok: false };
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', String(tok).slice(0, 2048));
  form.append('remoteip', clientIp(request));
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const data = await r.json().catch(() => ({}));
  return { ok: !!data.success };
}

/** pass = "<expiry>.<device>.<signature>", bound to the device id and the IP hash. */
export async function issuePass(env, fp, ip) {
  const exp = Date.now() + PASS_TTL;
  const sig = await hmacHex(passSecret(env), `${exp}|${fp}|${ip}`);
  return `${exp}.${fp}.${sig}`;
}

export async function checkPass(env, pass, fp, ip) {
  const [exp, pfp, sig] = String(pass || '').split('.');
  if (!exp || !sig || pfp !== fp || Number(exp) < Date.now()) return false;
  return safeEqual(sig, await hmacHex(passSecret(env), `${exp}|${pfp}|${ip}`));
}

/* ---------- daily limits per visitor (IP and device are each counted) ---------- */

export function limitsOf(env) {
  return { gens: Number(env.ANON_GEN_LIMIT || 3), edits: Number(env.ANON_EDIT_LIMIT || 10) };
}

export async function usage(env, ip, fp) {
  const keys = [`ip:${ip}`, fp ? `fp:${fp}` : null].filter(Boolean);
  const rows = await env.DB.prepare(`SELECT key, gens, edits FROM usage_daily WHERE day = ? AND key IN (${keys.map(() => '?').join(',')})`)
    .bind(day(), ...keys).all();
  let gens = 0; let edits = 0;
  for (const r of rows.results || []) { gens = Math.max(gens, r.gens); edits = Math.max(edits, r.edits); }
  const lim = limitsOf(env);
  return { gens, edits, gensLeft: Math.max(0, lim.gens - gens), editsLeft: Math.max(0, lim.edits - edits) };
}

/** Counts one generation or edit up front; give() hands it back when nothing was built. */
export async function take(env, ip, fp, kind) {
  const col = kind === 'gen' ? 'gens' : 'edits';
  const keys = [`ip:${ip}`, fp ? `fp:${fp}` : null].filter(Boolean);
  const d = day();
  await env.DB.batch(keys.map((k) => env.DB.prepare(
    `INSERT INTO usage_daily (day, key, ${col}) VALUES (?, ?, 1) ON CONFLICT(day, key) DO UPDATE SET ${col} = ${col} + 1`,
  ).bind(d, k)));
  return async function give() {
    await env.DB.batch(keys.map((k) => env.DB.prepare(
      `UPDATE usage_daily SET ${col} = MAX(0, ${col} - 1) WHERE day = ? AND key = ?`,
    ).bind(d, k))).catch(() => {});
  };
}

/* ---------- spend ---------- */

export async function spentToday(env) {
  const r = await env.DB.prepare('SELECT usd FROM spend_daily WHERE day = ?').bind(day()).first();
  return r ? r.usd : 0;
}

export async function overCap(env) {
  const cap = Number(env.DAILY_SPEND_CAP_USD || 25);
  return (await spentToday(env)) >= cap;
}

/** Logs one AI call and adds its cost to the project and the day. */
export async function logCall(env, projectId, call) {
  if (!call) return;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO ai_calls (project_id, purpose, model, speed, input_tokens, output_tokens, cache_read, cache_write, cost_usd, ms, stop_reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(projectId || null, call.purpose, call.model, call.speed, call.input_tokens, call.output_tokens, call.cache_read, call.cache_write, call.cost_usd, call.ms, call.stop_reason, now),
    env.DB.prepare('INSERT INTO spend_daily (day, usd, calls) VALUES (?, ?, 1) ON CONFLICT(day) DO UPDATE SET usd = usd + excluded.usd, calls = calls + 1').bind(day(now), call.cost_usd),
    ...(projectId ? [env.DB.prepare('UPDATE projects SET cost_usd = cost_usd + ?, tokens_in = tokens_in + ?, tokens_out = tokens_out + ? WHERE id = ?')
      .bind(call.cost_usd, call.input_tokens + call.cache_read + call.cache_write, call.output_tokens, projectId)] : []),
  ]);
}
