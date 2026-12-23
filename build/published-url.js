// Published pages are served by the same site as the builder. Ignore the
// backend's apparent request origin, which may be rewritten by a proxy.
export function publishedUrl(id, origin) {
  if (typeof id !== 'string' || !/^[a-z0-9]{6,16}$/.test(id)) return null;
  return `${origin}/s/${id}`;
}
