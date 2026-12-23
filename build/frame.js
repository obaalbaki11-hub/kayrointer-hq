/* Kayro Build: the runtime that lives inside the preview iframe.
 *
 * It is inlined into the page as `(${frameRuntime})(opts)`, so it must not reference anything outside
 * itself. The iframe is sandboxed (allow-scripts allow-forms, never allow-same-origin): this code and the
 * generated page share an opaque origin and can only talk to the builder through postMessage.
 *
 * opts: { inspect: bool (click-to-edit available), accent: css colour }
 *
 * From the builder:  skeleton | head | upsert | remove | order | meta | inspect | clear | scrollTo | scrollY | done
 * To the builder:    ready | select | text | nav | link | scroll | error | height
 */
export function frameRuntime(opts) {
  var parentWin = window.parent;
  var ACC = (opts && opts.accent) || '#0E61FF';
  var inspectOn = false;
  var selected = null;
  var editing = null;

  var MOUNT = (opts && opts.mount) || 0;
  function post(msg) { try { parentWin.postMessage(Object.assign({ kb: 1, m: MOUNT }, msg), '*'); } catch (e) {} }

  /* ---------- run scripts that arrive as HTML ---------- */
  function revive(root) {
    var scripts = root.querySelectorAll('script');
    for (var i = 0; i < scripts.length; i++) {
      var old = scripts[i];
      var s = document.createElement('script');
      for (var j = 0; j < old.attributes.length; j++) s.setAttribute(old.attributes[j].name, old.attributes[j].value);
      s.text = old.text;
      old.parentNode.replaceChild(s, old);
    }
  }

  function wrapper(id) { return document.querySelector('[data-kb-section="' + id + '"]'); }
  function makeWrapper(id, label) {
    var w = document.createElement('div');
    w.setAttribute('data-kb-section', id);
    w.setAttribute('data-kb-label', label || id);
    w.style.display = 'contents';
    return w;
  }

  /* ---------- skeleton while the page is written ---------- */
  function skeleton(plan) {
    var p = (plan && plan.palette) || {};
    var bg = p.background || '#ffffff', surf = p.surface || '#f3f4f6', ink = p.ink || '#111827', acc = p.accent || ACC;
    document.documentElement.style.background = bg;
    document.body.style.margin = '0';
    document.body.style.background = bg;
    var st = document.getElementById('kb-skel-css');
    if (!st) {
      st = document.createElement('style');
      st.id = 'kb-skel-css';
      st.textContent =
        '@keyframes kbShim{0%{background-position:-600px 0}100%{background-position:600px 0}}' +
        '.kb-skel{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}' +
        '.kb-bar{border-radius:8px;background:linear-gradient(90deg,var(--s) 0,var(--h) 40%,var(--s) 80%);background-size:1200px 100%;animation:kbShim 1.6s linear infinite}' +
        '.kb-chip{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:600;letter-spacing:.02em;padding:6px 10px;border-radius:999px}' +
        '.kb-dot{width:6px;height:6px;border-radius:50%;animation:kbPulse 1s ease-in-out infinite}' +
        '.kb-side{position:fixed;left:0;top:0;bottom:0;width:256px;padding:22px 18px;display:grid;align-content:start;gap:14px;z-index:1}' +
        '.kb-main{margin-left:256px}' +
        '@media (max-width:1023px){.kb-side{position:static;width:auto;height:56px;padding:0 16px;display:flex;align-items:center;gap:16px;overflow:hidden}.kb-side .kb-bar{display:none}.kb-main{margin-left:0}}' +
        '@keyframes kbPulse{50%{opacity:.25}}' +
        '@media (prefers-reduced-motion:reduce){.kb-bar,.kb-dot{animation:none}}';
      document.head.appendChild(st);
    }
    var secs = (plan && plan.sections) || [];
    for (var i = 0; i < secs.length; i++) {
      var s = secs[i];
      if (wrapper(s.id)) continue;
      var w = makeWrapper(s.id, s.label);
      w.setAttribute('data-kb-skel', '1');
      w.style.display = 'block';
      w.innerHTML = plan && plan.layout === 'app'
        ? skelApp(s, i, plan, { bg: bg, surf: surf, ink: ink, acc: acc })
        : skelBlock(s, i, plan, { bg: bg, surf: surf, ink: ink, acc: acc });
      document.body.appendChild(w);
    }
  }

  function skelBlock(s, i, plan, c) {
    var chip = '<span class="kb-chip" style="background:' + c.surf + ';color:' + c.ink + '"><span class="kb-dot" style="background:' + c.acc + '"></span>' + escapeHtml(i === 0 ? 'Laying out' : 'Waiting') + ': ' + escapeHtml(s.label) + '</span>';
    var name = escapeHtml((plan && plan.business_name) || '');
    if (/^(nav|header)/.test(s.id) && i === 0) {
      return '<div class="kb-skel" style="--s:' + c.surf + ';--h:' + mix(c.surf) + ';display:flex;align-items:center;justify-content:space-between;padding:20px 6vw;border-bottom:1px solid ' + c.surf + '">' +
        '<strong style="font:600 18px/1 system-ui;color:' + c.ink + '">' + name + '</strong>' +
        '<div style="display:flex;gap:18px"><div class="kb-bar" style="width:56px;height:10px"></div><div class="kb-bar" style="width:56px;height:10px"></div><div class="kb-bar" style="width:56px;height:10px"></div><div style="width:96px;height:34px;border-radius:8px;background:' + c.acc + ';opacity:.85"></div></div></div>';
    }
    if (/^hero/.test(s.id) || i === 1) {
      return '<div class="kb-skel" style="--s:' + c.surf + ';--h:' + mix(c.surf) + ';padding:9vh 6vw 10vh;display:grid;gap:18px;max-width:1100px">' + chip +
        '<div class="kb-bar" style="width:min(620px,90%);height:44px"></div><div class="kb-bar" style="width:min(480px,75%);height:44px"></div>' +
        '<div class="kb-bar" style="width:min(520px,85%);height:14px;margin-top:8px"></div><div class="kb-bar" style="width:min(440px,70%);height:14px"></div>' +
        '<div style="display:flex;gap:12px;margin-top:14px"><div style="width:150px;height:46px;border-radius:8px;background:' + c.acc + '"></div><div class="kb-bar" style="width:130px;height:46px"></div></div></div>';
    }
    if (/^footer/.test(s.id)) {
      return '<div class="kb-skel" style="--s:' + c.surf + ';--h:' + mix(c.surf) + ';padding:48px 6vw;background:' + c.ink + ';opacity:.92"><div style="display:flex;gap:24px;flex-wrap:wrap"><div class="kb-bar" style="width:140px;height:12px;--s:#ffffff22;--h:#ffffff44"></div><div class="kb-bar" style="width:90px;height:12px;--s:#ffffff22;--h:#ffffff44"></div><div class="kb-bar" style="width:90px;height:12px;--s:#ffffff22;--h:#ffffff44"></div></div></div>';
    }
    var cards = '';
    for (var k = 0; k < 3; k++) cards += '<div style="flex:1 1 220px;display:grid;gap:10px;padding:22px;border-radius:14px;border:1px solid ' + c.surf + '"><div class="kb-bar" style="width:40px;height:40px;border-radius:10px"></div><div class="kb-bar" style="width:70%;height:14px"></div><div class="kb-bar" style="width:92%;height:10px"></div><div class="kb-bar" style="width:80%;height:10px"></div></div>';
    return '<div class="kb-skel" style="--s:' + c.surf + ';--h:' + mix(c.surf) + ';padding:72px 6vw;display:grid;gap:18px">' + chip +
      '<div class="kb-bar" style="width:min(380px,70%);height:28px"></div><div style="display:flex;flex-wrap:wrap;gap:18px;margin-top:10px">' + cards + '</div></div>';
  }

  // App layouts (agents, ERP, portals): a sidebar and module screens instead of a website.
  function skelApp(s, i, plan, c) {
    var v = '--s:' + c.surf + ';--h:' + mix(c.surf);
    var name = escapeHtml((plan && plan.business_name) || '');
    if (i === 0) {
      var items = '';
      for (var k = 0; k < 6; k++) items += '<div class="kb-bar" style="width:' + (60 + (k * 13) % 30) + '%;height:12px"></div>';
      return '<div class="kb-skel kb-side" style="' + v + ';background:' + c.surf + ';border-right:1px solid ' + mix(c.surf) + '">' +
        '<strong style="font:700 16px/1.2 system-ui;color:' + c.ink + ';margin-bottom:10px">' + name + '</strong>' + items + '</div>';
    }
    var chip = '<span class="kb-chip" style="background:' + c.surf + ';color:' + c.ink + '"><span class="kb-dot" style="background:' + c.acc + '"></span>' + (i === 1 ? 'Laying out' : 'Waiting') + ': ' + escapeHtml(s.label) + '</span>';
    var kpis = '';
    for (var a = 0; a < 4; a++) kpis += '<div style="flex:1 1 160px;padding:16px;border-radius:12px;border:1px solid ' + c.surf + ';display:grid;gap:10px"><div class="kb-bar" style="width:50%;height:10px"></div><div class="kb-bar" style="width:70%;height:22px"></div></div>';
    var rows = '';
    for (var r = 0; r < 5; r++) rows += '<div style="display:flex;gap:16px;padding:12px 0;border-top:1px solid ' + c.surf + '"><div class="kb-bar" style="flex:2;height:10px"></div><div class="kb-bar" style="flex:1;height:10px"></div><div class="kb-bar" style="flex:1;height:10px"></div></div>';
    return '<div class="kb-skel kb-main" style="' + v + ';padding:28px 32px;display:grid;gap:18px">' + chip +
      '<div class="kb-bar" style="width:min(300px,60%);height:24px"></div><div style="display:flex;flex-wrap:wrap;gap:14px">' + kpis + '</div>' +
      '<div style="padding:4px 18px;border-radius:12px;border:1px solid ' + c.surf + '">' + rows + '</div></div>';
  }

  function mix(hex) {
    // a lighter shade of the surface colour for the shimmer highlight
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#ffffff';
    var n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var k = (r + g + b) / 3 < 90 ? 0.10 : 0.55; // dark pages get a quiet shimmer
    var f = function (v) { return Math.round(v + (255 - v) * k); };
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }

  function markWriting(id) {
    var w = wrapper(id);
    if (!w || !w.getAttribute('data-kb-skel')) return;
    var chip = w.querySelector('.kb-chip');
    if (chip) chip.lastChild.nodeValue = 'Writing: ' + (w.getAttribute('data-kb-label') || id);
  }

  /* ---------- live updates ---------- */
  var headNodes = [];
  // The page's head runs `tailwind.config = …`, so while Tailwind is still loading (async during a build)
  // the head waits for it.
  var pendingHead = null;
  function setHead(html) {
    var tw = document.getElementById('kb-tw');
    if (!window.tailwind && tw && !tw.getAttribute('data-kb-failed')) {
      var waiting = pendingHead !== null;
      pendingHead = html;
      if (waiting) return;
      var go = function () { tw.removeEventListener('load', go); tw.removeEventListener('error', fail); var h = pendingHead; pendingHead = null; setHeadNow(h); };
      var fail = function () { tw.setAttribute('data-kb-failed', '1'); go(); };
      tw.addEventListener('load', go);
      tw.addEventListener('error', fail);
      return;
    }
    setHeadNow(html);
  }
  function setHeadNow(html) {
    for (var i = 0; i < headNodes.length; i++) if (headNodes[i].parentNode) headNodes[i].parentNode.removeChild(headNodes[i]);
    headNodes = [];
    var t = document.createElement('template');
    t.innerHTML = html || '';
    var nodes = [].slice.call(t.content.childNodes);
    for (var j = 0; j < nodes.length; j++) {
      var n = nodes[j];
      if (n.nodeType !== 1) continue;
      if (n.tagName === 'SCRIPT') {
        var s = document.createElement('script');
        for (var k = 0; k < n.attributes.length; k++) s.setAttribute(n.attributes[k].name, n.attributes[k].value);
        s.text = n.textContent;
        n = s;
      }
      document.head.appendChild(n);
      headNodes.push(n);
    }
  }

  function upsert(m) {
    var w = wrapper(m.id);
    var fresh = !w;
    if (fresh) {
      w = makeWrapper(m.id, m.label);
      var anchor = m.after === '^' ? null : (m.after ? wrapper(m.after) : null);
      if (m.after === '^') document.body.insertBefore(w, document.body.firstChild);
      else if (anchor) anchor.parentNode.insertBefore(w, anchor.nextSibling);
      else {
        // before the first skeleton or the footer, otherwise at the end
        var skel = document.querySelector('[data-kb-skel]');
        document.body.insertBefore(w, skel || null);
      }
    }
    w.removeAttribute('data-kb-skel');
    w.style.display = 'contents';
    w.setAttribute('data-kb-label', m.label || m.id);
    w.innerHTML = m.html;
    revive(w);
    if (m.flash) flash(w);
    if (selected && !document.body.contains(selected)) clearSelection();
  }

  function flash(w) {
    var el = w.firstElementChild;
    if (!el || !el.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try { el.animate([{ opacity: 0.35, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.7,.2,1)' }); } catch (e) {}
  }

  function order(ids) {
    for (var i = 0; i < ids.length; i++) { var w = wrapper(ids[i]); if (w) document.body.appendChild(w); }
    var tail = document.querySelectorAll('[data-kb-skel]');
    for (var j = 0; j < tail.length; j++) document.body.appendChild(tail[j]);
  }

  /* ---------- the page behaves like a page, not a link farm ---------- */
  document.addEventListener('click', function (e) {
    if (inspectOn) return;
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href === '#kb-contact' && opts && opts.inspect) { e.preventDefault(); post({ t: 'contact-preview' }); return; }
    if (/^#\/[a-z0-9-]*$/i.test(href)) { e.preventDefault(); post({ t: 'nav', slug: href.slice(2) || 'home' }); return; }
    if (href.charAt(0) === '#') {
      e.preventDefault();
      var id = href.slice(1);
      var target = id ? document.getElementById(id) || document.querySelector('[data-kb-section="' + id + '"] > *') : null;
      if (target) target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      else if (!id) window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (/^(mailto:|tel:|https?:|\/)/i.test(href) || href) { e.preventDefault(); post({ t: 'link', href: href.slice(0, 300) }); }
  }, false);

  // Forms validate in the page's own JS; nothing ever submits anywhere.
  window.addEventListener('submit', function (e) { e.preventDefault(); }, false);

  window.addEventListener('error', function (e) { post({ t: 'error', message: String(e.message || 'error').slice(0, 300) }); });

  var lastY = -1;
  window.addEventListener('scroll', function () {
    var y = Math.round(window.scrollY);
    if (Math.abs(y - lastY) > 40) { lastY = y; post({ t: 'scroll', y: y }); }
  }, { passive: true });

  /* ---------- click to edit ---------- */
  var INLINE = { SPAN: 1, STRONG: 1, EM: 1, B: 1, I: 1, BR: 1, A: 1, SMALL: 1, SUP: 1, SUB: 1, MARK: 1, CODE: 1, U: 1, S: 1 };
  var TEXTY = { H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, P: 1, A: 1, BUTTON: 1, SPAN: 1, LI: 1, LABEL: 1, TD: 1, TH: 1, SMALL: 1, STRONG: 1, EM: 1, BLOCKQUOTE: 1, FIGCAPTION: 1, DT: 1, DD: 1, DIV: 1, Q: 1, CITE: 1, B: 1 };

  function isTextEditable(el) {
    if (!el || !TEXTY[el.tagName]) return false;
    if (!el.textContent || !el.textContent.trim()) return false;
    var kids = el.querySelectorAll('*');
    for (var i = 0; i < kids.length; i++) if (!INLINE[kids[i].tagName]) return false;
    return true;
  }

  function sectionOf(el) { return el && el.closest ? el.closest('[data-kb-section]') : null; }

  function pathOf(el, root) {
    var path = [];
    while (el && el !== root) {
      var p = el.parentElement;
      if (!p) return null;
      path.unshift([].indexOf.call(p.children, el));
      el = p;
    }
    return el === root ? path : null;
  }

  function describe(el) {
    var tag = el.tagName.toLowerCase();
    var names = { h1: 'headline', h2: 'heading', h3: 'heading', h4: 'heading', p: 'text', a: 'link', button: 'button', img: 'image', li: 'list item', nav: 'navigation', form: 'form', input: 'field', ul: 'list', section: 'section', header: 'header', footer: 'footer', span: 'text', label: 'label' };
    return names[tag] || tag;
  }

  var ov, ovLabel, selBox;
  function ensureOverlay() {
    if (ov) return;
    ov = document.createElement('div');
    ov.setAttribute('data-kb-ui', '1');
    ov.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid ' + ACC + ';border-radius:4px;background:rgba(14,97,255,.06);transition:all .08s ease-out;display:none;box-sizing:border-box';
    ovLabel = document.createElement('div');
    ovLabel.style.cssText = 'position:absolute;left:-2px;top:-24px;background:' + ACC + ';color:#fff;font:600 11px/1 system-ui,sans-serif;padding:5px 7px;border-radius:4px;white-space:nowrap;letter-spacing:.01em';
    ov.appendChild(ovLabel);
    selBox = document.createElement('div');
    selBox.setAttribute('data-kb-ui', '1');
    selBox.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483645;border:2px solid ' + ACC + ';border-radius:4px;box-shadow:0 0 0 4px rgba(14,97,255,.18);display:none;box-sizing:border-box';
    document.documentElement.appendChild(selBox);
    document.documentElement.appendChild(ov);
  }

  function place(box, el) {
    var r = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = r.left - 2 + 'px';
    box.style.top = r.top - 2 + 'px';
    box.style.width = r.width + 4 + 'px';
    box.style.height = r.height + 4 + 'px';
    if (box === ov) ovLabel.style.top = r.top < 28 ? (r.height + 6) + 'px' : '-24px';
  }

  function pick(e) {
    var el = e.target;
    if (!el || el.nodeType !== 1 || el.closest('[data-kb-ui]')) return null;
    if (el === document.body || el === document.documentElement) return null;
    if (el.getAttribute && el.getAttribute('data-kb-section')) return null;
    if (!sectionOf(el) || sectionOf(el).getAttribute('data-kb-skel')) return null;
    return el;
  }

  document.addEventListener('mousemove', function (e) {
    if (!inspectOn || editing) return;
    var el = pick(e);
    if (!el) { if (ov) ov.style.display = 'none'; return; }
    ensureOverlay();
    var sec = sectionOf(el);
    ovLabel.textContent = (sec.getAttribute('data-kb-label') || '') + ' · ' + describe(el) + (isTextEditable(el) ? ' · double-click to type' : '');
    place(ov, el);
  }, true);

  document.addEventListener('mouseleave', function () { if (ov) ov.style.display = 'none'; });

  function select(el) {
    ensureOverlay();
    selected = el;
    place(selBox, el);
    var sec = sectionOf(el);
    post({
      t: 'select',
      section: sec.getAttribute('data-kb-section'),
      label: sec.getAttribute('data-kb-label'),
      path: pathOf(el, sec),
      tag: el.tagName.toLowerCase(),
      what: describe(el),
      text: (el.innerText || el.getAttribute('alt') || '').trim().slice(0, 160),
      editable: isTextEditable(el),
    });
  }

  function clearSelection() { selected = null; if (selBox) selBox.style.display = 'none'; }

  document.addEventListener('click', function (e) {
    if (!inspectOn) return;
    if (editing && editing.contains(e.target)) return;
    var el = pick(e);
    e.preventDefault();
    e.stopPropagation();
    if (!el) return;
    if (editing) finishEdit(true);
    select(el);
  }, true);

  document.addEventListener('mousedown', function (e) {
    if (inspectOn && !editing && e.detail > 1) e.preventDefault();
  }, true);

  document.addEventListener('dblclick', function (e) {
    if (!inspectOn) return;
    var el = pick(e);
    if (!el || !isTextEditable(el)) return;
    e.preventDefault();
    e.stopPropagation();
    startEdit(el);
  }, true);

  function startEdit(el) {
    if (editing) finishEdit(true);
    select(el);
    editing = el;
    el.setAttribute('data-kb-before', el.innerHTML);
    try { el.contentEditable = 'plaintext-only'; } catch (x) { el.contentEditable = 'true'; }
    if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    el.style.outline = 'none';
    el.focus();
    var r = document.createRange();
    r.selectNodeContents(el);
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    if (ov) ov.style.display = 'none';
    post({ t: 'editing', on: true });
  }

  function finishEdit(keep) {
    var el = editing;
    if (!el) return;
    editing = null;
    var before = el.getAttribute('data-kb-before');
    el.removeAttribute('data-kb-before');
    el.removeAttribute('contenteditable');
    el.style.outline = '';
    if (!el.getAttribute('style')) el.removeAttribute('style');
    post({ t: 'editing', on: false });
    try { window.getSelection().removeAllRanges(); } catch (x) {}
    if (!keep) { el.innerHTML = before; return; }
    if (el.innerHTML === before) return;
    var sec = sectionOf(el);
    if (!sec) return;
    post({ t: 'text', section: sec.getAttribute('data-kb-section'), path: pathOf(el, sec), tag: el.tagName.toLowerCase(), html: el.innerHTML, before: before, text: el.innerText });
    place(selBox, el);
  }

  document.addEventListener('keydown', function (e) {
    if (!editing) return;
    if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishEdit(true); }
  }, true);
  document.addEventListener('focusout', function (e) { if (editing && e.target === editing) finishEdit(true); }, true);

  function refreshBoxes() { if (selected && selBox && document.body.contains(selected)) place(selBox, selected); }
  window.addEventListener('scroll', refreshBoxes, { passive: true });
  window.addEventListener('resize', refreshBoxes);

  /* ---------- messages from the builder ---------- */
  window.addEventListener('message', function (e) {
    if (e.source !== parentWin) return;
    var m = e.data;
    if (!m || m.kb !== 1) return;
    switch (m.t) {
      case 'skeleton': skeleton(m.plan); break;
      case 'writing': markWriting(m.id); break;
      case 'head': setHead(m.html); break;
      case 'meta':
        if (m.lang) document.documentElement.lang = m.lang;
        if (m.dir) document.documentElement.dir = m.dir;
        if (m.title) document.title = m.title;
        break;
      case 'upsert': upsert(m); break;
      case 'remove': { var w = wrapper(m.id); if (w) w.parentNode.removeChild(w); if (selected && !document.body.contains(selected)) clearSelection(); break; }
      case 'order': order(m.ids || []); break;
      case 'done': {
        var sk = document.querySelectorAll('[data-kb-skel]');
        for (var i = 0; i < sk.length; i++) sk[i].parentNode.removeChild(sk[i]);
        var css = document.getElementById('kb-skel-css'); if (css) css.parentNode.removeChild(css);
        document.documentElement.style.background = ''; document.body.style.background = '';
        break;
      }
      case 'inspect':
        inspectOn = !!m.on;
        if (!inspectOn) { if (editing) finishEdit(true); if (ov) ov.style.display = 'none'; clearSelection(); try { window.getSelection().removeAllRanges(); } catch (x) {} }
        document.documentElement.style.cursor = inspectOn ? 'default' : '';
        break;
      case 'clear': clearSelection(); break;
      case 'scrollTo': {
        var t = wrapper(m.id);
        var first = t && t.firstElementChild;
        if (first) first.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'scrollY': window.scrollTo(0, m.y || 0); break;
    }
  });

  function escapeHtml(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { post({ t: 'ready' }); });
  else post({ t: 'ready' });
}

/** The runtime as a string to inline into a page. */
export function runtimeSource(opts) {
  // Bundlers (wrangler's esbuild) may wrap inner functions in __name(); give the inlined copy its own.
  return '(function(){var __name=function(t){return t};(' + frameRuntime.toString() + ')(' + JSON.stringify(opts || {}) + ');})();';
}
