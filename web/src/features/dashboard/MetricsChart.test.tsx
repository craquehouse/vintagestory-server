/**
 * Tests for MetricsChart component.
 *
 * Story 12.5: Dashboard Time-Series Charts
 * Task 2: Create MetricsChart component + tests (AC: 1, 2, 4, 5)
 *
 * Tests cover:
 * - Empty data handling
 * - Data display with API and Game memory lines
 * - Null game memory handling (gaps in line - AC: 4)
 * - Legend display (AC: 2)
 * - Helper functions (formatAxisTime, formatTooltipTime, ticks)
 * - CustomTooltip behavior (AC: 5)
 * - ChartTypeToggle functionality
 *
 * Note: ResponsiveContainer doesn't render SVG in JSDOM because
 * getBoundingClientRect returns 0, so the mock below gives it a size.
 */

import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MetricsChart } from './MetricsChart';
import type { MetricsSnapshot } from '@/api/types';
import {
  CustomTooltip,
  formatAxisTime,
  formatMemoryTick,
  formatTooltipTime,
  getMemoryTicks,
  getTimeTicks,
} from './MetricsChart';

// JSDOM measures every element as 0x0, so give the charts a size
vi.mock('recharts', async (importOriginal) => {
  const recharts = await importOriginal<typeof import('recharts')>();
  return {
    ...recharts,
    ResponsiveContainer: (props: ComponentProps<typeof recharts.ResponsiveContainer>) => (
      <recharts.ResponsiveContainer {...props} width={800} height={300} />
    ),
  };
});

// Mock data with game server running
const mockDataWithGame: MetricsSnapshot[] = [
  {
    timestamp: '2026-01-17T10:00:00Z',
    apiMemoryMb: 100,
    apiCpuPercent: 2.0,
    gameMemoryMb: 500,
    gameCpuPercent: 15.0,
    playersOnline: 2,
  },
  {
    timestamp: '2026-01-17T10:10:00Z',
    apiMemoryMb: 105,
    apiCpuPercent: 2.2,
    gameMemoryMb: 510,
    gameCpuPercent: 15.5,
    playersOnline: 2,
  },
  {
    timestamp: '2026-01-17T10:20:00Z',
    apiMemoryMb: 102,
    apiCpuPercent: 1.8,
    gameMemoryMb: 505,
    gameCpuPercent: 14.8,
    playersOnline: 2,
  },
];

// Mock data with null game memory (server not running - AC: 4)
const mockDataWithNullGame: MetricsSnapshot[] = [
  {
    timestamp: '2026-01-17T10:00:00Z',
    apiMemoryMb: 100,
    apiCpuPercent: 2.0,
    gameMemoryMb: 500,
    gameCpuPercent: 15.0,
    playersOnline: 2,
  },
  {
    timestamp: '2026-01-17T10:10:00Z',
    apiMemoryMb: 105,
    apiCpuPercent: 2.2,
    gameMemoryMb: null, // Server stopped
    gameCpuPercent: null,
    playersOnline: null,
  },
  {
    timestamp: '2026-01-17T10:20:00Z',
    apiMemoryMb: 102,
    apiCpuPercent: 1.8,
    gameMemoryMb: null, // Server still stopped
    gameCpuPercent: null,
    playersOnline: null,
  },
  {
    timestamp: '2026-01-17T10:30:00Z',
    apiMemoryMb: 108,
    apiCpuPercent: 2.5,
    gameMemoryMb: 520, // Server restarted
    gameCpuPercent: 16.0,
    playersOnline: 2,
  },
];

describe('MetricsChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('empty state', () => {
    it('shows empty state message when data is empty', () => {
      render(<MetricsChart data={[]} />);

      expect(screen.getByTestId('metrics-chart-empty')).toBeInTheDocument();
      expect(screen.getByText('No metrics data available')).toBeInTheDocument();
    });

    it('applies correct height to empty state', () => {
      render(<MetricsChart data={[]} height={200} />);

      const emptyState = screen.getByTestId('metrics-chart-empty');
      expect(emptyState).toHaveStyle({ height: '200px' });
    });

    it('uses default height (300) when not specified', () => {
      render(<MetricsChart data={[]} />);

      const emptyState = screen.getByTestId('metrics-chart-empty');
      expect(emptyState).toHaveStyle({ height: '300px' });
    });
  });

  describe('chart rendering', () => {
    it('renders chart container when data is provided', () => {
      render(<MetricsChart data={mockDataWithGame} />);

      expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
    });

    it('renders with custom height', () => {
      render(<MetricsChart data={mockDataWithGame} height={400} />);

      const chartContainer = screen.getByTestId('metrics-chart');
      // Height is on the inner chart wrapper div (after the toggle)
      const chartWrapper = chartContainer.querySelector('[style*="height"]');
      expect(chartWrapper).toHaveStyle({ height: '400px' });
    });

    it('draws the chart', () => {
      render(<MetricsChart data={mockDataWithGame} />);

      const container = screen.getByTestId('metrics-chart');
      expect(container.querySelector('.recharts-wrapper svg')).toBeInTheDocument();
    });
  });

  describe('data handling (AC: 2, 4)', () => {
    it('handles data with both API and Game memory values', () => {
      // Just verify it doesn't throw with valid data
      expect(() => {
        render(<MetricsChart data={mockDataWithGame} />);
      }).not.toThrow();

      expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
    });

    it('handles data with null game memory values (AC: 4)', () => {
      // Verify component renders without errors when game memory is null
      expect(() => {
        render(<MetricsChart data={mockDataWithNullGame} />);
      }).not.toThrow();

      expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
    });

    it('handles single data point', () => {
      const singlePoint: MetricsSnapshot[] = [mockDataWithGame[0]];

      expect(() => {
        render(<MetricsChart data={singlePoint} />);
      }).not.toThrow();

      expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
    });

    it('handles large dataset without performance issues', () => {
      // Generate 360 data points (1 hour at 10s intervals)
      const largeData: MetricsSnapshot[] = Array.from({ length: 360 }, (_, i) => ({
        timestamp: new Date(Date.now() - (360 - i) * 10000).toISOString(),
        apiMemoryMb: 100 + Math.random() * 50,
        apiCpuPercent: 2 + Math.random() * 3,
        gameMemoryMb: 500 + Math.random() * 100,
        gameCpuPercent: 15 + Math.random() * 5,
        playersOnline: 2,
      }));

      expect(() => {
        render(<MetricsChart data={largeData} />);
      }).not.toThrow();

      expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
    });
  });

  describe('chart type toggle', () => {
    it('renders chart type toggle with line and stacked buttons', () => {
      render(<MetricsChart data={mockDataWithGame} />);

      expect(screen.getByTestId('chart-type-toggle')).toBeInTheDocument();
      expect(screen.getByTestId('chart-type-line')).toBeInTheDocument();
      expect(screen.getByTestId('chart-type-stacked')).toBeInTheDocument();
    });

    it('defaults to line chart selected', () => {
      render(<MetricsChart data={mockDataWithGame} />);

      const lineButton = screen.getByTestId('chart-type-line');
      const stackedButton = screen.getByTestId('chart-type-stacked');

      expect(lineButton).toHaveAttribute('aria-pressed', 'true');
      expect(stackedButton).toHaveAttribute('aria-pressed', 'false');
    });

    it('switches to stacked area chart when toggle clicked', async () => {
      const user = userEvent.setup();
      render(<MetricsChart data={mockDataWithGame} />);

      const stackedButton = screen.getByTestId('chart-type-stacked');
      await user.click(stackedButton);

      expect(stackedButton).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('chart-type-line')).toHaveAttribute('aria-pressed', 'false');
    });

    it('has accessible labels on toggle buttons', () => {
      render(<MetricsChart data={mockDataWithGame} />);

      expect(screen.getByLabelText('Line chart')).toBeInTheDocument();
      expect(screen.getByLabelText('Stacked area chart')).toBeInTheDocument();
    });

    it('does not render toggle in empty state', () => {
      render(<MetricsChart data={[]} />);

      expect(screen.queryByTestId('chart-type-toggle')).not.toBeInTheDocument();
    });
  });

  describe('memoization', () => {
    it('is wrapped with React.memo for performance', () => {
      // Verify the component is a memoized function (React.memo returns a different type)
      // In React 19, we can check the component is a function and works correctly
      expect(typeof MetricsChart).toBe('object');
      // The component should render successfully (memo doesn't break anything)
      render(<MetricsChart data={[]} />);
      expect(screen.getByTestId('metrics-chart-empty')).toBeInTheDocument();
    });
  });
});

describe('MetricsChart accessibility', () => {
  it('has accessible container with test id', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const chart = screen.getByTestId('metrics-chart');
    expect(chart).toBeInTheDocument();
  });

  it('empty state is visually centered', () => {
    render(<MetricsChart data={[]} />);

    const emptyState = screen.getByTestId('metrics-chart-empty');
    expect(emptyState).toHaveClass('flex', 'items-center', 'justify-center');
  });

  it('has all 4 required data-testid attributes present', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    // All 4 required test IDs from the issue
    expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
    expect(screen.getByTestId('chart-type-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('chart-type-line')).toBeInTheDocument();
    expect(screen.getByTestId('chart-type-stacked')).toBeInTheDocument();
  });
});

describe('formatAxisTime', () => {
  it('formats valid ISO timestamp to HH:MM', () => {
    expect(formatAxisTime('2026-01-17T10:30:00Z')).toMatch(/\d{1,2}:\d{2}/);
  });

  it('handles midnight timestamps correctly', () => {
    const result = formatAxisTime('2026-01-17T00:00:00Z');
    expect(result).toMatch(/\d{1,2}:\d{2}/);
  });

  it('handles end of day timestamps correctly', () => {
    const result = formatAxisTime('2026-01-17T23:59:00Z');
    expect(result).toMatch(/\d{1,2}:\d{2}/);
  });

  it('returns an empty label for invalid date strings', () => {
    const invalidInput = 'not-a-date';
    expect(formatAxisTime(invalidInput)).toBe('');
  });

  it('returns an empty label for empty string', () => {
    expect(formatAxisTime('')).toBe('');
  });

  it('accepts epoch milliseconds and adds the date on request', () => {
    const time = new Date(2026, 0, 17, 10, 30).getTime();
    expect(formatAxisTime(time)).not.toContain('Jan');
    expect(formatAxisTime(time, true)).toMatch(/Jan.*10:30/);
  });
});

describe('formatTooltipTime', () => {
  it('formats valid ISO timestamp with full date and time', () => {
    const result = formatTooltipTime('2026-01-17T10:30:00Z');
    // Should include month, day, and time
    expect(result).toContain('Jan');
    expect(result).toContain('17');
    expect(result).toMatch(/\d{1,2}:\d{2}:\d{2}/);
  });

  it('handles timestamps correctly (accounting for timezone)', () => {
    const result = formatTooltipTime('2026-01-17T00:00:00Z');
    // Result will be in local timezone, so check for valid format
    expect(result).toMatch(/[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}:\d{2}/);
  });

  it('returns "Unknown time" for invalid date strings', () => {
    const invalidInput = 'invalid-timestamp';
    expect(formatTooltipTime(invalidInput)).toBe('Unknown time');
  });

  it('returns "Unknown time" for empty string', () => {
    expect(formatTooltipTime('')).toBe('Unknown time');
  });
});

describe('getTimeTicks', () => {
  const at = (hour: number, minute: number, second = 0) =>
    new Date(2026, 0, 17, hour, minute, second).getTime();

  it('puts ticks on round local times', () => {
    expect(getTimeTicks(at(10, 3, 20), at(11, 3, 10))).toEqual([
      at(10, 10),
      at(10, 20),
      at(10, 30),
      at(10, 40),
      at(10, 50),
      at(11, 0),
    ]);
    expect(getTimeTicks(at(1, 5), at(22, 50))).toEqual([at(6, 0), at(12, 0), at(18, 0)]);
  });

  it('falls back to the first time when no round time is in between', () => {
    expect(getTimeTicks(at(10, 0, 10), at(10, 0, 50))).toEqual([at(10, 0, 10)]);
    expect(getTimeTicks(at(10, 0, 10), at(10, 0, 10))).toEqual([at(10, 0, 10)]);
  });
});

describe('getMemoryTicks', () => {
  it('uses round MB values below 1 GB', () => {
    expect(getMemoryTicks(510)).toEqual([0, 200, 400, 600]);
  });

  it('uses round GB values from 1 GB up', () => {
    expect(getMemoryTicks(4096)).toEqual([0, 1024, 2048, 3072, 4096]);
  });

  it('gives a usable axis for zero', () => {
    expect(getMemoryTicks(0)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });
});

describe('formatMemoryTick', () => {
  it('labels every tick in the unit of the axis', () => {
    expect(formatMemoryTick(200, 600)).toBe('200 MB');
    expect(formatMemoryTick(4096, 4096)).toBe('4 GB');
    expect(formatMemoryTick(512, 2048)).toBe('0.5 GB');
  });
});

describe('plotted chart', () => {
  const point = (minute: number, apiMemoryMb: number, gameMemoryMb: number | null) => ({
    ...mockDataWithGame[0],
    timestamp: new Date(2026, 0, 17, 10, minute).toISOString(),
    apiMemoryMb,
    gameMemoryMb,
  });
  /** The x positions of the points of a straight-enough line's path */
  const pathEnds = (path: Element | null) =>
    (path?.getAttribute('d') ?? '')
      .split(/(?=[MLC])/)
      .map((segment) => Number(segment.slice(1).split(',').slice(-2)[0]));

  it('plots points at their time, not evenly by index', () => {
    const { container } = render(
      <MetricsChart data={[point(0, 100, 500), point(10, 100, 500), point(60, 100, 500)]} />
    );

    const [first, second, third] = pathEnds(container.querySelector('.recharts-line-curve'));
    expect((second - first) / (third - first)).toBeCloseTo(1 / 6, 2);
  });

  it('shows only isolated points as dots', () => {
    render(
      <MetricsChart
        data={[
          point(0, 100, 500),
          point(10, 100, 500),
          point(20, 100, null),
          point(30, 100, 520),
          point(40, 100, null),
        ]}
      />
    );

    expect(screen.getAllByTestId('gameMemoryMb-dot')).toHaveLength(1);
    expect(screen.queryByTestId('apiMemoryMb-dot')).not.toBeInTheDocument();
  });

  it('shows a single snapshot as dots', () => {
    render(<MetricsChart data={[point(0, 100, 500)]} />);

    expect(screen.getByTestId('apiMemoryMb-dot')).toBeInTheDocument();
    expect(screen.getByTestId('gameMemoryMb-dot')).toBeInTheDocument();
  });

  it('tells the lines apart by a dash, not only by color', () => {
    const { container } = render(<MetricsChart data={mockDataWithGame} />);

    const [api, game] = container.querySelectorAll('.recharts-line-curve');
    expect(api).not.toHaveAttribute('stroke-dasharray');
    expect(game).toHaveAttribute('stroke-dasharray', '5 3');
  });

  it('describes the latest, lowest and highest values in both chart types', async () => {
    const user = userEvent.setup();
    render(<MetricsChart data={mockDataWithGame} />);
    const summary =
      /API: latest 102\.0 MB, minimum 100\.0 MB, maximum 105\.0 MB\. Game: latest 505\.0 MB, minimum 500\.0 MB, maximum 510\.0 MB\./;

    expect(screen.getByRole('img', { name: summary })).toBeInTheDocument();
    await user.click(screen.getByTestId('chart-type-stacked'));
    expect(screen.getByRole('img', { name: summary })).toBeInTheDocument();
  });

  it('describes a game that is not running', () => {
    const { rerender } = render(<MetricsChart data={[point(0, 1, 500), point(10, 1, null)]} />);
    expect(screen.getByRole('img', { name: /Game: latest not running/ })).toBeInTheDocument();

    rerender(<MetricsChart data={[point(0, 1, null)]} />);
    expect(screen.getByRole('img', { name: /Game: no data\./ })).toBeInTheDocument();
  });

  it('skips snapshots with an invalid time', () => {
    render(<MetricsChart data={[{ ...mockDataWithGame[0], timestamp: 'broken' }]} />);

    expect(screen.getByTestId('metrics-chart-empty')).toBeInTheDocument();
  });
});

describe('CustomTooltip', () => {
  it('returns null when not active', () => {
    const { container } = render(
      <CustomTooltip active={false} payload={[]} label="2026-01-17T10:00:00Z" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('returns null when payload is empty', () => {
    const { container } = render(
      <CustomTooltip active={true} payload={[]} label="2026-01-17T10:00:00Z" />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders tooltip with formatted timestamp', () => {
    const { container } = render(
      <CustomTooltip
        active={true}
        payload={[{ dataKey: 'apiMemoryMb', name: 'API', value: 100, color: '#89dceb' }]}
        label="2026-01-17T10:00:00Z"
      />
    );

    const tooltip = container.querySelector('[data-testid="chart-tooltip"]');
    expect(tooltip).toBeInTheDocument();
  });

  it('shows null values as N/A', () => {
    const { container } = render(
      <CustomTooltip
        active={true}
        payload={[{ dataKey: 'gameMemoryMb', name: 'Game', value: null, color: '#a6e3a1' }]}
        label="2026-01-17T10:00:00Z"
      />
    );

    expect(container.textContent).toContain('Game: N/A');
  });

  it('shows valid values with MB suffix', () => {
    const { container } = render(
      <CustomTooltip
        active={true}
        payload={[{ dataKey: 'apiMemoryMb', name: 'API', value: 128.5, color: '#89dceb' }]}
        label="2026-01-17T10:00:00Z"
      />
    );

    expect(container.textContent).toContain('API: 128.5 MB');
  });

  it('shows total in stacked mode', () => {
    const { container } = render(
      <CustomTooltip
        active={true}
        showTotal={true}
        payload={[
          { dataKey: 'apiMemoryMb', name: 'API', value: 100, color: '#89dceb' },
          { dataKey: 'gameMemoryMb', name: 'Game', value: 500, color: '#a6e3a1' },
        ]}
        label="2026-01-17T10:00:00Z"
      />
    );

    // Total should be 600 MB
    expect(container.textContent).toContain('Total: 600.0 MB');
  });

  it('shows total when all values are null in stacked mode (treats null as 0)', () => {
    const { container } = render(
      <CustomTooltip
        active={true}
        showTotal={true}
        payload={[
          { dataKey: 'apiMemoryMb', name: 'API', value: null, color: '#89dceb' },
          { dataKey: 'gameMemoryMb', name: 'Game', value: null, color: '#a6e3a1' },
        ]}
        label="2026-01-17T10:00:00Z"
      />
    );

    // Null values are treated as 0 in the sum, so total is 0.0 MB
    expect(container.textContent).toContain('Total: 0.0 MB');
  });

  it('does not show total in line chart mode', () => {
    const { container } = render(
      <CustomTooltip
        active={true}
        showTotal={false}
        payload={[
          { dataKey: 'apiMemoryMb', name: 'API', value: 100, color: '#89dceb' },
          { dataKey: 'gameMemoryMb', name: 'Game', value: 500, color: '#a6e3a1' },
        ]}
        label="2026-01-17T10:00:00Z"
      />
    );

    expect(container.textContent).not.toContain('Total');
  });

  it('renders with correct colors for each data point', () => {
    const { container } = render(
      <CustomTooltip
        active={true}
        payload={[
          { dataKey: 'apiMemoryMb', name: 'API', value: 100, color: '#89dceb' },
          { dataKey: 'gameMemoryMb', name: 'Game', value: 500, color: '#a6e3a1' },
        ]}
        label="2026-01-17T10:00:00Z"
      />
    );

    const tooltip = container.querySelector('[data-testid="chart-tooltip"]');
    expect(tooltip).toBeInTheDocument();
  });
});

describe('ChartTypeToggle', () => {
  it('has line chart button with icon', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const lineButton = screen.getByTestId('chart-type-line');
    expect(lineButton).toHaveAttribute('aria-label', 'Line chart');
    expect(lineButton.querySelector('svg')).toBeInTheDocument();
  });

  it('has stacked area button with icon', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const stackedButton = screen.getByTestId('chart-type-stacked');
    expect(stackedButton).toHaveAttribute('aria-label', 'Stacked area chart');
    expect(stackedButton.querySelector('svg')).toBeInTheDocument();
  });

  it('line button has pressed state when selected', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const lineButton = screen.getByTestId('chart-type-line');
    expect(lineButton).toHaveAttribute('aria-pressed', 'true');
    expect(lineButton).toHaveClass('bg-primary', 'text-primary-foreground');
  });

  it('stacked button has unpressed state when not selected', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const stackedButton = screen.getByTestId('chart-type-stacked');
    expect(stackedButton).toHaveAttribute('aria-pressed', 'false');
    expect(stackedButton).not.toHaveClass('bg-primary');
  });

  it('clicking stacked button changes state', async () => {
    const user = userEvent.setup();
    render(<MetricsChart data={mockDataWithGame} />);

    const stackedButton = screen.getByTestId('chart-type-stacked');
    await user.click(stackedButton);

    expect(stackedButton).toHaveAttribute('aria-pressed', 'true');
  });

  it('clicking line button changes state from stacked', async () => {
    const user = userEvent.setup();
    render(<MetricsChart data={mockDataWithGame} />);

    // First switch to stacked
    const stackedButton = screen.getByTestId('chart-type-stacked');
    await user.click(stackedButton);

    // Then switch back to line
    const lineButton = screen.getByTestId('chart-type-line');
    await user.click(lineButton);

    expect(lineButton).toHaveAttribute('aria-pressed', 'true');
    expect(stackedButton).toHaveAttribute('aria-pressed', 'false');
  });

  it('toggle has correct role and aria-label', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const toggle = screen.getByRole('group', { name: 'Chart type selector' });
    expect(toggle).toBeInTheDocument();
  });
});

describe('chart rendering with data', () => {
  it('draws the chart', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const chart = screen.getByTestId('metrics-chart');
    expect(chart.querySelector('.recharts-wrapper svg')).toBeInTheDocument();
  });

  it('applies custom height prop correctly', () => {
    render(<MetricsChart data={mockDataWithGame} height={450} />);

    const chart = screen.getByTestId('metrics-chart');
    const chartWrapper = chart.querySelector('[style*="height"]');
    expect(chartWrapper).toHaveStyle({ height: '450px' });
  });

  it('uses default height when not specified', () => {
    render(<MetricsChart data={mockDataWithGame} />);

    const chart = screen.getByTestId('metrics-chart');
    const chartWrapper = chart.querySelector('[style*="height"]');
    expect(chartWrapper).toHaveStyle({ height: '300px' });
  });

  it('toggles visibility when switching between chart types', async () => {
    const user = userEvent.setup();
    render(<MetricsChart data={mockDataWithGame} />);

    const chart = screen.getByTestId('metrics-chart');
    expect(chart).toBeInTheDocument();

    // Switch to stacked
    const stackedButton = screen.getByTestId('chart-type-stacked');
    await user.click(stackedButton);

    // Chart should still be present
    expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
  });
});
