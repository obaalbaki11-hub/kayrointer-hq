/* The public share page, /p/{id}: a read-only, full-screen preview with a small "Built with Kayro" badge
 * and a "Make this real" button. The generated page runs only inside a sandboxed iframe (opaque origin). */
import { renderPage, esc, jsonForScript } from '../../build/doc.js';
import { runtimeSource } from '../../build/frame.js';

// The share page's policy is inherited by the srcdoc iframe, so it also fences in the generated page:
// it can load Tailwind, Google Fonts and images, and cannot call out anywhere.
export const SHARE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' https://cdn.tailwindcss.com",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' https: data: blob:",
  "connect-src 'none'",
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function sharePage({ doc, shareId, site }) {
  const pages = {};
  for (const p of doc.pages) pages[p.slug] = renderPage(doc, p.slug, { runtime: runtimeSource({ inspect: false }) });
  const title = `${doc.title} · Built with Kayro`;
  const makeReal = `${site}/build?from=${encodeURIComponent(shareId)}#make-real`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="A live preview made with Kayro Build. Describe a website or app and see it in seconds.">
<meta property="og:site_name" content="Kayro Interactive">
<link rel="icon" href="${site}/assets/brand/favicon.svg" type="image/svg+xml">
<style>
  html,body{margin:0;height:100%;background:#fff}
  iframe{position:fixed;inset:0;width:100%;height:100%;border:0;display:block}
  .kb-badge{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));z-index:2;display:flex;align-items:center;gap:6px;padding:6px;background:rgba(255,255,255,.96);border:1px solid #E6E8EC;border-radius:12px;box-shadow:0 10px 30px -12px rgba(0,23,58,.35);font:500 13px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;color:#0B1220}
  .kb-badge a{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 12px;border-radius:8px;color:inherit;text-decoration:none;white-space:nowrap}
  .kb-badge .by:hover{background:#F6F7F9}
  .kb-badge .real{background:#0E61FF;color:#fff;font-weight:600}
  .kb-badge .real:hover{background:#0A4FD6}
  .kb-badge a:focus-visible{outline:2px solid #0E61FF;outline-offset:2px}
  .kb-badge svg{width:16px;height:16px;flex:none}
  @media (max-width:420px){.kb-badge .by span{display:none}}
</style>
</head>
<body>
<iframe id="f" title="${esc(doc.title)}" sandbox="allow-scripts allow-forms" allow="clipboard-write"></iframe>
<div class="kb-badge" role="complementary" aria-label="Kayro Build">
  <a class="by" href="${site}/build" target="_top"><svg viewBox="0 0 3 3" shape-rendering="crispEdges" aria-hidden="true"><rect x="1" y="0" width="2" height="2" fill="#0E61FF"/><rect x="0" y="1" width="1" height="1" fill="#07D4ED"/><rect x="1" y="2" width="1" height="1" fill="#07D4ED"/><rect x="1" y="1" width="1" height="1" fill="#00173A"/></svg><span>Built with Kayro</span></a>
  <a class="real" href="${esc(makeReal)}" target="_top">Make this real</a>
</div>
<script>
(function(){
  var pages = ${jsonForScript(pages)};
  var f = document.getElementById('f');
  function show(slug){ f.srcdoc = pages[slug] || pages.home; }
  window.addEventListener('message', function(e){
    if (e.source !== f.contentWindow || !e.data || e.data.kb !== 1) return;
    if (e.data.t === 'nav' && pages[e.data.slug]) show(e.data.slug);
  });
  show('home');
})();
</script>
</body>
</html>`;
}

export function notFoundPage(site) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Preview not found · Kayro</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#0B1220;background:#fff}main{max-width:420px;padding:24px;text-align:center}h1{font-size:24px;letter-spacing:-.02em;margin:0 0 8px}p{color:#445060;margin:0 0 20px}a{display:inline-flex;align-items:center;min-height:48px;padding:0 20px;border-radius:8px;background:#0E61FF;color:#fff;font-weight:600;text-decoration:none}</style></head>
<body><main><h1>This preview isn’t here</h1><p>The link may be mistyped, or the preview was removed.</p><a href="${site}/build">Build your own</a></main></body></html>`;
}
