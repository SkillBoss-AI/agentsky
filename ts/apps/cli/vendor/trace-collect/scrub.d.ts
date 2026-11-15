export function createScrubber(opts?: { names?: string[]; terms?: string[]; keepEmails?: string[] }): { scrub<T>(v: T): T; scrubText(s: string): string; report: Record<string, number> };
export function residualScan(value: unknown, names?: string[]): Array<{ kind: string; count: number; sample: string }>;
