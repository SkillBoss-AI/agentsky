/** Codex-style harnesses put the literal command line in the tool NAME
 *  (e.g. `/bin/bash -lc "npm test"`). Real tool names are single
 *  identifiers, so a name with spaces that starts with a path or a shell
 *  binary is a command line — humanize it like any other shell call instead
 *  of rendering the raw escaped string. */
export function isCommandLikeName(name: string): boolean {
  if (!name.includes(" ")) return false;
  return /^\s*(\/|(ba|z|da)?sh\b|env\b)/.test(name);
}

export function isShellToolName(name: string): boolean {
  return name === "Bash" || name === "terminal" || name === "process" ||
    isCommandLikeName(name);
}

// Credential-bearing fragments inside a command line. The VALUE is masked,
// the flag/key name stays — the trace shows the real command while never
// echoing a secret.
const CREDENTIAL_VALUE_PATTERNS: RegExp[] = [
  // vault set KEY <value...>
  /(\bvault\s+set\s+[A-Za-z0-9_.-]+\s+)(\S[\s\S]*)$/i,
  // --password foo / --token=foo / --api-key foo / --secret foo / --auth foo
  /(--?(?:password|passwd|token|secret|api[_-]?key|apikey|auth|bearer|credential)s?[= ]+)("[^"]*"|'[^']*'|\S+)/gi,
  // KEY=value env assignments whose name smells like a credential. Spaces
  // around `=` included: prose restatements leak the same value the strict
  // shell form would mask.
  /(\b[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)S?[A-Z0-9_]*\s*=\s*)("[^"]*"|'[^']*'|[^\s&;"']+)/g,
  // The personal-context grant, as an env assignment or an HTTP header. A
  // `$(…)` or `$VAR` reference names where the grant lives, so it stays.
  /(\bACTL_PERSONAL_CONTEXT\s*=\s*)(?!["']?\$)("[^"]*"|'[^']*'|[^\s&;"']+)/g,
  /(\bX-Personal-Context["']?\s*:\s*)(?!["']?\$)("[^"]*"|'[^']*'|[^\s,"';&}\]]+)/gi,
];

const CREDENTIAL_KEY_SUFFIX = "(?:authorization|password|passwd|token|secret|api[_-]?key|credential|private[_-]?key|access[_-]?key|secret[_-]?key)s?";
const CREDENTIAL_KEY_MATCHER = new RegExp(`(?:^|[_-])(?:${CREDENTIAL_KEY_SUFFIX}|personal[_-]context)$`, "i");
const CREDENTIAL_TEXT_VALUE = new RegExp(
  `(\\b[A-Za-z0-9_-]*${CREDENTIAL_KEY_SUFFIX})(["']?\\s*[:=]\\s*)("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|(?:bearer\\s+)?[^\\s,"';&}\\]]+)`,
  "gi",
);

const AUTH_TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
const AUTH_QUOTED_VALUE = String.raw`"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'`;
const AUTH_PARAMETER = String.raw`${AUTH_TOKEN}[ \t]*=[ \t]*(?:${AUTH_QUOTED_VALUE}|${AUTH_TOKEN}(?:[;/]${AUTH_TOKEN})*)`;
const AUTH_CREDENTIALS = `(?:${AUTH_PARAMETER}(?:[ \t]*,[ \t]*${AUTH_PARAMETER})*|[A-Za-z0-9._~+/-]+=*|●●●)`;
const AUTHORIZATION_TEXT_VALUE = new RegExp(
  String.raw`(\b[A-Za-z0-9_-]*authorization)(["']?\s*[:=]\s*)(${AUTH_QUOTED_VALUE}|${AUTH_TOKEN}[ \t]+${AUTH_CREDENTIALS}|[^\s,"}\]]+)`,
  "gi",
);

/** Recognizes conventional credential keys shared by structured and text display. */
export function isCredentialKey(key: string): boolean {
  const normalized = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  return CREDENTIAL_KEY_MATCHER.test(normalized);
}

/** Keep the public authorization scheme, never the property credential. */
export function redactAuthorizationValue(value: string): string {
  const scheme = value.match(/^[ \t]*[!#$%&'*+.^_`|~0-9A-Za-z-]+[ \t]+/)?.[0] ?? "";
  return `${scheme}●●●`;
}

function redactUrlQueryCredentials(text: string): string {
  const starts = /https?:\/\//gi;
  let out = "";
  let cursor = 0;
  for (let match = starts.exec(text); match; match = starts.exec(text)) {
    const start = match.index;
    const enclosingQuote = text[start - 1];
    const quoted = enclosingQuote === '"' || enclosingQuote === "'";
    let end = start;
    let escaped = false;
    for (; end < text.length; end++) {
      const char = text[end]!;
      if (quoted ? char === enclosingQuote && !escaped : /[\s<>]/.test(char)) break;
      escaped = char === "\\" && !escaped;
    }
    const url = text.slice(start, end);
    const fragmentIndex = url.indexOf("#");
    const fragment = fragmentIndex < 0 ? "" : url.slice(fragmentIndex);
    const base = fragmentIndex < 0 ? url : url.slice(0, fragmentIndex);
    const queryIndex = base.indexOf("?");
    const projected = queryIndex < 0 ? url : base.slice(0, queryIndex) + base.slice(queryIndex).replace(/([?&])([^=&#]+)=([^&#]*)/g, (value: string, delimiter: string, key: string) => {
      let decodedKey: string;
      try { decodedKey = decodeURIComponent(key); } catch { return value; }
      return isCredentialKey(decodedKey) ? `${delimiter}${key}=●●●` : value;
    }) + fragment;
    out += text.slice(cursor, start) + projected;
    cursor = end;
    starts.lastIndex = end;
  }
  return out + text.slice(cursor);
}

export function redactCommandSecrets(command: string): string {
  command = redactUrlQueryCredentials(command);
  let out = command.replace(AUTHORIZATION_TEXT_VALUE, (match, key: string, separator: string, value: string, offset: number) => {
    if (!isCredentialKey(key) || isUrlQueryValue(command, offset)) return match;
    const enclosingQuote = command[offset - 1];
    const suffix = enclosingQuote === "'" && value.endsWith("'") && !value.startsWith("'") ? "'" : "";
    if (suffix) value = value.slice(0, -1);
    const quote = value.startsWith('"') ? '"' : value.startsWith("'") ? "'" : "";
    const unquoted = quote ? value.slice(1, -1) : value;
    return `${key}${separator}${quote}${redactAuthorizationValue(unquoted)}${quote}${suffix}`;
  });
  for (const pattern of CREDENTIAL_VALUE_PATTERNS) {
    out = out.replace(pattern, (match, head: string, ...rest: unknown[]) => {
      const offset = rest[rest.length - 2] as number;
      const fragment = isUrlQueryValue(out, offset) ? match.slice(head.length).match(/#[\s\S]*$/)?.[0] ?? "" : "";
      return `${head}●●●${fragment}`;
    });
  }
  return out.replace(CREDENTIAL_TEXT_VALUE, (match, key: string, separator: string, value: string, offset: number) => {
    const queryValue = isUrlQueryValue(out, offset);
    if (!isCredentialKey(key) || (/authorization$/i.test(key) && !queryValue)) return match;
    const fragment = queryValue ? value.match(/#[\s\S]*$/)?.[0] ?? "" : "";
    if (fragment) value = value.slice(0, -fragment.length);
    const head = `${key}${separator}`;
    const quote = value.startsWith('"') ? '"' : value.startsWith("'") ? "'" : "";
    const unquoted = quote ? value.slice(1, -1) : value;
    const scheme = unquoted.match(/^bearer\s+/i)?.[0] ?? "";
    return `${head}${quote}${scheme}●●●${quote}${fragment}`;
  });
}

/** A URL query value has different delimiters from a shell value or HTTP token. */
function isUrlQueryValue(text: string, keyOffset: number): boolean {
  return /https?:\/\/[^\s"'<>]*[?&]$/i.test(text.slice(0, keyOffset));
}

/** `<<TAG`, `<<-TAG`, `<<'TAG'`, `<<"TAG"` — but only where the shell would
 *  read a redirection. The operator needs no space before it (`cat<<EOF` is
 *  ordinary shell), so the search cannot lean on one; what it must respect is
 *  quoting, or `echo "see <<'TAG' below"` loses everything after `echo`. The same lexical scan also identifies documents for retry identity,
 *  where discarding a real command would fold two unlike actions together. `<<<` is a here-string, not a heredoc, and is left alone. */
type Heredoc = { index: number; bodyStart: number; tag: string; quoted: boolean; dash: boolean };
const WORD_END = /[\s|&;<>()]/;

const ANSI_C_ESCAPES: Record<string, string> = {
  a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n",
  r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?",
};

/** A `$'…'` segment expands to its unescaped text before the shell reads the
 * delimiter, so `<<$'EOF'` ends at a line reading `EOF`. Keeping the `$` would
 * hunt for a terminator that never comes, which drags the commands after the
 * document into the identity of the call that owns it. */
function readAnsiCSegment(text: string, start: number): { value: string; end: number } | null {
  let i = start;
  let value = "";
  while (i < text.length && text[i] !== "'") {
    if (text[i] !== "\\") {
      value += text[i];
      i += 1;
      continue;
    }
    i += 1;
    const char = text[i];
    if (char === undefined) return null;
    const simple = ANSI_C_ESCAPES[char];
    if (simple !== undefined) { value += simple; i += 1; continue; }
    if (char === "x") {
      const hex = /^[0-9a-fA-F]{1,2}/.exec(text.slice(i + 1))?.[0];
      if (hex) { value += String.fromCharCode(parseInt(hex, 16)); i += 1 + hex.length; continue; }
    }
    if (char === "u" || char === "U") {
      const width = char === "u" ? 4 : 8;
      const hex = new RegExp(`^[0-9a-fA-F]{1,${width}}`).exec(text.slice(i + 1))?.[0];
      const point = hex ? parseInt(hex, 16) : NaN;
      if (hex && point <= 0x10ffff) { value += String.fromCodePoint(point); i += 1 + hex.length; continue; }
    }
    if (char === "c") {
      const control = text[i + 1];
      if (control !== undefined) {
        value += String.fromCharCode(control.toUpperCase().charCodeAt(0) ^ 0x40);
        i += 2;
        continue;
      }
    }
    const octal = /^[0-7]{1,3}/.exec(text.slice(i))?.[0];
    if (octal) { value += String.fromCharCode(parseInt(octal, 8) & 0xff); i += octal.length; continue; }
    value += "\\";
  }
  return i < text.length ? { value, end: i + 1 } : null;
}

/** Quote removal applies to every segment of the delimiter WORD, including
 * concatenated quoted/unquoted segments, ANSI-C `$'…'` segments and escaped
 * characters. */
function readDelimiter(text: string, start: number): { tag: string; end: number; quoted: boolean } | null {
  let i = start;
  if (text[i] === "-") i += 1;
  while (text[i] === " " || text[i] === "\t") i += 1;
  if (text[i] === "#") return null;
  let tag = "";
  let quoted = false;
  let found = false;
  while (i < text.length && !WORD_END.test(text[i]!)) {
    const char = text[i]!;
    if (char === "$" && text[i + 1] === "'") {
      const segment = readAnsiCSegment(text, i + 2);
      if (!segment) return null;
      tag += segment.value;
      quoted = true;
      found = true;
      i = segment.end;
    } else if (char === "$" && text[i + 1] === '"') {
      i += 1;
    } else if (char === "'" || char === '"') {
      quoted = true;
      found = true;
      const quote = char;
      i += 1;
      while (i < text.length && text[i] !== quote) {
        if (quote === '"' && text[i] === "\\" && /[$`"\\\n]/.test(text[i + 1] ?? "")) {
          i += 1;
          if (text[i] !== "\n") tag += text[i];
        } else tag += text[i];
        i += 1;
      }
      if (i === text.length) return null;
      i += 1;
    } else if (char === "\\") {
      i += 1;
      if (i === text.length) return null;
      if (text[i] !== "\n") { tag += text[i]; quoted = true; found = true; }
      i += 1;
    } else {
      tag += char;
      found = true;
      i += 1;
    }
  }
  return found ? { tag, end: i, quoted } : null;
}

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
}

/** `$((…))` and the `((…))` arithmetic command hold expressions, not
 * redirections: the `<<` in `$((1 << 3))` is a left shift. Reading one as a
 * heredoc invents a delimiter out of the next word and then swallows the
 * commands that follow it as document text, which folds unlike operations into
 * one action. `((` is arithmetic wherever it opens — a command on its own, or
 * pressed against the keyword in `for((…))`, `while((…))` and `until((…))` —
 * so adjacency decides nothing; `( (cmd) )` needs its space and stays a
 * subshell. Unbalanced parentheses end the scan instead of guessing, leaving
 * the input whole. */
function skipArithmetic(command: string, start: number): number | null {
  let depth = 0;
  for (let i = start; i < command.length; i += 1) {
    const char = command[i]!;
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return null;
}

/** Scan one logical command line, not its documents. Comments begin only at
 * a word boundary; quoted or escaped newlines do not begin heredoc bodies. */
function heredocLine(command: string, start: number): { documents: Heredoc[]; end: number } {
  const documents: Heredoc[] = [];
  let quote: "'" | '"' | null = null;
  let wordStart = true;
  for (let i = start; i < command.length; i += 1) {
    const char = command[i]!;
    if (char === "\\" && quote !== "'") {
      if (!quote || /[$`"\\\n]/.test(command[i + 1] ?? "")) {
        if (command[i + 1] !== "\n") wordStart = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; wordStart = false; continue; }
    if (char === "#" && wordStart) {
      const newline = command.indexOf("\n", i);
      return { documents, end: newline < 0 ? command.length : newline };
    }
    if (char === "\n") return { documents, end: i };
    if ((char === "$" && command[i + 1] === "(" && command[i + 2] === "(") ||
        (char === "(" && command[i + 1] === "(")) {
      const end = skipArithmetic(command, char === "$" ? i + 1 : i);
      if (end === null) return { documents, end: command.length };
      i = end - 1;
      wordStart = false;
      continue;
    }
    if (char === "<" && command[i + 1] === "<") {
      if (command[i + 2] === "<") { i += 2; wordStart = true; continue; }
      const delimiter = readDelimiter(command, i + 2);
      if (delimiter) {
        documents.push({ index: i, bodyStart: delimiter.end, tag: delimiter.tag,
          quoted: delimiter.quoted, dash: command[i + 2] === "-" });
        i = delimiter.end - 1;
        wordStart = false;
        continue;
      }
    }
    wordStart = WORD_END.test(char);
  }
  return { documents, end: command.length };
}

function findHeredoc(command: string): Heredoc | null {
  let start = 0;
  while (start < command.length) {
    const line = heredocLine(command, start);
    if (line.documents[0]) return line.documents[0];
    start = line.end + 1;
  }
  return null;
}

/** Retry identity retains every command-line byte, including redirections and
 * commands after a document. Only complete document payloads are omitted;
 * incomplete input is kept intact rather than guessing away another action. */
export function heredocCommandIdentity(command: string): string {
  let start = 0;
  let result = "";
  while (start < command.length) {
    const line = heredocLine(command, start);
    result += command.slice(start, Math.min(line.end + 1, command.length));
    let cursor = line.end + 1;
    for (const doc of line.documents) {
      let terminated = false;
      while (cursor < command.length) {
        const newline = command.indexOf("\n", cursor);
        const end = newline < 0 ? command.length : newline;
        const text = command.slice(cursor, end);
        if ((doc.dash ? text.replace(/^\t+/, "") : text) === doc.tag) {
          result += command.slice(cursor, Math.min(end + 1, command.length));
          cursor = end + 1;
          terminated = true;
          break;
        }
        cursor = end + 1;
      }
      if (!terminated) return command;
    }
    start = cursor;
  }
  return result;
}

/** Shell ends a heredoc at a line that is the delimiter and nothing else: no
 *  leading blanks for `<<`, leading TABS ONLY for `<<-`, and never anything
 *  trailing. Accepting stray blanks made an unterminated command look
 *  terminated, which then truncated its title and let it share a retry identity
 *  with a command it has nothing to do with.
 *
 *  The body starts on the line after the redirection, so a delimiter appearing
 *  on the redirection's own line is an argument, not a terminator. */
function hasTerminatorLine(body: string, tag: string, dash: boolean): boolean {
  const lead = dash ? "\\t*" : "";
  return new RegExp(`\\n${lead}${escapeForRegExp(tag)}(?:\\n|$)`).test(body);
}

/** Drop a heredoc's redirection and body, keeping the command that owns it.
 *
 *  `actl message post --json - <<'MSG_JSON'` followed by its document is one command
 *  carrying a document. The document is an argument, not the action, and
 *  pasting it into a one-line title says nothing while costing the whole line —
 *  four such calls in a row read as four unrelated commands.
 *
 *  A quoted tag (`<<'TAG'`) cannot be anything but a heredoc, so it is cut on
 *  sight; that is also what a streaming call needs, since its terminator has
 *  not arrived yet. A bare tag is cut only once a real terminator line shows
 *  up, so an unterminated `<<` keeps its text rather than losing it to a guess. */
export function stripHeredocBody(command: string): string {
  const heredoc = findHeredoc(command);
  if (!heredoc) return command;
  if (!heredoc.quoted && !hasTerminatorLine(command.slice(heredoc.bodyStart), heredoc.tag, heredoc.dash)) {
    return command;
  }
  return command.slice(0, heredoc.index).trimEnd();
}

/** One readable line for a shell command: unwrap `bash -lc "…"` wrappers,
 *  mask credential values, collapse whitespace, cap the length. */
export function humanizeCommandLine(command: string, maxLen = 96): string {
  let cmd = command.trim();
  const wrapped = cmd.match(
    /^\s*(?:\/[\w./-]*\/)?(?:env\s+)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1\s*$/,
  );
  if (wrapped?.[2]) cmd = wrapped[2];
  cmd = redactCommandSecrets(cmd);
  const lines = cmd.split("\n");
  const firstLine = (lines[0] ?? "").replace(/\s+/g, " ").trim();
  const extraLines = lines.length - 1;
  const capped =
    firstLine.length > maxLen ? `${firstLine.slice(0, maxLen)}…` : firstLine;
  if (extraLines === 0) return capped;
  // Multi-line script: show first line + count — don't pretend a
  // three-line script is one command line.
  return `${capped} … (+${extraLines} line${extraLines === 1 ? "" : "s"})`;
}

export function pickToolSummaryString(
  args: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const k of keys) {
    const v = args[k];
    if (typeof v === "string" && v.trim().length > 0) return v;
  }
  return "";
}

/** One line of a todo write, as Claude Code prints it under the elbow. */
export type TodoChecklistStatus = "pending" | "in_progress" | "completed" | "cancelled" | "failed" | "unknown";
export type TodoChecklistLine = { text: string; done: boolean; status: TodoChecklistStatus };

/**
 * The todo list a write carried, one entry per line.
 *
 * Preserve each explicitly reported status rather than treating every
 * unfinished item as pending. Unknown statuses remain unknown.
 *
 * @param args The tool call's arguments; `todos` or `plan` may carry the list.
 * @returns One entry per item, in the order the agent wrote them. Empty when
 *   the call carried no recognisable list.
 */
export function todoChecklistLines(
  args: Record<string, unknown>,
): TodoChecklistLine[] {
  const todos = Array.isArray(args.todos)
    ? args.todos
    : Array.isArray(args.plan)
      ? args.plan
      : null;
  if (!todos) return [];
  return todos.flatMap((item) => {
    const text =
      typeof item === "string"
        ? item
        : item && typeof item === "object"
          ? pickToolSummaryString(item as Record<string, unknown>, [
              "content",
              "title",
              "task",
              "text",
              "description",
              "step",
            ])
          : "";
    if (!text.trim()) return [];
    const raw = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const supplied = raw.status ?? (typeof raw.completed === "boolean" ? (raw.completed ? "completed" : "pending") : undefined);
    const status: TodoChecklistStatus =
      supplied === "pending" || supplied === "in_progress" || supplied === "completed" ? supplied :
        supplied === "cancelled" || supplied === "canceled" ? "cancelled" :
          supplied === "failed" || supplied === "error" ? "failed" : "unknown";
    return [{ text: text.trim(), done: status === "completed", status }];
  });
}
