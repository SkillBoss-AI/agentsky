// @agent/trace-ui-react — FencedChart: SVG bar-chart renderer for ```chart blocks.
//
// Renders fenced ```chart DSL (parsed by parseChartDsl from @agent/trace-store)
// as a native SVG. Zero external dependencies — the SVG is drawn inline.
//
// Supported chart types (this release): bar, line.
// Pie charts fall back to a DataTable-style list for now; extend via PR.
//
// Styling: uses --tk-* CSS custom properties from @agent/trace-theme.
// No Tailwind classes: the package does not configure its own Tailwind build.
// Callers that host Tailwind can wrap and add class names; internals use
// only inline style properties and the token variables.

import {type ReactElement} from 'react';
import type {ChartDsl, ChartDataPoint} from '@agent/trace-store';

// ---------------------------------------------------------------------------
// Token helpers — reference CSS variables from trace-theme
// ---------------------------------------------------------------------------

/** CSS var reference for a trace token key. */
function tv(token: string): string {
  return `var(${token})`;
}

// ---------------------------------------------------------------------------
// Layout constants
// ---------------------------------------------------------------------------

const SVG_W = 540;
const SVG_H = 260;
const PAD_LEFT = 44;   // room for y-axis labels
const PAD_RIGHT = 12;
const PAD_TOP = 32;    // room for chart title and top gap
const PAD_BOTTOM = 40; // room for x-axis labels

const CHART_W = SVG_W - PAD_LEFT - PAD_RIGHT;
const CHART_H = SVG_H - PAD_TOP - PAD_BOTTOM;

// No font-family constant — SVG text inherits from the surrounding document
// so the host's established font pair is not overridden.

// ---------------------------------------------------------------------------
// Y-axis helpers
// ---------------------------------------------------------------------------

function niceMax(values: number[]): number {
  const max = Math.max(...values);
  if (max <= 0) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(max)));
  const normalized = max / magnitude;
  const ceil = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return ceil * magnitude;
}

function yTicks(max: number): number[] {
  const step = max / 4;
  return [0, step, step * 2, step * 3, max];
}

/**
 * Format a number for axis-tick and table display.
 *
 * Uses K/M suffixes for large values. For non-integer values at any scale,
 * preserves enough significant figures so that no two distinct tick values
 * format to the same string (D2: no silent misrepresentation of data).
 *
 * Examples:
 *   0 → "0", 0.5 → "0.50", 0.000001 → "0.0000010" (2 sig figs via toPrecision),
 *   1.5 → "1.500", 12.3 → "12.30", 123.4 → "123.4",
 *   1500 → "1.5K", 2000000 → "2.0M".
 */
function formatNumber(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  // Exact integers: no trailing decimal.
  if (Number.isInteger(n)) return String(n);
  // Non-integer: scale precision to the magnitude so labels are distinct.
  if (Math.abs(n) >= 100) return n.toFixed(1);  // 123.4 → "123.4"
  if (Math.abs(n) >= 10) return n.toFixed(2);   // 12.30 → "12.30"
  if (Math.abs(n) >= 1) return n.toFixed(3);    // 1.500 → "1.500"
  // Sub-1: toPrecision(2) guarantees 2 significant figures at any scale,
  // avoiding the truncation to "0.000000" that a fixed decimal cap causes.
  return n.toPrecision(2);
}

// ---------------------------------------------------------------------------
// Bar chart
// ---------------------------------------------------------------------------

function BarChart({data, xLabel, yLabel, title}: {
  data: readonly ChartDataPoint[];
  xLabel?: string;
  yLabel?: string;
  title?: string;
}): ReactElement {
  const values = data.map((d) => d.value);
  const max = niceMax(values);
  const ticks = yTicks(max);

  const barW = Math.max(4, Math.floor((CHART_W / data.length) * 0.65));
  const gap = CHART_W / data.length;

  const barFill = tv('--tk-accent');
  const gridStroke = tv('--tk-line');
  const textColor = tv('--tk-text-3');
  const labelColor = tv('--tk-text-2');

  return (
    <svg
      viewBox={`0 0 ${SVG_W} ${SVG_H}`}
      width="100%"
      style={{display: 'block', overflow: 'visible'}}
      role="img"
      aria-label={title ?? 'Bar chart'}
    >
      {/* Title */}
      {title && (
        <text
          x={SVG_W / 2}
          y={14}
          textAnchor="middle"
          style={{fontSize: "var(--tk-text-meta)", fontWeight: "var(--tk-weight-semibold)", fill: labelColor}}
        >
          {title}
        </text>
      )}

      {/* Y-axis label */}
      {yLabel && (
        <text
          transform={`translate(10, ${PAD_TOP + CHART_H / 2}) rotate(-90)`}
          textAnchor="middle"
          style={{fontSize: "var(--tk-text-caption)", fill: textColor}}
        >
          {yLabel}
        </text>
      )}

      {/* X-axis label */}
      {xLabel && (
        <text
          x={PAD_LEFT + CHART_W / 2}
          y={SVG_H - 4}
          textAnchor="middle"
          style={{fontSize: "var(--tk-text-caption)", fill: textColor}}
        >
          {xLabel}
        </text>
      )}

      {/* Y grid lines and tick labels */}
      {ticks.map((tick) => {
        const y = PAD_TOP + CHART_H - (tick / max) * CHART_H;
        return (
          <g key={tick}>
            <line
              x1={PAD_LEFT}
              x2={PAD_LEFT + CHART_W}
              y1={y}
              y2={y}
              stroke={gridStroke}
              strokeWidth={1}
            />
            <text
              x={PAD_LEFT - 4}
              y={y + 3}
              textAnchor="end"
              style={{fontSize: "var(--tk-text-caption)", fill: textColor, fontVariantNumeric: 'tabular-nums'}}
            >
              {formatNumber(tick)}
            </text>
          </g>
        );
      })}

      {/* Bars and x-axis labels */}
      {data.map((point, i) => {
        // barH of zero renders as zero height — accurate for zero values.
        // A 1px minimum would misrepresent zero as positive.
        const barH = (point.value / max) * CHART_H;
        const x = PAD_LEFT + i * gap + (gap - barW) / 2;
        const y = PAD_TOP + CHART_H - barH;
        const labelX = PAD_LEFT + i * gap + gap / 2;
        return (
          <g key={i}>
            <rect
              x={x}
              y={y}
              width={barW}
              height={barH}
              fill={barFill}
              rx={2}
              aria-label={`${point.label}: ${point.value}`}
            />
            <text
              x={labelX}
              y={PAD_TOP + CHART_H + 14}
              textAnchor="middle"
              style={{fontSize: "var(--tk-text-caption)", fill: labelColor}}
            >
              {point.label.length > 8 ? `${point.label.slice(0, 7)}…` : point.label}
            </text>
          </g>
        );
      })}

      {/* X-axis baseline */}
      <line
        x1={PAD_LEFT}
        x2={PAD_LEFT + CHART_W}
        y1={PAD_TOP + CHART_H}
        y2={PAD_TOP + CHART_H}
        stroke={gridStroke}
        strokeWidth={1.5}
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Line chart
// ---------------------------------------------------------------------------

function LineChart({data, xLabel, yLabel, title}: {
  data: readonly ChartDataPoint[];
  xLabel?: string;
  yLabel?: string;
  title?: string;
}): ReactElement {
  const values = data.map((d) => d.value);
  const max = niceMax(values);
  const ticks = yTicks(max);

  const stepX = data.length > 1 ? CHART_W / (data.length - 1) : CHART_W;

  const lineStroke = tv('--tk-accent');
  const dotFill = tv('--tk-accent');
  const gridStroke = tv('--tk-line');
  const textColor = tv('--tk-text-3');
  const labelColor = tv('--tk-text-2');

  const points = data
    .map((d, i) => {
      const x = PAD_LEFT + i * stepX;
      const y = PAD_TOP + CHART_H - (d.value / max) * CHART_H;
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${SVG_W} ${SVG_H}`}
      width="100%"
      style={{display: 'block', overflow: 'visible'}}
      role="img"
      aria-label={title ?? 'Line chart'}
    >
      {title && (
        <text
          x={SVG_W / 2}
          y={14}
          textAnchor="middle"
          style={{fontSize: "var(--tk-text-meta)", fontWeight: "var(--tk-weight-semibold)", fill: labelColor}}
        >
          {title}
        </text>
      )}
      {yLabel && (
        <text
          transform={`translate(10, ${PAD_TOP + CHART_H / 2}) rotate(-90)`}
          textAnchor="middle"
          style={{fontSize: "var(--tk-text-caption)", fill: textColor}}
        >
          {yLabel}
        </text>
      )}
      {xLabel && (
        <text
          x={PAD_LEFT + CHART_W / 2}
          y={SVG_H - 4}
          textAnchor="middle"
          style={{fontSize: "var(--tk-text-caption)", fill: textColor}}
        >
          {xLabel}
        </text>
      )}
      {ticks.map((tick) => {
        const y = PAD_TOP + CHART_H - (tick / max) * CHART_H;
        return (
          <g key={tick}>
            <line x1={PAD_LEFT} x2={PAD_LEFT + CHART_W} y1={y} y2={y} stroke={gridStroke} strokeWidth={1} />
            <text
              x={PAD_LEFT - 4}
              y={y + 3}
              textAnchor="end"
              style={{fontSize: "var(--tk-text-caption)", fill: textColor, fontVariantNumeric: 'tabular-nums'}}
            >
              {formatNumber(tick)}
            </text>
          </g>
        );
      })}
      <polyline points={points} fill="none" stroke={lineStroke} strokeWidth={2} strokeLinejoin="round" />
      {data.map((d, i) => {
        const x = PAD_LEFT + i * stepX;
        const y = PAD_TOP + CHART_H - (d.value / max) * CHART_H;
        return (
          <g key={i}>
            <circle cx={x} cy={y} r={3} fill={dotFill} aria-label={`${d.label}: ${d.value}`} />
            <text
              x={x}
              y={PAD_TOP + CHART_H + 14}
              textAnchor="middle"
              style={{fontSize: "var(--tk-text-caption)", fill: labelColor}}
            >
              {d.label.length > 8 ? `${d.label.slice(0, 7)}…` : d.label}
            </text>
          </g>
        );
      })}
      <line
        x1={PAD_LEFT}
        x2={PAD_LEFT + CHART_W}
        y1={PAD_TOP + CHART_H}
        y2={PAD_TOP + CHART_H}
        stroke={gridStroke}
        strokeWidth={1.5}
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Pie fallback (tabular list — no SVG pie math in this release)
// ---------------------------------------------------------------------------

function PieFallback({data, title}: {data: readonly ChartDataPoint[]; title?: string}): ReactElement {
  const total = data.reduce((s, d) => s + d.value, 0);
  const textColor = tv('--tk-text');
  const mutedColor = tv('--tk-text-3');
  const lineColor = tv('--tk-line');
  const accentColor = tv('--tk-accent');
  return (
    <div role="img" aria-label={title ?? 'Pie chart'} style={{fontSize: "var(--tk-text-meta)"}}>
      {title && (
        <div style={{fontWeight: "var(--tk-weight-semibold)", marginBottom: "var(--tk-pad-sm)", color: textColor}}>{title}</div>
      )}
      <table style={{borderCollapse: 'collapse', width: '100%'}}>
        <thead>
          <tr>
            <th style={{textAlign: 'left', padding: "var(--tk-pad-xs) var(--tk-pad-sm) var(--tk-pad-xs) 0", borderBottom: `1px solid ${lineColor}`, color: mutedColor, fontWeight: "var(--tk-weight-medium)"}}>Label</th>
            <th style={{textAlign: 'right', padding: "var(--tk-pad-xs) 0 var(--tk-pad-xs) var(--tk-pad-sm)", borderBottom: `1px solid ${lineColor}`, color: mutedColor, fontWeight: "var(--tk-weight-medium)", fontVariantNumeric: 'tabular-nums'}}>Value</th>
            <th style={{textAlign: 'right', padding: "var(--tk-pad-xs) 0 var(--tk-pad-xs) var(--tk-pad-sm)", borderBottom: `1px solid ${lineColor}`, color: mutedColor, fontWeight: "var(--tk-weight-medium)"}}>Share</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d, i) => (
            <tr key={i}>
              <td style={{padding: "var(--tk-pad-xs) var(--tk-pad-sm) var(--tk-pad-xs) 0", color: textColor}}>{d.label}</td>
              <td style={{textAlign: 'right', padding: "var(--tk-pad-xs) 0 var(--tk-pad-xs) var(--tk-pad-sm)", fontVariantNumeric: 'tabular-nums', color: accentColor}}>{formatNumber(d.value)}</td>
              <td style={{textAlign: 'right', padding: "var(--tk-pad-xs) 0 var(--tk-pad-xs) var(--tk-pad-sm)", color: mutedColor}}>{total > 0 ? `${((d.value / total) * 100).toFixed(1)}%` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Public component
// ---------------------------------------------------------------------------

export type FencedChartProps = {
  /** Parsed chart DSL. Must have ok=true (callers check before rendering). */
  dsl: ChartDsl;
  /** Optional wrapper class name applied to the outer div. */
  className?: string;
};

/**
 * FencedChart — renders a parsed ChartDsl as an SVG chart.
 *
 * Usage within a fenced-block renderer (once PR #662 merges):
 *   import { parseChartDsl } from '@agent/trace-store';
 *   import { FencedChart } from '@agent/trace-ui-react';
 *   const dsl = parseChartDsl(code);
 *   if (dsl.ok) return <FencedChart dsl={dsl} />;
 */
export function FencedChart({dsl, className}: FencedChartProps): ReactElement {
  const borderColor = tv('--tk-line');
  const bgColor = tv('--tk-surface');

  const content =
    dsl.type === 'bar' ? (
      <BarChart data={dsl.data} xLabel={dsl.xLabel} yLabel={dsl.yLabel} title={dsl.title} />
    ) : dsl.type === 'line' ? (
      <LineChart data={dsl.data} xLabel={dsl.xLabel} yLabel={dsl.yLabel} title={dsl.title} />
    ) : (
      <PieFallback data={dsl.data} title={dsl.title} />
    );

  return (
    <div
      className={className}
      style={{
        border: `1px solid ${borderColor}`,
        borderRadius: "var(--tk-radius-control)",
        padding: "var(--tk-pad-md) var(--tk-pad-lg)",
        background: bgColor,
        overflowX: 'auto',
      }}
    >
      {content}
    </div>
  );
}
