/* One verifier instance per builder page. Cloudflare still decides whether to
 * issue a token; the Worker still validates it before issuing a pass. */
export function createTurnstileClient({ win, doc, box, makeError, scriptTimeout = 15000, challengeTimeout = 300000 }) {
  let loading;
  function load() {
    if (win.turnstile?.render) return Promise.resolve(win.turnstile);
    if (loading) return loading;
    const attempt = new Promise((resolve, reject) => {
      const script = doc.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      let finished = false;
      let timer;
      const finish = (err) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        script.onload = script.onerror = null;
        if (err) { script.remove(); reject(makeError(err)); }
        else resolve(win.turnstile);
      };
      script.onload = () => finish(win.turnstile?.render ? null : 'Verification could not start. Please try again.');
      script.onerror = () => finish('Verification could not load. Please check your connection and try again.');
      timer = setTimeout(() => finish('Verification could not load in time. Please try again.'), scriptTimeout);
      try { doc.head.appendChild(script); } catch { finish('Verification could not load. Please try again.'); }
    });
    loading = attempt.finally(() => { loading = null; });
    return loading;
  }
  return async (sitekey) => {
    const api = await load();
    return new Promise((resolve, reject) => {
      let finished = false;
      let id;
      let timer;
      const finish = (err, token) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        box.hidden = true;
        // Defer cleanup until render() has returned its widget ID.
        queueMicrotask(() => {
          try { if (id !== undefined) api.remove(id); } catch { /* widget already removed */ }
          box.replaceChildren();
        });
        if (err) reject(makeError(err));
        else resolve(token);
      };
      const retry = 'Please try again to start a fresh verification.';
      const expired = () => finish('Verification expired. ' + retry);
      box.replaceChildren();
      box.hidden = false;
      timer = setTimeout(() => finish('Verification timed out. ' + retry), challengeTimeout);
      try {
        id = api.render(box, {
          sitekey,
          theme: 'dark',
          appearance: 'always',
          retry: 'never',
          'refresh-expired': 'manual',
          'refresh-timeout': 'manual',
          callback: (token) => {
            if (typeof token !== 'string' || !token) finish('Verification did not return a response. ' + retry);
            else finish(null, token);
          },
          'error-callback': (code) => {
            // Keep only a provider numeric code, never a token or fingerprint.
            const detail = /^\d{6}$/.test(String(code)) ? ' (reference ' + code + ')' : '';
            finish('Verification could not complete' + detail + '. ' + retry);
            return true;
          },
          'expired-callback': expired,
          'timeout-callback': () => finish('Verification timed out. ' + retry),
          'unsupported-callback': () => finish('This browser does not support verification. Please contact us for help.'),
        });
        if (id == null) finish('Verification could not start. ' + retry);
      } catch {
        finish('Verification could not start. ' + retry);
      }
    });
  };
}
