import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LazyMetricsChart } from './LazyMetricsChart';
// Loads the chunk before the tests: on a busy machine that can take longer than the 1 s a
// test waits. React.lazy still shows its fallback first (Story 37.3)
import './MetricsChart';

describe('LazyMetricsChart', () => {
  // One test: the module is loaded once per file, so only the first render shows the skeleton
  it('holds the height of the chart with a skeleton, then shows the chart', async () => {
    render(<LazyMetricsChart data={[]} height={240} />);

    const skeleton = screen.getByTestId('metrics-chart-skeleton');
    expect(skeleton.lastElementChild).toHaveStyle({ height: '240px' });

    expect(await screen.findByTestId('metrics-chart-empty')).toHaveStyle({ height: '240px' });
    expect(screen.queryByTestId('metrics-chart-skeleton')).not.toBeInTheDocument();
  });
});
