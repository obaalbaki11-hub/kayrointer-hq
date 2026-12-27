/* Published websites and their owner-only enquiry inbox. Generated pages remain sandboxed. */
import { renderPage, esc, jsonForScript } from '../../build/doc.js';
import { runtimeSource } from '../../build/frame.js';
import { ipHash } from './limits.js';
import { rid, body, fail, json, sha256 } from './util.js';
import { enqueueEnquiryAgents, tickAgents } from './agents.js';

// Never evaluate generated code. This deliberately accepts only the literal object subset used by
// our generator; rejecting anything else avoids silently publishing a different design.
const THEME_GUIDANCE = 'This version uses a theme we cannot publish safely. Ask Kayro Build to use literal hex colors and font names in tailwind.config, then publish the new version.';
function literalObject(source) {
  let i = 0, count = 0;
  const bad = () => { throw new Error('Unsupported theme'); };
  function space() {
    for (;;) {
      while (/\s/.test(source[i] || '') && i < source.length) i++;
      if (source.slice(i, i + 2) === '//') { i += 2; while (i < source.length && source[i] !== '\n') i++; continue; }
      if (source.slice(i, i + 2) === '/*') { const end = source.indexOf('*/', i + 2); if (end < 0) bad(); i = end + 2; continue; }
      break;
    }
  }
  function take(ch) { space(); if (source[i] !== ch) bad(); i++; }
  function word() { space(); const m = /^[A-Za-z_$][\w$]*|^\d+/.exec(source.slice(i)); if (!m) bad(); i += m[0].length; return m[0]; }
  function string() {
    space(); const quote = source[i++]; if (quote !== "'" && quote !== '"') bad();
    let out = '';
    while (i < source.length && source[i] !== quote) {
      let c = source[i++];
      if (c === '\\') { c = source[i++]; if (c !== '\\' && c !== quote) bad(); }
      if (!c || /[\x00-\x1f\x7f]/.test(c)) bad();
      out += c; if (out.length > 120) bad();
    }
    if (source[i++] !== quote) bad(); return out;
  }
  function value(depth) {
    if (++count > 300 || depth > 6) bad(); space();
    if (source[i] === "'" || source[i] === '"') return string();
    if (source[i] === '[') {
      i++; const a = []; space();
      while (source[i] !== ']') { if (a.length >= 12) bad(); a.push(value(depth + 1)); space(); if (source[i] !== ',') break; i++; space(); }
      take(']'); return a;
    }
    if (source[i] !== '{') bad();
    i++; const obj = Object.create(null); space();
    while (source[i] !== '}') {
      const k = source[i] === "'" || source[i] === '"' ? string() : word();
      if (!/^[a-zA-Z0-9_-]{1,50}$/.test(k) || ['__proto__','prototype','constructor'].includes(k) || Object.hasOwn(obj, k)) bad();
      take(':'); obj[k] = value(depth + 1); space(); if (source[i] !== ',') break; i++; space();
    }
    take('}'); return obj;
  }
  if (word() !== 'tailwind') bad(); take('.'); if (word() !== 'config') bad(); take('=');
  const obj = value(0); space(); if (source[i] === ';') i++; space(); if (i !== source.length) bad();
  return obj;
}
function savedTheme(head) {
  const found = [];
  for (const match of String(head).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/i.test(match[1])) throw new Error('Unsupported theme');
    if (match[2].trim()) found.push(match[2]);
  }
  if (!found.length) return { colors: {}, fontFamily: {} };
  if (found.length !== 1) throw new Error('Unsupported theme');
  const root = literalObject(found[0]);
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const only = (obj, names) => object(obj) && Object.keys(obj).every(k => names.includes(k));
  if (!only(root, ['theme']) || !only(root.theme, ['extend']) || !only(root.theme.extend, ['colors','fontFamily'])) throw new Error('Unsupported theme');
  const ext = root.theme.extend, colors = ext.colors || {}, fontFamily = ext.fontFamily || {};
  function validColors(node, depth = 0) {
    if (typeof node === 'string') return /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(node) || /^[a-zA-Z]{1,30}$/.test(node);
    return depth < 3 && object(node) && Object.values(node).every(v => validColors(v, depth + 1));
  }
  const validFont = name => typeof name === 'string' && /^[a-zA-Z0-9 ,._'-]{1,100}$/.test(name);
  if (!object(colors) || !validColors(colors) || !object(fontFamily) || !Object.values(fontFamily).every(v => validFont(v) || (Array.isArray(v) && v.length > 0 && v.every(validFont)))) throw new Error('Unsupported theme');
  return { colors, fontFamily };
}

export async function publishedInfo(env, projectId, origin) {
  const p = await env.DB.prepare('SELECT p.id, p.version_n, o.publication_id AS offline FROM publications p LEFT JOIN publication_offline o ON o.publication_id = p.id WHERE p.project_id = ?').bind(projectId).first();
  return p ? { id: p.id, url: `${origin}/s/${p.id}`, n: p.version_n, active: !p.offline } : null;
}

export async function publish(request, env, p, origin) {
  let plan;
  try { plan = JSON.parse(p.plan || 'null'); } catch { plan = null; }
  if (plan?.service !== 'website') return fail(400, 'unsupported', 'Only websites can be published for now.');
  const b = await body(request, 2000);
  const n = b.n === undefined ? p.head_n : Number(b.n);
  if (!Number.isSafeInteger(n) || n < 1) return fail(400, 'bad_request', 'Choose a saved version to publish.');
  const v = await env.DB.prepare('SELECT doc FROM versions WHERE project_id = ? AND n = ?').bind(p.id, n).first();
  if (!v) return fail(404, 'not_found', 'No such version');
  let document;
  try { document = JSON.parse(v.doc); savedTheme(document.head || ''); } catch { return fail(400, 'unsupported_theme', THEME_GUIDANCE); }
  if (document.quality?.status === 'incomplete') return fail(409, 'incomplete', 'This draft is incomplete. Finish the missing content before publishing.');
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO publications (id, project_id, version_n, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET version_n = excluded.version_n, updated_at = excluded.updated_at`)
      .bind(rid(12), p.id, n, now, now),
    env.DB.prepare('DELETE FROM publication_offline WHERE publication_id = (SELECT id FROM publications WHERE project_id = ?)').bind(p.id),
  ]);
  return json(await publishedInfo(env, p.id, origin));
}

export async function unpublish(env, p, origin) {
  const publication = await publishedInfo(env, p.id, origin);
  if (!publication) return fail(404, 'not_found', 'This project has not been published.');
  await env.DB.prepare('INSERT OR IGNORE INTO publication_offline (publication_id, unpublished_at) VALUES (?, ?)').bind(publication.id, Date.now()).run();
  return json({ ...publication, active: false });
}

export async function listEnquiries(env, p) {
  const rows = await env.DB.prepare(`SELECT e.id, e.name, e.email, e.phone, e.message, e.created_at,
    COALESCE(s.status, 'new') AS status, COALESCE(s.updated_at, e.created_at) AS updated_at
    FROM enquiries e LEFT JOIN enquiry_state s ON s.enquiry_id = e.id AND s.project_id = e.project_id
    WHERE e.project_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT 100`).bind(p.id).all();
  return json({ enquiries: rows.results || [] });
}

export async function updateEnquiry(request, env, p, id) {
  const b = await body(request, 2000);
  if (!b || typeof b !== 'object' || Array.isArray(b) || !['new', 'contacted', 'closed'].includes(b.status) || !Number.isSafeInteger(b.expected_updated_at))
    return fail(400, 'invalid', 'Choose an enquiry status and reload the inbox before trying again.');
  const existing = await env.DB.prepare(`SELECT e.id, COALESCE(s.updated_at, e.created_at) AS updated_at
    FROM enquiries e LEFT JOIN enquiry_state s ON s.enquiry_id = e.id AND s.project_id = e.project_id
    WHERE e.id = ? AND e.project_id = ?`).bind(id, p.id).first();
  if (!existing) return fail(404, 'not_found', 'This enquiry was not found.');
  if (existing.updated_at !== b.expected_updated_at) return fail(409, 'enquiry_conflict', 'This enquiry changed elsewhere. Reload the inbox to see its latest status.');
  const now = Math.max(Date.now(), existing.updated_at + 1);
  const saved = await env.DB.prepare(`INSERT INTO enquiry_state (enquiry_id, project_id, status, updated_at)
    SELECT e.id, e.project_id, ?, ? FROM enquiries e
    LEFT JOIN enquiry_state s ON s.enquiry_id = e.id AND s.project_id = e.project_id
    WHERE e.id = ? AND e.project_id = ? AND COALESCE(s.updated_at, e.created_at) = ?
    ON CONFLICT(enquiry_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
    WHERE enquiry_state.project_id = excluded.project_id AND enquiry_state.updated_at = ?`)
    .bind(b.status, now, id, p.id, b.expected_updated_at, b.expected_updated_at).run();
  if (!saved.meta?.changes) return fail(409, 'enquiry_conflict', 'This enquiry changed elsewhere. Reload the inbox to see its latest status.');
  const enquiry = await env.DB.prepare(`SELECT e.id, e.name, e.email, e.phone, e.message, e.created_at,
    s.status, s.updated_at FROM enquiries e JOIN enquiry_state s ON s.enquiry_id = e.id AND s.project_id = e.project_id
    WHERE e.id = ? AND e.project_id = ?`).bind(id, p.id).first();
  return json({ enquiry });
}

// Bound the stream while reading, including requests without Content-Length.
async function readSmallJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return null;
  if (Number(request.headers.get('content-length') || 0) > 8192 || !request.body) return null;
  const reader = request.body.getReader();
  const chunks = []; let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > 8192) { await reader.cancel(); return null; }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size); let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

export async function submitEnquiry(request, env, id, ctx) {
  const b = await readSmallJson(request);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(400, 'bad_request', 'Please check your message and try again.');
  const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const name = text(b.name, 120), email = text(b.email, 200).toLowerCase(), phone = text(b.phone, 40), message = text(b.message, 4000);
  if (name.length < 2 || !/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i.test(email) || message.length < 3)
    return fail(400, 'invalid', 'Please enter your name, a valid email and a message.');
  const publication = await env.DB.prepare('SELECT p.project_id FROM publications p WHERE p.id = ? AND NOT EXISTS (SELECT 1 FROM publication_offline o WHERE o.publication_id = p.id)').bind(id).first();
  if (!publication) return fail(404, 'not_found', 'This website is unavailable.');
  // A browser keeps this key until it receives a successful response. A lost response and retry
  // therefore create one enquiry, while a genuinely new message receives a new key.
  const key = b.request_id;
  if (key !== undefined && (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(key)))
    return fail(400, 'invalid', 'Please reload the form and try again.');
  const enquiryId = key ? (await sha256(`${id}:${key}`)).slice(0, 32) : rid(12);
  const prior = async () => {
    if (!key) return null;
    const row = await env.DB.prepare('SELECT name, email, phone, message FROM enquiries WHERE id = ? AND project_id = ?').bind(enquiryId, publication.project_id).first();
    if (!row) return null;
    return row.name === name && row.email === email && row.phone === phone && row.message === message
      ? json({ ok: true }, 200) : fail(409, 'enquiry_conflict', 'This form changed during sending. Reload it before sending a new enquiry.');
  };
  const previous = await prior();
  if (previous) return previous;
  const now = Date.now(), ip = await ipHash(env, request);
  // This INSERT performs both rate checks atomically in D1; no personal data from the form is logged.
  const result = await env.DB.prepare(`INSERT OR IGNORE INTO enquiries (id, project_id, name, email, phone, message, ip_hash, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE
    (SELECT COUNT(*) FROM enquiries WHERE ip_hash = ? AND created_at > ?) < 10 AND
    (SELECT COUNT(*) FROM enquiries WHERE project_id = ? AND created_at > ?) < 200 AND
    EXISTS (SELECT 1 FROM publications p WHERE p.id = ? AND NOT EXISTS (SELECT 1 FROM publication_offline o WHERE o.publication_id = p.id))`)
    .bind(enquiryId, publication.project_id, name, email, phone, message, ip, now, ip, now - 3600000, publication.project_id, now - 86400000, id).run();
  if (!result.meta?.changes) {
    const stillLive = await env.DB.prepare('SELECT p.id FROM publications p WHERE p.id = ? AND NOT EXISTS (SELECT 1 FROM publication_offline o WHERE o.publication_id = p.id)').bind(id).first();
    if (!stillLive) return fail(404, 'not_found', 'This website is unavailable.');
    return (await prior()) || fail(429, 'limit', 'Please try again later.');
  }
  if (env.AGENTS_ENABLED === '1') {
    // The enquiry is already durable. The periodic scan also finds it if this worker is interrupted.
    const dispatch = async () => {
      try { await enqueueEnquiryAgents(env, publication.project_id, enquiryId); await tickAgents(env); }
      catch { console.error(JSON.stringify({ event: 'enquiry_agent_dispatch_pending', project_id: publication.project_id })); }
    };
    if (ctx?.waitUntil) ctx.waitUntil(dispatch());
    else await dispatch();
  }
  return json({ ok: true }, 201);
}

const publicCsp = ["default-src 'none'", "script-src 'unsafe-inline' https://cdn.tailwindcss.com", "style-src 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com', "img-src 'self' https: data: blob:", "connect-src 'self'", "frame-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');
const bridge = `(function(){
  function contact(e){e.preventDefault();e.stopImmediatePropagation();parent.postMessage({kb:1,t:'contact'},'*')}
  function formField(e){var field=e.target.closest&&e.target.closest('input,textarea,select');if(field&&field.form&&!field.disabled){if(e.type==='focusin')field.blur();contact(e)}}
  window.addEventListener('pointerdown',formField,true);
  window.addEventListener('focusin',formField,true);
  window.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href="#kb-contact"]');var b=e.target.closest&&e.target.closest('button,input');if(a||(b&&b.form&&(b.type==='submit'||(b.tagName==='BUTTON'&&!b.type))))contact(e)},true);
  window.addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target.form&&e.target.tagName!=='TEXTAREA')contact(e)},true);
  window.addEventListener('submit',contact,true);
})();`;
async function scriptHash(s) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

export async function publishedPage(request, env, id) {
  if (!/^[a-z0-9]{6,16}$/.test(id)) return fail(404, 'not_found', 'This website is unavailable.');
  const p = await env.DB.prepare('SELECT v.doc, pr.plan FROM publications p JOIN versions v ON v.project_id = p.project_id AND v.n = p.version_n JOIN projects pr ON pr.id = p.project_id WHERE p.id = ? AND NOT EXISTS (SELECT 1 FROM publication_offline o WHERE o.publication_id = p.id)').bind(id).first();
  if (!p) return fail(404, 'not_found', 'This website is unavailable.');
  let plan; try { plan = JSON.parse(p.plan || '{}'); } catch { plan = {}; }
  return renderPublishedPage(JSON.parse(p.doc), plan, id);
}

// Shared by the public route and the isolated browser checker: they see exactly the same page.
export async function renderPublishedPage(doc, plan, id) {
  const runtime = bridge + '\n' + runtimeSource({ inspect: false });
  let theme; try { theme = savedTheme(doc.head || ''); } catch { return fail(422, 'unsupported_theme', THEME_GUIDANCE); }
  const color = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  const font = (value, fallback) => typeof value === 'string' && /^[a-zA-Z0-9 ]{1,50}$/.test(value) ? value : fallback;
  const pal = plan.palette || {}, fonts = plan.fonts || {};
  const accent = color(pal.accent, '#0e61ff'), surface = color(pal.surface, '#f3f4f6');
  const config = 'tailwind.config=' + JSON.stringify({theme:{extend:{colors:{background:color(pal.background,'#ffffff'),surface,ink:color(pal.ink,'#111827'),muted:color(pal.muted,'#4b5563'),accent,brand:accent,'accent-dark':accent,'accent-ink':color(pal.accent_ink,'#ffffff'),line:'#e5e7eb',...theme.colors},fontFamily:{display:[font(fonts.heading,'sans-serif'),'sans-serif'],body:[font(fonts.body,'sans-serif'),'sans-serif'],...theme.fontFamily}}}}) + ';';
  // The child policy is stricter than the parent's: only our hashed runtime and Tailwind can execute.
  const csp = `default-src 'none'; script-src 'sha256-${await scriptHash(runtime)}' 'sha256-${await scriptHash(config)}' https://cdn.tailwindcss.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src https: data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'`;
  const pages = {};
  for (const pg of doc.pages) pages[pg.slug] = renderPage(doc, pg.slug, { runtime }).replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${esc(csp)}">`).replace('</script>\n' + (doc.head || ''), '</script>\n<script>' + config + '</script>\n' + (doc.head || ''));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(doc.title)}</title>
<style>
html,body{margin:0;height:100%;font:15px/1.5 system-ui,sans-serif;color:#17233a}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}.tools{position:fixed;right:16px;bottom:16px;display:flex;gap:8px;align-items:center;z-index:2}button{border:0;border-radius:8px;padding:12px 18px;background:#0e61ff;color:white;font:inherit;font-weight:700;cursor:pointer}.hint{background:#fff;border:1px solid #ddd;border-radius:8px;padding:8px;max-width:310px;box-shadow:0 4px 20px #0002}dialog{border:0;border-radius:16px;padding:24px;width:min(440px,calc(100vw - 80px));box-shadow:0 14px 60px #0005}dialog::backdrop{background:#00173a99}label{display:block;font-weight:600;margin:12px 0 4px}input,textarea{box-sizing:border-box;width:100%;border:1px solid #9ba6b6;border-radius:7px;padding:10px;font:inherit}textarea{min-height:100px;resize:vertical}.actions{display:flex;gap:10px;margin-top:16px}.secondary{background:#e9eef5;color:#17233a}#status{min-height:1.5em}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #ffa600;outline-offset:2px}@media(max-width:600px){.hint{font-size:12px;max-width:180px}}
</style></head><body><iframe id="site" title="${esc(doc.title)}" sandbox="allow-scripts allow-forms"></iframe>
<div class="tools"><span class="hint">Use Contact to send an enquiry. Other interactive features may not work.</span><button type="button" id="open">Contact</button></div>
<dialog id="contact"><h2>Contact us</h2><p>Send us a message and we’ll get back to you.</p><form id="enquiry"><label for="name">Name</label><input id="name" name="name" autocomplete="name" required minlength="2" maxlength="120"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required maxlength="200"><label for="phone">Phone (optional)</label><input id="phone" name="phone" autocomplete="tel" maxlength="40"><label for="message">Message</label><textarea id="message" name="message" required minlength="3" maxlength="4000"></textarea><p id="status" role="status" aria-live="polite"></p><div class="actions"><button type="submit">Send enquiry</button><button type="button" id="close" class="secondary">Close</button></div></form></dialog>
<script>(function(){var pages=${jsonForScript(pages)},f=document.getElementById('site'),d=document.getElementById('contact'),form=document.getElementById('enquiry'),status=document.getElementById('status'),pending=null;function open(){if(!d.open)d.showModal()}document.getElementById('open').onclick=open;document.getElementById('close').onclick=function(){d.close()};function show(s){f.srcdoc=pages[s]||pages.home}window.addEventListener('message',function(e){if(e.source!==f.contentWindow||!e.data||e.data.kb!==1)return;if(e.data.t==='contact'){open()}else if(e.data.t==='nav'&&pages[e.data.slug])show(e.data.slug);else if(e.data.t==='link'&&typeof e.data.href==='string'){try{var u=new URL(e.data.href,location.origin);if(['https:','http:','mailto:','tel:'].includes(u.protocol)&&!u.username&&!u.password)location.href=u.href}catch(_){}}});form.addEventListener('submit',async function(e){e.preventDefault();var btn=form.querySelector('[type=submit]');if(btn.disabled)return;btn.disabled=true;status.textContent='Sending…';var values=Object.fromEntries(new FormData(form)),payload=JSON.stringify(values);if(!pending||pending.payload!==payload)pending={payload:payload,id:crypto.randomUUID()};values.request_id=pending.id;try{var r=await fetch('/api/build/public/${id}/enquiry',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(values)});var data=await r.json();if(!r.ok)throw new Error(data.error&&data.error.message||'Please try again.');pending=null;form.reset();status.textContent='Your enquiry has been sent.'}catch(err){status.textContent=err.message||'Please try again.'}finally{btn.disabled=false}});show('home')})();</script></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': publicCsp, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' } });
}
