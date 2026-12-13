import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConnectionStatus, type DisplayConnectionState } from './ConnectionStatus';

describe('ConnectionStatus', () => {
  describe('state rendering (AC: 4)', () => {
    const stateTestCases: Array<{
      state: DisplayConnectionState;
      expectedLabel: string;
      expectedAriaLabel: string;
    }> = [
      {
        state: 'connecting',
        expectedLabel: 'Connecting...',
        expectedAriaLabel: 'Connection status: Connecting...',
      },
      {
        state: 'connected',
        expectedLabel: 'Connected',
        expectedAriaLabel: 'Connection status: Connected',
      },
      {
        state: 'disconnected',
        expectedLabel: 'Disconnected',
        expectedAriaLabel: 'Connection status: Disconnected',
      },
      {
        state: 'forbidden',
        expectedLabel: 'Access Denied',
        expectedAriaLabel: 'Connection status: Access Denied',
      },
      {
        state: 'token_error',
        expectedLabel: 'Authentication Error',
        expectedAriaLabel: 'Connection status: Authentication Error',
      },
      {
        state: 'not_found',
        expectedLabel: 'Log File Not Found',
        expectedAriaLabel: 'Connection status: Log File Not Found',
      },
      {
        state: 'invalid',
        expectedLabel: 'Invalid Log Request',
        expectedAriaLabel: 'Connection status: Invalid Log Request',
      },
    ];

    it.each(stateTestCases)(
      'renders "$expectedLabel" for state "$state"',
      ({ state, expectedLabel, expectedAriaLabel }) => {
        render(<ConnectionStatus state={state} />);

        expect(screen.getByText(expectedLabel)).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveAttribute('aria-label', expectedAriaLabel);
      }
    );
  });

  describe('visual styling (AC: 4)', () => {
    it('applies success indicator for connected state', () => {
      const { container } = render(<ConnectionStatus state="connected" />);

      // Uses semantic bg-success class for theme-aware colors
      const indicator = container.querySelector('.bg-success');
      expect(indicator).toBeInTheDocument();
    });

    it('applies warning indicator for connecting state', () => {
      const { container } = render(<ConnectionStatus state="connecting" />);

      // Uses semantic bg-warning class for theme-aware colors
      const indicator = container.querySelector('.bg-warning');
      expect(indicator).toBeInTheDocument();
    });

    it('applies muted indicator for disconnected state', () => {
      const { container } = render(<ConnectionStatus state="disconnected" />);

      // Uses semantic bg-muted-foreground class for theme-aware colors
      const indicator = container.querySelector('.bg-muted-foreground');
      expect(indicator).toBeInTheDocument();
    });

    it('applies destructive indicator for forbidden state', () => {
      const { container } = render(<ConnectionStatus state="forbidden" />);

      // Uses semantic bg-destructive class for theme-aware colors
      const indicator = container.querySelector('.bg-destructive');
      expect(indicator).toBeInTheDocument();
    });

    it('applies destructive indicator for token_error state', () => {
      const { container } = render(<ConnectionStatus state="token_error" />);

      // Uses semantic bg-destructive class for theme-aware colors
      const indicator = container.querySelector('.bg-destructive');
      expect(indicator).toBeInTheDocument();
    });

    it('applies pulse animation for connecting state', () => {
      const { container } = render(<ConnectionStatus state="connecting" />);

      const indicator = container.querySelector('.animate-pulse');
      expect(indicator).toBeInTheDocument();
    });

    it('does not apply pulse animation for connected state', () => {
      const { container } = render(<ConnectionStatus state="connected" />);

      const indicator = container.querySelector('.animate-pulse');
      expect(indicator).not.toBeInTheDocument();
    });
  });

  describe('accessibility', () => {
    it('has role="status" for screen reader announcements', () => {
      render(<ConnectionStatus state="connected" />);

      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    it('has aria-live="polite" for non-disruptive updates', () => {
      render(<ConnectionStatus state="connected" />);

      expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    });

    it('hides indicator dot from screen readers with aria-hidden', () => {
      const { container } = render(<ConnectionStatus state="connected" />);

      const indicator = container.querySelector('[aria-hidden="true"]');
      expect(indicator).toBeInTheDocument();
    });
  });

  describe('reconnection and serverState behavior', () => {
    it('renders "Reconnecting (N/10)..." when isReconnecting is true', () => {
      const { container } = render(
        <ConnectionStatus state="disconnected" isReconnecting retryCount={3} />
      );

      expect(screen.getByText('Reconnecting (3/10)...')).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveAttribute(
        'aria-label',
        'Connection status: Reconnecting (3/10)...'
      );
      expect(container.querySelector('.bg-warning')).toBeInTheDocument();
      expect(container.querySelector('.animate-pulse')).toBeInTheDocument();
    });

    it('supports custom maxRetries when reconnecting', () => {
      render(<ConnectionStatus state="token_error" isReconnecting retryCount={2} maxRetries={5} />);

      expect(screen.getByText('Reconnecting (2/5)...')).toBeInTheDocument();
    });

    it('renders "Server not running" when connected with stopped serverState', () => {
      const { container } = render(<ConnectionStatus state="connected" serverState="installed" />);

      expect(screen.getByText('Server not running')).toBeInTheDocument();
      expect(container.querySelector('.bg-warning')).toBeInTheDocument();
    });

    it('renders "Connected" when connected without serverState', () => {
      const { container } = render(<ConnectionStatus state="connected" />);

      expect(screen.getByText('Connected')).toBeInTheDocument();
      expect(container.querySelector('.bg-success')).toBeInTheDocument();
    });

    it('applies destructive indicator for not_found and invalid log states', () => {
      const { container, rerender } = render(<ConnectionStatus state="not_found" />);
      expect(container.querySelector('.bg-destructive')).toBeInTheDocument();

      rerender(<ConnectionStatus state="invalid" />);
      expect(container.querySelector('.bg-destructive')).toBeInTheDocument();
    });
  });

  describe('className prop', () => {
    it('accepts and applies custom className', () => {
      render(<ConnectionStatus state="connected" className="custom-class mt-4" />);

      const statusContainer = screen.getByRole('status');
      expect(statusContainer).toHaveClass('custom-class');
      expect(statusContainer).toHaveClass('mt-4');
    });
  });
});
