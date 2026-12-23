export function projectClaimHeaders(headers) {
  const result = { ...headers };
  delete result['x-kb-wallet'];
  return result;
}

export function accountOnlyHeaders() {
  return { 'content-type': 'application/json' };
}
