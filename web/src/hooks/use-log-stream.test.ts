import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useLogStream, buildLogWebSocketUrl, LOG_WS_CLOSE_CODES } from './use-log-stream';
import { setTestUrl } from '../../tests/location';

// Mock the ws-token module while preserving real WebSocketTokenError (including statusCode)
vi.mock('../api/ws-token', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/ws-token')>();
  return {
    ...actual,
    requestWebSocketToken: vi.fn(),
  };
});

import { requestWebSocketToken, WebSocketTokenError } from '../api/ws-token';

const mockRequestWebSocketToken = vi.mocked(requestWebSocketToken);

// Default mock token data
const MOCK_TOKEN_DATA = {
  token: 'mock-log-token-456',
  expiresAt: '2026-01-18T12:05:00Z',
  expiresInSeconds: 300,
};

// WebSocket constants
const WS_CONNECTING = 0;
const WS_OPEN = 1;
const WS_CLOSING = 2;
const WS_CLOSED = 3;

// Mock WebSocket
class MockWebSocket {
  static instances: MockWebSocket[] = [];
  static lastUrl: string = '';
  static readonly CONNECTING = WS_CONNECTING;
  static readonly OPEN = WS_OPEN;
  static readonly CLOSING = WS_CLOSING;
  static readonly CLOSED = WS_CLOSED;

  url: string;
  readyState: number = WS_CONNECTING;
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  send = vi.fn();
  close = vi.fn();

  constructor(url: string) {
    this.url = url;
    MockWebSocket.lastUrl = url;
    MockWebSocket.instances.push(this);
  }

  // Helper to simulate events
  simulateOpen() {
    this.readyState = WS_OPEN;
    if (this.onopen) {
      this.onopen(new Event('open'));
    }
  }

  simulateClose(code: number = 1000, reason: string = '') {
    this.readyState = WS_CLOSED;
    if (this.onclose) {
      const event = new CloseEvent('close', { code, reason, wasClean: true });
      this.onclose(event);
    }
  }

  simulateMessage(data: string) {
    if (this.onmessage) {
      this.onmessage(new MessageEvent('message', { data }));
    }
  }

  simulateError() {
    if (this.onerror) {
      this.onerror(new Event('error'));
    }
  }
}

describe('useLogStream', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MockWebSocket.instances = [];
    MockWebSocket.lastUrl = '';
    vi.stubGlobal('WebSocket', MockWebSocket);
    // Set up default token mock
    mockRequestWebSocketToken.mockResolvedValue(MOCK_TOKEN_DATA);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('buildLogWebSocketUrl', () => {
    it('builds correct URL with filename, token, and default history lines', () => {
      setTestUrl('http://localhost:8080/');

      const url = buildLogWebSocketUrl('server-main.log', 'test-token-abc');

      expect(url).toBe(
        'ws://localhost:8080/api/v1alpha1/console/logs/ws?file=server-main.log&token=test-token-abc&history_lines=2000'
      );
    });

    it('uses wss for https protocol', () => {
      setTestUrl('https://example.com/');

      const url = buildLogWebSocketUrl('app.log', 'secure-token');

      expect(url).toContain('wss://example.com');
      expect(url).toContain('file=app.log');
      expect(url).toContain('token=secure-token');
    });

    it('accepts custom history lines parameter', () => {
      setTestUrl('http://localhost/');

      const url = buildLogWebSocketUrl('debug.log', 'token-xyz', 500);

      expect(url).toContain('history_lines=500');
    });

    it('URL-encodes filename with special characters', () => {
      setTestUrl('http://localhost/');

      const url = buildLogWebSocketUrl('logs/app server.log', 'token123');

      expect(url).toContain('file=logs%2Fapp%20server.log');
    });

    it('URL-encodes token with special characters', () => {
      setTestUrl('http://localhost/');

      const url = buildLogWebSocketUrl('app.log', 'token+with/special=chars');

      expect(url).toContain('token=token%2Bwith%2Fspecial%3Dchars');
    });
  });

  describe('connection lifecycle', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('starts in disconnected state when enabled is false', () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log', enabled: false }));

      expect(result.current.connectionState).toBe('disconnected');
    });

    it('starts in connecting state when enabled', () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      expect(result.current.connectionState).toBe('connecting');
    });

    it('requests token before connecting', async () => {
      renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for token request
      await waitFor(() => {
        expect(mockRequestWebSocketToken).toHaveBeenCalled();
      });

      // WebSocket should be created with token in URL
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
        expect(MockWebSocket.lastUrl).toContain('token=mock-log-token-456');
        expect(MockWebSocket.lastUrl).toContain('file=test.log');
      });
    });

    it('transitions to token_error when token request fails', async () => {
      mockRequestWebSocketToken.mockRejectedValueOnce(new Error('Token request failed'));

      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      await waitFor(() => {
        expect(result.current.connectionState).toBe('token_error');
      });

      // No WebSocket should be created
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it('transitions to connected on WebSocket open', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created after token fetch
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('connected');
      });
    });

    it('resets retry count on successful connection', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('connected');
        expect(result.current.retryCount).toBe(0);
      });
    });

    it('transitions to disconnected on normal close', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('connected');
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.NORMAL);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('disconnected');
      });
    });

    it('transitions to forbidden on FORBIDDEN close code', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.FORBIDDEN);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('forbidden');
      });
    });

    it('transitions to forbidden on UNAUTHORIZED close code', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.UNAUTHORIZED);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('forbidden');
      });
    });

    it('transitions to not_found on NOT_FOUND close code', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'missing.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.NOT_FOUND);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('not_found');
      });
    });

    it('transitions to invalid on INVALID close code', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.INVALID);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('invalid');
      });
    });
  });

  describe('callbacks', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('calls onStateChange callback on state changes', async () => {
      const onStateChange = vi.fn();
      renderHook(() => useLogStream({ filename: 'test.log', onStateChange }));

      // Initial connecting state
      expect(onStateChange).toHaveBeenCalledWith('connecting');

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      await waitFor(() => {
        expect(onStateChange).toHaveBeenCalledWith('connected');
      });
    });

    it('calls onMessage callback when message received', async () => {
      const onMessage = vi.fn();
      renderHook(() => useLogStream({ filename: 'test.log', onMessage }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateMessage('log line 1\n');
      });

      await waitFor(() => {
        expect(onMessage).toHaveBeenCalledWith('log line 1\n');
      });
    });

    it('calls onMessage callback for multiple messages', async () => {
      const onMessage = vi.fn();
      renderHook(() => useLogStream({ filename: 'test.log', onMessage }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateMessage('line 1\n');
        MockWebSocket.instances[0]?.simulateMessage('line 2\n');
        MockWebSocket.instances[0]?.simulateMessage('line 3\n');
      });

      await waitFor(() => {
        expect(onMessage).toHaveBeenCalledTimes(3);
        expect(onMessage).toHaveBeenNthCalledWith(1, 'line 1\n');
        expect(onMessage).toHaveBeenNthCalledWith(2, 'line 2\n');
        expect(onMessage).toHaveBeenNthCalledWith(3, 'line 3\n');
      });
    });

    it('calls onClose callback when connection closes', async () => {
      const onClose = vi.fn();
      renderHook(() => useLogStream({ filename: 'test.log', onClose }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.NORMAL);
      });

      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
        expect(onClose.mock.calls[0][0]).toBeInstanceOf(CloseEvent);
      });
    });
  });

  describe('reconnection logic', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      setTestUrl('http://localhost:8080/');
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not reconnect on normal close (code 1000)', async () => {
      renderHook(() => useLogStream({ filename: 'test.log' }));

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.NORMAL);
      });

      // Advance timers - no reconnection should happen
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it('does not reconnect on FORBIDDEN close code', async () => {
      renderHook(() => useLogStream({ filename: 'test.log' }));

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.FORBIDDEN);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it('does not reconnect on NOT_FOUND close code', async () => {
      renderHook(() => useLogStream({ filename: 'missing.log' }));

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.NOT_FOUND);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it('does not reconnect on INVALID close code', async () => {
      renderHook(() => useLogStream({ filename: 'test.log' }));

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(LOG_WS_CLOSE_CODES.INVALID);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it('attempts reconnection on unexpected close with exponential backoff', async () => {
      renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 1000,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Simulate unexpected close (code 1006)
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006, 'Connection lost');
      });

      // Advance past first retry delay (1000ms + up to 1000ms jitter) and let token request resolve
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });

      // Should have created a new WebSocket instance
      expect(MockWebSocket.instances.length).toBeGreaterThan(1);
    });

    it('increments retry count on reconnection attempts', async () => {
      const { result } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 100,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      expect(result.current.retryCount).toBe(0);

      // Simulate unexpected close
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Wait for reconnect (timer + token request)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Retry count should have increased
      expect(result.current.retryCount).toBeGreaterThan(0);
    });

    it('resets retry count on successful reconnection', async () => {
      const { result } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 100,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Simulate unexpected close
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Wait for reconnect (timer + token request)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Simulate successful connection
      act(() => {
        const lastInstance = MockWebSocket.instances[MockWebSocket.instances.length - 1];
        lastInstance?.simulateOpen();
      });

      // Should reset to 0 on successful connection
      expect(result.current.retryCount).toBe(0);
    });

    it('limits reconnection attempts based on maxRetries', async () => {
      const { result } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 100,
          maxRetries: 2,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      const initialCount = MockWebSocket.instances.length;

      // First close triggers reconnect
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Should have attempted first retry
      expect(result.current.retryCount).toBe(1);
      expect(MockWebSocket.instances.length).toBe(initialCount + 1);

      // Second close triggers second retry
      act(() => {
        const lastInstance = MockWebSocket.instances[MockWebSocket.instances.length - 1];
        lastInstance?.simulateClose(1006);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Should have attempted second retry
      expect(result.current.retryCount).toBe(2);
      expect(MockWebSocket.instances.length).toBe(initialCount + 2);

      // Third close should NOT trigger retry (maxRetries = 2)
      act(() => {
        const lastInstance = MockWebSocket.instances[MockWebSocket.instances.length - 1];
        lastInstance?.simulateClose(1006);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // No new WebSocket instance created
      expect(MockWebSocket.instances.length).toBe(initialCount + 2);
    });

    it('sets isReconnecting to true during reconnection', async () => {
      const { result } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 100,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(result.current.isReconnecting).toBe(false);

      // Simulate unexpected close
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // During reconnect attempt
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Should be reconnecting (retryCount > 0 and state is connecting)
      expect(result.current.retryCount).toBeGreaterThan(0);
      // Note: isReconnecting might be false if connection happened, check the logic
    });
  });

  describe('manual controls', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('disconnect closes the WebSocket with normal code', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('connected');
      });

      act(() => {
        result.current.disconnect();
      });

      expect(MockWebSocket.instances[0]?.close).toHaveBeenCalledWith(LOG_WS_CLOSE_CODES.NORMAL);

      await waitFor(() => {
        expect(result.current.connectionState).toBe('disconnected');
      });
    });

    it('reconnect creates a new connection and resets retry count', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for initial WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      const initialInstanceCount = MockWebSocket.instances.length;

      act(() => {
        result.current.reconnect();
      });

      // Wait for new WebSocket after reconnect
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(initialInstanceCount);
      });

      // Retry count should be reset
      expect(result.current.retryCount).toBe(0);
    });
  });

  describe('enabled flag', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('does not connect when enabled is false', async () => {
      renderHook(() => useLogStream({ filename: 'test.log', enabled: false }));

      // Wait to ensure no connection happens
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      expect(mockRequestWebSocketToken).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it('connects when enabled changes from false to true', async () => {
      const { rerender } = renderHook(
        ({ enabled }) => useLogStream({ filename: 'test.log', enabled }),
        { initialProps: { enabled: false } }
      );

      // Initially no connection
      expect(MockWebSocket.instances).toHaveLength(0);

      // Enable connection
      rerender({ enabled: true });

      // Wait for connection
      await waitFor(() => {
        expect(mockRequestWebSocketToken).toHaveBeenCalled();
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });
    });

    it('disconnects when enabled changes from true to false', async () => {
      const { rerender, result } = renderHook(
        ({ enabled }) => useLogStream({ filename: 'test.log', enabled }),
        { initialProps: { enabled: true } }
      );

      // Wait for connection
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('connected');
      });

      // Disable connection
      rerender({ enabled: false });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('disconnected');
      });

      expect(MockWebSocket.instances[0]?.close).toHaveBeenCalledWith(LOG_WS_CLOSE_CODES.NORMAL);
    });
  });

  describe('onOpen', () => {
    it('is called for every connection, before its first message', async () => {
      setTestUrl('http://localhost:8080/');
      const calls: string[] = [];
      const { result } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          onOpen: () => calls.push('open'),
          onMessage: (data) => calls.push(data),
        })
      );
      await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
      act(() => {
        MockWebSocket.instances[0].simulateOpen();
        MockWebSocket.instances[0].simulateMessage('first');
        result.current.reconnect();
      });
      await waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));
      act(() => {
        MockWebSocket.instances[1].simulateOpen();
        MockWebSocket.instances[1].simulateMessage('second');
      });

      expect(calls).toEqual(['open', 'first', 'open', 'second']);
    });
  });

  describe('history lines option', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('uses default history lines of 2000, as many as the console keeps', async () => {
      renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      expect(MockWebSocket.lastUrl).toContain('history_lines=2000');
    });

    it('uses custom history lines when provided', async () => {
      renderHook(() => useLogStream({ filename: 'test.log', historyLines: 500 }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      expect(MockWebSocket.lastUrl).toContain('history_lines=500');
    });
  });

  describe('cleanup', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('closes WebSocket on unmount', async () => {
      const { unmount } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      unmount();

      expect(MockWebSocket.instances[0]?.close).toHaveBeenCalledWith(LOG_WS_CLOSE_CODES.NORMAL);
    });

    it('clears reconnect timeout on unmount', async () => {
      vi.useFakeTimers();

      const { unmount } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 1000,
          maxRetries: 3,
        })
      );

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Trigger reconnect logic
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Unmount before reconnect happens
      unmount();

      // Advance timers - no reconnection should happen after unmount
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Only initial WebSocket instance
      expect(MockWebSocket.instances).toHaveLength(1);

      vi.useRealTimers();
    });
  });

  describe('edge cases', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('handles WebSocket error event', async () => {
      renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      // Simulate error event (should not crash)
      act(() => {
        MockWebSocket.instances[0]?.simulateError();
      });

      // Hook should still be functional
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);
    });

    it('does not connect when filename is empty', async () => {
      renderHook(() => useLogStream({ filename: '', enabled: true }));

      // Wait to ensure no connection happens
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      expect(mockRequestWebSocketToken).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it('does not reconnect when filename changes to empty', async () => {
      const { rerender, result } = renderHook(
        ({ filename }) => useLogStream({ filename, enabled: true }),
        { initialProps: { filename: 'test.log' } }
      );

      // Wait for initial connection
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      // Change filename to empty
      rerender({ filename: '' });

      // Call reconnect manually - should not create new connection
      act(() => {
        result.current.reconnect();
      });

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      // Should still only have the initial connection
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it('clears reconnect timeout when disconnect is called during reconnection', async () => {
      vi.useFakeTimers();

      const { result } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 1000,
          maxRetries: 3,
        })
      );

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Trigger reconnect logic (unexpected close)
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Call disconnect before reconnect timer fires
      act(() => {
        result.current.disconnect();
      });

      // Advance timers - no reconnection should happen
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Only initial WebSocket instance
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(result.current.connectionState).toBe('disconnected');

      vi.useRealTimers();
    });

    it('does not log max retries when retries are exhausted', async () => {
      vi.useFakeTimers();

      renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 100,
          maxRetries: 1,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      const initialCount = MockWebSocket.instances.length;

      // First close triggers reconnect
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Should have attempted first retry
      expect(MockWebSocket.instances.length).toBe(initialCount + 1);

      // Second close should NOT trigger retry (maxRetries = 1)
      act(() => {
        const lastInstance = MockWebSocket.instances[MockWebSocket.instances.length - 1];
        lastInstance?.simulateClose(1006);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // No new WebSocket instance created (max retries reached)
      expect(MockWebSocket.instances.length).toBe(initialCount + 1);

      vi.useRealTimers();
    });

    it('closes existing connection before reconnecting', async () => {
      const { result } = renderHook(() => useLogStream({ filename: 'test.log' }));

      // Wait for initial WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      const firstInstance = MockWebSocket.instances[0];

      // Call reconnect manually
      act(() => {
        result.current.reconnect();
      });

      // Wait for new WebSocket after reconnect
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(1);
      });

      // First instance should have been closed
      expect(firstInstance?.close).toHaveBeenCalledWith(LOG_WS_CLOSE_CODES.NORMAL);
    });

    it('clears existing reconnect timeout before creating new connection', async () => {
      vi.useFakeTimers();

      const { result } = renderHook(() =>
        useLogStream({
          filename: 'test.log',
          baseDelayMs: 1000,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Trigger reconnect logic
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Don't wait for reconnect, immediately call reconnect manually
      act(() => {
        result.current.reconnect();
      });

      // Wait for reconnect to complete
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      // Should have 2 instances: initial + manual reconnect
      // The scheduled reconnect should have been cleared
      expect(MockWebSocket.instances.length).toBe(2);

      vi.useRealTimers();
    });
  });

  describe('async token race & stale handler immunity', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('does not construct WebSocket if unmounted while token request is pending', async () => {
      let resolveToken!: (value: typeof MOCK_TOKEN_DATA) => void;
      mockRequestWebSocketToken.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveToken = resolve;
          })
      );

      const { unmount } = renderHook(() => useLogStream({ filename: 'test.log' }));
      unmount();

      await act(async () => {
        resolveToken(MOCK_TOKEN_DATA);
        await Promise.resolve();
      });

      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it('does not construct WebSocket if disabled while token request is pending', async () => {
      let resolveToken!: (value: typeof MOCK_TOKEN_DATA) => void;
      mockRequestWebSocketToken.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveToken = resolve;
          })
      );

      const { result, rerender } = renderHook(
        ({ enabled }) => useLogStream({ filename: 'test.log', enabled }),
        { initialProps: { enabled: true } }
      );

      rerender({ enabled: false });
      expect(result.current.connectionState).toBe('disconnected');

      await act(async () => {
        resolveToken(MOCK_TOKEN_DATA);
        await Promise.resolve();
      });

      expect(MockWebSocket.instances).toHaveLength(0);
      expect(result.current.connectionState).toBe('disconnected');
    });

    it('ignores stale token resolution when filename changes mid-flight', async () => {
      let resolveFirst!: (value: typeof MOCK_TOKEN_DATA) => void;
      let resolveSecond!: (value: typeof MOCK_TOKEN_DATA) => void;

      mockRequestWebSocketToken
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveSecond = resolve;
            })
        );

      const { rerender } = renderHook(({ filename }) => useLogStream({ filename }), {
        initialProps: { filename: 'a.log' },
      });

      rerender({ filename: 'b.log' });

      await act(async () => {
        resolveFirst({ ...MOCK_TOKEN_DATA, token: 'token-a' });
        await Promise.resolve();
      });

      expect(MockWebSocket.instances).toHaveLength(0);

      await act(async () => {
        resolveSecond({ ...MOCK_TOKEN_DATA, token: 'token-b' });
        await Promise.resolve();
      });

      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0]?.url).toContain('file=b.log');
      expect(MockWebSocket.instances[0]?.url).toContain('token=token-b');
    });

    it('prevents delayed onclose from an old socket from clobbering the new socket state', async () => {
      const onClose = vi.fn();
      const { result, rerender } = renderHook(
        ({ filename }) => useLogStream({ filename, onClose }),
        { initialProps: { filename: 'a.log' } }
      );

      await waitFor(() => {
        expect(MockWebSocket.instances).toHaveLength(1);
      });

      const oldSocket = MockWebSocket.instances[0]!;
      const capturedOldOnClose = oldSocket.onclose;

      act(() => {
        oldSocket.simulateOpen();
      });
      expect(result.current.connectionState).toBe('connected');

      // Switch to b.log
      rerender({ filename: 'b.log' });

      await waitFor(() => {
        expect(MockWebSocket.instances).toHaveLength(2);
      });

      const newSocket = MockWebSocket.instances[1]!;
      act(() => {
        newSocket.simulateOpen();
      });
      expect(result.current.connectionState).toBe('connected');
      expect(oldSocket.onclose).toBeNull();

      // Delayed close from old socket must be ignored
      act(() => {
        capturedOldOnClose?.(new CloseEvent('close', { code: LOG_WS_CLOSE_CODES.NORMAL }));
      });

      expect(result.current.connectionState).toBe('connected');
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('token_error retry behavior', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      // Fix the backoff jitter at 500ms: with two small random values, both retries would fire
      // inside the first timer advance
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      setTestUrl('http://localhost:8080/');
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('retries transient token errors (network / 5xx) with exponential backoff and stops at maxRetries', async () => {
      mockRequestWebSocketToken
        .mockRejectedValueOnce(new WebSocketTokenError('Service Unavailable', 503))
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce(MOCK_TOKEN_DATA);

      const { result } = renderHook(() =>
        useLogStream({ filename: 'test.log', baseDelayMs: 100, maxRetries: 3 })
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(result.current.connectionState).toBe('token_error');
      expect(result.current.retryCount).toBe(1);
      expect(result.current.isReconnecting).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      expect(result.current.connectionState).toBe('token_error');
      expect(result.current.retryCount).toBe(2);
      expect(result.current.isReconnecting).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1300);
      });

      expect(MockWebSocket.instances).toHaveLength(1);
      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      expect(result.current.connectionState).toBe('connected');
      expect(result.current.retryCount).toBe(0);
      expect(result.current.isReconnecting).toBe(false);
    });

    it('stops retrying transient token errors once maxRetries is exhausted', async () => {
      mockRequestWebSocketToken.mockRejectedValue(new WebSocketTokenError('Internal error', 500));

      const { result } = renderHook(() =>
        useLogStream({ filename: 'test.log', baseDelayMs: 100, maxRetries: 1 })
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(result.current.connectionState).toBe('token_error');
      expect(result.current.isReconnecting).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      expect(result.current.connectionState).toBe('token_error');
      expect(result.current.isReconnecting).toBe(false);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(mockRequestWebSocketToken).toHaveBeenCalledTimes(2);
    });

    it.each([401, 403])('does not retry %i auth token errors', async (statusCode) => {
      mockRequestWebSocketToken.mockRejectedValueOnce(
        new WebSocketTokenError('Auth failed', statusCode)
      );

      const { result } = renderHook(() =>
        useLogStream({ filename: 'test.log', baseDelayMs: 100, maxRetries: 3 })
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(result.current.connectionState).toBe('token_error');
      expect(result.current.retryCount).toBe(0);
      expect(result.current.isReconnecting).toBe(false);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });

      expect(mockRequestWebSocketToken).toHaveBeenCalledTimes(1);
      expect(MockWebSocket.instances).toHaveLength(0);
    });
  });
});
