import { renderPublishedPage } from './publish.js';
import { TAILWIND_SRC } from '../../build/doc.js';

const ORIGIN = 'https://kayro-browser-check.invalid';
const PUBLICATION = 'browsercheck';
const SHELL = `${ORIGIN}/s/${PUBLICATION}`;
const SUBMIT = `${ORIGIN}/api/build/public/${PUBLICATION}/enquiry`;
const MAX_PAGES = 4, MAX_LINKS = 30, MAX_CLICKS = 3;
const DURATION_MS = 80_000;
const VIEWPORTS = [{ name: 'Desktop', width: 1440, height: 1000 }, { name: 'Phone', width: 390, height: 844 }];

export function browserChecksAvailable(env) { return env?.BROWSER_CHECKS_ENABLED !== '0' && !!env?.BROWSER; }

async function cloudflareBrowser(env) {
  const { launch } = await import('@cloudflare/playwright');
  return launch(env.BROWSER);
}

// Exact public assets only; no arbitrary URL, credential, cookie or application API reaches the browser.
function publicAsset(request) {
  const url = new URL(request.url());
  if (request.method() !== 'GET' || url.username || url.password) return false;
  if (request.url() === TAILWIND_SRC && request.resourceType() === 'script') return true;
  if (url.origin === 'https://fonts.googleapis.com' && ['/css', '/css2'].includes(url.pathname) && request.resourceType() === 'stylesheet') {
    return url.href.length < 3000 && [...url.searchParams.keys()].every(key => ['family', 'display'].includes(key));
  }
  return url.origin === 'https://fonts.gstatic.com' && /^\/s\/[A-Za-z0-9/_-]+\.(woff2?|ttf)$/.test(url.pathname) && !url.search && request.resourceType() === 'font';
}

const check = (name, status, detail) => ({ name, status, detail });
const result = (n, status, checks) => ({ n, status, checks, checked_at: Date.now() });

/** Real isolated browser execution. The optional factory is a local test seam, never an environment/API option. */
export async function runBrowserCheck(env, { doc, plan, n }, browserFactory) {
  if (env?.BROWSER_CHECKS_ENABLED === '0' || (!browserChecksAvailable(env) && !browserFactory)) return result(n, 'unavailable', [check('Browser execution', 'unavailable', 'Browser checks are not configured. No browser ran.')]);
  if (!Number.isSafeInteger(n) || n < 1 || !doc || !Array.isArray(doc.pages) || !doc.pages.length || doc.pages.length > MAX_PAGES || JSON.stringify(doc).length > 400_000) {
    return result(n, 'failed', [check('Check coverage', 'failed', 'Choose a saved website with one to four pages and at most 400 KB of content.')]);
  }
  if (plan?.service !== 'website' || !doc.pages.some(page => page.slug === 'home')) return result(n, 'failed', [check('Check coverage', 'failed', 'Browser checks require a website with a home page.')]);
  let shell;
  try {
    const response = await renderPublishedPage(doc, plan, PUBLICATION);
    if (!response.ok) throw new Error('Unsupported publication');
    shell = { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
  } catch {
    return result(n, 'failed', [check('Published rendering', 'failed', 'This saved version cannot be rendered by the website publisher.')]);
  }
  const checks = [];
  let browser, stopped = false, timedOut = false, timer;
  const work = async () => {
    browser = await (browserFactory || cloudflareBrowser)(env);
    if (stopped) { await browser.close(); return; }
    for (const viewport of VIEWPORTS) {
      if (stopped) return;
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height },
        reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: false, permissions: [] });
      const failures = new Set(), blocked = new Set();
      let submissions = 0, payloadValid = false;
      try {
        await context.route('**/*', async route => {
          const request = route.request(), url = request.url();
          if (url === SHELL && request.method() === 'GET' && request.isNavigationRequest()) return route.fulfill(shell);
          if (url === SUBMIT && request.method() === 'POST') {
            submissions++;
            let data; try { data = request.postDataJSON(); } catch { data = null; }
            payloadValid = data?.name === 'Browser Check' && data?.email === 'browser-check@example.test' && data?.message === 'Synthetic form UI check. Do not create an enquiry.';
            // A stub only. Never call submitEnquiry or forward this request to a database.
            return route.fulfill({ status: payloadValid ? 201 : 400, contentType: 'application/json', body: JSON.stringify(payloadValid ? { ok: true } : { error: { message: 'Unexpected form fields.' } }) });
          }
          if (publicAsset(request)) return route.continue({ headers: { ...request.headers(), cookie: '', authorization: '', referer: '' } });
          if (['image', 'stylesheet', 'font'].includes(request.resourceType())) blocked.add(request.resourceType());
          return route.abort('blockedbyclient');
        });
        const page = await context.newPage();
        context.on('page', extra => { if (extra !== page) extra.close().catch(() => {}); });
        page.setDefaultTimeout(6000);
        page.setDefaultNavigationTimeout(15000);
        page.on('pageerror', () => failures.add('runtime'));
        page.on('requestfailed', request => { if (publicAsset(request)) failures.add('asset'); });
        page.on('response', response => { if (response.status() >= 400 && publicAsset(response.request())) failures.add('asset'); });

        async function openPage(slug) {
          await page.goto(SHELL, { waitUntil: 'load' });
          let frame = page.frames().find(frame => frame.parentFrame() === page.mainFrame());
          if (!frame) throw new Error('Missing content frame');
          await frame.locator('body').waitFor({ state: 'visible' });
          if (slug !== 'home') {
            const expected = doc.pages.find(item => item.slug === slug);
            await frame.evaluate(target => parent.postMessage({ kb: 1, t: 'nav', slug: target }, '*'), slug);
            frame = page.frames().find(frame => frame.parentFrame() === page.mainFrame());
            await frame.waitForFunction(title => document.title === title, `${expected.title} · ${doc.title}`);
            await frame.waitForLoadState('load');
            await frame.locator('body').waitFor({ state: 'visible' });
          }
          await frame.evaluate(async () => { await document.fonts.ready; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
          return frame;
        }

        for (const savedPage of doc.pages) {
          if (stopped) return;
          const prefix = `${viewport.name} · ${savedPage.title || savedPage.slug}`;
          let frame;
          try { frame = await openPage(savedPage.slug); }
          catch { checks.push(check(`${prefix} rendering`, 'failed', 'The saved page did not finish loading in the published frame.')); continue; }
          const layout = await frame.evaluate(() => ({
            text: document.body.innerText.trim().length,
            sections: document.querySelectorAll('[data-kb-section]').length,
            width: document.documentElement.clientWidth,
            scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
            brokenImages: [...document.images].filter(image => !image.complete || image.naturalWidth === 0).length,
          }));
          checks.push(check(`${prefix} rendering`, layout.text > 0 && layout.sections === savedPage.sections.length ? 'passed' : 'failed', `${layout.sections} saved sections rendered at ${viewport.width}px.`));
          checks.push(check(`${prefix} overflow`, layout.scroll <= layout.width + 2 ? 'passed' : 'failed', layout.scroll <= layout.width + 2 ? 'No horizontal page overflow.' : `Page is ${layout.scroll - layout.width}px wider than the viewport.`));
          if (layout.brokenImages) checks.push(check(`${prefix} images`, 'failed', `${layout.brokenImages} image(s) did not render in the isolated check.`));

          const links = await frame.locator('a[href]').evaluateAll(anchors => anchors.map((anchor, index) => ({ index, href: anchor.getAttribute('href'),
            targetExists: anchor.hash && anchor.hash !== '#kb-contact' && !anchor.hash.startsWith('#/') ? !!(document.getElementById(anchor.hash.slice(1)) || [...document.querySelectorAll('[data-kb-section]')].find(item => item.getAttribute('data-kb-section') === anchor.hash.slice(1))) : true })));
          const internal = links.filter(link => link.href?.startsWith('#') && link.href !== '#kb-contact' && link.href !== '#');
          const broken = internal.filter(link => link.href.startsWith('#/') ? !doc.pages.some(item => item.slug === (link.href.slice(2) || 'home')) : !link.targetExists);
          const tooMany = internal.length > MAX_LINKS;
          let clicked = 0, navigationFailed = false;
          for (const link of internal.slice(0, MAX_LINKS)) {
            if (clicked >= MAX_CLICKS || broken.includes(link) || stopped) break;
            const anchor = frame.locator('a[href]').nth(link.index);
            if (!(await anchor.isVisible())) {
              const summary = await anchor.evaluate(element => {
                const details = element.closest('details');
                return details ? [...document.querySelectorAll('details > summary')].indexOf(details.querySelector(':scope > summary')) : -1;
              });
              if (summary >= 0 && await frame.locator('details > summary').nth(summary).isVisible()) await frame.locator('details > summary').nth(summary).click();
              if (!(await anchor.isVisible())) continue;
            }
            try {
              await anchor.click();
              if (link.href.startsWith('#/')) {
                const slug = link.href.slice(2) || 'home', destination = doc.pages.find(item => item.slug === slug);
                const title = slug === 'home' ? doc.title : `${destination.title} · ${doc.title}`;
                await frame.waitForFunction(expected => document.title === expected, title);
                await frame.waitForLoadState('load');
              } else {
                const target = link.href.slice(1);
                await frame.waitForFunction(id => {
                  const element = document.getElementById(id) || [...document.querySelectorAll('[data-kb-section]')].find(item => item.getAttribute('data-kb-section') === id)?.firstElementChild;
                  if (!element) return false;
                  const r = element.getBoundingClientRect(); return r.top < innerHeight && r.bottom >= 0;
                }, target);
              }
              clicked++;
              frame = await openPage(savedPage.slug);
            } catch { navigationFailed = true; break; }
          }
          checks.push(check(`${prefix} internal navigation`, broken.length || tooMany || navigationFailed ? 'failed' : internal.length && !clicked ? 'failed' : internal.length ? 'passed' : 'skipped',
            broken.length ? `${broken.length} link(s) point to a missing page or section.` : tooMany ? `More than ${MAX_LINKS} internal links; this bounded check could not cover them.` : navigationFailed ? 'An internal link could not be followed.' : internal.length && !clicked ? 'Internal links exist, but none could be activated at this width.' : internal.length ? `${internal.length} targets checked; ${clicked} visible link(s) followed.` : 'This page has no internal links to exercise.'));
        }

        try {
          await openPage('home');
          await page.locator('#open').click();
          await page.locator('#contact[open]').waitFor({ state: 'visible' });
          await page.locator('#enquiry [type=submit]').click();
          const invalidBlocked = submissions === 0 && !(await page.locator('#enquiry').evaluate(form => form.checkValidity()));
          checks.push(check(`${viewport.name} contact validation`, invalidBlocked ? 'passed' : 'failed', invalidBlocked ? 'The contact dialog opened and native validation blocked an empty form.' : 'The empty form was not blocked before submission.'));
          await page.locator('#name').fill('Browser Check');
          await page.locator('#email').fill('browser-check@example.test');
          await page.locator('#message').fill('Synthetic form UI check. Do not create an enquiry.');
          await page.locator('#enquiry [type=submit]').click();
          await page.waitForFunction(() => document.querySelector('#status').textContent === 'Your enquiry has been sent.');
          const success = submissions === 1 && payloadValid && await page.locator('#enquiry [type=submit]').isEnabled() && await page.locator('#name').inputValue() === '';
          checks.push(check(`${viewport.name} enquiry form UI`, success ? 'passed' : 'failed', success ? 'The form sent valid fields to an intercepted test response, reset, and displayed success. No enquiry was stored; database delivery is tested separately.' : 'The form did not complete the intercepted UI workflow.'));
          await page.locator('#close').click();
          const frame = page.frames().find(item => item.parentFrame() === page.mainFrame());
          const contact = frame.locator('a[href="#kb-contact"]').first();
          if (await contact.count() && await contact.isVisible()) {
            await contact.click();
            await page.locator('#contact[open]').waitFor({ state: 'visible' });
            checks.push(check(`${viewport.name} page contact link`, 'passed', 'The page contact link opened the trusted contact dialog.'));
          }
        } catch { checks.push(check(`${viewport.name} contact workflow`, 'failed', 'The contact dialog, validation, or intercepted submission did not complete.')); }
        checks.push(check(`${viewport.name} runtime`, failures.size ? 'failed' : 'passed', failures.has('runtime') ? 'A browser runtime error occurred.' : failures.has('asset') ? 'A required public stylesheet, font or Tailwind asset did not load.' : 'No browser runtime errors or failed allowed assets. Blocked generated scripts are not counted as runtime errors.'));
        if (blocked.size) checks.push(check(`${viewport.name} external assets`, 'failed', 'This version requests external images, fonts or styles outside the isolated check allowlist. Those assets were blocked.'));
      } finally { await context.close(); }
    }
  };
  try {
    await Promise.race([work(), new Promise((_, reject) => { timer = setTimeout(() => { timedOut = true; stopped = true; reject(new Error('timeout')); }, DURATION_MS); })]);
  } catch {
    checks.push(check('Browser execution', 'failed', timedOut ? 'The bounded browser check exceeded 80 seconds.' : 'The browser could not complete the checks. No pass is claimed.'));
  } finally {
    stopped = true;
    clearTimeout(timer);
    if (browser) {
      let closeTimer;
      await Promise.race([browser.close().catch(() => {}), new Promise(resolve => { closeTimer = setTimeout(resolve, 5000); })]);
      clearTimeout(closeTimer);
    }
  }
  return result(n, checks.length && !checks.some(item => item.status === 'failed') ? 'passed' : 'failed', checks);
}
