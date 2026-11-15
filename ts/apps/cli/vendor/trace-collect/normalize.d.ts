export const FORMAT: string;
export function normalizeAny(raw: string, filePath?: string): any;
export function makePreview(t: any, max?: number): string;
export function parseJsonl(raw: string): any[];
export function detectHarness(rows: any[], filePath?: string): string;
export function makeSamples(t: any, max?: number): Array<{ label: string; text: string }>;
