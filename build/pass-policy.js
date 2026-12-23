export function canSkipPass(valid, isAdmin, requireHuman) {
  return !!valid || (!!isAdmin && !requireHuman);
}
