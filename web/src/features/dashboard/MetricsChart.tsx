/**
 * Memory Usage Chart component.
 *
 * Story 12.5: Dashboard Time-Series Charts
 * Task 2: Create MetricsChart component + tests (AC: 1, 2, 4, 5)
 *
 * Displays API and Game memory usage over time.
 * Supports two chart types:
 * - Line chart: dual lines for API and Game memory
 * - Stacked area: shows combined total with individual area colors
 *
 * Features:
 * - Uses Catppuccin theme colors via CSS variables
 * - Handles null game memory values with gaps (AC: 4)
 * - Shows tooltip with timestamp and exact values (AC: 5)
 * - Toggle between line and stacked area views
 * - Plots on a true time scale, so gaps in collection show as wide as they were
 * - Names the latest, lowest and highest values for screen readers
 */

import { memo, useMemo, useState } from 'react';
import {
  LineChart,
  AreaChart,
  Line,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  type DotItemDotProps,
  type DotType,
} from 'recharts';
import { AreaChart as AreaChartIcon, LineChart as LineChartIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMemoryAdaptive, isValidNumeric } from '@/lib/numeric-utils';
import type { MetricsSnapshot } from '@/api/types';

/** Chart display type */
export type ChartType = 'line' | 'stacked';

/** Custom tooltip props - matches what Recharts passes to content function */
interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    dataKey?: string;
    name?: string;
    value?: number | null;
    color?: string;
  }>;
  label?: string | number;
  /** Whether to show total (for stacked area chart) */
  showTotal?: boolean;
}

export interface MetricsChartProps {
  /** Array of metrics snapshots to display */
  data: MetricsSnapshot[];
  /** Height of the chart in pixels (default: 300) */
  height?: number;
}

// Catppuccin colors with inline fallbacks for CSS variable access
// In Recharts, we need to provide inline styles since CSS variables don't work directly
const CHART_COLORS = {
  // Catppuccin Mocha blue for API memory
  api: 'var(--chart-2, #89dceb)',
  // Catppuccin Mocha green for Game memory
  game: 'var(--chart-3, #a6e3a1)',
  // Muted foreground for axis text
  axis: 'var(--muted-foreground, #a6adc8)',
  // Card background for tooltip
  tooltipBg: 'var(--card, #1e1e2e)',
  // Border for tooltip
  tooltipBorder: 'var(--border, #313244)',
};

const AXIS_TICK = { fill: CHART_COLORS.axis, fontSize: 12 };
const AXIS_LINE = { stroke: CHART_COLORS.axis };
const CHART_MARGIN = { top: 5, right: 20, bottom: 5, left: 0 };
const LEGEND_STYLE = { fontSize: 12 };
const ACTIVE_DOT = { r: 4, strokeWidth: 0 };

/** One snapshot as plotted: epoch milliseconds and the two memory series */
interface ChartPoint {
  time: number;
  apiMemoryMb: number;
  gameMemoryMb: number | null;
}

type MemoryKey = 'apiMemoryMb' | 'gameMemoryMb';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Distances between X-axis ticks, shortest first */
const TIME_STEPS = [
  ...[1, 2, 5, 10, 15, 30].map((minutes) => minutes * MINUTE),
  ...[1, 2, 3, 6, 12, 24].map((hours) => hours * HOUR),
];
const MAX_TIME_TICKS = 7;

/**
 * Format a time (epoch milliseconds or ISO 8601) for X-axis ticks: the time of day, after
 * the date when showDate is set. Returns '' when it is not a valid time.
 */
export function formatAxisTime(timestamp: number | string, showDate = false): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return showDate
    ? date.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Format a time (epoch milliseconds or ISO 8601) for the tooltip label.
 * Shows full date and time for precision.
 */
export function formatTooltipTime(timestamp: number | string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return 'Unknown time';
  }
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * X-axis ticks on round local times between two times (epoch milliseconds), or the first
 * time alone when no round time lies between them.
 */
export function getTimeTicks(min: number, max: number): number[] {
  const step =
    TIME_STEPS.find((candidate) => (max - min) / candidate < MAX_TIME_TICKS) ??
    Math.ceil((max - min) / DAY / MAX_TIME_TICKS) * DAY;
  const offset = new Date(min).getTimezoneOffset() * MINUTE;
  const ticks: number[] = [];
  for (let tick = Math.ceil((min - offset) / step) * step + offset; tick <= max; tick += step) {
    ticks.push(tick);
  }
  return ticks.length > 0 ? ticks : [min];
}

/**
 * Y-axis ticks from 0 to at least maxMb, on round values in the unit the labels use
 * (GB from 1024 MB up, as formatMemoryAdaptive).
 */
export function getMemoryTicks(maxMb: number): number[] {
  const unit = maxMb >= 1024 ? 1024 : 1;
  const target = Math.max(maxMb / unit, 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = ([1, 2, 2.5, 5].find((n) => n * magnitude >= target) ?? 10) * magnitude;
  const count = Math.ceil(Math.max(maxMb / unit, 1) / step);
  return Array.from({ length: count + 1 }, (_, i) => i * step * unit);
}

/** Format a Y-axis tick, in GB when the axis reaches 1024 MB. */
export function formatMemoryTick(mb: number, axisMaxMb: number): string {
  return axisMaxMb >= 1024 ? `${Number((mb / 1024).toFixed(2))} GB` : `${Number(mb.toFixed(2))} MB`;
}

/**
 * Times of the points whose neighbors have no value for the series. No line reaches
 * them, so they are only visible as dots.
 */
export function getIsolatedTimes(points: ChartPoint[], key: MemoryKey): Set<number> {
  return new Set(
    points
      .filter(
        (point, i) =>
          point[key] !== null && (points[i - 1]?.[key] ?? points[i + 1]?.[key] ?? null) === null
      )
      .map((point) => point.time)
  );
}

/** Dots for the isolated points of a series, or false when it has none. */
function isolatedDots(points: ChartPoint[], key: MemoryKey, color: string): DotType {
  const isolated = getIsolatedTimes(points, key);
  if (isolated.size === 0) {
    return false;
  }
  return ({ cx, cy, payload, index }: DotItemDotProps) =>
    isolated.has((payload as ChartPoint).time) ? (
      <circle key={index} cx={cx} cy={cy} r={3} fill={color} data-testid={`${key}-dot`} />
    ) : (
      <g key={index} />
    );
}

function describeSeries(name: string, values: Array<number | null>): string {
  const valid = values.filter(isValidNumeric);
  if (valid.length === 0) {
    return `${name}: no data.`;
  }
  const latest = values[values.length - 1];
  return (
    `${name}: latest ${isValidNumeric(latest) ? formatMemoryAdaptive(latest) : 'not running'}, ` +
    `minimum ${formatMemoryAdaptive(Math.min(...valid))}, ` +
    `maximum ${formatMemoryAdaptive(Math.max(...valid))}.`
  );
}

/** Describe the chart in words, for screen readers. */
function describeChart(points: ChartPoint[]): string {
  return [
    `Memory usage from ${formatTooltipTime(points[0].time)}`,
    `to ${formatTooltipTime(points[points.length - 1].time)}.`,
    describeSeries(
      'API',
      points.map((point) => point.apiMemoryMb)
    ),
    describeSeries(
      'Game',
      points.map((point) => point.gameMemoryMb)
    ),
  ].join(' ');
}

/**
 * Custom tooltip component for the chart (AC: 5).
 * Shows timestamp and exact values for both API and Game memory.
 * When showTotal is true (stacked area mode), also displays the combined total.
 */
export function CustomTooltip({ active, payload, label, showTotal }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  // Calculate total for stacked area mode
  const total = showTotal ? payload.reduce((sum, entry) => sum + (entry.value ?? 0), 0) : null;

  return (
    <div className="rounded-lg border bg-card px-3 py-2 shadow-md" data-testid="chart-tooltip">
      <p className="mb-1 text-xs text-muted-foreground">{formatTooltipTime(label ?? '')}</p>
      {payload.map((entry) => (
        <p key={entry.dataKey} className="text-sm" style={{ color: entry.color }}>
          {entry.name}: {formatMemoryAdaptive(entry.value)}
        </p>
      ))}
      {showTotal && total !== null && (
        <p className="mt-1 border-t border-border pt-1 text-sm font-medium text-foreground">
          Total: {formatMemoryAdaptive(total)}
        </p>
      )}
    </div>
  );
}

const CHART_TYPE_BUTTON =
  'inline-flex items-center justify-center rounded p-1.5 transition-colors max-lg:min-h-11 max-lg:min-w-11 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50';

/**
 * Chart type toggle button component.
 */
function ChartTypeToggle({
  chartType,
  onChange,
}: {
  chartType: ChartType;
  onChange: (type: ChartType) => void;
}) {
  return (
    <div
      className="flex gap-1"
      role="group"
      aria-label="Chart type selector"
      data-testid="chart-type-toggle"
    >
      <button
        type="button"
        onClick={() => onChange('line')}
        className={cn(
          CHART_TYPE_BUTTON,
          chartType === 'line'
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted text-muted-foreground hover:bg-muted/80'
        )}
        aria-pressed={chartType === 'line'}
        aria-label="Line chart"
        title="Line chart"
        data-testid="chart-type-line"
      >
        <LineChartIcon className="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => onChange('stacked')}
        className={cn(
          CHART_TYPE_BUTTON,
          chartType === 'stacked'
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted text-muted-foreground hover:bg-muted/80'
        )}
        aria-pressed={chartType === 'stacked'}
        aria-label="Stacked area chart"
        title="Stacked area chart"
        data-testid="chart-type-stacked"
      >
        <AreaChartIcon className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/** The plotted points with everything derived from them, for both chart types */
function buildChartModel(data: MetricsSnapshot[]) {
  const points: ChartPoint[] = data
    .map(({ timestamp, apiMemoryMb, gameMemoryMb }) => ({
      time: new Date(timestamp).getTime(),
      apiMemoryMb,
      gameMemoryMb,
    }))
    .filter((point) => !Number.isNaN(point.time));
  if (points.length === 0) {
    return undefined;
  }

  const start = points[0].time;
  const end = points[points.length - 1].time;
  const spansDays = new Date(start).toDateString() !== new Date(end).toDateString();

  return {
    points,
    summary: describeChart(points),
    xAxis: {
      dataKey: 'time',
      type: 'number' as const,
      scale: 'time' as const,
      domain: ['dataMin', 'dataMax'] as ['dataMin', 'dataMax'],
      ticks: getTimeTicks(start, end),
      tickFormatter: (time: number) => formatAxisTime(time, spansDays),
      minTickGap: 16,
      tick: AXIS_TICK,
      tickLine: AXIS_LINE,
      axisLine: AXIS_LINE,
    },
    apiDot: isolatedDots(points, 'apiMemoryMb', CHART_COLORS.api),
    gameDot: isolatedDots(points, 'gameMemoryMb', CHART_COLORS.game),
  };
}

type ChartModel = NonNullable<ReturnType<typeof buildChartModel>>;

/** Y-axis props for an axis that has to reach the highest of these values. */
function buildYAxis(values: number[]) {
  const ticks = getMemoryTicks(Math.max(...values));
  const axisMax = ticks[ticks.length - 1];
  return {
    domain: [0, axisMax] as [number, number],
    ticks,
    tickFormatter: (mb: number) => formatMemoryTick(mb, axisMax),
    width: 64,
    tick: AXIS_TICK,
    tickLine: AXIS_LINE,
    axisLine: AXIS_LINE,
  };
}

function renderLineChart({ points, summary, xAxis, apiDot, gameDot }: ChartModel) {
  const yAxis = buildYAxis(points.flatMap((p) => [p.apiMemoryMb, p.gameMemoryMb ?? 0]));
  return (
    <LineChart data={points} margin={CHART_MARGIN} role="img" aria-label={summary}>
      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
      <XAxis {...xAxis} />
      <YAxis {...yAxis} />
      <Tooltip content={<CustomTooltip showTotal={false} />} />
      <Legend wrapperStyle={LEGEND_STYLE} iconType="plainline" />
      <Line
        type="monotone"
        dataKey="apiMemoryMb"
        name="API"
        stroke={CHART_COLORS.api}
        strokeWidth={2}
        dot={apiDot}
        activeDot={ACTIVE_DOT}
        isAnimationActive={false}
      />
      {/* Dashed, so the lines differ by more than color */}
      <Line
        type="monotone"
        dataKey="gameMemoryMb"
        name="Game"
        stroke={CHART_COLORS.game}
        strokeWidth={2}
        strokeDasharray="5 3"
        dot={gameDot}
        activeDot={ACTIVE_DOT}
        connectNulls={false}
        isAnimationActive={false}
      />
    </LineChart>
  );
}

function renderStackedChart({ points, summary, xAxis, apiDot, gameDot }: ChartModel) {
  const yAxis = buildYAxis(points.map((p) => p.apiMemoryMb + (p.gameMemoryMb ?? 0)));
  return (
    <AreaChart data={points} margin={CHART_MARGIN} role="img" aria-label={summary}>
      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
      <XAxis {...xAxis} />
      <YAxis {...yAxis} />
      <Tooltip content={<CustomTooltip showTotal={true} />} />
      <Legend wrapperStyle={LEGEND_STYLE} iconType="rect" />
      <Area
        type="monotone"
        dataKey="apiMemoryMb"
        name="API"
        stackId="1"
        stroke={CHART_COLORS.api}
        fill={CHART_COLORS.api}
        fillOpacity={0.6}
        dot={apiDot}
        isAnimationActive={false}
      />
      <Area
        type="monotone"
        dataKey="gameMemoryMb"
        name="Game"
        stackId="1"
        stroke={CHART_COLORS.game}
        fill={CHART_COLORS.game}
        fillOpacity={0.6}
        dot={gameDot}
        connectNulls={false}
        isAnimationActive={false}
      />
    </AreaChart>
  );
}

/**
 * Memory Usage Chart component.
 *
 * Renders memory usage over time with two view modes:
 * - Line chart: dual lines for API and Game memory
 * - Stacked area: shows combined total with individual areas
 *
 * Features:
 * - API memory shown in cyan/sky (chart-2)
 * - Game memory shown in green (chart-3)
 * - Null game memory values create gaps (AC: 4)
 * - Toggle between line and stacked area views
 *
 * Uses ResponsiveContainer for responsive sizing in production,
 * but tests should provide fixed dimensions for JSDOM compatibility.
 *
 * @example
 * ```tsx
 * function Dashboard() {
 *   const { data } = useMetricsHistory(60);
 *   return <MetricsChart data={data?.data?.metrics ?? []} />;
 * }
 * ```
 */
export const MetricsChart = memo(function MetricsChart({ data, height = 300 }: MetricsChartProps) {
  const [chartType, setChartType] = useState<ChartType>('line');

  // What both chart types share; undefined when there is nothing to plot
  const model = useMemo(() => buildChartModel(data), [data]);

  // Empty state - show message instead of empty chart
  if (!model) {
    return (
      <div
        className="flex items-center justify-center text-muted-foreground"
        style={{ height }}
        data-testid="metrics-chart-empty"
      >
        No metrics data available
      </div>
    );
  }

  return (
    <div data-testid="metrics-chart">
      <div className="mb-2 flex justify-end">
        <ChartTypeToggle chartType={chartType} onChange={setChartType} />
      </div>
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer width="100%" height="100%">
          {chartType === 'line' ? renderLineChart(model) : renderStackedChart(model)}
        </ResponsiveContainer>
      </div>
    </div>
  );
});
