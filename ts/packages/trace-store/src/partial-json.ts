/**
 * Read the JSON an engine has written so far, before it is complete.
 *
 * A tool call's input arrives as text while the model is still writing it.
 * This returns the value that text describes up to where it stops: an
 * unterminated string keeps the characters written so far, open objects and
 * arrays are closed, and a key, number or literal that is cut off is left out.
 * An escape sequence cut off at the end is dropped rather than guessed.
 *
 * @param text - A prefix of a JSON document.
 * @returns The value parsed from that prefix, or `undefined` when the prefix
 *   does not yet begin a value or is not JSON at all.
 */
export function parsePartialJson(text: string): unknown {
  const reader = {text, at: 0};
  try {
    return readValue(reader);
  } catch (error) {
    if (error instanceof Incomplete) return error.value;
    return undefined;
  }
}

type Reader = {text: string; at: number};

/** Thrown when the text ends inside a value; carries what was read so far. */
class Incomplete {
  readonly value: unknown;
  constructor(value: unknown) {
    this.value = value;
  }
}

class Malformed extends Error {}

function skipSpace(reader: Reader): void {
  while (reader.at < reader.text.length && /\s/.test(reader.text[reader.at]!)) reader.at++;
}

function readValue(reader: Reader): unknown {
  skipSpace(reader);
  if (reader.at >= reader.text.length) throw new Incomplete(undefined);
  const char = reader.text[reader.at]!;
  if (char === '{') return readObject(reader);
  if (char === '[') return readArray(reader);
  if (char === '"') return readString(reader);
  return readScalar(reader);
}

function readObject(reader: Reader): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  reader.at++;
  for (let first = true; ; first = false) {
    skipSpace(reader);
    if (reader.at >= reader.text.length) throw new Incomplete(value);
    if (reader.text[reader.at] === '}') {
      reader.at++;
      return value;
    }
    if (!first) {
      if (reader.text[reader.at] !== ',') throw new Malformed();
      reader.at++;
      skipSpace(reader);
      if (reader.at >= reader.text.length) throw new Incomplete(value);
    }
    if (reader.text[reader.at] !== '"') throw new Malformed();
    let key: string;
    try {
      key = readString(reader);
    } catch (error) {
      if (error instanceof Incomplete) throw new Incomplete(value);
      throw error;
    }
    skipSpace(reader);
    if (reader.at >= reader.text.length) throw new Incomplete(value);
    if (reader.text[reader.at] !== ':') throw new Malformed();
    reader.at++;
    try {
      value[key] = readValue(reader);
    } catch (error) {
      if (error instanceof Incomplete) {
        if (error.value !== undefined) value[key] = error.value;
        throw new Incomplete(value);
      }
      throw error;
    }
  }
}

function readArray(reader: Reader): unknown[] {
  const value: unknown[] = [];
  reader.at++;
  for (let first = true; ; first = false) {
    skipSpace(reader);
    if (reader.at >= reader.text.length) throw new Incomplete(value);
    if (reader.text[reader.at] === ']') {
      reader.at++;
      return value;
    }
    if (!first) {
      if (reader.text[reader.at] !== ',') throw new Malformed();
      reader.at++;
    }
    try {
      value.push(readValue(reader));
    } catch (error) {
      if (error instanceof Incomplete) {
        if (error.value !== undefined) value.push(error.value);
        throw new Incomplete(value);
      }
      throw error;
    }
  }
}

function readString(reader: Reader): string {
  const {text} = reader;
  let value = '';
  let at = reader.at + 1;
  while (at < text.length) {
    const char = text[at]!;
    if (char === '"') {
      reader.at = at + 1;
      return value;
    }
    if (char !== '\\') {
      value += char;
      at++;
      continue;
    }
    const escape = text[at + 1];
    if (escape === undefined) break;
    if (escape === 'u') {
      const hex = text.slice(at + 2, at + 6);
      if (hex.length < 4) break;
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Malformed();
      value += String.fromCharCode(parseInt(hex, 16));
      at += 6;
      continue;
    }
    const decoded = ESCAPES[escape];
    if (decoded === undefined) throw new Malformed();
    value += decoded;
    at += 2;
  }
  reader.at = text.length;
  throw new Incomplete(value);
}

const ESCAPES: Record<string, string> = {
  '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t',
};

function readScalar(reader: Reader): unknown {
  const match = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(reader.text.slice(reader.at));
  if (!match) {
    if (/^(?:-|t|tr|tru|f|fa|fal|fals|n|nu|nul)$/.test(reader.text.slice(reader.at))) throw new Incomplete(undefined);
    throw new Malformed();
  }
  const end = reader.at + match[0].length;
  // A number that runs to the end of the text may still be growing.
  if (/^-?\d/.test(match[0]) && /^[.eE+\-\d]*$/.test(reader.text.slice(end))) throw new Incomplete(undefined);
  reader.at = end;
  return JSON.parse(match[0]);
}
