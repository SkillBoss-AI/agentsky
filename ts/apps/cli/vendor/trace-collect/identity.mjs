// Stable opaque session keys. Legacy count hashes are compatibility lookups, never new identities.
import { createHash } from 'node:crypto';
export const IDENTITY_VERSION = 3;
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32);
export function sourceIdentity(harness, sessionId, source = '') {
  if (sessionId) { const token = hash(`native-session:${harness}:${sessionId}`); return { version: IDENTITY_VERSION, kind: 'session', token, key: nativeIdentity(harness, token) }; }
  const token = hash(source);
  return { version: IDENTITY_VERSION, kind: 'file', token, key: fileIdentity(harness, token) };
}
export const nativeIdentity = (harness, token) => hash(`session/v3:${harness}:${token}`);
export const legacyStableIdentity = (harness, id) => hash(`session/v2:${harness}:${id}`);
export const fileIdentity = (harness, token) => hash(`file/v2:${harness}:${token}`);
export function* legacyHashes(seeds, count) {
  for (const { harness, seed, native } of seeds) {
    if (native) yield legacyStableIdentity(harness, seed);
    for (let n = 0; n <= count; n++) yield hash(`${harness}:${seed}:${n}`);
  }
}
export function matchingHashes(c, known) {
  const found = new Set(known.has(c.hash) ? [c.hash] : []);
  if (known.size) for (const h of legacyHashes(c.legacy?.seeds ?? [], c.legacy?.count ?? 0)) if (known.has(h)) found.add(h);
  return [...found];
}
