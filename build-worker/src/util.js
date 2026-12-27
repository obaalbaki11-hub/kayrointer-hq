/* Small helpers: ids, hashing, signing, JSON responses, server-sent events. */

const enc = new TextEncoder();

export function rid(len = 12) {
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const b of bytes) s += abc[b % abc.length];
  return s;
}

export function token(bytes = 24) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

export async function hmacHex(secret, msg) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(msg));
  return [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function fail(status, code, message, extra = {}) {
  return json({ error: { code, message, ...extra } }, status);
}

export async function body(request, max = 200_000) {
  if (Number(request.headers.get('content-length') || 0) > max) throw Object.assign(new Error('Request too large'), { status: 413 });
  const reader = request.body?.getReader(), decoder = new TextDecoder();
  let text = '', size = 0;
  if (reader) for (;;) {
    const chunk = await reader.read();
    if (chunk.done) { text += decoder.decode(); break; }
    size += chunk.value.byteLength;
    if (size > max) { await reader.cancel(); throw Object.assign(new Error('Request too large'), { status: 413 }); }
    text += decoder.decode(chunk.value, { stream: true });
  }
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

/**
 * A server-sent events response whose body is written by `run(send)` in the background.
 * send(event, data) never throws: if the visitor went away, the work still finishes and is saved.
 */
export function sse(ctx, run) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  let open = true;
  const write = (s) => {
    if (!open) return;
    writer.write(enc.encode(s)).catch(() => { open = false; });
  };
  const send = (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const ping = setInterval(() => write(': ping\n\n'), 12000);
  write(': start\n\n');
  const done = (async () => {
    try { await run(send); }
    catch (err) {
      console.error('sse run failed', err);
      send('error', { code: 'server', message: 'Something went wrong on our side. Your last version is safe.' });
    } finally {
      clearInterval(ping);
      open && writer.close().catch(() => {});
      open = false;
    }
  })();
  ctx.waitUntil(done);
  return new Response(readable, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}

export function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1';
}
