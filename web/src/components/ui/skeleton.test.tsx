import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Skeleton } from './skeleton';

describe('Skeleton', () => {
  it('is a muted placeholder, not an accent one', () => {
    const { container } = render(<Skeleton className="h-4" />);

    expect(container.firstChild).toHaveClass('bg-muted', 'h-4');
    expect(container.firstChild).not.toHaveClass('bg-accent');
  });
});
