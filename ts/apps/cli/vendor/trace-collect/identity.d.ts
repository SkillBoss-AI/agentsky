export const IDENTITY_VERSION: number;
export type SourceIdentity = { version: number; kind: 'session' | 'file'; key: string; token?: string };
export function sourceIdentity(harness: string, sessionId: string, source?: string): SourceIdentity;
export function nativeIdentity(harness: string, token: string): string;
export function legacyStableIdentity(harness: string, id: string): string;
export function fileIdentity(harness: string, token: string): string;
export function legacyHashes(seeds: Array<{harness: string; seed: string; native?: boolean}>, count: number): Generator<string>;
export function matchingHashes(c: any, known: Set<string>): string[];
