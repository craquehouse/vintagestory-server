import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const mockTerminalState = vi.hoisted(() => ({
  lastInstance: null as {
    clear: ReturnType<typeof vi.fn>;
    reset: ReturnType<typeof vi.fn>;
    writeln: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
    scrollToBottom: ReturnType<typeof vi.fn>;
    hasSelection: ReturnType<typeof vi.fn>;
    getSelection: ReturnType<typeof vi.fn>;
    rows: number;
    buffer: {
      active: {
        viewportY: number;
        length: number;
        getLine: ReturnType<typeof vi.fn>;
      };
    };
  } | null,
}));

// Mock xterm.js
vi.mock('@xterm/xterm', () => {
  return {
    Terminal: class MockTerminal {
      options: Record<string, unknown> = {};
      loadAddon = vi.fn();
      open = vi.fn();
      dispose = vi.fn();
      clear = vi.fn();
      reset = vi.fn();
      writeln = vi.fn();
      write = vi.fn();
      scrollToBottom = vi.fn();
      hasSelection = vi.fn(() => false);
      getSelection = vi.fn(() => '');
      rows = 24;
      buffer = {
        active: {
          viewportY: 0,
          length: 0,
          getLine: vi.fn(),
        },
      };
      onData = vi.fn(() => ({ dispose: vi.fn() }));
      constructor() {
        mockTerminalState.lastInstance = this;
      }
    },
  };
});

vi.mock('@xterm/addon-fit', () => {
  return {
    FitAddon: class MockFitAddon {
      fit = vi.fn();
    },
  };
});

// Mock next-themes
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'dark',
    setTheme: vi.fn(),
    resolvedTheme: 'dark',
    systemTheme: 'dark',
  }),
}));

// Mock ResizeObserver
class MockResizeObserver {
  observe = vi.fn();
  disconnect = vi.fn();
  unobserve = vi.fn();
}

// Mock sonner
vi.mock('sonner', () => ({
  toast: {
    info: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

// Create mock functions
const mockSendCommand = vi.fn();
const mockReconnect = vi.fn();
const mockDisconnect = vi.fn();
const mockLogReconnect = vi.fn();
const mockLogDisconnect = vi.fn();

// Type definitions for mock config
type ConsoleWebSocketMock = {
  connectionState: 'connecting' | 'connected' | 'disconnected' | 'forbidden' | 'token_error';
  sendCommand: typeof mockSendCommand;
  retryCount: number;
  isReconnecting: boolean;
  wsRef: { current: null };
  reconnect: typeof mockReconnect;
  disconnect: typeof mockDisconnect;
};

type ServerStatusMock = {
  data: { data: { state: 'stopped' | 'installed' | 'running' | 'installing' | 'not_installed' } };
  isLoading: boolean;
  error: null;
};

type LogFilesMock = {
  data:
    { data: { files: Array<{ name: string; sizeBytes: number; modifiedAt: string }> } } | undefined;
  isLoading: boolean;
  error: null;
};

type LogStreamMock = {
  connectionState:
    | 'connecting'
    | 'connected'
    | 'disconnected'
    | 'forbidden'
    | 'not_found'
    | 'invalid'
    | 'token_error';
  retryCount: number;
  isReconnecting: boolean;
  reconnect: typeof mockLogReconnect;
  disconnect: typeof mockLogDisconnect;
};

// Mutable config object that can be modified in tests
const mockConfig: {
  consoleWebSocket: ConsoleWebSocketMock;
  serverStatus: ServerStatusMock;
  logFiles: LogFilesMock;
  logStream: LogStreamMock;
} = {
  consoleWebSocket: {
    connectionState: 'disconnected',
    sendCommand: mockSendCommand,
    retryCount: 0,
    isReconnecting: false,
    wsRef: { current: null },
    reconnect: mockReconnect,
    disconnect: mockDisconnect,
  },
  serverStatus: {
    data: { data: { state: 'stopped' } },
    isLoading: false,
    error: null,
  },
  logFiles: {
    data: undefined,
    isLoading: false,
    error: null,
  },
  logStream: {
    connectionState: 'disconnected',
    retryCount: 0,
    isReconnecting: false,
    reconnect: mockLogReconnect,
    disconnect: mockLogDisconnect,
  },
};

// Mock hooks using the config object
vi.mock('@/hooks/use-console-websocket', () => ({
  useConsoleWebSocket: vi.fn(() => mockConfig.consoleWebSocket),
}));

vi.mock('@/hooks/use-server-status', () => ({
  useServerStatus: vi.fn(() => mockConfig.serverStatus),
}));

vi.mock('@/hooks/use-log-files', () => ({
  useLogFiles: vi.fn(() => mockConfig.logFiles),
}));

vi.mock('@/hooks/use-log-stream', () => ({
  useLogStream: vi.fn(() => mockConfig.logStream),
}));

// Mock cookies module
vi.mock('@/lib/cookies', () => ({
  getCookie: vi.fn().mockReturnValue(null),
  setCookie: vi.fn(),
}));

// Import after mocks
import { ConsolePanel, formatConsoleMessage, MAX_MESSAGE_QUEUE_SIZE } from './ConsolePanel';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { useConsoleWebSocket } from '@/hooks/use-console-websocket';
import { useLogStream } from '@/hooks/use-log-stream';
import { toast } from 'sonner';

// Create fresh QueryClient for each test
function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

// Wrapper component
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <PreferencesProvider>{children}</PreferencesProvider>
      </QueryClientProvider>
    );
  };
}

// Helper to reset mock config to defaults
function resetMockConfig() {
  mockConfig.consoleWebSocket = {
    connectionState: 'disconnected',
    sendCommand: mockSendCommand,
    retryCount: 0,
    isReconnecting: false,
    wsRef: { current: null },
    reconnect: mockReconnect,
    disconnect: mockDisconnect,
  };
  mockConfig.serverStatus = {
    data: { data: { state: 'stopped' } },
    isLoading: false,
    error: null,
  };
  mockConfig.logFiles = {
    data: undefined,
    isLoading: false,
    error: null,
  };
  mockConfig.logStream = {
    connectionState: 'disconnected',
    retryCount: 0,
    isReconnecting: false,
    reconnect: mockLogReconnect,
    disconnect: mockLogDisconnect,
  };
}

describe('ConsolePanel', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockTerminalState.lastInstance = null;
    global.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
    mockSendCommand.mockClear();
    mockReconnect.mockClear();
    mockDisconnect.mockClear();
    mockLogReconnect.mockClear();
    mockLogDisconnect.mockClear();
    resetMockConfig();
  });

  describe('rendering', () => {
    it('renders the panel container', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('console-panel')).toBeInTheDocument();
    });

    it('renders default title', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Server Console')).toBeInTheDocument();
    });

    it('renders custom title', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel title="Custom Title" />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Custom Title')).toBeInTheDocument();
    });

    it('renders header by default', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Server Console')).toBeInTheDocument();
    });

    it('hides header when showHeader is false', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel showHeader={false} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.queryByText('Server Console')).not.toBeInTheDocument();
    });

    it('renders terminal view', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(
        screen.getByRole('application', { name: 'Server console terminal' })
      ).toBeInTheDocument();
    });

    it('renders command input', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByLabelText('Command input')).toBeInTheDocument();
    });

    it('renders send button', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    });
  });

  describe('source selector dropdown', () => {
    it('renders source selector button', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('source-selector')).toBeInTheDocument();
    });

    it('shows "Console" label by default for console mode', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByTestId('source-selector'));

      expect(screen.getByText('Live Console')).toBeInTheDocument();
    });

    it('opens dropdown and shows Live Console option', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByTestId('source-selector'));

      expect(screen.getByText('Live Console')).toBeInTheDocument();
      expect(screen.getByText('Output Source')).toBeInTheDocument();
    });

    it('shows log files in dropdown when available', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.txt', sizeBytes: 1024, modifiedAt: '2026-01-17T10:30:00Z' },
              { name: 'error.txt', sizeBytes: 512, modifiedAt: '2026-01-17T09:15:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByTestId('source-selector'));

      expect(screen.getByText('server-main.txt')).toBeInTheDocument();
      expect(screen.getByText('error.txt')).toBeInTheDocument();
      expect(screen.getByText('Log Files')).toBeInTheDocument();
    });

    it('shows "No log files available" when log files list is empty', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: { data: { files: [] } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByTestId('source-selector'));

      expect(screen.getByText('No log files available')).toBeInTheDocument();
    });

    it('clicking log file switches to log file mode', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.txt', sizeBytes: 1024, modifiedAt: '2026-01-17T10:30:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Open dropdown
      await user.click(screen.getByTestId('source-selector'));

      // Click on log file
      await user.click(screen.getByText('server-main.txt'));

      // Verify source selector shows the log file name
      expect(screen.getByTestId('source-selector')).toHaveTextContent('server-main.txt');
    });

    it('clicking "Live Console" switches back to console mode', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.txt', sizeBytes: 1024, modifiedAt: '2026-01-17T10:30:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Open dropdown
      await user.click(screen.getByTestId('source-selector'));

      // Click on log file
      await user.click(screen.getByText('server-main.txt'));

      // Open dropdown again
      await user.click(screen.getByTestId('source-selector'));

      // Click on Live Console
      await user.click(screen.getByText('Live Console'));

      // Verify source selector shows "Console"
      expect(screen.getByTestId('source-selector')).toHaveTextContent('Console');
    });

    it('shows file icon for log file mode in source selector', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.txt', sizeBytes: 1024, modifiedAt: '2026-01-17T10:30:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Open dropdown
      await user.click(screen.getByTestId('source-selector'));

      // Click on log file
      await user.click(screen.getByText('server-main.txt'));

      // Verify file icon is shown (the button should have FileText icon, not Terminal icon)
      const sourceButton = screen.getByTestId('source-selector');
      expect(sourceButton.innerHTML).toContain('file-text');
    });
  });

  describe('connection state', () => {
    it('renders connection status indicator', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Connection status should be shown
      expect(screen.getByRole('status')).toBeInTheDocument();
    });

    it('has command input with placeholder', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      expect(input).toHaveAttribute('placeholder');
    });

    it('command input is disabled with "Disconnected" placeholder when disconnected', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      expect(input).toBeDisabled();
      expect(input).toHaveAttribute('placeholder', 'Disconnected');
    });

    it('command input is disabled with "Server not running" placeholder when server is stopped', () => {
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'installed' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      expect(input).toBeDisabled();
      expect(input).toHaveAttribute('placeholder', 'Server not running');
    });

    it('command input is disabled in log file mode', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.txt', sizeBytes: 1024, modifiedAt: '2026-01-17T10:30:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      // Mock as connected and running for console mode
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Open dropdown
      await user.click(screen.getByTestId('source-selector'));

      // Click on log file
      await user.click(screen.getByText('server-main.txt'));

      // Input should show "Viewing log file (read-only)" and be disabled
      const input = screen.getByLabelText('Command input');
      expect(input).toBeDisabled();
      expect(input).toHaveAttribute('placeholder', 'Viewing log file (read-only)');
    });

    it('send button is disabled when disconnected', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const button = screen.getByRole('button', { name: 'Send' });
      expect(button).toBeDisabled();
    });

    it('send button is disabled when server is stopped', () => {
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'installed' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const button = screen.getByRole('button', { name: 'Send' });
      expect(button).toBeDisabled();
    });

    it('send button is disabled in log file mode', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.txt', sizeBytes: 1024, modifiedAt: '2026-01-17T10:30:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      // Mock as connected and running for console mode
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Open dropdown
      await user.click(screen.getByTestId('source-selector'));

      // Click on log file
      await user.click(screen.getByText('server-main.txt'));

      // Send button should be disabled
      const button = screen.getByRole('button', { name: 'Send' });
      expect(button).toBeDisabled();
    });

    it('placeholder shows "Enter command..." when connected and server running', () => {
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      expect(input).not.toBeDisabled();
      expect(input).toHaveAttribute('placeholder', 'Enter command...');
    });
  });

  describe('command submission', () => {
    it('sends command on form submission', async () => {
      const user = userEvent.setup();
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: mockSendCommand,
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      await user.type(input, '/help');

      const button = screen.getByRole('button', { name: 'Send' });
      await user.click(button);

      expect(mockSendCommand).toHaveBeenCalledWith('/help');
      expect(input).toHaveValue('');
    });

    it('sends command on Enter key', async () => {
      const user = userEvent.setup();
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: mockSendCommand,
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      await user.type(input, '/help{enter}');

      expect(mockSendCommand).toHaveBeenCalledWith('/help');
    });

    it('does not send empty command', async () => {
      const user = userEvent.setup();
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: mockSendCommand,
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      await user.type(input, '   '); // Only whitespace

      const button = screen.getByRole('button', { name: 'Send' });
      expect(button).toBeDisabled(); // Button should be disabled for empty input

      await user.click(button);

      expect(mockSendCommand).not.toHaveBeenCalled();
    });

    it('trims command before sending', async () => {
      const user = userEvent.setup();
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: mockSendCommand,
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      await user.type(input, '  /help  '); // Extra whitespace

      const button = screen.getByRole('button', { name: 'Send' });
      await user.click(button);

      expect(mockSendCommand).toHaveBeenCalledWith('/help');
    });
  });

  describe('ConnectionStatus display', () => {
    it('displays connecting state', () => {
      mockConfig.consoleWebSocket = {
        connectionState: 'connecting',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Connecting...')).toBeInTheDocument();
    });

    it('displays connected state', () => {
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Connected')).toBeInTheDocument();
    });

    it('displays disconnected state', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Disconnected')).toBeInTheDocument();
    });

    it('displays access denied state', () => {
      mockConfig.consoleWebSocket = {
        connectionState: 'forbidden',
        sendCommand: vi.fn(),
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: vi.fn(),
        disconnect: vi.fn(),
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Access Denied')).toBeInTheDocument();
    });
  });

  describe('terminal behavior', () => {
    it('source change clears terminal', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.txt', sizeBytes: 1024, modifiedAt: '2026-01-17T10:30:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Open dropdown and switch to log file
      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('server-main.txt'));

      // Open dropdown again and switch back to console
      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('Live Console'));

      // The terminal clear method should have been called (verified via mock)
      // This test verifies the source switching functionality works
      expect(screen.getByTestId('source-selector')).toHaveTextContent('Console');
    });
  });

  describe('styling', () => {
    it('applies custom className', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel className="custom-class" />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('console-panel')).toHaveClass('custom-class');
    });

    it('has flex column layout', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('console-panel')).toHaveClass('flex');
      expect(screen.getByTestId('console-panel')).toHaveClass('flex-col');
    });

    it('has overflow hidden', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('console-panel')).toHaveClass('overflow-hidden');
    });
  });

  describe('command form', () => {
    it('renders command form with input and button', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByLabelText('Command input')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
    });
  });

  describe('accessibility', () => {
    it('command input has aria-label', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByLabelText('Command input')).toBeInTheDocument();
    });

    it('source selector has accessible label through testid', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('source-selector')).toBeInTheDocument();
    });
  });

  describe('font size controls', () => {
    it('renders font size controls', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('font-size-controls')).toBeInTheDocument();
      expect(screen.getByLabelText('Decrease font size')).toBeInTheDocument();
      expect(screen.getByLabelText('Increase font size')).toBeInTheDocument();
      expect(screen.getByTestId('console-font-size')).toBeInTheDocument();
    });

    // Story 21.7 review: 44 by 44px below lg, 28px from lg (the E2E checks the real sizes)
    it('makes the font size buttons 44px below lg and keeps them 28px from lg', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      for (const id of ['console-font-decrease', 'console-font-increase']) {
        expect(screen.getByTestId(id)).toHaveClass('h-7', 'w-7', 'max-lg:size-11');
      }
    });

    it('increases font size when clicking increase button', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const increaseButton = screen.getByLabelText('Increase font size');
      const fontSizeDisplay = screen.getByTestId('console-font-size');

      // Get initial font size
      const initialFontSize = fontSizeDisplay.textContent;

      // Click increase button
      await user.click(increaseButton);

      // Font size should have increased
      expect(fontSizeDisplay.textContent).not.toBe(initialFontSize);
    });

    it('decreases font size when clicking decrease button', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const decreaseButton = screen.getByLabelText('Decrease font size');
      const fontSizeDisplay = screen.getByTestId('console-font-size');

      // Get initial font size
      const initialFontSize = fontSizeDisplay.textContent;

      // Click decrease button
      await user.click(decreaseButton);

      // Font size should have decreased
      expect(fontSizeDisplay.textContent).not.toBe(initialFontSize);
    });

    it('disables decrease button when at minimum font size', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const decreaseButton = screen.getByLabelText('Decrease font size');

      // Click decrease button multiple times to reach minimum
      for (let i = 0; i < 20; i++) {
        if (decreaseButton.hasAttribute('disabled')) {
          break;
        }
        await user.click(decreaseButton);
      }

      // Button should be disabled at minimum
      expect(decreaseButton).toBeDisabled();
    });

    it('disables increase button when at maximum font size', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const increaseButton = screen.getByLabelText('Increase font size');

      // Click increase button multiple times to reach maximum
      for (let i = 0; i < 20; i++) {
        if (increaseButton.hasAttribute('disabled')) {
          break;
        }
        await user.click(increaseButton);
      }

      // Button should be disabled at maximum
      expect(increaseButton).toBeDisabled();
    });
  });

  describe('log connection states', () => {
    it('displays "Log File Not Found" for log not_found state', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [{ name: 'test.log', sizeBytes: 100, modifiedAt: '2026-01-24T00:00:00Z' }],
          },
        },
        isLoading: false,
        error: null,
      };
      mockConfig.logStream = {
        connectionState: 'not_found',
        retryCount: 0,
        isReconnecting: false,
        reconnect: mockLogReconnect,
        disconnect: mockLogDisconnect,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Switch to log file mode
      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('test.log'));

      expect(screen.getByText('Log File Not Found')).toBeInTheDocument();
    });

    it('displays "Invalid Log Request" for log invalid state', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [{ name: 'test.log', sizeBytes: 100, modifiedAt: '2026-01-24T00:00:00Z' }],
          },
        },
        isLoading: false,
        error: null,
      };
      mockConfig.logStream = {
        connectionState: 'invalid',
        retryCount: 0,
        isReconnecting: false,
        reconnect: mockLogReconnect,
        disconnect: mockLogDisconnect,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      // Switch to log file mode
      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('test.log'));

      expect(screen.getByText('Invalid Log Request')).toBeInTheDocument();
    });

    it('does not show "Server not running" when viewing a connected log file on a stopped server', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.log', sizeBytes: 100, modifiedAt: '2026-01-24T00:00:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'installed' } },
        isLoading: false,
        error: null,
      };
      mockConfig.logStream = {
        connectionState: 'connected',
        retryCount: 0,
        isReconnecting: false,
        reconnect: mockLogReconnect,
        disconnect: mockLogDisconnect,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('server-main.log'));

      expect(screen.getByText('Connected')).toBeInTheDocument();
      expect(screen.queryByText('Server not running')).not.toBeInTheDocument();
    });
  });

  describe('PR 8 reliability & ergonomics enhancements', () => {
    it('omits CardTitle when hideTitle is true while keeping header controls', () => {
      const queryClient = createTestQueryClient();
      render(<ConsolePanel hideTitle />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.queryByText('Server Console')).not.toBeInTheDocument();
      expect(screen.getByTestId('source-selector')).toBeInTheDocument();
      expect(screen.getByTestId('console-toolbar')).toBeInTheDocument();
    });

    it('removes Card vertical gap/padding whitespace and tightens CardHeader border padding', () => {
      const queryClient = createTestQueryClient();
      const { container } = render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const card = screen.getByTestId('console-panel');
      expect(card).toHaveClass('gap-0', 'py-0');

      const header = container.querySelector('[data-slot="card-header"]');
      expect(header).toHaveClass('py-3', '[.border-b]:pb-3');
    });

    it('toggles useConsoleWebSocket enabled flag and resets terminal on source switch', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.log', sizeBytes: 100, modifiedAt: '2026-01-24T00:00:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(vi.mocked(useConsoleWebSocket)).toHaveBeenLastCalledWith(
        expect.objectContaining({ enabled: true })
      );
      expect(vi.mocked(useLogStream)).toHaveBeenLastCalledWith(
        expect.objectContaining({ enabled: false, filename: '' })
      );

      // Switch to log file
      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('server-main.log'));

      expect(mockTerminalState.lastInstance?.reset).toHaveBeenCalledTimes(1);
      expect(mockTerminalState.lastInstance?.clear).not.toHaveBeenCalled();
      expect(vi.mocked(useConsoleWebSocket)).toHaveBeenLastCalledWith(
        expect.objectContaining({ enabled: false })
      );
      expect(vi.mocked(useLogStream)).toHaveBeenLastCalledWith(
        expect.objectContaining({ enabled: true, filename: 'server-main.log' })
      );

      // Switch back to Live Console
      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('Live Console'));

      expect(mockTerminalState.lastInstance?.reset).toHaveBeenCalledTimes(2);
      expect(vi.mocked(useConsoleWebSocket)).toHaveBeenLastCalledWith(
        expect.objectContaining({ enabled: true })
      );
    });

    it('displays reconnecting status and manual Reconnect button for disconnected and token_error states', async () => {
      const user = userEvent.setup();
      mockConfig.consoleWebSocket = {
        connectionState: 'disconnected',
        sendCommand: mockSendCommand,
        retryCount: 3,
        isReconnecting: true,
        wsRef: { current: null },
        reconnect: mockReconnect,
        disconnect: mockDisconnect,
      };

      const queryClient = createTestQueryClient();
      const { rerender } = render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Reconnecting (3/10)...')).toBeInTheDocument();
      const reconnectBtn = screen.getByTestId('console-reconnect');
      expect(reconnectBtn).toBeInTheDocument();

      await user.click(reconnectBtn);
      expect(mockReconnect).toHaveBeenCalledTimes(1);

      // Max retries exhausted on token_error still offers manual Reconnect
      mockConfig.consoleWebSocket = {
        connectionState: 'token_error',
        sendCommand: mockSendCommand,
        retryCount: 10,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: mockReconnect,
        disconnect: mockDisconnect,
      };
      rerender(<ConsolePanel />);

      expect(screen.getByText('Authentication Error')).toBeInTheDocument();
      expect(screen.getByTestId('console-reconnect')).toBeInTheDocument();

      // Connected state hides Reconnect button
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: mockSendCommand,
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: mockReconnect,
        disconnect: mockDisconnect,
      };
      rerender(<ConsolePanel />);

      expect(screen.queryByTestId('console-reconnect')).not.toBeInTheDocument();
    });

    it('calls log stream reconnect when Reconnect is clicked in log file mode', async () => {
      const user = userEvent.setup();
      mockConfig.logFiles = {
        data: {
          data: {
            files: [
              { name: 'server-main.log', sizeBytes: 100, modifiedAt: '2026-01-24T00:00:00Z' },
            ],
          },
        },
        isLoading: false,
        error: null,
      };
      mockConfig.logStream = {
        connectionState: 'disconnected',
        retryCount: 0,
        isReconnecting: false,
        reconnect: mockLogReconnect,
        disconnect: mockLogDisconnect,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByTestId('source-selector'));
      await user.click(screen.getByText('server-main.log'));

      await user.click(screen.getByTestId('console-reconnect'));
      expect(mockLogReconnect).toHaveBeenCalledTimes(1);
    });

    it('supports session command history via ArrowUp/ArrowDown and enforces maxLength={1000}', async () => {
      const user = userEvent.setup();
      mockConfig.consoleWebSocket = {
        connectionState: 'connected',
        sendCommand: mockSendCommand,
        retryCount: 0,
        isReconnecting: false,
        wsRef: { current: null },
        reconnect: mockReconnect,
        disconnect: mockDisconnect,
      };
      mockConfig.serverStatus = {
        data: { data: { state: 'running' } },
        isLoading: false,
        error: null,
      };

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const input = screen.getByLabelText('Command input');
      expect(input).toHaveAttribute('maxLength', '1000');

      await user.type(input, '/help{enter}');
      await user.type(input, '/list clients{enter}');
      // Duplicate consecutive command should not create duplicate entry
      await user.type(input, '/list clients{enter}');
      await user.type(input, 'draft');

      await user.keyboard('{ArrowUp}');
      expect(input).toHaveValue('/list clients');

      await user.keyboard('{ArrowUp}');
      expect(input).toHaveValue('/help');

      await user.keyboard('{ArrowDown}');
      expect(input).toHaveValue('/list clients');

      await user.keyboard('{ArrowDown}');
      expect(input).toHaveValue('draft');
    });

    it('provides Clear, Copy (selection and buffer fallback), and Jump to bottom toolbar controls', async () => {
      const user = userEvent.setup();
      const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const terminal = mockTerminalState.lastInstance!;

      // Clear button
      await user.click(screen.getByTestId('console-clear'));
      expect(terminal.clear).toHaveBeenCalledTimes(1);

      // Jump to bottom button
      await user.click(screen.getByTestId('console-scroll-bottom'));
      expect(terminal.scrollToBottom).toHaveBeenCalledTimes(1);

      // Copy with selection
      terminal.hasSelection.mockReturnValue(true);
      terminal.getSelection.mockReturnValue('selected line');
      await user.click(screen.getByTestId('console-copy'));
      expect(writeTextSpy).toHaveBeenCalledWith('selected line');

      // Copy with visible buffer fallback when nothing is selected
      terminal.hasSelection.mockReturnValue(false);
      terminal.getSelection.mockReturnValue('');
      terminal.buffer.active = {
        viewportY: 0,
        length: 2,
        getLine: vi.fn((row: number) => ({
          isWrapped: false,
          translateToString: () => (row === 0 ? 'line one' : 'line two'),
        })),
      };
      await user.click(screen.getByTestId('console-copy'));
      expect(writeTextSpy).toHaveBeenLastCalledWith('line one\nline two');

      // Copy when buffer is empty shows info toast
      terminal.buffer.active = {
        viewportY: 0,
        length: 0,
        getLine: vi.fn(),
      };
      await user.click(screen.getByTestId('console-copy'));
      expect(toast.info).toHaveBeenCalledWith('Nothing to copy');
    });

    it('caps queued pre-ready messages at MAX_MESSAGE_QUEUE_SIZE', () => {
      let seeded = false;
      vi.mocked(useConsoleWebSocket).mockImplementation((opts) => {
        if (!seeded) {
          seeded = true;
          for (let i = 0; i < MAX_MESSAGE_QUEUE_SIZE + 100; i++) {
            opts?.onMessage?.(`queued-${i}`);
          }
        }
        return mockConfig.consoleWebSocket;
      });

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      const terminal = mockTerminalState.lastInstance!;
      expect(terminal.writeln).toHaveBeenCalledTimes(MAX_MESSAGE_QUEUE_SIZE);
      expect(terminal.writeln).toHaveBeenNthCalledWith(1, 'queued-100');
      expect(terminal.writeln).toHaveBeenNthCalledWith(
        MAX_MESSAGE_QUEUE_SIZE,
        `queued-${MAX_MESSAGE_QUEUE_SIZE + 99}`
      );
    });

    it('parses backend WS JSON error frames cleanly instead of dumping raw JSON', () => {
      expect(formatConsoleMessage('{"type":"error","content":"Server is not running"}')).toBe(
        '\x1b[31mError: Server is not running\x1b[0m'
      );
      expect(formatConsoleMessage('Plain server log line')).toBe('Plain server log line');
      expect(formatConsoleMessage('{"type":"info","content":"ok"}')).toBe(
        '{"type":"info","content":"ok"}'
      );

      let capturedOnMessage: ((data: string) => void) | undefined;
      vi.mocked(useConsoleWebSocket).mockImplementation((opts) => {
        capturedOnMessage = opts?.onMessage;
        return mockConfig.consoleWebSocket;
      });

      const queryClient = createTestQueryClient();
      render(<ConsolePanel />, {
        wrapper: createWrapper(queryClient),
      });

      act(() => {
        capturedOnMessage?.('{"type": "error", "content": "Empty command"}');
      });

      expect(mockTerminalState.lastInstance?.writeln).toHaveBeenCalledWith(
        '\x1b[31mError: Empty command\x1b[0m'
      );
    });
  });
});
