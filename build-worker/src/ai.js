/* Kayro Build: every call to Claude goes through here (server-side only; the key never reaches a browser). */
import Anthropic from '@anthropic-ai/sdk';
import { PLAN_SYSTEM, PLAN_SCHEMA, ROUTE_SYSTEM, ROUTE_SCHEMA } from './prompts.js';
import * as mock from './mock.js';

// USD per million tokens. Fast mode on the strong model costs 2x.
const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20, w5: 5, w1h: 8, read: 0.2 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, w5: 0.125, w1h: 0.2, read: 0.01 },
  'claude-opus-5': { in: 5, out: 25, w5: 6.25, w1h: 10, read: 0.5 },
  'claude-opus-4-8': { in: 5, out: 25, w5: 6.25, w1h: 10, read: 0.5 },
};

export function costOf(model, speed, usage) {
  if (!usage) return 0;
  const p = PRICES[model] || PRICES['claude-opus-5-5'];
  const k = speed === 'fast' ? 2 : 1;
  const cc = usage.cache_creation || {};
  const w1h = cc.ephemeral_1h_input_tokens ?? 0;
  const w5 = cc.ephemeral_5m_input_tokens ?? Math.max(0, (usage.cache_creation_input_tokens || 0) - w1h);
  const usd = ((usage.input_tokens || 0) * p.in + (usage.output_tokens || 0) * p.out + w5 * p.w5 + w1h * p.w1h + (usage.cache_read_input_tokens || 0) * p.read) / 1e6;
  return Math.round(usd * k * 1e6) / 1e6;
}

export class RefusedError extends Error {
  constructor(message, category) { super(message); this.name = 'RefusedError'; this.category = category; }
}

function client(env) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 5 * 60 * 1000 });
}

const isMock = (env) => env.KB_MOCK === '1';

/** One record per call, for the cost log. */
function record(purpose, model, speed, msg, started) {
  const u = msg.usage || {};
  return {
    purpose,
    model: msg.model || model,
    speed: u.speed || speed || 'standard',
    input_tokens: u.input_tokens || 0,
    output_tokens: u.output_tokens || 0,
    cache_read: u.cache_read_input_tokens || 0,
    cache_write: u.cache_creation_input_tokens || 0,
    cost_usd: costOf(msg.model || model, u.speed || speed, u),
    ms: Date.now() - started,
    stop_reason: msg.stop_reason || null,
  };
}

/* ---------- structured calls on the fast model ---------- */

async function structured(env, { purpose, system, schema, user, maxTokens = 2000 }) {
  const started = Date.now();
  const model = env.MODEL_FAST || 'claude-haiku-5-5';
  const msg = await client(env).messages.create({
    model,
    max_tokens: maxTokens,
    thinking: { type: 'disabled' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: user }],
  });
  const call = record(purpose, model, 'standard', msg, started);
  if (msg.stop_reason === 'refusal') throw Object.assign(new RefusedError('declined', msg.stop_details?.category), { call });
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let data;
  try { data = JSON.parse(text); } catch { throw Object.assign(new Error(`${purpose}: the model did not return JSON`), { call }); }
  return { data, call };
}

/** Kayro ERP's palette (the live ERP at sariandomarroth.win), used for every ERP preview. */
export const KAYRO_ERP = {
  palette: { background: '#f3f4f6', surface: '#ffffff', ink: '#1b1f24', muted: '#57606a', accent: '#1f5fd1', accent_ink: '#ffffff' },
};

/** The plan for a new page: safety gate, language, palette, fonts, sections. */
export async function makePlan(env, prompt) {
  if (isMock(env)) return { data: mock.plan(prompt), call: mock.call('plan') };
  const out = await structured(env, { purpose: 'plan', system: PLAN_SYSTEM, schema: PLAN_SCHEMA, user: `<request>\n${prompt}\n</request>` });
  return { ...out, data: tidyPlan(out.data) };
}

function tidyPlan(p) {
  const seen = new Set();
  const sections = [];
  for (const s of p.sections || []) {
    const id = String(s.id || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    sections.push({ id, label: String(s.label || id).replace(/"/g, '').slice(0, 40) });
  }
  const SERVICES = ['website', 'app', 'ai_agent', 'erp', 'clipping', 'brand', 'game', 'audit'];
  const service = SERVICES.includes(p.service) ? p.service : 'website';
  const layout = ['app', 'ai_agent', 'erp'].includes(service) ? 'app' : 'site';
  if (!sections.length || sections[0].id !== 'nav') sections.unshift({ id: 'nav', label: layout === 'app' ? 'App shell' : 'Navigation' });
  if (layout === 'site' && !sections.find((s) => s.id === 'footer')) sections.push({ id: 'footer', label: 'Footer' });
  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);
  const pal = p.palette || {};
  // An ERP preview always wears Kayro ERP's own look: light grey, white panels, navy sidebar, IBM Plex.
  if (service === 'erp') {
    const arabic = /arabic|kufi|tajawal|almarai|readex/i.test(`${(p.fonts || {}).heading} ${(p.fonts || {}).body}`) || p.dir === 'rtl';
    const plex = arabic ? 'IBM Plex Sans Arabic' : 'IBM Plex Sans';
    return {
      ...p, service, layout, dir: p.dir === 'rtl' ? 'rtl' : 'ltr', sections: sections.slice(0, 10),
      palette: { ...KAYRO_ERP.palette },
      fonts: { heading: plex, body: plex },
    };
  }
  return {
    ...p,
    service,
    layout,
    dir: p.dir === 'rtl' ? 'rtl' : 'ltr',
    sections: sections.slice(0, 10),
    palette: {
      background: hex(pal.background, '#ffffff'), surface: hex(pal.surface, '#f4f5f7'), ink: hex(pal.ink, '#0f172a'),
      muted: hex(pal.muted, '#475569'), accent: hex(pal.accent, '#0e61ff'), accent_ink: hex(pal.accent_ink, '#ffffff'),
    },
  };
}

/** Routes an edit: small (fast model), large (strong model), answer or refuse. */
export async function routeEdit(env, user) {
  if (isMock(env)) return { data: mock.route(user), call: mock.call('route') };
  return structured(env, { purpose: 'route', system: ROUTE_SYSTEM, schema: ROUTE_SCHEMA, user, maxTokens: 600 });
}

/* ---------- streaming calls ---------- */

/**
 * Streams one answer as text deltas. tier "strong" uses the strong model with server-side refusal fallback
 * (and fast mode when enabled); tier "fast" uses the fast model.
 * onText(delta) is called for every text delta. Returns { text, call }.
 * Throws RefusedError when the model (and its fallback) declined.
 */
export async function streamText(env, { tier, purpose, system, user, effort, maxChars, onText, onRestart, signal }) {
  if (isMock(env)) return mock.stream(env, { purpose, user, onText, signal });
  const strong = tier === 'strong';
  const model = strong ? env.MODEL_STRONG || 'claude-opus-5-5' : env.MODEL_FAST || 'claude-haiku-5-5';
  let speed = strong && env.STRONG_FAST_MODE === '1' ? 'fast' : undefined;
  const limit = Number(maxChars || env.MAX_OUTPUT_CHARS || 160000);

  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    let text = '';
    let emitted = false;
    let cut = false;
    const base = {
      model,
      max_tokens: strong ? 64000 : 16000,
      output_config: { effort: effort || 'low' },
      system: [{ type: 'text', text: system, cache_control: strong ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
    };
    const c = client(env);
    const stream = strong
      ? c.beta.messages.stream({ ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', ...(speed ? { speed } : {}) }, { signal })
      : c.messages.stream({ ...base, thinking: { type: 'disabled' } }, { signal });
    const debug = env.KB_DEBUG === '1' ? (s) => console.log(`[stream ${purpose}] +${((Date.now() - started) / 1000).toFixed(1)}s ${s} (text ${text.length})`) : null;
    try {
      for await (const ev of stream) {
        if (debug && ev.type === 'content_block_start') debug(`start ${ev.content_block.type}`);
        if (debug && ev.type === 'content_block_stop') debug('stop');
        if (debug && ev.type === 'content_block_delta' && ev.delta.type === 'text_delta' && text.length % 4000 < ev.delta.text.length) debug('text');
        // A server-side fallback re-runs the whole answer on another model: start over.
        if (ev.type === 'content_block_start' && ev.content_block.type === 'fallback') {
          text = '';
          onRestart?.();
          continue;
        }
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          emitted = true;
          text += ev.delta.text;
          onText?.(ev.delta.text);
          if (text.length > limit) { cut = true; stream.abort(); break; }
        }
      }
      if (cut) {
        return { text, cut: true, call: { purpose, model, speed: speed || 'standard', input_tokens: 0, output_tokens: Math.round(text.length / 3.2), cache_read: 0, cache_write: 0, cost_usd: costOf(model, speed, { output_tokens: Math.round(text.length / 3.2) }), ms: Date.now() - started, stop_reason: 'size_cap' } };
      }
      const msg = await stream.finalMessage();
      const call = record(purpose, model, speed, msg, started);
      if (msg.stop_reason === 'refusal') throw Object.assign(new RefusedError('declined', msg.stop_details?.category), { call });
      return { text, call, stop: msg.stop_reason };
    } catch (err) {
      if (err instanceof RefusedError) throw err;
      // Fast mode has its own rate limit; and if this account or model cannot take fast mode with
      // fallbacks, run the same request at standard speed. Only before anything was shown.
      if (speed && !emitted && attempt === 0 && (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.BadRequestError)) {
        speed = undefined;
        continue;
      }
      throw err;
    }
  }
}
