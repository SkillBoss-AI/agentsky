// Tests for fenced-block DSL parsers (chart + table).
//
// Evidence contract (review rule D3 / E4):
// - Valid inputs parse to ok=true structures.
// - Malformed inputs parse to ok=false with a non-empty reason.
// - Streaming fragments (incomplete JSON, partial table) are handled
//   gracefully rather than throwing.
// - NaN data values are stripped rather than propagating.
// - Table alignment row detection and padding are verified.

import {describe, expect, it} from 'vitest';
import {
  parseChartDsl,
  parseTableDsl,
  type ChartDsl,
  type TableDsl,
} from '../fenced-dsl';

// ---------------------------------------------------------------------------
// parseChartDsl — valid inputs
// ---------------------------------------------------------------------------

describe('parseChartDsl — valid', () => {
  it('parses a minimal bar chart', () => {
    const result = parseChartDsl(
      JSON.stringify({type: 'bar', data: [{label: 'Jan', value: 100}]}),
    );
    expect(result.ok).toBe(true);
    const dsl = result as ChartDsl;
    expect(dsl.type).toBe('bar');
    expect(dsl.data).toEqual([{label: 'Jan', value: 100}]);
    expect(dsl.title).toBeUndefined();
    expect(dsl.xLabel).toBeUndefined();
  });

  it('parses a chart with all optional fields', () => {
    const result = parseChartDsl(
      JSON.stringify({
        type: 'line',
        title: 'Monthly Revenue',
        x: {label: 'Month'},
        y: {label: 'USD'},
        data: [
          {label: 'Jan', value: 120},
          {label: 'Feb', value: 180},
          {label: 'Mar', value: 90},
        ],
      }),
    );
    expect(result.ok).toBe(true);
    const dsl = result as ChartDsl;
    expect(dsl.type).toBe('line');
    expect(dsl.title).toBe('Monthly Revenue');
    expect(dsl.xLabel).toBe('Month');
    expect(dsl.yLabel).toBe('USD');
    expect(dsl.data).toHaveLength(3);
  });

  it('parses a pie chart', () => {
    const result = parseChartDsl(
      JSON.stringify({type: 'pie', data: [{label: 'A', value: 50}, {label: 'B', value: 50}]}),
    );
    expect(result.ok).toBe(true);
    expect((result as ChartDsl).type).toBe('pie');
  });

  it('strips NaN entries and still succeeds when valid entries remain', () => {
    const result = parseChartDsl(
      JSON.stringify({
        type: 'bar',
        data: [
          {label: 'Good', value: 42},
          {label: 'Bad', value: 'notanumber'},
        ],
      }),
    );
    expect(result.ok).toBe(true);
    const dsl = result as ChartDsl;
    expect(dsl.data).toHaveLength(1);
    expect(dsl.data[0].label).toBe('Good');
  });

  it('handles leading and trailing whitespace in the code string', () => {
    const result = parseChartDsl(
      '  \n' + JSON.stringify({type: 'bar', data: [{label: 'X', value: 1}]}) + '\n  ',
    );
    expect(result.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// parseChartDsl — malformed / streaming fragments
// ---------------------------------------------------------------------------

describe('parseChartDsl — malformed', () => {
  it('returns ParseError for empty string', () => {
    const result = parseChartDsl('');
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBeTruthy();
  });

  it('returns ParseError for incomplete JSON (streaming fragment)', () => {
    const result = parseChartDsl('{"type":"bar","data":[{"label":"Jan",');
    expect(result.ok).toBe(false);
  });

  it('returns ParseError for missing type field', () => {
    const result = parseChartDsl(
      JSON.stringify({data: [{label: 'X', value: 1}]}),
    );
    expect(result.ok).toBe(false);
  });

  it('returns ParseError for unknown type value', () => {
    const result = parseChartDsl(
      JSON.stringify({type: 'scatter', data: [{label: 'X', value: 1}]}),
    );
    expect(result.ok).toBe(false);
  });

  it('returns ParseError for missing data field', () => {
    const result = parseChartDsl(JSON.stringify({type: 'bar'}));
    expect(result.ok).toBe(false);
  });

  it('returns ParseError for empty data array', () => {
    const result = parseChartDsl(JSON.stringify({type: 'bar', data: []}));
    expect(result.ok).toBe(false);
  });

  it('returns ParseError when all data entries have NaN values', () => {
    const result = parseChartDsl(
      JSON.stringify({type: 'bar', data: [{label: 'X', value: 'bad'}]}),
    );
    expect(result.ok).toBe(false);
  });

  it('returns ParseError for a JSON array at top level', () => {
    const result = parseChartDsl('[{"type":"bar"}]');
    expect(result.ok).toBe(false);
  });

  it('returns ParseError when a data value is negative (D2: no silent misrepresentation)', () => {
    const result = parseChartDsl(
      JSON.stringify({type: 'bar', data: [{label: 'A', value: 5}, {label: 'B', value: -3}]}),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('negative');
    }
  });

  it('returns ParseError when any value is negative in a line chart', () => {
    const result = parseChartDsl(
      JSON.stringify({type: 'line', data: [{label: 'X', value: -1}]}),
    );
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// parseTableDsl — valid inputs
// ---------------------------------------------------------------------------

describe('parseTableDsl — valid', () => {
  it('parses a minimal two-column table', () => {
    const result = parseTableDsl(
      `| Name | Value |
|------|-------|
| foo  | 42    |
| bar  | 99    |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.headers).toEqual(['Name', 'Value']);
    expect(dsl.rows).toHaveLength(2);
    expect(dsl.rows[0]).toEqual(['foo', '42']);
    expect(dsl.rows[1]).toEqual(['bar', '99']);
  });

  it('detects left, center, and right alignment', () => {
    const result = parseTableDsl(
      `| Left | Center | Right |
|:-----|:------:|------:|
| a    | b      | c     |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.aligns).toEqual(['left', 'center', 'right']);
  });

  it('pads row cells to header count for short rows', () => {
    const result = parseTableDsl(
      `| A | B | C |
|---|---|---|
| 1 | 2 |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.rows[0]).toEqual(['1', '2', '']);
  });

  it('strips leading and trailing pipes on each row', () => {
    const result = parseTableDsl(
      `| X |
|---|
| v |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.headers).toEqual(['X']);
    expect(dsl.rows[0]).toEqual(['v']);
  });

  it('handles a table with no body rows (streaming: header + align only)', () => {
    const result = parseTableDsl(
      `| Col |
|-----|`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.rows).toHaveLength(0);
  });

  it('trims whitespace from cell content', () => {
    const result = parseTableDsl(
      `|  Name  |  Value  |
|--------|---------|
|  alice |   42    |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.rows[0]).toEqual(['alice', '42']);
  });

  it('preserves escaped pipe characters (\\|) as literal pipe in cells (E4: GFM spec)', () => {
    // GFM spec §4.10: a backslash before | is an escape sequence.
    const result = parseTableDsl(
      `| Expression | Result |
|------------|--------|
| a \\| b    | true   |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    // The cell content should contain a literal pipe character.
    expect(dsl.rows[0][0]).toContain('|');
  });
});

  it('retains terminal \\| as literal pipe (not stripped by a pre-scan regex) (E4: terminal-pipe parity)', () => {
    // A row whose LAST character is an escaped pipe `\|`. In the old
    // implementation a pre-scan regex stripped the trailing `|` before
    // backslash processing, discarding the escaped pipe and producing `a \`
    // instead of `a |`. The new character-walk processes parity FIRST, so
    // the `|` is correctly classified as escaped cell content.
    // The row ends with `|` (the escaped pipe character), so the streaming
    // check does NOT omit it — the row is included with literal pipe content.
    const result = parseTableDsl(
      `| Expression |
|------------|
| a \\|`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.rows).toHaveLength(1);
    expect(dsl.rows[0][0]).toBe('a |'); // literal pipe preserved
  });

  it('retains terminal \\| as literal pipe when row is properly closed', () => {
    // A row that ends with `\||` — the `\|` is an escaped pipe, then another
    // `|` closes the row.
    const result = parseTableDsl(
      `| Expression |
|------------|
| a \\| |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    expect(dsl.rows[0][0]).toBe('a |'); // literal pipe in cell
  });

  it('includes trailing-pipe-free rows (GFM: trailing pipes are optional)', () => {
    // GFM does not require a trailing `|` on table rows. A row without a
    // closing pipe is a valid complete row and must be included.
    const result = parseTableDsl(
      `| A | B |
|---|---|
| 1 | 2 |
| 3 | 4`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    // Both rows — one with trailing pipe, one without — must be present.
    expect(dsl.rows).toHaveLength(2);
    expect(dsl.rows[0]).toEqual(['1', '2']);
    expect(dsl.rows[1]).toEqual(['3', '4']);
  });

  it('treats \\\\| (even backslash run) as delimiter, not escaped pipe (E4: parity)', () => {
    // Two backslashes before a pipe: the first escapes the second (literal \),
    // and the pipe is a column delimiter — NOT an escaped pipe.
    // Source:  | a \\| b |  →  two cells: "a \\" and "b"
    const result = parseTableDsl(
      '| Col1 | Col2 |\n|------|------|\n| a \\\\| b |',
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    // "a \\" should be in the first cell; "b" in the second.
    expect(dsl.rows[0][0]).toContain('\\');
    expect(dsl.rows[0][1]).toBe('b');
  });

  it('stops parsing at first blank line (E4: GFM table termination)', () => {
    // GFM: a blank line ends a table. Only the first table should be parsed.
    const result = parseTableDsl(
      `| A | B |
|---|---|
| 1 | 2 |

| C | D |
|---|---|
| 3 | 4 |`,
    );
    expect(result.ok).toBe(true);
    const dsl = result as TableDsl;
    // Only rows from the first table; the second table after the blank is ignored.
    expect(dsl.rows).toHaveLength(1);
    expect(dsl.rows[0]).toEqual(['1', '2']);
  });

  it('requires alignment row at exactly line 2 (E4: GFM delimiter position)', () => {
    // If a data row appears before the alignment row the whole thing is rejected.
    const result = parseTableDsl(
      `| A |
| data |
|-----|`,
    );
    expect(result.ok).toBe(false);
  });

// ---------------------------------------------------------------------------
// parseTableDsl — malformed / streaming fragments
// ---------------------------------------------------------------------------

describe('parseTableDsl — malformed', () => {
  it('returns ParseError for empty string', () => {
    const result = parseTableDsl('');
    expect(result.ok).toBe(false);
  });

  it('returns ParseError for header-only (no alignment row)', () => {
    const result = parseTableDsl('| Col |');
    expect(result.ok).toBe(false);
  });

  it('returns ParseError when alignment row is missing dashes', () => {
    const result = parseTableDsl(
      `| Col |
| val |
| val2 |`,
    );
    expect(result.ok).toBe(false);
  });

  it('returns ParseError for completely empty content', () => {
    const result = parseTableDsl('   \n  \n  ');
    expect(result.ok).toBe(false);
  });

  it('returns ParseError when alignment row column count differs from header (E4: GFM compliance)', () => {
    // Header has 3 columns, alignment row has 2 — GFM rejects this.
    const result = parseTableDsl(
      `| A | B | C |
|---|---|
| 1 | 2 | 3 |`,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('column');
    }
  });
});
