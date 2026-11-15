// @agent/trace-store — fenced-block DSL types and parsers.
//
// Two capability DSLs for non-tool content blocks:
//
//   ```chart  — minimal JSON visualization spec (bar / line / pie)
//   ```table  — GFM pipe-table (first row = headers, second row = alignment)
//
// Design rationale (recorded in PR body):
//
//   chart — a purpose-specific minimal JSON schema for AI-produced visualization
//     blocks. Uses JSON (universally parseable) with three fields chosen for
//     human readability in AI-generated output: type (bar/line/pie), a flat
//     data array of {label: string, value: number} pairs, and optional axis
//     metadata. Vega-Lite uses data/mark/encoding, Plotly uses traces with x/y
//     arrays, and Chart.js uses a nested data config; this DSL is a standalone
//     minimal design, not derived from any of those schemas.
//
//   table — GFM pipe-table (CommonMark extension, GitHub / GitLab standard).
//     The fenced-block wrapper signals intent and enables the renderer to
//     receive tabular data as a structured input rather than parsing it from
//     Markdown prose. Alignment modifiers, backslash escaping, and column-count
//     parity are implemented per CommonMark §4.10.
//
// Streaming behavior:
//   chart — a partial JSON object (unclosed brace) returns ParseError.
//   table — rows are parsed as they arrive; a row with zero parseable cells
//     is skipped. Blank lines terminate the table (GFM spec).
//   Trailing pipes are optional in GFM; no trailing-pipe heuristic is used.

// ---------------------------------------------------------------------------
// Shared error shape
// ---------------------------------------------------------------------------

/** Returned when parsing cannot produce a valid DSL structure. */
export type ParseError = {readonly ok: false; readonly reason: string};

function err(reason: string): ParseError {
  return {ok: false, reason};
}

// ---------------------------------------------------------------------------
// Chart DSL
// ---------------------------------------------------------------------------

/** Data point for chart rendering. */
export type ChartDataPoint = {
  /** Category label shown on the axis or legend. */
  label: string;
  /** Numeric value. NaN-safe: parsers strip NaN entries rather than erroring. */
  value: number;
};

/** Supported chart types. Implementations must render at least 'bar'. */
export type ChartType = 'bar' | 'line' | 'pie';

/**
 * Parsed chart specification.
 *
 * JSON format (fenced block content):
 *   {
 *     "type": "bar",          // required
 *     "title": "...",         // optional
 *     "x": {"label": "..."},  // optional axis label
 *     "y": {"label": "..."},  // optional axis label
 *     "data": [{"label": "...", "value": 0}, ...]  // required, non-empty
 *   }
 */
export type ChartDsl = {
  readonly ok: true;
  readonly type: ChartType;
  readonly title?: string;
  readonly xLabel?: string;
  readonly yLabel?: string;
  /** Always non-empty when ok=true. NaN values are stripped during parsing. */
  readonly data: readonly ChartDataPoint[];
};

const CHART_TYPES: ReadonlySet<string> = new Set(['bar', 'line', 'pie']);

/**
 * Parse a fenced ```chart block's content string into a ChartDsl.
 *
 * Graceful degradation for streaming: a partial JSON object (unclosed brace)
 * returns ParseError rather than throwing.
 */
export function parseChartDsl(code: string): ChartDsl | ParseError {
  const trimmed = code.trim();
  if (!trimmed) return err('empty chart block');

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return err('chart block is not valid JSON (streaming fragment or syntax error)');
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return err('chart block must be a JSON object');
  }

  const obj = raw as Record<string, unknown>;

  const type = obj['type'];
  if (typeof type !== 'string' || !CHART_TYPES.has(type)) {
    return err(`chart.type must be one of: ${[...CHART_TYPES].join(', ')}`);
  }

  const rawData = obj['data'];
  if (!Array.isArray(rawData) || rawData.length === 0) {
    return err('chart.data must be a non-empty array');
  }

  const data: ChartDataPoint[] = [];
  for (const point of rawData) {
    if (typeof point !== 'object' || point === null) continue;
    const p = point as Record<string, unknown>;
    // Require an explicit string label; coercing non-strings silently misrepresents data.
    if (typeof p['label'] !== 'string') continue;
    const label = p['label'];
    // Require a JSON number that is finite; Number(''), Number(null), and 1e309
    // all pass isNaN yet do not represent chart values.
    const rawValue = p['value'];
    if (typeof rawValue !== 'number' || !isFinite(rawValue)) continue;
    data.push({label, value: rawValue});
  }

  if (data.length === 0) {
    return err('chart.data contains no valid {label, value} entries');
  }

  const negIdx = data.findIndex((p) => p.value < 0);
  if (negIdx !== -1) {
    return err(
      `chart.data[${negIdx}].value is negative (${data[negIdx].value}); ` +
        'all values must be non-negative',
    );
  }

  const title = typeof obj['title'] === 'string' ? obj['title'] : undefined;
  const xLabel =
    typeof obj['x'] === 'object' && obj['x'] !== null
      ? (obj['x'] as Record<string, unknown>)['label']
      : undefined;
  const yLabel =
    typeof obj['y'] === 'object' && obj['y'] !== null
      ? (obj['y'] as Record<string, unknown>)['label']
      : undefined;

  return {
    ok: true,
    type: type as ChartType,
    title,
    xLabel: typeof xLabel === 'string' ? xLabel : undefined,
    yLabel: typeof yLabel === 'string' ? yLabel : undefined,
    data,
  };
}

// ---------------------------------------------------------------------------
// Table DSL
// ---------------------------------------------------------------------------

/** Alignment for a table column. */
export type TableAlign = 'left' | 'center' | 'right';

/**
 * Parsed GFM pipe-table.
 *
 * Format (fenced block content):
 *   | Header1 | Header2 |
 *   |---------|---------|      ← alignment row (required)
 *   | value1  | value2  |
 *
 * The alignment row is detected by the separator pattern (dashes, optional
 * colons). Cells are trimmed. Extra pipes at start/end are stripped.
 */
export type TableDsl = {
  readonly ok: true;
  readonly headers: readonly string[];
  readonly aligns: readonly TableAlign[];
  /** Body rows. May be fewer than present in the source for streaming tables. */
  readonly rows: readonly (readonly string[])[];
};

/**
 * Parse a single GFM pipe-row into trimmed cell strings.
 *
 * Walks the FULL trimmed line from left to right (including leading and trailing
 * `|` characters) so that backslash parity is evaluated BEFORE any pipe is
 * classified as a delimiter or stripped. This prevents the pre-strip regex
 * from consuming a trailing `\|` that was an escaped literal pipe.
 *
 * Backslash-escape rule (CommonMark §4.10):
 *   An ODD run of consecutive backslashes before `|` escapes the pipe (literal
 *   cell content). An EVEN run leaves the pipe as a column delimiter.
 *
 * Examples:
 *   `\|`  — one backslash (odd) → literal pipe
 *   `\\|` — two backslashes (even) → one literal `\`, then a column delimiter
 *   `\\\|`— three backslashes (odd) → one literal `\`, then a literal pipe
 */
function parsePipeRow(line: string): string[] {
  const PLACEHOLDER = '\x00PIPE\x00';
  const s = line.trim(); // trim surrounding whitespace only, not pipes
  let result = '';
  let i = 0;

  while (i < s.length) {
    if (s[i] === '\\') {
      // Count consecutive backslashes.
      let run = 0;
      while (i < s.length && s[i] === '\\') { run++; i++; }
      if (i < s.length && s[i] === '|') {
        // Pairs of backslashes → literal `\` characters in the output.
        result += '\\'.repeat(Math.floor(run / 2));
        if (run % 2 === 1) {
          // Remaining unpaired backslash escapes the pipe → literal pipe.
          result += PLACEHOLDER;
        } else {
          // No unpaired backslash → the pipe is a column delimiter.
          result += '|';
        }
        i++; // consume the `|`
      } else {
        // No `|` follows; all backslashes are literal.
        result += '\\'.repeat(run);
      }
    } else {
      result += s[i];
      i++;
    }
  }

  // Split on unescaped `|` delimiters and restore escaped pipes.
  const cells = result.split('|').map((c) => c.trim().replaceAll(PLACEHOLDER, '|'));

  // Drop the leading and trailing empty cells produced by a leading/trailing `|`.
  let start = 0;
  let end = cells.length;
  if (cells[start] === '') start++;
  if (end > start && cells[end - 1] === '') end--;
  return cells.slice(start, end);
}

/** Detect if a row is a GFM alignment separator row. */
function isAlignRow(cells: string[]): boolean {
  return cells.every((c) => /^:?-+:?$/.test(c.trim()));
}

/** Derive column alignment from an alignment-row cell. */
function parseAlign(cell: string): TableAlign {
  const c = cell.trim();
  if (c.startsWith(':') && c.endsWith(':')) return 'center';
  if (c.endsWith(':')) return 'right';
  return 'left';
}

/**
 * Parse a fenced ```table block's content string into a TableDsl.
 *
 * GFM compliance: parses rows per CommonMark §4.10 backslash-escape rules;
 * stops at the first blank line; requires the alignment row at exactly line 2;
 * trailing pipes are optional on any row. Rows with zero parseable cells are
 * skipped. Short rows are padded to the header column count.
 *
 * Streaming: a partial JSON object returns ParseError (chart); for tables,
 * any row that produces at least one cell is included. A row with no cells
 * (e.g., a completely empty flushed line) is skipped rather than erroring.
 */
export function parseTableDsl(code: string): TableDsl | ParseError {
  // GFM: a table ends at the first blank line. Take only lines up to that point.
  // Do NOT filter out blank lines globally — that would merge two separate tables.
  const allLines = code.split('\n');
  const firstBlank = allLines.findIndex((l) => l.trim() === '');
  const lines = firstBlank === -1 ? allLines : allLines.slice(0, firstBlank);
  // Drop any leading blank lines before the header.
  const trimmedLines = lines.filter((l, i) => i > 0 || l.trim() !== '');

  if (trimmedLines.length < 2) {
    return err('table must have at least a header row and an alignment row');
  }

  const headers = parsePipeRow(trimmedLines[0]);
  if (headers.length === 0) return err('table header row is empty');

  // GFM spec §4.10: the delimiter row MUST be the second row (index 1).
  // Searching further is non-compliant and can misidentify data rows.
  const alignRowIdx = 1;
  const alignCandidateCells = parsePipeRow(trimmedLines[alignRowIdx]);
  if (!isAlignRow(alignCandidateCells)) {
    return err('table is missing alignment row (e.g. |---|---|) at line 2');
  }

  // GFM spec: alignment row column count must match header row column count.
  if (alignCandidateCells.length !== headers.length) {
    return err(
      `alignment row has ${alignCandidateCells.length} column(s) but header row has ${headers.length}; ` +
        'column counts must match',
    );
  }
  const aligns: TableAlign[] = alignCandidateCells.map(parseAlign);

  const rows: string[][] = [];
  for (let i = alignRowIdx + 1; i < trimmedLines.length; i++) {
    const cells = parsePipeRow(trimmedLines[i]);
    if (cells.length === 0) continue;
    // Pad row to header count, truncate if longer.
    const normalized = headers.map((_, ci) => cells[ci] ?? '');
    rows.push(normalized);
  }

  return {ok: true, headers, aligns, rows};
}
