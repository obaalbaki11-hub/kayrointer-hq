// Remove one-time sign-in tokens before any asynchronous work can run.
export function consumeLoginLink(location, history, seen) {
  const token = new URLSearchParams(location.hash.slice(1)).get('kb-login');
  if (!token) return null;
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  if (seen.has(token)) return null;
  seen.add(token);
  return token;
}
