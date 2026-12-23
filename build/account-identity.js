// A tab can share its session cookie with other tabs without receiving an event.
// Re-read it on return and before sensitive operations; concurrent reads share work.
export function createIdentityMonitor({ read, current, transition }) {
  let pending = null;
  return function refreshIdentity() {
    if (pending) return pending;
    pending = (async () => {
      const next = await read();
      const previous = current();
      if ((previous?.email || null) !== (next?.email || null)) await transition(previous, next);
      return next;
    })().finally(() => { pending = null; });
    return pending;
  };
}
