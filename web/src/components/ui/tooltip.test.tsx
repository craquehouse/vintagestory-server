import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip';

function Tip({ name }: { name: string }) {
  return (
    <Tooltip>
      <TooltipTrigger>{name}</TooltipTrigger>
      <TooltipContent>{`About ${name}`}</TooltipContent>
    </Tooltip>
  );
}

describe('Tooltip', () => {
  it('works without a provider above it', async () => {
    render(<Tip name="one" />);

    await userEvent.hover(screen.getByRole('button', { name: 'one' }));

    expect(await screen.findByRole('tooltip')).toHaveTextContent('About one');
  });

  it("uses the shared provider's delay", () => {
    vi.useFakeTimers();
    try {
      render(
        <TooltipProvider delayDuration={300}>
          <Tip name="one" />
        </TooltipProvider>
      );

      fireEvent.pointerMove(screen.getByRole('button', { name: 'one' }), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(299));
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByRole('tooltip')).toHaveTextContent('About one');
    } finally {
      vi.useRealTimers();
    }
  });
});
