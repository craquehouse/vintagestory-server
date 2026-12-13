import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ReactElement } from 'react';
import { UninstallConfirmDialog, type UninstallConfirmDialogProps } from './UninstallConfirmDialog';

/**
 * UninstallConfirmDialog Tests - Story 13.7
 *
 * Tests cover:
 * - Preservation message display (AC: 2, 3)
 * - Server running warning (AC: 2)
 * - Cancel behavior (AC: 5)
 * - Confirm behavior (AC: 4)
 * - Pending state handling
 */

// Default props helper
function getDefaultProps(
  overrides?: Partial<UninstallConfirmDialogProps>
): UninstallConfirmDialogProps {
  return {
    serverState: 'installed',
    open: true,
    onOpenChange: vi.fn(),
    onConfirm: vi.fn(),
    isPending: false,
    ...overrides,
  };
}

function renderDialog(dialog: ReactElement) {
  return render(dialog, { wrapper: MemoryRouter });
}

describe('UninstallConfirmDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('dialog visibility', () => {
    it('is not visible when open is false', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ open: false })} />);

      expect(screen.queryByTestId('uninstall-confirm-dialog')).not.toBeInTheDocument();
    });

    it('is visible when open is true', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ open: true })} />);

      expect(screen.getByTestId('uninstall-confirm-dialog')).toBeInTheDocument();
    });
  });

  describe('preservation message (AC: 2, 3)', () => {
    it('shows preservation message in all cases', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps()} />);

      const message = screen.getByTestId('preservation-message');
      expect(message).toBeInTheDocument();
      expect(message).toHaveTextContent('configuration files');
      expect(message).toHaveTextContent('mods');
      expect(message).toHaveTextContent('world saves');
      expect(message).toHaveTextContent('will be preserved');
    });

    it('shows preservation message when server is running', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ serverState: 'running' })} />);

      expect(screen.getByTestId('preservation-message')).toBeInTheDocument();
    });

    it('shows preservation message when server is stopped', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ serverState: 'installed' })} />);

      expect(screen.getByTestId('preservation-message')).toBeInTheDocument();
    });
  });

  describe('server running warning (AC: 2)', () => {
    it.each([
      ['running', 'The server is running. Stop it first to remove it.'],
      ['starting', 'The server is starting. Stop it first to remove it.'],
      ['stopping', 'Wait until it has stopped to remove it.'],
    ] as const)('asks to stop the server and blocks the removal while %s', (serverState, text) => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ serverState })} />);

      const warning = screen.getByTestId('server-running-warning');
      expect(warning).toHaveTextContent(text);
      expect(warning).not.toHaveTextContent('will be stopped');
      expect(screen.getByRole('link', { name: 'Go to the server controls' })).toHaveAttribute(
        'href',
        '/'
      );
      expect(screen.getByTestId('confirm-button')).toBeDisabled();
    });

    it('hides server running warning when server is stopped', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ serverState: 'installed' })} />);

      expect(screen.queryByTestId('server-running-warning')).not.toBeInTheDocument();
    });
  });

  describe('button interactions (AC: 4, 5)', () => {
    it('calls onConfirm when Remove Server button clicked', async () => {
      const user = userEvent.setup();
      const mockOnConfirm = vi.fn();

      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ onConfirm: mockOnConfirm })} />);

      await user.click(screen.getByTestId('confirm-button'));

      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    it('calls onOpenChange(false) when Cancel clicked', async () => {
      const user = userEvent.setup();
      const mockOnOpenChange = vi.fn();

      renderDialog(
        <UninstallConfirmDialog {...getDefaultProps({ onOpenChange: mockOnOpenChange })} />
      );

      await user.click(screen.getByTestId('cancel-button'));

      expect(mockOnOpenChange).toHaveBeenCalledWith(false);
    });
  });

  describe('pending state (AC: 4)', () => {
    it('disables Remove button when isPending is true (AC: 4)', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ isPending: true })} />);

      expect(screen.getByTestId('confirm-button')).toBeDisabled();
    });

    it('disables Cancel button when isPending is true (AC: 4)', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ isPending: true })} />);

      expect(screen.getByTestId('cancel-button')).toBeDisabled();
    });

    it('shows "Removing..." text when isPending is true (AC: 4)', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ isPending: true })} />);

      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Removing...');
      expect(screen.getByTestId('confirm-button').querySelector('.animate-spin')).toHaveClass(
        'lucide-loader-circle'
      );
    });

    it('shows "Remove Server" text when not pending (AC: 4)', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps({ isPending: false })} />);

      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Remove Server');
    });

    it('puts the focus on Cancel when it opens (Story 21.4)', async () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps()} />);

      await waitFor(() => {
        expect(screen.getByTestId('cancel-button')).toHaveFocus();
      });
    });

    it('ignores Escape while pending (Story 21.4)', () => {
      const onOpenChange = vi.fn();
      renderDialog(
        <UninstallConfirmDialog {...getDefaultProps({ isPending: true, onOpenChange })} />
      );

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('closes on Escape when not pending (Story 21.4)', () => {
      const onOpenChange = vi.fn();
      renderDialog(
        <UninstallConfirmDialog {...getDefaultProps({ isPending: false, onOpenChange })} />
      );

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(onOpenChange).toHaveBeenCalledTimes(1);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  describe('dialog title and description (AC: 2, 3)', () => {
    it('shows correct title (AC: 2, 3)', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps()} />);

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Remove Server Installation');
    });

    it('shows description about removing server binaries (AC: 2, 3)', () => {
      renderDialog(<UninstallConfirmDialog {...getDefaultProps()} />);

      expect(screen.getByText(/remove the VintageStory server binaries/i)).toBeInTheDocument();
    });
  });
});
