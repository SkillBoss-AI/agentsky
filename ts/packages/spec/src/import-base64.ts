/** True for the one canonical base64 spelling of some bytes: the alphabet
 *  only, padding only at the end, and a round trip that reproduces the text.
 *  A linear scan, because an anchored regex overflows the engine's stack on a
 *  payload the size of an ordinary attachment. */
export function isCanonicalBase64(value: string): boolean {
  if (value.length === 0 || value.length % 4 !== 0) return false;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  for (let index = 0; index < value.length - padding; index += 1) {
    const code = value.charCodeAt(index);
    const alphabet = (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 43 || code === 47;
    if (!alphabet) return false;
  }
  return Buffer.from(value, 'base64').toString('base64') === value;
}
