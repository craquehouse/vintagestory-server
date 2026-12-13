/**
 * LazyMetricsChart: MetricsChart loaded on demand, so Recharts is in its own chunk and the
 * dashboard's cards do not wait for it.
 */

import { Suspense, lazy } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import type { MetricsChartProps } from './MetricsChart';

const MetricsChart = lazy(() =>
  import('./MetricsChart').then((module) => ({ default: module.MetricsChart }))
);

export function LazyMetricsChart({ height = 300, ...props }: MetricsChartProps) {
  return (
    <Suspense
      fallback={
        // As tall as the chart with its type toggle (28px and an 8px gap), so nothing moves
        <div data-testid="metrics-chart-skeleton">
          <div className="mb-2 flex justify-end">
            <Skeleton className="h-7 w-15" />
          </div>
          <Skeleton className="w-full" style={{ height }} />
        </div>
      }
    >
      <MetricsChart height={height} {...props} />
    </Suspense>
  );
}
