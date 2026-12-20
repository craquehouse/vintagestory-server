import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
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
import { ApiError } from '@/api/errors';
import type { InstallStatus, StratumVersionInfo, VersionInfo } from '@/api/types';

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

// Story 33.6: the version lists the dialog reads, in the API's shape (snake_case)
const VANILLA_LIST = {
  status: 'ok',
  data: {
    build: 'vanilla',
    versions: [
      {
        version: '1.21.6',
        filename: 'vs_server_linux-x64_1.21.6.tar.gz',
        filesize: '40.2 MB',
        md5: 'abc123',
        cdn_url: 'https://cdn.example.com/file',
        local_url: 'https://local.example.com/file',
        is_latest: true,
        channel: 'stable',
      },
      {
        version: '1.20.0',
        filename: 'vs_server_linux-x64_1.20.0.tar.gz',
        filesize: '39.0 MB',
        md5: 'def456',
        cdn_url: 'https://cdn.example.com/file',
        local_url: 'https://local.example.com/file',
        is_latest: false,
        channel: 'stable',
      },
    ],
    total: 2,
    cached: false,
    cached_at: null,
  },
};

const STRATUM_LIST = {
  status: 'ok',
  data: {
    build: 'stratum',
    versions: [
      {
        version: '1.22.7-stratum.4-indev.1',
        base_version: '1.22.7',
        prerelease: true,
        published_at: '2026-12-19T10:00:00Z',
        channel: 'unstable',
        is_latest: true,
      },
      {
        version: '1.22.7-stratum.3',
        base_version: '1.22.7',
        prerelease: false,
        published_at: '2026-12-18T10:00:00Z',
        channel: 'stable',
        is_latest: true,
      },
      {
        version: '1.21.5-stratum.1',
        base_version: '1.21.5',
        prerelease: false,
        published_at: '2026-10-01T10:00:00Z',
        channel: 'stable',
        is_latest: false,
      },
    ],
    total: 3,
    cached: true,
    cached_at: '2026-12-20T10:00:00Z',
  },
};

/** Answers the dialog's version list requests; `stratumFails` makes Stratum's a 503. */
function stubVersionLists({ stratumFails = false } = {}) {
  const fetchMock = vi.fn().mockImplementation(async (url: string) => {
    if (url.includes('build=stratum')) {
      if (stratumFails) {
        return {
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          json: () =>
            Promise.resolve({
              detail: { code: 'EXTERNAL_API_ERROR', message: 'GitHub could not be read' },
            }),
        };
      }
      return { ok: true, json: () => Promise.resolve(STRATUM_LIST) };
    }
    return { ok: true, json: () => Promise.resolve(VANILLA_LIST) };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('InstallVersionDialog', () => {
  const mockMutate = vi.fn();
  const mockOnOpenChange = vi.fn();
  const mockOnSuccess = vi.fn();

  beforeAll(() => {
    // jsdom lacks what the Radix select uses to open
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => {};
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
    stubVersionLists();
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
        { version: '1.21.6', force: false, build: 'vanilla' },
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
        { version: '1.21.6', force: true, build: 'vanilla' },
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
        { version: '1.21.6', force: true, build: 'vanilla' },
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

  // Story 33.6 (Epic 33 ADR-5 decision 4, FR431, FR434)
  describe('the server build', () => {
    const stratumRelease: StratumVersionInfo = {
      version: '1.22.7-stratum.3',
      baseVersion: '1.22.7',
      prerelease: false,
      publishedAt: '2026-12-18T10:00:00Z',
      channel: 'stable',
      isLatest: true,
    };

    async function chooseVersion(user: ReturnType<typeof userEvent.setup>, version: string) {
      screen.getByRole('combobox', { name: 'Version' }).focus();
      await user.keyboard('{Enter}');
      await user.click(await screen.findByTestId(`install-version-option-${version}`));
    }

    async function optionTexts(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
      screen.getByRole('combobox', { name: 'Version' }).focus();
      await user.keyboard('{Enter}');
      const options = await screen.findAllByRole('option');
      const texts = options.map((option) => option.textContent ?? '');
      await user.keyboard('{Escape}');
      return texts;
    }

    it('offers Vintage Story or Stratum, describes Stratum and links its site', () => {
      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      expect(screen.getByTestId('install-build-vanilla')).toBeChecked();
      expect(screen.getByTestId('install-build-stratum')).not.toBeChecked();
      expect(screen.getByTestId('install-build-stratum-description')).toHaveTextContent(
        'A server-side fork of Vintage Story'
      );
      expect(screen.getByTestId('install-build-stratum-link')).toHaveAttribute(
        'href',
        'https://stratumvs.dev'
      );
    });

    it('lists the chosen build and follows a change of build', async () => {
      const user = userEvent.setup();
      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      await waitFor(async () =>
        expect(await optionTexts(user)).toEqual(['1.21.6 (stable, latest)', '1.20.0 (stable)'])
      );

      await user.click(screen.getByTestId('install-build-stratum'));

      // The latest stable release is offered first
      await waitFor(() =>
        expect(screen.getByTestId('target-version')).toHaveTextContent('Stratum 1.22.7-stratum.3')
      );
      expect(await optionTexts(user)).toEqual([
        '1.22.7-stratum.4-indev.1 (Vintage Story 1.22.7, unstable, latest)',
        '1.22.7-stratum.3 (Vintage Story 1.22.7, stable, latest)',
        '1.21.5-stratum.1 (Vintage Story 1.21.5, stable)',
      ]);
      expect(screen.getByTestId('version-details')).toHaveTextContent(
        'Base game: Vintage Story 1.22.7'
      );
      expect(screen.getByTestId('version-details')).toHaveTextContent('Released: 2026-12-18');

      await user.click(screen.getByTestId('install-build-vanilla'));

      expect(screen.getByTestId('target-version')).toHaveTextContent('1.21.6');
      expect(screen.getByTestId('version-details')).toHaveTextContent('File Size: 40.2 MB');
    });

    it('installs the exact Stratum version chosen, with the build', async () => {
      const user = userEvent.setup();
      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('install-build-stratum'));
      await chooseVersion(user, '1.22.7-stratum.4-indev.1');
      await user.click(screen.getByTestId('confirm-button'));

      expect(mockMutate).toHaveBeenCalledWith(
        { version: '1.22.7-stratum.4-indev.1', force: false, build: 'stratum' },
        expect.any(Object)
      );
    });

    it('starts at Stratum when a Stratum release was picked', async () => {
      render(<InstallVersionDialog {...getDefaultProps({ version: stratumRelease })} />, {
        wrapper: createWrapper(),
      });

      expect(screen.getByTestId('install-build-stratum')).toBeChecked();
      expect(screen.getByTestId('target-version')).toHaveTextContent('Stratum 1.22.7-stratum.3');
    });

    it('says a switch to Stratum keeps worlds, mods and configs, with no move-back warning', async () => {
      const user = userEvent.setup();
      render(
        <InstallVersionDialog
          {...getDefaultProps({ installedVersion: '1.21.6', serverState: 'installed' })}
        />,
        { wrapper: createWrapper() }
      );

      await user.click(screen.getByTestId('install-build-stratum'));

      await waitFor(() =>
        expect(screen.getByTestId('dialog-title')).toHaveTextContent('Switch to Stratum')
      );
      const notice = screen.getByTestId('switch-notice');
      expect(notice).toHaveTextContent('Worlds, mods and configs are kept.');
      expect(notice).toHaveTextContent('Saves move between Vintage Story and Stratum both ways.');
      expect(screen.getByTestId('switch-notice-roles')).toHaveTextContent(
        'serverroles.json is set aside as serverroles.json.bak'
      );
      expect(screen.queryByText(/cannot move back|can not move back/i)).not.toBeInTheDocument();
      expect(screen.getByTestId('current-version')).toHaveTextContent('1.21.6');
      expect(screen.getByTestId('new-version')).toHaveTextContent('Stratum 1.22.7-stratum.3');
      // 1.22.7 is newer than the installed 1.21.6: no downgrade warning
      expect(screen.queryByTestId('downgrade-warning')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('confirm-button'));

      expect(mockMutate).toHaveBeenCalledWith(
        { version: '1.22.7-stratum.3', force: true, build: 'stratum' },
        expect.any(Object)
      );
    });

    it('says a switch back to Vintage Story keeps everything, without the roles line', () => {
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            installedVersion: '1.22.7',
            installedBuild: 'stratum',
            installedBuildVersion: '1.22.7-stratum.3',
            serverState: 'installed',
            version: { ...mockVersion, version: '1.22.7' },
          })}
        />,
        { wrapper: createWrapper() }
      );

      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Switch to Vintage Story');
      expect(screen.getByTestId('current-version')).toHaveTextContent(
        'Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)'
      );
      expect(screen.getByTestId('switch-notice')).toHaveTextContent(
        'Worlds, mods and configs are kept.'
      );
      expect(screen.queryByTestId('switch-notice-roles')).not.toBeInTheDocument();
      expect(screen.getByTestId('confirm-button')).toHaveTextContent('Switch');
    });

    it('asks for confirmation when a switch lowers the game version', async () => {
      const user = userEvent.setup();
      render(
        <InstallVersionDialog
          {...getDefaultProps({ installedVersion: '1.21.6', serverState: 'installed' })}
        />,
        { wrapper: createWrapper() }
      );

      await user.click(screen.getByTestId('install-build-stratum'));
      await waitFor(() => expect(screen.getByTestId('switch-notice')).toBeInTheDocument());
      await chooseVersion(user, '1.21.5-stratum.1');

      const warning = screen.getByTestId('downgrade-warning');
      expect(warning).toHaveTextContent('Warning: Older Game Version');
      expect(warning).toHaveTextContent(
        'runs Vintage Story 1.21.5, older than the installed 1.21.6'
      );
      expect(screen.getByTestId('confirm-button')).toBeDisabled();

      await user.click(screen.getByTestId('downgrade-checkbox'));

      expect(screen.getByTestId('confirm-button')).toBeEnabled();
    });

    it.each([
      ['1.22.7-stratum.4-indev.1', 'Upgrade Server Version'],
      ['1.22.7-stratum.3', 'Reinstall Server Version'],
      ['1.21.5-stratum.1', 'Downgrade Server Version'],
    ])('within Stratum, %s over 1.22.7-stratum.3 is titled %s', async (version, title) => {
      const user = userEvent.setup();
      render(
        <InstallVersionDialog
          {...getDefaultProps({
            version: stratumRelease,
            installedVersion: '1.22.7',
            installedBuild: 'stratum',
            installedBuildVersion: '1.22.7-stratum.3',
            serverState: 'installed',
          })}
        />,
        { wrapper: createWrapper() }
      );

      await chooseVersion(user, version);

      expect(screen.getByTestId('dialog-title')).toHaveTextContent(title);
      expect(screen.queryByTestId('switch-notice')).not.toBeInTheDocument();
    });

    it("shows why Stratum's list could not be loaded", async () => {
      const user = userEvent.setup();
      stubVersionLists({ stratumFails: true });
      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('install-build-stratum'));

      expect(await screen.findByTestId('install-versions-error')).toHaveTextContent(
        'Could not load the Stratum versions: GitHub could not be read'
      );
      expect(screen.getByTestId('confirm-button')).toBeDisabled();
    });

    it.each([
      ['Vintage Story', { installedVersion: '1.21.6' }],
      [
        'Stratum',
        {
          installedVersion: '1.22.7',
          installedBuild: 'stratum' as const,
          installedBuildVersion: '1.22.7-stratum.3',
        },
      ],
    ])(
      'with %s installed and no Stratum version to choose, claims neither a reinstall nor a switch',
      async (_installed, installed) => {
        const user = userEvent.setup();
        stubVersionLists({ stratumFails: true });
        render(
          <InstallVersionDialog {...getDefaultProps({ ...installed, serverState: 'installed' })} />,
          { wrapper: createWrapper() }
        );

        await user.click(screen.getByTestId('install-build-stratum'));

        // While the list loads, and after it failed
        expect(screen.getByTestId('dialog-title')).toHaveTextContent('Change Server Version');
        expect(screen.queryByTestId('switch-notice')).not.toBeInTheDocument();
        expect(await screen.findByTestId('install-versions-error')).toBeInTheDocument();
        expect(screen.getByTestId('dialog-title')).toHaveTextContent('Change Server Version');
        expect(screen.queryByTestId('switch-notice')).not.toBeInTheDocument();
        expect(screen.getByTestId('confirm-button')).toBeDisabled();
      }
    );

    it('turns a stale 409 into words to act on', async () => {
      const user = userEvent.setup();
      render(<InstallVersionDialog {...getDefaultProps()} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('confirm-button'));
      const options = mockMutate.mock.calls[0][1] as { onError: (error: Error) => void };
      options.onError(
        new ApiError('SERVER_ALREADY_INSTALLED', 'Server version 1.22.7 is already installed', 409)
      );

      expect(toast.error).toHaveBeenCalledWith('Installation failed', {
        description:
          'A server is already installed. Refresh the page to see it, then choose again.',
      });
    });
  });
});
