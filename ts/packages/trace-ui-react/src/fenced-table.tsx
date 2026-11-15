// @agent/trace-ui-react — DataTable: table renderer for ```table blocks.
//
// Renders fenced ```table DSL (parsed by parseTableDsl from @agent/trace-store)
// as a responsive HTML table. Zero external dependencies.
//
// Design:
// - Numeric cells use tabular-nums for aligned columns.
// - Wide tables scroll horizontally within an overflow-x:auto wrapper;
//   the page body never scrolls horizontally.
// - Alignment (left / center / right) from the GFM alignment row.
// - Uses --tk-* CSS custom properties from @agent/trace-theme.

import {type ReactElement} from 'react';
import type {TableDsl, TableAlign} from '@agent/trace-store';

function tv(token: string): string {
  return `var(${token})`;
}

/** True when every non-empty cell in a column looks numeric. */
function isNumericColumn(rows: readonly (readonly string[])[], colIndex: number): boolean {
  const nonEmpty = rows.map((r) => r[colIndex] ?? '').filter((c) => c !== '');
  if (nonEmpty.length === 0) return false;
  return nonEmpty.every((c) => !isNaN(Number(c.replace(/[,%$€£¥]/g, ''))));
}

function textAlign(align: TableAlign, isNumeric: boolean): 'left' | 'center' | 'right' {
  if (align === 'center') return 'center';
  if (align === 'right') return 'right';
  // Auto-right-align numeric columns that have explicit 'left' or default alignment.
  return isNumeric ? 'right' : 'left';
}

export type DataTableProps = {
  /** Parsed table DSL. Must have ok=true. */
  dsl: TableDsl;
  /** Optional wrapper class name. */
  className?: string;
};

/**
 * DataTable — renders a parsed TableDsl as a responsive HTML table.
 *
 * Usage within a fenced-block renderer (once PR #662 merges):
 *   import { parseTableDsl } from '@agent/trace-store';
 *   import { DataTable } from '@agent/trace-ui-react';
 *   const dsl = parseTableDsl(code);
 *   if (dsl.ok) return <DataTable dsl={dsl} />;
 */
export function DataTable({dsl, className}: DataTableProps): ReactElement {
  const {headers, aligns, rows} = dsl;

  const numericCols = headers.map((_, i) => isNumericColumn(rows, i));

  const borderColor = tv('--tk-line');
  const bgColor = tv('--tk-surface');
  const headerBg = tv('--tk-inset');
  const headerText = tv('--tk-text-2');
  const cellText = tv('--tk-text');
  const altRowBg = tv('--tk-canvas');
  return (
    <div
      className={className}
      style={{
        border: `1px solid ${borderColor}`,
        borderRadius: "var(--tk-radius-control)",
        background: bgColor,
        overflowX: 'auto',
        maxWidth: '100%',
      }}
    >
      <table
        role="table"
        style={{
          borderCollapse: 'collapse',
          width: '100%',
          // No font-family: inherit host font pair; only specify size and color.
          fontSize: "var(--tk-text-ui)",
          lineHeight: "var(--tk-text-ui-lh)",
          color: cellText,
        }}
      >
        <thead>
          <tr>
            {headers.map((h, i) => {
              const align = textAlign(aligns[i] ?? 'left', numericCols[i]);
              return (
                <th
                  key={i}
                  scope="col"
                  style={{
                    textAlign: align,
                    padding: "var(--tk-pad-sm) var(--tk-pad-md)",
                    background: headerBg,
                    color: headerText,
                    fontWeight: "var(--tk-weight-medium)",
                    fontSize: "var(--tk-text-caption)",
                    letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                    borderBottom: `1px solid ${borderColor}`,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {h}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr
              key={ri}
              style={{background: ri % 2 === 1 ? altRowBg : 'transparent'}}
            >
              {headers.map((_, ci) => {
                const cell = row[ci] ?? '';
                const align = textAlign(aligns[ci] ?? 'left', numericCols[ci]);
                const isNum = numericCols[ci];
                return (
                  <td
                    key={ci}
                    style={{
                      textAlign: align,
                      padding: "var(--tk-pad-sm) var(--tk-pad-md)",
                      borderBottom: ri < rows.length - 1 ? `1px solid ${borderColor}` : undefined,
                      fontVariantNumeric: isNum ? 'tabular-nums' : undefined,
                    }}
                  >
                    {cell}
                  </td>
                );
              })}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={headers.length}
                style={{
                  padding: "var(--tk-pad-lg) var(--tk-pad-md)",
                  textAlign: 'center',
                  color: headerText,
                  fontStyle: 'italic',
                }}
              >
                No data
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
