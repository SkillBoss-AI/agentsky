import {isCanonicalBase64} from './import-base64';

export type SecretPattern = {
  name: string;
  source: string;
  replacement: string;
};

/** Case-insensitive spelling of a word, written out rather than flagged so one
 *  source compiles the same in both consumers: `token` → `[Tt][Oo][Kk][Ee][Nn]`. */
export function ci(word: string): string {
  return word
    .split('')
    .map((c) => (/[a-z]/i.test(c) ? `[${c.toUpperCase()}${c.toLowerCase()}]` : c))
    .join('');
}

export class UnsafeImportError extends Error {}

/** Text attachment types shared with the generated uploader, beyond text/* and structured suffixes. */
export const TEXT_ATTACHMENT_MEDIA_TYPES = [
  'application/json', 'application/xml', 'application/javascript', 'application/ecmascript', 'application/x-javascript',
  'application/yaml', 'application/x-yaml', 'application/x-www-form-urlencoded', 'image/svg+xml',
  'application/toml', 'application/x-toml', 'application/sql', 'application/x-sql',
  'application/pem-certificate-chain', 'application/x-pem-file', 'application/x-pem-key',
  'application/x-ndjson', 'application/ndjson',
] as const;
const textAttachmentMediaTypes = new Set<string>(TEXT_ATTACHMENT_MEDIA_TYPES);

function isTextMediaType(value: unknown): boolean {
  const media = typeof value === 'string' ? value.split(';', 1)[0]!.trim().toLowerCase() : '';
  return media.startsWith('text/') || textAttachmentMediaTypes.has(media) || /\+(?:json|xml)$/.test(media);
}

const MASK = '●●●●●';

export const SECRET_PATTERNS: readonly SecretPattern[] = [
  {name: 'anthropic key', source: '(?<![A-Za-z0-9_])(sk-ant-)[A-Za-z0-9_-]{10,}', replacement: `\\1${MASK}`},
  {name: 'openai key', source: '(?<![A-Za-z0-9_])(sk-proj-|sk-)[A-Za-z0-9_-]{8,}', replacement: `\\1${MASK}`},
  {name: 'github token', source: '(?<![A-Za-z0-9_])(gh[pousr]_)[A-Za-z0-9]{16,}', replacement: `\\1${MASK}`},
  {name: 'github fine-grained token', source: '(?<![A-Za-z0-9_])(github_pat_)[A-Za-z0-9_]{20,}', replacement: `\\1${MASK}`},
  {name: 'slack token', source: '(?<![A-Za-z0-9_])(xox[abeprs]-|xapp-)[A-Za-z0-9-]{10,}', replacement: `\\1${MASK}`},
  {name: 'agentsky token', source: '(?<![A-Za-z0-9_])(ast_)[A-Za-z0-9_-]{10,}', replacement: `\\1${MASK}`},
  {name: 'guild broker token', source: '(?<![A-Za-z0-9_])(gbk_)[A-Za-z0-9_-]{10,}', replacement: `\\1${MASK}`},
  {name: 'jwt', source: '(?<![A-Za-z0-9_])eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]*', replacement: MASK},
  {name: 'private key', source: '-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)', replacement: MASK},
  {name: 'google oauth token', source: '(ya29\\.)[A-Za-z0-9_-]{20,}', replacement: `\\1${MASK}`},
  {name: 'google api key', source: '(?<![A-Za-z0-9_])(AIza)[A-Za-z0-9_-]{30,}', replacement: `\\1${MASK}`},
  {name: 'aws key id', source: '(?<![A-Za-z0-9_])(AKIA)[0-9A-Z]{16}(?![A-Za-z0-9_])', replacement: `\\1${MASK}`},
  {name: 'import key', source: '(agt_)[A-Za-z0-9_-]{20,}', replacement: `\\1${MASK}`},
  {
    name: 'database url',
    source: '(postgres://|postgresql://|mysql://|mongodb\\+srv://|mongodb://|redis://)([^:@/ ]+):[^@ ]+@',
    replacement: `\\1\\2:${MASK}@`,
  },
  {name: 'bearer header', source: `(?<![A-Za-z0-9_])(${ci('bearer')}\\s+)[A-Za-z0-9._~+/=-]{16,}`, replacement: `\\1${MASK}`},
  {name: 'api key header', source: `(${ci('x-api-key')}: )[A-Za-z0-9_.=-]{16,}`, replacement: `\\1${MASK}`},
];

const compiled = SECRET_PATTERNS.map((p) => ({
  name: p.name,
  re: new RegExp(p.source, 'g'),
  replacement: p.replacement.replace(/\\(\d)/g, '$$$1'),
}));

export type RedactionHits = Record<string, number>;

function asPlainDecimal(token: string): string | null {
  const m = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!m) return null;
  const [, sign, whole, fraction = '', exponent = '0'] = m;
  const digits = whole! + fraction;
  if (Math.abs(Number(exponent)) > 400) return /[1-9]/.test(digits) ? null : '0';
  let pointAt = whole!.length + Number(exponent);
  let padded = digits;
  if (pointAt <= 0) { padded = '0'.repeat(1 - pointAt) + digits; pointAt += 1 - pointAt; }
  if (pointAt >= padded.length) padded += '0'.repeat(pointAt - padded.length + 1);
  const intPart = padded.slice(0, pointAt).replace(/^0+(?=\d)/, '');
  const fracPart = padded.slice(pointAt).replace(/0+$/, '');
  const value = fracPart ? `${intPart}.${fracPart}` : intPart;
  return (sign === '-' && /[1-9]/.test(digits) ? '-' : '') + value;
}

function changesWhenRead(token: string): boolean {
  const value = Number(token);
  if (!Number.isFinite(value)) return true;
  const mine = asPlainDecimal(token);
  const theirs = asPlainDecimal(String(value));
  if (mine === null) return /[1-9]/.test(token);
  if (theirs === null) return true;
  return mine !== theirs;
}

/** JSON number literals a JavaScript number cannot hold exactly: parsing one
 *  and writing it back changes it (9007199254740993 becomes …992). Returned as
 *  [start, end) offsets into the raw line, found by walking the text so a
 *  digit run inside a string is never mistaken for a literal. */
export function unsafeNumberSpans(line: string): [number, number][] {
  const spans: [number, number][] = [];
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]!;
    if (inString) {
      if (c === '\\') i += 1;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; continue; }
    if (c !== '-' && (c < '0' || c > '9')) continue;
    const start = i;
    if (c === '-') i += 1;
    while (i < line.length && line[i]! >= '0' && line[i]! <= '9') i += 1;
    if (line[i] === '.') { i += 1; while (i < line.length && line[i]! >= '0' && line[i]! <= '9') i += 1; }
    if (line[i] === 'e' || line[i] === 'E') {
      i += 1;
      if (line[i] === '+' || line[i] === '-') i += 1;
      while (i < line.length && line[i]! >= '0' && line[i]! <= '9') i += 1;
    }
    const token = line.slice(start, i);
    if (changesWhenRead(token)) spans.push([start, i]);
    i -= 1;
  }
  return spans;
}

function withPreservedNumbers(line: string): {
  parse: () => unknown;
  serialize: (value: unknown) => string;
} | null {
  const spans = unsafeNumberSpans(line);
  if (spans.length === 0) return {parse: () => JSON.parse(line), serialize: (v) => JSON.stringify(v)};
  let sentinel = 'n';
  while (line.includes(`@@${sentinel}`)) sentinel += 'n';
  const token = (index: number) => `@@${sentinel}${index}@@`;
  let out = '';
  let cursor = 0;
  const originals: string[] = [];
  spans.forEach(([start, end], index) => {
    out += line.slice(cursor, start) + JSON.stringify(token(index));
    originals.push(line.slice(start, end));
    cursor = end;
  });
  out += line.slice(cursor);
  return {
    parse: () => JSON.parse(out),
    serialize: (value) => {
      let text = JSON.stringify(value);
      originals.forEach((original, index) => {
        text = text.split(JSON.stringify(token(index))).join(original);
      });
      return text;
    },
  };
}

/** Detect duplicate object keys without parsing them into a lossy dictionary. */
export function hasDuplicateJsonKeys(line: string): boolean {
  type Frame = {kind: 'object' | 'array'; expectingKey: boolean; keys?: Set<string>};
  const stack: Frame[] = [];
  const skipSpace = (at: number) => {
    while (at < line.length && /\s/.test(line[at]!)) at += 1;
    return at;
  };
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]!;
    if (c === '"') {
      const start = i;
      i += 1;
      while (i < line.length) {
        if (line[i] === '\\') { i += 2; continue; }
        if (line[i] === '"') break;
        i += 1;
      }
      const frame = stack[stack.length - 1];
      const colon = skipSpace(i + 1);
      if (frame?.kind === 'object' && frame.expectingKey && line[colon] === ':') {
        try {
          const key = JSON.parse(line.slice(start, i + 1)) as string;
          if (frame.keys!.has(key)) return true;
          frame.keys!.add(key);
          frame.expectingKey = false;
        } catch { /* malformed JSON is handled by the caller */ }
      }
      continue;
    }
    if (c === '{') stack.push({kind: 'object', expectingKey: true, keys: new Set()});
    else if (c === '[') stack.push({kind: 'array', expectingKey: false});
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && stack.at(-1)?.kind === 'object') stack.at(-1)!.expectingKey = true;
  }
  return false;
}

const FIELD_ASSIGNMENTS = new RegExp(
  String.raw`(?<![A-Za-z0-9_.])(\\{0,8}["']?([A-Za-z_][A-Za-z0-9_.-]{0,255})\\{0,8}["']?\s{0,8}\\{0,8}[:=]\\{0,8}\s{0,8}\\{0,8}(["']?))`,
  'g',
);
const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const COMPLETE_MASKED_VALUE = new RegExp(`^(?:${MASK}|${ci('bearer')} ${MASK})$`);

function codeIdentifierEnd(value: string, at: number): number {
  if (!/[A-Za-z_$]/.test(value[at] ?? '')) return -1;
  at += 1;
  while (/[A-Za-z0-9_$]/.test(value[at] ?? '')) at += 1;
  return at;
}

function codeGroupEnd(value: string, at: number): number {
  const pairs: Record<string, string> = {'(': ')', '[': ']', '{': '}'};
  const stack = [pairs[value[at]!]!];
  for (let i = at + 1; i < value.length; i += 1) {
    const c = value[i]!;
    if (c === '"' || c === "'" || c === '`') {
      for (i += 1; i < value.length; i += 1) {
        if (value[i] === '\\') i += 1;
        else if (value[i] === c) break;
      }
      if (i >= value.length) return -1;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]!);
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

function credentialRhsBoundary(value: string, start: number, lineEnd: number): {end: number; unsafe: boolean} {
  const pairs: Record<string, string> = {'(': ')', '[': ']', '{': '}'};
  const stack: string[] = [];
  for (let i = start; i < lineEnd; i += 1) {
    const c = value[i]!;
    if (c === '"' || c === "'" || c === '`') {
      for (i += 1; i < lineEnd; i += 1) {
        if (value[i] === '\\') i += 1;
        else if (value[i] === c) break;
      }
      if (i >= lineEnd) return {end: lineEnd, unsafe: true};
      continue;
    }
    if (c === '/') return {end: lineEnd, unsafe: true};
    if (pairs[c]) stack.push(pairs[c]!);
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) return {end: lineEnd, unsafe: true};
    }
  }
  return {end: lineEnd, unsafe: stack.length > 0};
}

function maskExpressionLiterals(value: string): string | null {
  let out = '';
  const groups: string[] = [];
  let previousNonWhitespace = '';
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i]!;
    if (c === '(' || c === '{') { groups.push(c); out += c; previousNonWhitespace = c; continue; }
    if (c === '[') {
      let kind = /[A-Za-z0-9_$.)\]}]/.test(previousNonWhitespace) ? 'index' : 'array';
      if (kind === 'index') {
        const end = codeGroupEnd(value, i);
        if (end < 0) return null;
        const content = value.slice(i + 1, end - 1).trim();
        if (/^[-+.0-9]/.test(content) && !/^(?:0|[1-9][0-9]*)$/.test(content)) return null;
        if (/^(?:0|[1-9][0-9]*)$/.test(content)) kind = 'index-number';
      }
      groups.push(kind);
      out += c;
      previousNonWhitespace = c;
      continue;
    }
    if (c === ')' || c === ']' || c === '}') { groups.pop(); out += c; previousNonWhitespace = c; continue; }
    const previousIsIdentifier = i > 0 && /[A-Za-z0-9_$]/.test(value[i - 1]!);
    const numberLooking = !previousIsIdentifier && (/[0-9]/.test(c)
      || (c === '.' && /[0-9]/.test(value[i + 1] ?? ''))
      || ((c === '+' || c === '-') && (/[0-9]/.test(value[i + 1] ?? '')
        || (value[i + 1] === '.' && /[0-9]/.test(value[i + 2] ?? '')))));
    if (numberLooking && groups.at(-1) !== 'index-number') return null;
    if (c !== '"' && c !== "'" && c !== '`') {
      out += c;
      if (!/\s/.test(c)) previousNonWhitespace = c;
      continue;
    }
    const start = i;
    for (i += 1; i < value.length; i += 1) {
      if (value[i] === '\\') i += 1;
      else if (value[i] === c) break;
    }
    const literal = value.slice(start, i + 1);
    out += groups.at(-1)?.startsWith('index') ? literal : `${c}${MASK}${c}`;
    previousNonWhitespace = c;
  }
  return out;
}

function rewriteCodeExpression(value: string, declaration: boolean): string | null {
  let source = value.trim();
  const semicolon = source.endsWith(';');
  if (semicolon) source = source.slice(0, -1).trimEnd();
  if (/^(?:null|undefined)$/.test(source)) return value;
  if (source.startsWith('`')) {
    if (codeGroupEnd(`(${source})`, 0) !== source.length + 2) return null;
    return value.replace(source, `\`${MASK}\``);
  }
  const awaitPrefix = /^await\s+/.exec(source)?.[0] ?? '';
  if (awaitPrefix) source = source.slice(awaitPrefix.length);
  if (source.startsWith('[') || source.startsWith('{')) {
    if (codeGroupEnd(source, 0) !== source.length) return null;
    const full = semicolon ? `${MASK};` : MASK;
    return value.replace(value.trim(), full);
  }
  let at = codeIdentifierEnd(source, 0);
  if (at < 0) return null;
  let syntax = false;
  while (at < source.length) {
    if (source.startsWith('?.', at)) {
      at += 2;
      if (source[at] === '[' || source[at] === '(') {
        const end = codeGroupEnd(source, at);
        if (end < 0) return null;
        syntax = true;
        at = end;
        continue;
      }
    } else if (source[at] === '.') at += 1;
    else if (source[at] === '[' || source[at] === '(') {
      const end = codeGroupEnd(source, at);
      if (end < 0) return null;
      syntax = true;
      at = end;
      continue;
    } else return null;
    const end = codeIdentifierEnd(source, at);
    if (end < 0) return null;
    syntax = true;
    at = end;
  }
  if (!syntax && !declaration) return null;
  const rewritten = maskExpressionLiterals(source);
  if (rewritten === null) return null;
  const full = semicolon ? `${awaitPrefix}${rewritten};` : `${awaitPrefix}${rewritten}`;
  return value.replace(value.trim(), full);
}

/** Mask only values shaped like a known secret (provider keys, tokens, private
 *  keys, credentials in database URLs, bearer headers) and leave every other
 *  byte alone. For a working copy of source code, where rewriting assignments
 *  that merely look like credentials would change what the code does. */
export function redactSecretValues(text: string): {text: string; hits: RedactionHits} {
  const hits: RedactionHits = {};
  let out = text;
  for (const p of compiled) {
    p.re.lastIndex = 0;
    out = out.replace(p.re, (...m) => {
      hits[p.name] = (hits[p.name] ?? 0) + 1;
      return p.replacement.replace(/\$(\d)/g, (_, i) => String(m[Number(i)] ?? ''));
    });
  }
  return {text: out, hits};
}

/** Redact free text — a file's contents, not a transcript record. Only the
 *  spans the patterns match change; everything else is returned byte for byte,
 *  because an attached file is the person's, not ours to reformat. */
export function redactPlainText(text: string): {text: string; hits: RedactionHits} {
  const hits: RedactionHits = {};
  let out = redactFieldAssignments(text, () => {
    hits['secret field'] = (hits['secret field'] ?? 0) + 1;
  });
  for (const p of compiled) {
    p.re.lastIndex = 0;
    out = out.replace(p.re, (...m) => {
      hits[p.name] = (hits[p.name] ?? 0) + 1;
      return p.replacement.replace(/\$(\d)/g, (_, i) => String(m[Number(i)] ?? ''));
    });
  }
  return {text: out, hits};
}

function nameSegments(name: string): string[] {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(part => part.toLowerCase());
}

const CREDENTIAL_WORDS = new Set([
  'token', 'secret', 'secrets', 'password', 'passwords', 'passwd',
  'credential', 'credentials', 'authorization', 'cookie', 'cookies',
]);
const KEY_OWNERS = new Set(['api', 'access', 'private', 'secret', 'signing', 'encryption']);
const COUNT_QUALIFIERS = new Set(['max', 'min', 'num', 'total', 'input', 'output', 'cache', 'prompt', 'completion', 'reasoning', 'thinking', 'used', 'remaining', 'limit', 'budget']);
const COUNT_SUFFIXES = new Set(['count', 'counts', 'used', 'usage', 'remaining', 'limit', 'limits', 'budget', 'price', 'cost', 'total', 'size', 'length']);

/** A model plan's sign-in code is an ordinary word as a field name, so it is secret only beside what names that login. */
const PLAN_LOGIN = /model-subscriptions\/(?:[^\s"'`/?]+\/)?logins\/[^\s"'`/?]+\/code|submit_model_subscription_login_code/;
const PLAN_LOGIN_ID = /["'\\]login_id["'\\]/;

function namesPlanLogin(node: Record<string, unknown>): boolean {
  return 'login_id' in node || Object.values(node).some(item => typeof item === 'string' && PLAN_LOGIN.test(item));
}

function ownsKey(segment: string | undefined): boolean {
  if (!segment) return false;
  for (const owner of KEY_OWNERS) if (segment === owner || segment.endsWith(owner)) return true;
  return false;
}

function isCredentialField(name: string): boolean {
  const segments = nameSegments(name);
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    if (segment === 'token') {
      if (!COUNT_QUALIFIERS.has(segments[i - 1] ?? '') && !COUNT_SUFFIXES.has(segments[i + 1] ?? '')) return true;
      continue;
    }
    if (CREDENTIAL_WORDS.has(segment)) return true;
    if ((segment === 'key' || segment === 'keys') && i > 0 && ownsKey(segments[i - 1])) return true;
    if (segment === 'id' && i > 0 && segments[i - 1] === 'session') return true;
    if (segment === 'sessionid' || segment === 'apikey' || segment === 'accesskey' || segment === 'privatekey') return true;
  }
  return false;
}

function redactFieldAssignments(value: string, onHit: (fieldValue: string) => void, inPlanLogin = false): string {
  FIELD_ASSIGNMENTS.lastIndex = 0;
  const planLogin = inPlanLogin || PLAN_LOGIN.test(value) || PLAN_LOGIN_ID.test(value);
  let out = '';
  let copiedThrough = 0;
  for (let match = FIELD_ASSIGNMENTS.exec(value); match; match = FIELD_ASSIGNMENTS.exec(value)) {
    const name = match[2]!;
    if (!isCredentialField(name) && !(planLogin && name === 'code')) continue;
    const valueStart = FIELD_ASSIGNMENTS.lastIndex;
    const quote = match[3]!;
    const limit = value.length;
    const lineEnd = value.slice(valueStart, limit).search(/[\r\n]/);
    const boundedLineEnd = lineEnd < 0 ? limit : valueStart + lineEnd;
    const boundary = quote
      ? {end: boundedLineEnd, unsafe: false}
      : credentialRhsBoundary(value, valueStart, boundedLineEnd);
    const expressionEnd = boundary.end;
    const lineStart = value.lastIndexOf('\n', match.index - 1) + 1;
    const declaration = /(?:^|[;{}]\s*)(?:const|let|var)\s+$/.test(value.slice(lineStart, match.index));
    const expression = quote || boundary.unsafe
      ? null
      : rewriteCodeExpression(value.slice(valueStart, expressionEnd), declaration);
    if (expression !== null) {
      if (expression !== value.slice(valueStart, expressionEnd)) {
        out += value.slice(copiedThrough, valueStart) + expression;
        copiedThrough = expressionEnd;
        onHit(value.slice(valueStart, expressionEnd));
      }
      FIELD_ASSIGNMENTS.lastIndex = expressionEnd;
      continue;
    }
    if (!quote) {
      const fieldValue = value.slice(valueStart, expressionEnd);
      const trimmed = fieldValue.trim();
      if (!COMPLETE_MASKED_VALUE.test(trimmed)) {
        out += value.slice(copiedThrough, valueStart) + (JSON_NUMBER.test(trimmed) ? `"${MASK}"` : MASK);
        copiedThrough = expressionEnd;
        onHit(fieldValue);
      }
      FIELD_ASSIGNMENTS.lastIndex = expressionEnd;
      continue;
    }
    let valueEnd = valueStart;
    if (quote) {
      let openingSlashes = 0;
      for (let i = match[1]!.length - 2; i >= 0 && match[1]![i] === '\\'; i -= 1) openingSlashes += 1;
      while (valueEnd < limit && value[valueEnd] !== '\r' && value[valueEnd] !== '\n') {
        if (value[valueEnd] === quote) {
          let syntaxStart = valueEnd;
          while (syntaxStart > valueStart && value[syntaxStart - 1] === '\\') syntaxStart -= 1;
          if (valueEnd - syntaxStart === openingSlashes) { valueEnd = syntaxStart; break; }
        }
        valueEnd += 1;
      }
    } else {
      while (valueEnd < limit && !/["'\r\n,}]/.test(value[valueEnd]!)) valueEnd += 1;
    }
    if (valueEnd === valueStart) continue;
    const fieldValue = value.slice(valueStart, valueEnd);
    const trimmed = fieldValue.trim();
    if (COMPLETE_MASKED_VALUE.test(trimmed)) continue;
    out += value.slice(copiedThrough, valueStart) + (!match[3] && JSON_NUMBER.test(trimmed) ? `"${MASK}"` : MASK);
    copiedThrough = valueEnd;
    onHit(fieldValue);
    FIELD_ASSIGNMENTS.lastIndex = valueEnd;
  }
  return copiedThrough ? out + value.slice(copiedThrough) : value;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64Bytes(value: string): Uint8Array {
  const clean = value.endsWith('==') ? value.slice(0, -2) : value.endsWith('=') ? value.slice(0, -1) : value;
  const out: number[] = [];
  let bits = 0;
  let acc = 0;
  for (const ch of clean) {
    const index = B64.indexOf(ch);
    if (index < 0) throw new Error('not base64');
    acc = (acc << 6) | index;
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); }
  }
  return Uint8Array.from(out);
}

function bytesBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!
      + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!)
      + (c === undefined ? '=' : B64[c & 63]!);
  }
  return out;
}

/** Redact one line. Returns the line and how many of each kind were masked.
 * preserveTraceSessionIds is for native trace archives only: it preserves
 * root trace IDs and message-row ownership, never nested authentication IDs. */
export function redactLine(
  line: string,
  options: {requireStructured?: boolean; preserveTraceSessionIds?: boolean; expectedTraceSessionId?: string} = {},
): {line: string; hits: RedactionHits} {
  const hits: RedactionHits = {};
  function traceIdentityPaths(root: unknown): ReadonlySet<string> {
    if (!options.preserveTraceSessionIds || !root || typeof root !== 'object' || Array.isArray(root)) return new Set();
    const node = root as Record<string, unknown>;
    if (typeof node.type === 'string' && /^(?:auth(?:entication|orization)?|login|logout|oauth|credentials?|session[_-]token|cookie)(?:[./:_-]|$)/i.test(node.type)) return new Set();
    const nativeTypes = new Set([
      'user', 'assistant', 'system', 'progress', 'summary', 'file-history-snapshot', 'queue-operation',
      'custom-title', 'last-prompt', 'agent-name', 'agent-color', 'session_meta', 'response_item', 'event_msg',
      'turn_context', 'compacted', 'session', 'attachment', 'atis-latch', 'api-request-shape', 'api-request-blob',
      'api-request', 'bridge-session', 'relocated', 'worktree-state', 'pr-link', 'cost-state',
    ]);
    const native = node.format === 'trace/v1' || (node.type === undefined && (Array.isArray(node.messages) || Array.isArray(node.history)))
      || (typeof node.type === 'string' && (nativeTypes.has(node.type) || /^(?:user|assistant|tool|hook|session|turn|reasoning)\//.test(node.type)));
    if (native) return new Set(['session_id', 'sessionId']);
    // The collector's per-session SQLite export identifies message ownership
    // here. An auth/session object elsewhere is never an identity exemption.
    const relationTables = new Set(['messages', 'session_model_usage', 'compression_locks', 'intermediate_events']);
    if (typeof node.table === 'string' && relationTables.has(node.table) && node.row && typeof node.row === 'object' && options.expectedTraceSessionId) {
      return new Set(['row\0session_id', 'row\0sessionId']);
    }
    return new Set();
  }
  function preserveIdentity(identities: ReadonlySet<string>, path: string[], key: string, value: unknown): boolean {
    return typeof value === 'string' && identities.has([...path, key].join('\0'))
      && (path.length === 0 || value === options.expectedTraceSessionId);
  }
  function fieldCredentials(value: string, inPlanLogin: boolean): string {
    return redactFieldAssignments(value, (fieldValue) => {
      const kind = /^[A-Za-z0-9_/+.=-]{12,}$/.test(fieldValue) ? 'env assignment' : 'secret field';
      hits[kind] = (hits[kind] ?? 0) + 1;
    }, inPlanLogin);
  }
  function redactPatterns(value: string, inPlanLogin = false): string {
    let out = value;
    for (const p of compiled) {
      p.re.lastIndex = 0;
      out = out.replace(p.re, (...m) => {
        hits[p.name] = (hits[p.name] ?? 0) + 1;
        return p.replacement.replace(/\$(\d)/g, (_, i) => String(m[Number(i)] ?? ''));
      });
    }
    return fieldCredentials(out, inPlanLogin);
  }
  function redactDuplicateRecord(value: string): string {
    // Parse spans, not JS objects: every duplicate value and number spelling
    // must survive, including values hidden by a later duplicate key.
    type Node = {start: number; end: number; kind: 'string' | 'object' | 'array' | 'literal'; text?: string; properties?: {key: Node; value: Node}[]; items?: Node[]};
    let at = 0;
    const space = () => { while (/[ \t\r\n]/.test(value[at] ?? '') && at < value.length) at += 1; };
    const invalid = (): never => { throw new UnsafeImportError('Invalid JSON in a duplicate-key record.'); };
    const string = (): Node => {
      const start = at++;
      while (at < value.length) {
        if (value[at] === '\\') { at += 2; continue; }
        if (value[at++] === '"') {
          try { return {start, end: at, kind: 'string', text: JSON.parse(value.slice(start, at)) as string}; }
          catch { return invalid(); }
        }
      }
      return invalid();
    };
    const parse = (): Node => {
      space();
      const start = at;
      if (value[at] === '"') return string();
      if (value[at] === '{') {
        at += 1; space();
        const properties: {key: Node; value: Node}[] = [];
        if (value[at] !== '}') while (true) {
          if (value[at] !== '"') return invalid();
          const key = string(); space();
          if (value[at++] !== ':') return invalid();
          properties.push({key, value: parse()}); space();
          if (value[at] === '}') break;
          if (value[at++] !== ',') return invalid();
          space();
        }
        at += 1;
        return {start, end: at, kind: 'object', properties};
      }
      if (value[at] === '[') {
        at += 1; space();
        const items: Node[] = [];
        if (value[at] !== ']') while (true) {
          items.push(parse()); space();
          if (value[at] === ']') break;
          if (value[at++] !== ',') return invalid();
        }
        at += 1;
        return {start, end: at, kind: 'array', items};
      }
      const literal = /^(?:null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(value.slice(at));
      if (!literal) return invalid();
      at += literal[0].length;
      return {start, end: at, kind: 'literal'};
    };
    const tree = parse(); space();
    if (at !== value.length) return invalid();
    const rootContext: Record<string, unknown> = Object.create(null);
    let ambiguousIdentity = false;
    for (const property of tree.properties ?? []) {
      const key = property.key.text!;
      const item = property.value.kind === 'string' ? property.value.text
        : property.value.kind === 'array' ? [] : property.value.kind === 'object'
          ? Object.fromEntries(property.value.properties!.filter(p => p.value.kind === 'string').map(p => [p.key.text!, p.value.text])) : undefined;
      if (['type', 'format', 'table', 'messages', 'history', 'row'].includes(key) && key in rootContext && rootContext[key] !== item) ambiguousIdentity = true;
      rootContext[key] = item;
    }
    const identities = ambiguousIdentity ? new Set<string>() : traceIdentityPaths(rootContext);
    const replacements: {start: number; end: number; text: string}[] = [];
    const replace = (node: Node, text: string) => {
      if (node.kind === 'string' && text === node.text) return;
      replacements.push({start: node.start, end: node.end, text: JSON.stringify(text)});
    };
    const visit = (node: Node, path: string[] = [], inPlanLogin = false): void => {
      if (node.kind === 'string') { replace(node, redactText(node.text!, inPlanLogin)); return; }
      if (node.kind === 'array') { node.items!.forEach((item, index) => visit(item, [...path, String(index)], inPlanLogin)); return; }
      if (node.kind !== 'object') return;
      const context: Record<string, unknown> = Object.create(null);
      const attachment = node.properties!.some(({key, value: child}) => ['media_type', 'mime_type'].includes(key.text!)
        || (key.text === 'type' && ['base64', 'import.resource'].includes(child.text ?? '')));
      for (const property of node.properties!) {
        const key = property.key.text!;
        const text = property.value.kind === 'string' ? property.value.text : undefined;
        if (attachment && ['data', 'media_type', 'mime_type', 'type'].includes(key) && key in context && context[key] !== text) {
          throw new UnsafeImportError('Conflicting attachment metadata in a duplicate-key record.');
        }
        context[key] = text;
      }
      const payload = isFilePayload(context);
      const planLogin = inPlanLogin || namesPlanLogin(context);
      for (const property of node.properties!) {
        const key = property.key.text!, child = property.value;
        replace(property.key, redactText(key));
        if (payload && key === 'data') {
          replace(child, recodePayload(child.text!, context.media_type ?? context.mime_type));
        } else if ((isCredentialField(key) || (planLogin && key === 'code')) && !preserveIdentity(identities, path, key, child.kind === 'string' ? child.text : undefined) && value.slice(child.start, child.end) !== 'null') {
          if (child.kind !== 'string' || child.text !== MASK) {
            hits['secret field'] = (hits['secret field'] ?? 0) + 1;
            replace(child, MASK);
          }
        } else visit(child, [...path, key], planLogin);
      }
    };
    visit(tree);
    let out = value;
    for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
      out = out.slice(0, replacement.start) + replacement.text + out.slice(replacement.end);
    }
    return out;
  }
  function restoreHits(snapshot: RedactionHits): void {
    for (const key of Object.keys(hits)) delete hits[key];
    Object.assign(hits, snapshot);
  }
  function redactText(value: string, inPlanLogin = false): string {
    const uri = BASE64_DATA_URI_PREFIX.exec(value);
    if (uri && isCanonicalBase64(uri[2]!)) {
      const prefix = uri[1]!;
      const metadata = redactPlainText(prefix.slice(0, -8));
      for (const [kind, n] of Object.entries(metadata.hits)) hits[kind] = (hits[kind] ?? 0) + n;
      const mediaType = /^data:([^;,]*)/i.exec(prefix)?.[1] || 'text/plain';
      return metadata.text + prefix.slice(-8) + recodePayload(uri[2]!, mediaType);
    }
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}'))
      || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      if (hasDuplicateJsonKeys(value)) throw new UnsafeImportError("Duplicate keys in serialized JSON are not safe to import.");
      const snapshot = {...hits};
      try {
        const json = withPreservedNumbers(value);
        if (json) {
          const parsed = json.parse();
          const walked = walk(parsed, new Set(), [], inPlanLogin);
          if (JSON.stringify(walked) !== JSON.stringify(parsed)) return json.serialize(walked);
          restoreHits(snapshot);
          return value;
        }
      } catch (error) {
        if (error instanceof UnsafeImportError) throw error;
        restoreHits(snapshot);
      }
    }
    return redactPatterns(value, inPlanLogin);
  }
  function recodePayload(data: string, mediaType: unknown): string {
    const bytes = base64Bytes(data);
    if (!isTextMediaType(mediaType)) return data;
    let content: string;
    try { content = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
    catch { throw new UnsafeImportError('A declared text attachment is not valid UTF-8.'); }
    const cleaned = redactText(content);
    return cleaned === content ? data : bytesBase64(new TextEncoder().encode(cleaned));
  }

  function maskDescendants(value: unknown): unknown {
    if (typeof value === 'string') return value === MASK ? value : MASK;
    if (typeof value === 'number' || typeof value === 'boolean') return MASK;
    if (Array.isArray(value)) return value.map(maskDescendants);
    if (value && typeof value === 'object') {
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        const name = redactText(key);
        let at = name;
        for (let n = 2; at in result; n += 1) at = `${name} (${n})`;
        result[at] = maskDescendants(item);
      }
      return result;
    }
    return value;
  }
  function walk(value: unknown, identities: ReadonlySet<string> = new Set(), path: string[] = [], inPlanLogin = false): unknown {
    if (typeof value === 'string') return redactText(value, inPlanLogin);
    if (Array.isArray(value)) return value.map((item, index) => walk(item, identities, [...path, String(index)], inPlanLogin));
    if (!value || typeof value !== 'object') return value;
    const node = value as Record<string, unknown>;
    const payload = isFilePayload(node);
    const planLogin = inPlanLogin || namesPlanLogin(node);
    const out: Record<string, unknown> = {};
    const place = (name: string, item: unknown) => {
      let at = name;
      for (let n = 2; at in out; n += 1) at = `${name} (${n})`;
      out[at] = item;
    };
    for (const [key, item] of Object.entries(node)) {
      const name = redactText(key);
      if (payload && key === 'data') { place(name, recodePayload(item as string, node.media_type ?? node.mime_type)); continue; }
      if ((isCredentialField(key) || (planLogin && key === 'code')) && !preserveIdentity(identities, path, key, item) && item !== null && item !== undefined) {
        const masked = maskDescendants(item);
        if (JSON.stringify(masked) !== JSON.stringify(item)) {
          hits['secret field'] = (hits['secret field'] ?? 0) + 1;
        }
        place(name, masked);
        continue;
      }
      place(name, walk(item, identities, [...path, key], planLogin));
    }
    return out;
  }
  if (hasDuplicateJsonKeys(line)) return {line: redactDuplicateRecord(line), hits};
  const json = withPreservedNumbers(line);
  if (!json) {
    if (options.requireStructured) throw new Error('Could not preserve JSON numbers during redaction.');
    return {line: redactPatterns(line), hits};
  }
  try {
    const parsed = json.parse();
    const walked = json.serialize(walk(parsed, traceIdentityPaths(parsed)));
    return {line: Object.keys(hits).length ? walked : line, hits};
  } catch (error) {
    if (options.requireStructured || error instanceof UnsafeImportError) throw error;
    return {line: redactPatterns(line), hits};
  }
}

const MODEL_PLAN = /model[-_]subscription/i;

/** Whether text speaks of connecting a model plan, so a call or record holding it may carry the plan's secret. */
export function mentionsModelPlan(text: string): boolean {
  return MODEL_PLAN.test(text);
}

/** A record about a model plan with its credential and sign-in code masked; any other record comes back as it is. */
export function redactModelPlanRecord<T>(record: T): T {
  const line = JSON.stringify(record);
  if (line === undefined || !MODEL_PLAN.test(line)) return record;
  return JSON.parse(redactLine(line, {requireStructured: true}).line) as T;
}

/** A message part with a model plan's secret masked: only tool calls are records of what an agent typed. A call that
 *  cannot be redacted keeps no arguments. */
export function redactModelPlanToolCall<T>(part: T): T {
  if ((part as {type?: unknown} | null)?.type !== 'tool_call') return part;
  try {
    return redactModelPlanRecord(part);
  } catch {
    return {...part, args: {}, args_partial: null};
  }
}

/** One base64 payload found in a record, with a name for a refusal to use. */
export type EncodedPayload = {data: string; label: string};

const BASE64_DATA_URI_PREFIX = /^(data:[^,]*;base64,)([\s\S]*)(?![\s\S])/i;

function isFilePayload(node: Record<string, unknown>): node is Record<string, unknown> & {data: string} {
  return typeof node.data === 'string' && node.data !== ''
    && (typeof node.media_type === 'string' || typeof node.mime_type === 'string'
      || node.type === 'import.resource' || node.type === 'base64');
}

export function encodedPayloads(record: unknown): EncodedPayload[] {
  const found: EncodedPayload[] = [];
  const seen = new Set<object>();
  function walk(value: unknown): void {
    if (typeof value === 'string') {
      const uri = BASE64_DATA_URI_PREFIX.exec(value);
      if (uri) found.push({data: uri[2]!, label: value.slice(0, uri[1]!.length - 8) || 'in this upload'});
      return;
    }
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    const node = value as Record<string, unknown>;
    if (isFilePayload(node)) {
      const label = typeof node.name === 'string' && node.name ? node.name
        : typeof node.media_type === 'string' && node.media_type ? node.media_type : 'in this upload';
      found.push({data: node.data, label});
    }
    for (const item of Object.values(node)) walk(item);
  }
  walk(record);
  return found;
}

const CARRIED_CONVERSATION = /^\s*Conversation so far:\s*\n[\s\S]*\n\s*Next message:[^\S\n]*\n/i;
const APP_CONTEXT = /<app_context>[\s\S]*?(<\/app_context>|$)/g;
const HEADING_ONLY = /^[^\n:]{1,40}:$/;

/** A first message without what the app or a tool put around it: a carried conversation ("Conversation so far: … Next message: …") and app context. */
export function promptBody(text: string): string {
  return text.replace(CARRIED_CONVERSATION, '').replace(APP_CONTEXT, '');
}

/** Whether a title is only a heading, such as "Conversation so far:", and names nothing. */
export function isHeadingTitle(title: string): boolean {
  return HEADING_ONLY.test(title.trim());
}

/** The line a first message is named by: its first line that is more than a heading, else its first line, else null. */
export function promptTitleLine(text: string): string | null {
  const lines = promptBody(text).split('\n').map(line => line.trim()).filter(Boolean);
  return lines.find(line => !isHeadingTitle(line)) ?? lines[0] ?? null;
}

export { isCanonicalBase64 } from './import-base64';
