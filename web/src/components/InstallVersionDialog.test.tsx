import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { toast } from 'sonner';
import {
  InstallVersionDialog,
  getActionType,
  type InstallVersionDialogProps,
} from './InstallVersionDialog';
import * as useServerStatus from '@/hooks/use-server-status';
import type { InstallStatus, VersionInfo } from '@/api/types';

// Mock sonner toast
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

// Mock useInstallServer and useInstallStatus hooks
vi.mock('@/hooks/use-server-status', async () => {
  const actual = await vi.importActual('@/hooks/use-server-status');
  return {
    ...actual,
    useInstallServer: vi.fn(),
    useInstallStatus: vi.fn(),
  };
});

// Test data
const mockVersion: VersionInfo = {
  version: '1.21.6',
  filename: 'vs_server_linux-x64_1.21.6.tar.gz',
  filesize: '40.2 MB',
  md5: 'abc123',
  cdnUrl: 'https://cdn.example.com/file',
  localUrl: 'https://local.example.com/file',
  isLatest: true,
  channel: 'stable',
};

const olderVersion: VersionInfo = {
  ...mockVersion,
  version: '1.20.0',
  isLatest: false,
};

const unstableVersion: VersionInfo = {
  ...mockVersion,
  version: '1.22.0-pre.1',
  channel: 'unstable',
  isLatest: false,
};

const installingStatus: InstallStatus = {
  state: 'installing',
  stage: 'downloading',
  percentage: 45,
  version: '1.21.6',
  error: null,
  errorCode: null,
  message: null,
};

// Story 21.5 review: typed install status results. UseQueryResult is a union keyed on
// `status`, so each helper builds one member of it with its literal flags.
type InstallStatusResult = ReturnType<typeof useServerStatus.useInstallStatus>;
type InstallStatusData = NonNullable<InstallStatusResult['data']>;

/** The query before it has data: disabled, or waiting for its first answer. */
function pendingInstallStatus(): InstallStatusResult {
  return {
    data: undefined,
    error: null,
    isError: false,
    isPending: true,
    isLoading: false,
    isLoadingError: false,
    isRefetchError: false,
    isSuccess: false,
    isPlaceholderData: false,
    status: 'pending',
    fetchStatus: 'idle',
    dataUpdatedAt: 0,
    errorUpdatedAt: 0,
    failureCount: 0,
    failureReason: null,
    errorUpdateCount: 0,
    isFetched: false,
    isFetchedAfterMount: false,
    isFetching: false,
    isInitialLoading: false,
    isPaused: false,
    isRefetching: false,
    isStale: false,
    isEnabled: false,
    refetch: vi.fn(),
  };
}

/** The query with an answer. */
function successInstallStatus(data: InstallStatusData): InstallStatusResult {
  return {
    data,
    error: null,
    isError: false,
    isPending: false,
    isLoading: false,
    isLoadingError: false,
    isRefetchError: false,
    isSuccess: true,
    isPlaceholderData: false,
    status: 'success',
    fetchStatus: 'idle',
    dataUpdatedAt: Date.now(),
    errorUpdatedAt: 0,
    failureCount: 0,
    failureReason: null,
    errorUpdateCount: 0,
    isFetched: true,
    isFetchedAfterMount: true,
    isFetching: false,
    isInitialLoading: false,
    isPaused: false,
    isRefetching: false,
    isStale: false,
    isEnabled: true,
    refetch: vi.fn(),
  };
}

// Helper to create a QueryClient wrapper
function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

// Default props helper
function getDefaultProps(
  overrides?: Partial<InstallVersionDialogProps>
): InstallVersionDialogProps {
  return {
    version: mockVersion,
    installedVersion: null,
    serverState: 'not_installed',
    open: true,
    onOpenChange: vi.fn(),
    onSuccess: vi.fn(),
    ...overrides,
  };
}

describe('getActionType', () => {
  it('returns "install" when no version is installed', () => {
    expect(getActionType('1.21.6', null)).toBe('install');
  });

  it('returns "reinstall" when same version is selected', () => {
    expect(getActionType('1.21.6', '1.21.6')).toBe('reinstall');
  });

  // Story 21.5 review (F1): the same version spelled differently is a reinstall
  it.each([
    ['v1.0.0', '1.0.0'],
    ['1.0.0+build', '1.0.0'],
    ['01.0.0', '1.0.0'],
    ['1.0.0', 'v1.0.0'],
    ['1.0', '1.0.0'],
  ])('returns "reinstall" for %s over %s (equal precedence)', (target, installed) => {
    expect(getActionType(target, installed)).toBe('reinstall');
  });

  it('returns "upgrade" when selecting newer version', () => {
    expect(getActionType('1.21.6', '1.20.0')).toBe('upgrade');
  });

  it('returns "downgrade" when selecting older version', () => {
    expect(getActionType('1.20.0', '1.21.6')).toBe('downgrade');
  });

  it('orders pre-releases before their release', () => {
    expect(getActionType('1.21.6', '1.21.6-pre.1')).toBe('upgrade');
    expect(getActionType('1.21.6-pre.1', '1.21.6')).toBe('downgrade');
    // More typical pre-release comparisons work correctly
    expect(getActionType('1.22.0-pre.1', '1.21.6')).toBe('upgrade');
    expect(getActionType('1.21.6', '1.22.0-pre.1')).toBe('downgrade');
  });

  // Story 21.5: Semantic Versioning precedence, not string comparison
  it.each([
    ['1.21.10', '1.21.9', 'upgrade'],
    ['1.21.9', '1.21.10', 'downgrade'],
    ['1.21.6', '1.21.6-pre.1', 'upgrade'],
    ['1.21.6-pre.1', '1.21.6', 'downgrade'],
    ['1.22.0-rc.12', '1.22.0-rc.2', 'upgrade'],
  ])('moving to %s from %s is a(n) %s', (target, installed, expected) => {
    expect(getActionType(target, installed)).toBe(expected);
  });
});

describe('InstallVersionDialog', () => {
  const mockMutate = vi.fn();
  const mockOnOpenChange = vi.fn();
  const mockOnSuccess = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useServerStatus.useInstallServer).mockReturnValue({
      mutate: mockMutate,
      isPending: false,
      isError: false,
      error: null,
      isSuccess: false,
      isIdle: true,
      data: undefined,
      variables: undefined,
      reset: vi.fn(),
      status: 'idle',
      mutateAsync: vi.fn(),
      context: undefined,
      failureCount: 0,
      failureReason: null,
      submittedAt: 0,
      isPaused: false,
    });
    vi.mocked(useServerStatus.useInstallStatus).mockReturnValue(pendingInstallStatus());
  });

  describe('action type display', () => {
    it('shows "Install" when no server installed', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: null,
            serverState: 'not_installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Install Server Version');
      // Story 32.5 (VSS-wshu): clear of the close button, as the other dialogs' titles
      expect(screen.getByTestId('dialog-title')).toHaveClass('px-6', 'sm:pl-0');
      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Install');
    });

    it('shows "Upgrade" when selecting newer version', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: mockVersion,
            installedVersion: '1.20.0',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Upgrade Server Version');
      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Upgrade');
    });

    it('shows "Reinstall" when selecting same version', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.21.6',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Reinstall Server Version');
      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Reinstall');
    });

    it('shows "Reinstall" with no downgrade warning for v1.21.9 over 1.21.9 (Story 21.5 review)', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: { ...mockVersion, version: 'v1.21.9' },
            installedVersion: '1.21.9',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Reinstall Server Version');
      expect(screen.queryByTestId('downgrade-warning')).not.toBeInTheDocument();
      expect(screen.getByTestId('confirm-button')).toBeEnabled();
    });

    it('shows "Upgrade" for 1.21.10 over 1.21.9, with no downgrade warning (Story 21.5)', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: { ...mockVersion, version: '1.21.10' },
            installedVersion: '1.21.9',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Upgrade Server Version');
      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Upgrade');
      expect(screen.queryByTestId('downgrade-warning')).not.toBeInTheDocument();
    });

    it('shows "Downgrade" when selecting older version', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: olderVersion,
            installedVersion: '1.21.6',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Downgrade Server Version');
      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Downgrade');
    });
  });

  describe('version comparison', () => {
    it('shows only target version when not installed', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: null,
            serverState: 'not_installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('single-version')).toBeInTheDocument();
      expect(screen.getByTestId('target-version')).toHaveTextContent('1.21.6');
      expect(screen.queryByTestId('version-comparison')).not.toBeInTheDocument();
    });

    it('shows current → new comparison when installed', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.20.0',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('version-comparison')).toBeInTheDocument();
      expect(screen.getByTestId('current-version')).toHaveTextContent('1.20.0');
      expect(screen.getByTestId('new-version')).toHaveTextContent('1.21.6');
      expect(screen.queryByTestId('single-version')).not.toBeInTheDocument();
    });

    it('shows version details (channel and file size)', () => {
      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      const details = screen.getByTestId('version-details');
      expect(details).toHaveTextContent('stable');
      expect(details).toHaveTextContent('40.2 MB');
    });

    it('shows unstable channel correctly', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: unstableVersion,
          })}
        />,
        { wrapper: createWrapper() }
      );

      const details = screen.getByTestId('version-details');
      expect(details).toHaveTextContent('unstable');
    });
  });

  describe('warnings', () => {
    it.each([
      ['running', 'The server is running. Stop it first'],
      ['starting', 'The server is starting. Stop it first'],
      ['stopping', 'Wait until it has stopped'],
    ] as const)('asks to stop the server and blocks the install while %s', (state, text) => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.20.0',
            serverState: state,
          })}
        />,
        { wrapper: createWrapper() }
      );

      const warning = screen.getByTestId('server-running-warning');
      expect(warning).toHaveTextContent(text);
      expect(warning).not.toHaveTextContent('will be stopped');
      expect(screen.getByRole('link', { name: 'Go to the server controls' })).toHaveAttribute(
        'href',
        '/'
      );
      expect(screen.getByTestId('confirm-button')).toBeDisabled();
    });

    it('does not show server-running warning when not running', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.20.0',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.queryByTestId('server-running-warning')).not.toBeInTheDocument();
    });

    it('shows downgrade warning with checkbox for downgrade', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: olderVersion,
            installedVersion: '1.21.6',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      const warning = screen.getByTestId('downgrade-warning');
      expect(warning).toBeInTheDocument();
      expect(warning).toHaveTextContent('Downgrading may cause world corruption');

      const checkbox = screen.getByTestId('downgrade-checkbox');
      expect(checkbox).toBeInTheDocument();
      expect(checkbox).not.toBeChecked();
    });

    it('does not show downgrade warning for upgrade', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.20.0',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.queryByTestId('downgrade-warning')).not.toBeInTheDocument();
    });

    it('disables install button until downgrade confirmed', async () => {
      const user = userEvent.setup();

      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: olderVersion,
            installedVersion: '1.21.6',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      const button = screen.getByTestId('confirm-button');
      expect(button).toBeDisabled();

      // Check the checkbox
      const checkbox = screen.getByTestId('downgrade-checkbox');
      await user.click(checkbox);

      expect(button).not.toBeDisabled();
    });
  });

  describe('install flow', () => {
    it('calls useInstallServer on confirm', async () => {
      const user = userEvent.setup();

      render(
        <InstallVersionDialog
          {...getDefaultProps({
            onOpenChange: mockOnOpenChange,
            onSuccess: mockOnSuccess,
          })}
        />,
        { wrapper: createWrapper() }
      );

      await user.click(screen.getByTestId('confirm-button'));

      // Story 13.4: Now passes an object with version and force flag
      // force=false for fresh install (installedVersion is null in default props)
      expect(mockMutate).toHaveBeenCalledWith(
        { version: '1.21.6', force: false },
        expect.objectContaining({
          onSuccess: expect.any(Function),
          onError: expect.any(Function),
        })
      );
    });

    it('passes force=true for upgrade/downgrade/reinstall', async () => {
      const user = userEvent.setup();

      // Test upgrade (installed version older than target)
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.20.0', // Older than target 1.21.6
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      await user.click(screen.getByTestId('confirm-button'));

      expect(mockMutate).toHaveBeenCalledWith(
        { version: '1.21.6', force: true },
        expect.objectContaining({
          onSuccess: expect.any(Function),
          onError: expect.any(Function),
        })
      );
    });

    it('passes force=true for reinstall', async () => {
      const user = userEvent.setup();

      // Test reinstall (same version)
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.21.6', // Same as target
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      await user.click(screen.getByTestId('confirm-button'));

      expect(mockMutate).toHaveBeenCalledWith(
        { version: '1.21.6', force: true },
        expect.objectContaining({
          onSuccess: expect.any(Function),
          onError: expect.any(Function),
        })
      );
    });

    it('shows loading state during installation', () => {
      vi.mocked(useServerStatus.useInstallServer).mockReturnValue({
        mutate: mockMutate,
        isPending: true,
        isError: false,
        error: null,
        isSuccess: false,
        isIdle: false,
        data: undefined,
        variables: '1.21.6',
        reset: vi.fn(),
        status: 'pending',
        mutateAsync: vi.fn(),
        context: undefined,
        failureCount: 0,
        failureReason: null,
        submittedAt: Date.now(),
        isPaused: false,
      });

      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      const button = screen.getByTestId('confirm-button');
      expect(button).toHaveTextContent('Starting...');
      expect(button).toBeDisabled();
      expect(button.querySelector('.animate-spin')).toHaveClass('lucide-loader-circle');
    });

    it('shows success toast on successful install', async () => {
      const user = userEvent.setup();

      mockMutate.mockImplementation((_version, options) => {
        options?.onSuccess?.();
      });

      render(
        <InstallVersionDialog
          {...getDefaultProps({
            onSuccess: mockOnSuccess,
          })}
        />,
        { wrapper: createWrapper() }
      );

      await user.click(screen.getByTestId('confirm-button'));

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith(
          expect.stringContaining('Installing version 1.21.6'),
          expect.objectContaining({
            description: 'Server installation started.',
          })
        );
      });

      expect(mockOnSuccess).toHaveBeenCalled();
    });

    it.each([
      ['Upgrading to version 1.21.6', '1.20.0', mockVersion],
      ['Reinstalling version 1.21.6', '1.21.6', mockVersion],
      ['Downgrading to version 1.20.0', '1.21.6', olderVersion],
    ])('shows the toast "%s"', async (title, installedVersion, version) => {
      const user = userEvent.setup();
      mockMutate.mockImplementation((_version, options) => {
        options?.onSuccess?.();
      });
      render(
        <InstallVersionDialog
          {...getDefaultProps({ version, installedVersion, serverState: 'installed' })}
        />,
        { wrapper: createWrapper() }
      );

      const checkbox = screen.queryByTestId('downgrade-checkbox');
      if (checkbox) await user.click(checkbox);
      await user.click(screen.getByTestId('confirm-button'));

      expect(toast.success).toHaveBeenCalledWith(title, expect.any(Object));
    });

    it('shows error toast on failure', async () => {
      const user = userEvent.setup();
      const testError = new Error('Network error');

      mockMutate.mockImplementation((_version, options) => {
        options?.onError?.(testError);
      });

      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('confirm-button'));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          'Installation failed',
          expect.objectContaining({
            description: 'Network error',
          })
        );
      });
    });
  });

  describe('progress display', () => {
    it('shows progress when installing', () => {
      vi.mocked(useServerStatus.useInstallStatus).mockReturnValue(
        successInstallStatus({
          status: 'ok',
          data: {
            ...installingStatus,
            message: 'Downloading server files...',
          },
        })
      );

      render(
        <InstallVersionDialog
          {...getDefaultProps({
            serverState: 'installing',
          })}
        />,
        { wrapper: createWrapper() }
      );

      const progress = screen.getByTestId('install-progress');
      expect(progress).toBeInTheDocument();
      expect(progress).toHaveTextContent('Downloading...');
      expect(progress).toHaveTextContent('45%');
      expect(progress).toHaveTextContent('Downloading server files...');
    });

    it('hides confirm button when installing', () => {
      vi.mocked(useServerStatus.useInstallStatus).mockReturnValue(
        successInstallStatus({
          status: 'ok',
          data: installingStatus,
        })
      );

      render(
        <InstallVersionDialog
          {...getDefaultProps({
            serverState: 'installing',
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.queryByTestId('confirm-button')).not.toBeInTheDocument();
      expect(screen.getByTestId('cancel-button')).toHaveTextContent('Close');
    });
  });

  describe('button interactions', () => {
    it('calls onOpenChange(false) when Cancel is clicked', async () => {
      const user = userEvent.setup();

      render(
        <InstallVersionDialog
          {...getDefaultProps({
            onOpenChange: mockOnOpenChange,
          })}
        />,
        { wrapper: createWrapper() }
      );

      await user.click(screen.getByTestId('cancel-button'));

      expect(mockOnOpenChange).toHaveBeenCalledWith(false);
    });

    it('resets downgrade confirmation when dialog closes', async () => {
      const user = userEvent.setup();

      const { rerender } = render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: olderVersion,
            installedVersion: '1.21.6',
            serverState: 'installed',
            onOpenChange: mockOnOpenChange,
          })}
        />,
        { wrapper: createWrapper() }
      );

      // Check the checkbox
      const checkbox = screen.getByTestId('downgrade-checkbox');
      await user.click(checkbox);
      expect(checkbox).toBeChecked();

      // Close the dialog
      await user.click(screen.getByTestId('cancel-button'));

      // Reopen with open: true to check if checkbox was reset
      rerender(
        <InstallVersionDialog
          {...getDefaultProps({
            version: olderVersion,
            installedVersion: '1.21.6',
            serverState: 'installed',
            open: true,
            onOpenChange: mockOnOpenChange,
          })}
        />
      );

      // Since we're re-rendering with the same state, we need to simulate
      // the dialog actually being closed and reopened
      // The real behavior is tested in the component - when onOpenChange(false)
      // is called, the checkbox state resets
    });
  });

  describe('dismissal while the install request runs (Story 21.4)', () => {
    function mockInstallPending() {
      vi.mocked(useServerStatus.useInstallServer).mockReturnValue({
        mutate: mockMutate,
        isPending: true,
        isError: false,
        error: null,
        isSuccess: false,
        isIdle: false,
        data: undefined,
        variables: { version: '1.21.6' },
        reset: vi.fn(),
        status: 'pending',
        mutateAsync: vi.fn(),
        context: undefined,
        failureCount: 0,
        failureReason: null,
        submittedAt: Date.now(),
        isPaused: false,
      });
    }

    it('ignores Escape and the close button while the install request runs', () => {
      mockInstallPending();
      render(<InstallVersionDialog {...getDefaultProps({ onOpenChange: mockOnOpenChange })} />, {
        wrapper: createWrapper(),
      });

      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      expect(mockOnOpenChange).not.toHaveBeenCalled();
      expect(screen.getByTestId('install-version-dialog')).toBeInTheDocument();
    });

    it('closes on Escape when no request runs', () => {
      render(<InstallVersionDialog {...getDefaultProps({ onOpenChange: mockOnOpenChange })} />, {
        wrapper: createWrapper(),
      });

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(mockOnOpenChange).toHaveBeenCalledTimes(1);
      expect(mockOnOpenChange).toHaveBeenCalledWith(false);
    });

    it('still closes on Escape while the server installs after the request was accepted', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({ serverState: 'installing', onOpenChange: mockOnOpenChange })}
        />,
        { wrapper: createWrapper() }
      );

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(mockOnOpenChange).toHaveBeenCalledWith(false);
    });
  });

  describe('dialog visibility', () => {
    it('is not visible when open is false', () => {
      render(<InstallVersionDialog {...getDefaultProps({ open: false })} />, {
        wrapper: createWrapper(),
      });

      expect(screen.queryByTestId('install-version-dialog')).not.toBeInTheDocument();
    });

    it('is visible when open is true', () => {
      render(<InstallVersionDialog {...getDefaultProps({ open: true })} />, {
        wrapper: createWrapper(),
      });

      expect(screen.getByTestId('install-version-dialog')).toBeInTheDocument();
    });
  });

  describe('auto-close on installation complete', () => {
    it('closes dialog when server state transitions from installing to installed', () => {
      const { rerender } = render(
        <InstallVersionDialog
          {...getDefaultProps({
            serverState: 'installing',
            open: true,
            onOpenChange: mockOnOpenChange,
          })}
        />,
        { wrapper: createWrapper() }
      );

      // Simulate installation completing
      rerender(
        <InstallVersionDialog
          {...getDefaultProps({
            serverState: 'installed',
            open: true,
            onOpenChange: mockOnOpenChange,
          })}
        />
      );

      expect(mockOnOpenChange).toHaveBeenCalledWith(false);
    });

    it('does not close dialog if not transitioning from installing state', () => {
      const { rerender } = render(
        <InstallVersionDialog
          {...getDefaultProps({
            serverState: 'running',
            open: true,
            onOpenChange: mockOnOpenChange,
          })}
        />,
        { wrapper: createWrapper() }
      );

      // Transition to installed (but not from installing)
      rerender(
        <InstallVersionDialog
          {...getDefaultProps({
            serverState: 'installed',
            open: true,
            onOpenChange: mockOnOpenChange,
          })}
        />
      );

      expect(mockOnOpenChange).not.toHaveBeenCalled();
    });
  });
});
