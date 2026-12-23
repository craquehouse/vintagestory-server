import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import {
  useConsoleWebSocket,
  buildConsoleWebSocketUrl,
  WS_CLOSE_CODES,
} from './use-console-websocket';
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
  token: 'mock-token-123',
  expiresAt: '2026-01-03T12:05:00Z',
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

describe('useConsoleWebSocket', () => {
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

  describe('buildConsoleWebSocketUrl', () => {
    it('builds correct URL with token (AC: 5)', () => {
      setTestUrl('http://localhost:8080/');

      const url = buildConsoleWebSocketUrl('test-token-abc', 100);

      expect(url).toBe(
        'ws://localhost:8080/api/v1alpha1/console/ws?token=test-token-abc&history_lines=100'
      );
    });

    it('uses wss for https', () => {
      setTestUrl('https://example.com/');

      const url = buildConsoleWebSocketUrl('test-token', 50);

      expect(url).toContain('wss://example.com');
      expect(url).toContain('token=test-token');
      expect(url).toContain('history_lines=50');
    });

    it('uses default history lines of 2000, as many as the console keeps', () => {
      setTestUrl('http://localhost/');

      const url = buildConsoleWebSocketUrl('test-token');

      expect(url).toContain('history_lines=2000');
      expect(url).toContain('token=test-token');
    });

    it('URL-encodes token with special characters', () => {
      setTestUrl('http://localhost/');

      const url = buildConsoleWebSocketUrl('token+with/special=chars');

      expect(url).toContain('token=token%2Bwith%2Fspecial%3Dchars');
    });
  });

  describe('connection lifecycle (AC: 1, 4)', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('starts in connecting state', () => {
      const { result } = renderHook(() => useConsoleWebSocket());

      expect(result.current.connectionState).toBe('connecting');
    });

    it('requests token before connecting (AC: 5)', async () => {
      renderHook(() => useConsoleWebSocket());

      // Wait for token request
      await waitFor(() => {
        expect(mockRequestWebSocketToken).toHaveBeenCalled();
      });

      // WebSocket should be created with token in URL
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
        expect(MockWebSocket.lastUrl).toContain('token=mock-token-123');
      });
    });

    it('transitions to token_error when token request fails (AC: 5)', async () => {
      mockRequestWebSocketToken.mockRejectedValueOnce(new Error('Auth failed'));

      const { result } = renderHook(() => useConsoleWebSocket());

      await waitFor(() => {
        expect(result.current.connectionState).toBe('token_error');
      });

      // No WebSocket should be created
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it('transitions to connected on WebSocket open', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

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

    it('transitions to disconnected on normal close', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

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
        MockWebSocket.instances[0]?.simulateClose(WS_CLOSE_CODES.NORMAL);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('disconnected');
      });
    });

    it('transitions to forbidden on 4003 close code', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(WS_CLOSE_CODES.FORBIDDEN);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('forbidden');
      });
    });

    it('transitions to forbidden on 4001 close code', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(WS_CLOSE_CODES.UNAUTHORIZED);
      });

      await waitFor(() => {
        expect(result.current.connectionState).toBe('forbidden');
      });
    });

    it('calls onOpen callback when connected', async () => {
      const onOpen = vi.fn();
      renderHook(() => useConsoleWebSocket({ onOpen }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      await waitFor(() => {
        expect(onOpen).toHaveBeenCalled();
      });
    });

    it('calls onStateChange callback on state changes', async () => {
      const onStateChange = vi.fn();
      renderHook(() => useConsoleWebSocket({ onStateChange }));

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
      renderHook(() => useConsoleWebSocket({ onMessage }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateMessage('test message');
      });

      await waitFor(() => {
        expect(onMessage).toHaveBeenCalledWith('test message');
      });
    });

    it('calls onClose callback when connection closes', async () => {
      const onClose = vi.fn();
      renderHook(() => useConsoleWebSocket({ onClose }));

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(WS_CLOSE_CODES.NORMAL);
      });

      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
      });
    });
  });

  describe('reconnection logic (AC: 4)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      setTestUrl('http://localhost:8080/');
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('does not reconnect on normal close (code 1000)', async () => {
      renderHook(() => useConsoleWebSocket());

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      // Wait for WebSocket to be created
      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(WS_CLOSE_CODES.NORMAL);
      });

      // Advance timers - no reconnection should happen
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it('does not reconnect on forbidden close (code 4003)', async () => {
      renderHook(() => useConsoleWebSocket());

      // Flush promise for token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(WS_CLOSE_CODES.FORBIDDEN);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it('attempts reconnection on unexpected close', async () => {
      renderHook(() =>
        useConsoleWebSocket({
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

    it('resets retry count on successful connection', async () => {
      const { result } = renderHook(() =>
        useConsoleWebSocket({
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
        useConsoleWebSocket({
          baseDelayMs: 100,
          maxRetries: 2,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // First close triggers reconnect
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Check that retry count increased
      expect(result.current.retryCount).toBeGreaterThan(0);
    });

    it('sets isReconnecting to true when reconnecting', async () => {
      const { result } = renderHook(() =>
        useConsoleWebSocket({
          baseDelayMs: 100,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Initially not reconnecting
      expect(result.current.isReconnecting).toBe(false);

      // Simulate unexpected close
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Wait for reconnect attempt to start
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Should be reconnecting (retryCount > 0 && state === 'connecting')
      expect(result.current.isReconnecting).toBe(true);
      expect(result.current.retryCount).toBeGreaterThan(0);
      expect(result.current.connectionState).toBe('connecting');
    });

    it('stops reconnecting after max retries reached', async () => {
      const { result } = renderHook(() =>
        useConsoleWebSocket({
          baseDelayMs: 100,
          maxRetries: 1,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // First unexpected close
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Wait for first reconnect
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      expect(MockWebSocket.instances.length).toBe(2);

      // Second unexpected close (exceeds maxRetries)
      act(() => {
        MockWebSocket.instances[1]?.simulateClose(1006);
      });

      // Wait - should not reconnect again
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Should still only have 2 instances (no third reconnect)
      expect(MockWebSocket.instances.length).toBe(2);
      expect(result.current.connectionState).toBe('disconnected');
    });
  });

  describe('sendCommand', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('sends command as JSON message when connected', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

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
        result.current.sendCommand('/help');
      });

      expect(MockWebSocket.instances[0]?.send).toHaveBeenCalledWith(
        JSON.stringify({ type: 'command', content: '/help' })
      );
    });

    it('does not send when WebSocket is closed', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      // Open and then close the connection
      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(WS_CLOSE_CODES.NORMAL);
      });

      // Clear any previous calls
      const ws = MockWebSocket.instances[0];
      if (ws) {
        ws.send.mockClear();
      }

      act(() => {
        result.current.sendCommand('/help');
      });

      // The WebSocket is closed, so send should not be called
      expect(ws?.send).not.toHaveBeenCalled();
    });

    it('does not send when WebSocket is still connecting', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      // Don't open the connection, keep it in CONNECTING state
      const ws = MockWebSocket.instances[0];

      act(() => {
        result.current.sendCommand('/help');
      });

      // The WebSocket is still connecting, so send should not be called
      expect(ws?.send).not.toHaveBeenCalled();
    });
  });

  describe('disconnect', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('closes the WebSocket with normal code', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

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

      expect(MockWebSocket.instances[0]?.close).toHaveBeenCalledWith(WS_CLOSE_CODES.NORMAL);
    });

    it('clears pending reconnect timeout when disconnecting', async () => {
      vi.useFakeTimers();

      const { result } = renderHook(() =>
        useConsoleWebSocket({
          baseDelayMs: 1000,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Simulate unexpected close to trigger reconnect scheduling
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Disconnect before reconnect happens (should clear the timeout)
      act(() => {
        result.current.disconnect();
      });

      // Advance timers - no reconnection should happen
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Should still only have the initial WebSocket instance
      expect(MockWebSocket.instances).toHaveLength(1);

      vi.useRealTimers();
    });

    it('sets connection state to disconnected when disconnecting', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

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

      expect(result.current.connectionState).toBe('disconnected');
    });
  });

  describe('reconnect', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('creates a new connection', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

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
    });

    it('resets retry count when manually reconnecting', async () => {
      vi.useFakeTimers();

      const { result } = renderHook(() =>
        useConsoleWebSocket({
          baseDelayMs: 100,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Simulate unexpected close to increment retry count
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Wait for reconnect
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      // Verify retry count increased
      expect(result.current.retryCount).toBeGreaterThan(0);

      // Manual reconnect should reset retry count
      act(() => {
        result.current.reconnect();
      });

      // Wait for reconnect
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(result.current.retryCount).toBe(0);

      vi.useRealTimers();
    });

    it('clears pending reconnect timeout when manually reconnecting', async () => {
      vi.useFakeTimers();

      const { result } = renderHook(() =>
        useConsoleWebSocket({
          baseDelayMs: 1000,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Simulate unexpected close to schedule reconnect
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Manual reconnect before scheduled reconnect happens
      act(() => {
        result.current.reconnect();
      });

      // Wait for manual reconnect
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      // Advance timers to ensure scheduled reconnect doesn't happen
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Should have 2 instances: initial + manual reconnect (not 3 with scheduled)
      expect(MockWebSocket.instances.length).toBe(2);

      vi.useRealTimers();
    });

    it('closes existing WebSocket when manually reconnecting', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

      // Wait for initial WebSocket to be created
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
        result.current.reconnect();
      });

      expect(MockWebSocket.instances[0]?.close).toHaveBeenCalledWith(WS_CLOSE_CODES.NORMAL);
    });
  });

  describe('cleanup', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('closes WebSocket on unmount', async () => {
      const { unmount } = renderHook(() => useConsoleWebSocket());

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      unmount();

      expect(MockWebSocket.instances[0]?.close).toHaveBeenCalledWith(WS_CLOSE_CODES.NORMAL);
    });

    it('clears pending reconnect timeout on unmount', async () => {
      vi.useFakeTimers();

      const { unmount } = renderHook(() =>
        useConsoleWebSocket({
          baseDelayMs: 1000,
          maxRetries: 3,
        })
      );

      // Flush promise for initial token request
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances.length).toBeGreaterThan(0);

      // Simulate unexpected close to schedule reconnect
      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Unmount before reconnect happens (should clear the timeout)
      unmount();

      // Advance timers - no reconnection should happen
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Should still only have the initial WebSocket instance
      expect(MockWebSocket.instances).toHaveLength(1);

      vi.useRealTimers();
    });
  });

  describe('sendCommand edge cases', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('does not send when WebSocket does not exist', async () => {
      const { result } = renderHook(() => useConsoleWebSocket());

      // Don't wait for WebSocket to be created, call sendCommand immediately
      act(() => {
        result.current.sendCommand('/help');
      });

      // Should not throw and should handle gracefully
      expect(true).toBe(true);
    });
  });

  describe('WebSocket error handling', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('handles WebSocket error events', async () => {
      renderHook(() => useConsoleWebSocket());

      // Wait for WebSocket to be created
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(0);
      });

      // Simulate error (this will trigger onclose, not change state directly)
      act(() => {
        MockWebSocket.instances[0]?.simulateError();
      });

      // Error event is logged but doesn't change state directly
      expect(true).toBe(true);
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

      const { unmount } = renderHook(() => useConsoleWebSocket());

      expect(mockRequestWebSocketToken).toHaveBeenCalledTimes(1);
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

      const { result, rerender } = renderHook(({ enabled }) => useConsoleWebSocket({ enabled }), {
        initialProps: { enabled: true },
      });

      rerender({ enabled: false });
      expect(result.current.connectionState).toBe('disconnected');

      await act(async () => {
        resolveToken(MOCK_TOKEN_DATA);
        await Promise.resolve();
      });

      expect(MockWebSocket.instances).toHaveLength(0);
      expect(result.current.connectionState).toBe('disconnected');
    });

    it('ignores stale token resolution when reconnect() is called mid-flight', async () => {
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

      const { result } = renderHook(() => useConsoleWebSocket());

      act(() => {
        result.current.reconnect();
      });

      await act(async () => {
        resolveFirst({ ...MOCK_TOKEN_DATA, token: 'stale-token' });
        await Promise.resolve();
      });

      // Stale token should NOT create a WebSocket
      expect(MockWebSocket.instances).toHaveLength(0);

      await act(async () => {
        resolveSecond({ ...MOCK_TOKEN_DATA, token: 'fresh-token' });
        await Promise.resolve();
      });

      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0]?.url).toContain('token=fresh-token');
    });

    it('prevents delayed onclose from an old socket from clobbering the new socket state', async () => {
      const onClose = vi.fn();
      const { result } = renderHook(() => useConsoleWebSocket({ onClose }));

      await waitFor(() => {
        expect(MockWebSocket.instances).toHaveLength(1);
      });

      const oldSocket = MockWebSocket.instances[0]!;
      // Capture old handler as a browser would if close event was already queued
      const capturedOldOnClose = oldSocket.onclose;

      act(() => {
        oldSocket.simulateOpen();
      });
      expect(result.current.connectionState).toBe('connected');

      // Reconnect closes oldSocket and creates a new socket
      act(() => {
        result.current.reconnect();
      });

      await waitFor(() => {
        expect(MockWebSocket.instances).toHaveLength(2);
      });

      const newSocket = MockWebSocket.instances[1]!;
      act(() => {
        newSocket.simulateOpen();
      });
      expect(result.current.connectionState).toBe('connected');

      // Old socket handler should have been detached
      expect(oldSocket.onclose).toBeNull();

      // Even if a captured old onclose callback fires late with NORMAL (1000), it must be ignored
      act(() => {
        capturedOldOnClose?.(new CloseEvent('close', { code: WS_CLOSE_CODES.NORMAL }));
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

    it('retries transient token errors (network / 5xx) with exponential backoff', async () => {
      mockRequestWebSocketToken
        .mockRejectedValueOnce(new WebSocketTokenError('Service Unavailable', 503))
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValueOnce(MOCK_TOKEN_DATA);

      const { result } = renderHook(() => useConsoleWebSocket({ baseDelayMs: 100, maxRetries: 3 }));

      // Flush initial token rejection (503)
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(result.current.connectionState).toBe('token_error');
      expect(result.current.retryCount).toBe(1);
      expect(result.current.isReconnecting).toBe(true);

      // Advance past first backoff (100ms + up to 1000ms jitter)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1200);
      });

      expect(result.current.connectionState).toBe('token_error');
      expect(result.current.retryCount).toBe(2);
      expect(result.current.isReconnecting).toBe(true);

      // Advance past second backoff (200ms + up to 1000ms jitter)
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

    it('stops retrying transient token errors once maxRetries is reached', async () => {
      mockRequestWebSocketToken.mockRejectedValue(new WebSocketTokenError('Gateway timeout', 504));

      const { result } = renderHook(() => useConsoleWebSocket({ baseDelayMs: 100, maxRetries: 1 }));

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
      expect(result.current.retryCount).toBe(1);
      expect(result.current.isReconnecting).toBe(false);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });

      expect(mockRequestWebSocketToken).toHaveBeenCalledTimes(2);
    });

    it.each([401, 403])('does not retry %i auth token errors', async (statusCode) => {
      mockRequestWebSocketToken.mockRejectedValueOnce(
        new WebSocketTokenError('Auth failed', statusCode)
      );

      const { result } = renderHook(() => useConsoleWebSocket({ baseDelayMs: 100, maxRetries: 3 }));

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

    it('reports isReconnecting and retryCount during backoff wait before retry timer fires', async () => {
      const { result } = renderHook(() =>
        useConsoleWebSocket({ baseDelayMs: 1000, maxRetries: 5 })
      );

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(MockWebSocket.instances).toHaveLength(1);

      act(() => {
        MockWebSocket.instances[0]?.simulateClose(1006);
      });

      // Immediately during backoff wait (before timer fires), retryCount=1 and isReconnecting=true
      expect(result.current.connectionState).toBe('disconnected');
      expect(result.current.retryCount).toBe(1);
      expect(result.current.isReconnecting).toBe(true);
    });
  });

  describe('enabled option', () => {
    beforeEach(() => {
      setTestUrl('http://localhost:8080/');
    });

    it('starts disconnected and does not request token when enabled is false', async () => {
      const { result } = renderHook(() => useConsoleWebSocket({ enabled: false }));

      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.connectionState).toBe('disconnected');
      expect(mockRequestWebSocketToken).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it('disconnects when enabled toggles to false and opens a fresh socket when toggled back to true', async () => {
      const { result, rerender } = renderHook(({ enabled }) => useConsoleWebSocket({ enabled }), {
        initialProps: { enabled: true },
      });

      await waitFor(() => {
        expect(MockWebSocket.instances).toHaveLength(1);
      });

      act(() => {
        MockWebSocket.instances[0]?.simulateOpen();
      });
      expect(result.current.connectionState).toBe('connected');

      // Disable (e.g., switching to a log file)
      rerender({ enabled: false });
      expect(MockWebSocket.instances[0]?.close).toHaveBeenCalledWith(WS_CLOSE_CODES.NORMAL);
      expect(result.current.connectionState).toBe('disconnected');

      // Re-enable (e.g., switching back to Live Console) -> opens a fresh socket so history is re-fetched
      rerender({ enabled: true });
      await waitFor(() => {
        expect(MockWebSocket.instances).toHaveLength(2);
      });
    });
  });
});
