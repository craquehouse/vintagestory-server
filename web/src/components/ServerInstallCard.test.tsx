import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { ServerInstallCard } from './ServerInstallCard';
import type { InstallStatus } from '@/api/types';
import * as sonner from 'sonner';

// Create a fresh QueryClient for each test
function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

// Wrapper component for rendering with providers
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('ServerInstallCard', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('empty state (AC: 1)', () => {
    it('renders version input field when not installing', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByRole('textbox', { name: /server version/i })).toBeInTheDocument();
    });

    it('renders Install Server button when not installing', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByRole('button', { name: /install server/i })).toBeInTheDocument();
    });

    it('shows correct title and description in empty state', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Install Server')).toBeInTheDocument();
      expect(screen.getByText(/enter the vintagestory version to install/i)).toBeInTheDocument();
    });

    it('disables install button when version is empty', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      const installButton = screen.getByRole('button', { name: /install server/i });
      expect(installButton).toBeDisabled();
    });

    it('enables install button when version is entered', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      await user.type(screen.getByRole('textbox', { name: /server version/i }), '1.21.3');

      const installButton = screen.getByRole('button', { name: /install server/i });
      expect(installButton).not.toBeDisabled();
    });
  });

  describe('installing state (AC: 2)', () => {
    const mockInstallStatus: InstallStatus = {
      state: 'installing',
      stage: 'downloading',
      percentage: 45,
      version: '1.21.3',
      error: null,
      errorCode: null,
      message: 'Downloading VintageStory 1.21.3...',
    };

    it('shows progress indicator during installation', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={true} installStatus={mockInstallStatus} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByRole('status', { name: /installation progress/i })).toBeInTheDocument();
    });

    it('displays current progress percentage', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={true} installStatus={mockInstallStatus} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('45%')).toBeInTheDocument();
    });

    it('displays current stage', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={true} installStatus={mockInstallStatus} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Downloading...')).toBeInTheDocument();
    });

    it('displays progress message', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={true} installStatus={mockInstallStatus} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Downloading VintageStory 1.21.3...')).toBeInTheDocument();
    });

    it('hides version input and install button during installation', () => {
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={true} installStatus={mockInstallStatus} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.queryByRole('textbox', { name: /server version/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /install server/i })).not.toBeInTheDocument();
    });

    it.each([
      ['downloading', 'Downloading...'],
      ['extracting', 'Extracting...'],
      ['preparing', 'Preparing...'],
      ['configuring', 'Configuring...'],
      [null, 'Installing...'],
    ] as const)('shows the stage %s as "%s"', (stage, display) => {
      render(
        <ServerInstallCard
          isInstalling={true}
          installStatus={{ ...mockInstallStatus, stage, message: null }}
        />,
        { wrapper: createWrapper(createTestQueryClient()) }
      );

      expect(screen.getByText(display)).toBeInTheDocument();
    });

    it('shows an indeterminate bar and no percent sign while the percentage is null', () => {
      render(
        <ServerInstallCard
          isInstalling={true}
          installStatus={{ ...mockInstallStatus, stage: 'extracting', percentage: null }}
        />,
        { wrapper: createWrapper(createTestQueryClient()) }
      );

      expect(screen.getByTestId('install-progress')).not.toHaveTextContent('%');
      expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    });

    it('shows 0% when the download has just started', () => {
      render(
        <ServerInstallCard
          isInstalling={true}
          installStatus={{ ...mockInstallStatus, percentage: 0 }}
        />,
        { wrapper: createWrapper(createTestQueryClient()) }
      );

      expect(screen.getByText('0%')).toBeInTheDocument();
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    });

    it('shows progress, not the version input, before the first install status', () => {
      render(<ServerInstallCard isInstalling={true} />, {
        wrapper: createWrapper(createTestQueryClient()),
      });

      expect(screen.getByTestId('install-progress')).toHaveTextContent('Installing...');
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('ignores the result of an earlier installation', () => {
      render(
        <ServerInstallCard
          isInstalling={true}
          installStatus={{
            ...mockInstallStatus,
            state: 'error',
            stage: null,
            percentage: null,
            error: 'boom',
            message: 'boom',
          }}
        />,
        { wrapper: createWrapper(createTestQueryClient()) }
      );

      expect(screen.getByTestId('install-progress')).toHaveTextContent(/^Installing\.\.\.$/);
    });
  });

  describe('install action', () => {
    it('calls install endpoint when button is clicked', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Installation started' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      await user.type(screen.getByRole('textbox', { name: /server version/i }), '1.21.3');
      await user.click(screen.getByRole('button', { name: /install server/i }));

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          'http://localhost:8080/api/v1alpha1/server/install',
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ version: '1.21.3', force: false, build: 'vanilla' }),
          })
        );
      });
    });

    it('shows loading state on button during mutation', async () => {
      const user = userEvent.setup();
      let resolvePromise: () => void;
      const pendingPromise = new Promise<void>((resolve) => {
        resolvePromise = resolve;
      });

      const mockFetch = vi.fn().mockImplementation(async () => {
        await pendingPromise;
        return {
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: { message: 'Started' } }),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      await user.type(screen.getByRole('textbox', { name: /server version/i }), '1.21.3');
      await user.click(screen.getByRole('button', { name: /install server/i }));

      await waitFor(() => {
        expect(screen.getByText(/installing/i)).toBeInTheDocument();
      });

      // Cleanup
      resolvePromise!();
    });
  });

  describe('validation and error handling', () => {
    it('disables install button when version is only whitespace', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByRole('textbox', { name: /server version/i });
      const installButton = screen.getByRole('button', { name: /install server/i });

      // Type only whitespace
      await user.type(input, '   ');

      // Button should be disabled (which prevents handleInstall from being called)
      await waitFor(() => {
        expect(installButton).toBeDisabled();
      });
    });

    it('shows validation error when install is attempted with empty version', async () => {
      const toastErrorSpy = vi.spyOn(sonner.toast, 'error');
      const queryClient = createTestQueryClient();

      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByRole('textbox', { name: /server version/i });
      const button = screen.getByRole('button', { name: /install server/i });

      // Set input to whitespace - this sets the internal state but doesn't prevent us
      // from programmatically accessing the button's onClick
      fireEvent.change(input, { target: { value: '   ' } });

      // Get the React fiber to access the onClick prop directly
      // @ts-ignore - accessing React internal for testing
      const fiberKey = Object.keys(button).find((key) => key.startsWith('__reactProps'));
      if (fiberKey) {
        // @ts-ignore
        const props = button[fiberKey];
        if (props?.onClick) {
          // Call onClick directly, bypassing disabled state
          props.onClick({ preventDefault: () => {}, stopPropagation: () => {} });
        }
      }

      // Verify the validation error toast was shown
      await waitFor(() => {
        expect(toastErrorSpy).toHaveBeenCalledWith('Please enter a version', {
          description: 'A version number is required to install the server.',
        });
      });

      toastErrorSpy.mockRestore();
    });

    it('shows error toast when installation fails', async () => {
      const user = userEvent.setup();
      const toastErrorSpy = vi.spyOn(sonner.toast, 'error');

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: () =>
          Promise.resolve({
            status: 'error',
            error: 'Internal server error',
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      await user.type(screen.getByRole('textbox', { name: /server version/i }), '1.21.3');
      await user.click(screen.getByRole('button', { name: /install server/i }));

      // Wait for the error to be processed
      await waitFor(() => {
        expect(toastErrorSpy).toHaveBeenCalledWith('Failed to start installation', {
          description: expect.any(String),
        });
      });

      toastErrorSpy.mockRestore();
    });

    it('trims whitespace from version before installation', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Installation started' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ServerInstallCard isInstalling={false} />, {
        wrapper: createWrapper(queryClient),
      });

      await user.type(screen.getByRole('textbox', { name: /server version/i }), '  1.21.3  ');
      await user.click(screen.getByRole('button', { name: /install server/i }));

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          'http://localhost:8080/api/v1alpha1/server/install',
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ version: '1.21.3', force: false, build: 'vanilla' }),
          })
        );
      });
    });
  });
});
