import { useCallback, useEffect, useRef, useState } from 'react';
import { requestWebSocketToken, WebSocketTokenError } from '../api/ws-token';
import { MAX_KEPT_LINES } from '../lib/console-lines';

/**
 * Debug logging helper - only logs in development mode, not during tests.
 */
function debugLog(message: string, data?: Record<string, unknown>): void {
  if (import.meta.env.DEV && !import.meta.env.VITEST) {
    if (data) {
      console.log(`[ConsoleWebSocket] ${message}`, data);
    } else {
      console.log(`[ConsoleWebSocket] ${message}`);
    }
  }
}

/**
 * Connection states for the console WebSocket.
 */
export type ConnectionState =
  'connecting' | 'connected' | 'disconnected' | 'forbidden' | 'token_error';

/**
 * WebSocket close codes from the backend.
 */
export const WS_CLOSE_CODES = {
  NORMAL: 1000,
  UNAUTHORIZED: 4001,
  FORBIDDEN: 4003,
} as const;

/**
 * Whether an error from requestWebSocketToken represents an auth failure (401/403)
 * that should not be retried automatically.
 */
function isAuthTokenError(error: unknown): boolean {
  return (
    error instanceof WebSocketTokenError && (error.statusCode === 401 || error.statusCode === 403)
  );
}

/**
 * Options for the useConsoleWebSocket hook.
 */
export interface UseConsoleWebSocketOptions {
  /** Whether to connect (allows conditional connection, default: true) */
  enabled?: boolean;
  /** Number of history lines to fetch on connect (default: 2000, as many as the console keeps) */
  historyLines?: number;
  /** Maximum number of reconnection attempts (default: 10) */
  maxRetries?: number;
  /** Base delay for reconnection in ms (default: 1000) */
  baseDelayMs?: number;
  /** Maximum delay for reconnection in ms (default: 30000) */
  maxDelayMs?: number;
  /** Callback when WebSocket is ready */
  onOpen?: (ws: WebSocket) => void;
  /** Callback when connection state changes */
  onStateChange?: (state: ConnectionState) => void;
  /** Callback when a message is received */
  onMessage?: (data: string) => void;
  /** Callback when the connection is closed */
  onClose?: (event: CloseEvent) => void;
}

/**
 * Return value from useConsoleWebSocket hook.
 */
export interface UseConsoleWebSocketResult {
  /** Current connection state */
  connectionState: ConnectionState;
  /** Current retry count */
  retryCount: number;
  /** Whether currently reconnecting */
  isReconnecting: boolean;
  /** Reference to the WebSocket instance */
  wsRef: React.RefObject<WebSocket | null>;
  /** Send a command to the server */
  sendCommand: (command: string) => void;
  /** Manually reconnect */
  reconnect: () => void;
  /** Disconnect from the WebSocket */
  disconnect: () => void;
}

/**
 * Build the WebSocket URL for the console endpoint with token authentication.
 *
 * @param token - WebSocket authentication token from requestWebSocketToken()
 * @param historyLines - Number of history lines to request on connect
 */
export function buildConsoleWebSocketUrl(
  token: string,
  historyLines: number = MAX_KEPT_LINES
): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;

  return `${protocol}//${host}/api/v1alpha1/console/ws?token=${encodeURIComponent(token)}&history_lines=${historyLines}`;
}

/**
 * Custom hook for managing WebSocket connection to the console endpoint.
 *
 * Features:
 * - Automatic connection on mount
 * - Token-based authentication (requests token before connecting)
 * - Exponential backoff reconnection with jitter
 * - Connection state tracking
 * - History lines on connect
 *
 * Story 9.1: Uses secure token authentication instead of API keys in URLs.
 *
 * @example
 * ```tsx
 * function ConsoleView() {
 *   const { connectionState, wsRef, sendCommand } = useConsoleWebSocket({
 *     onMessage: (data) => terminal.write(data),
 *     onStateChange: (state) => console.log('Connection:', state),
 *   });
 *
 *   return <div>Status: {connectionState}</div>;
 * }
 * ```
 */
export function useConsoleWebSocket(
  options: UseConsoleWebSocketOptions = {}
): UseConsoleWebSocketResult {
  const {
    enabled = true,
    historyLines = MAX_KEPT_LINES,
    maxRetries = 10,
    baseDelayMs = 1000,
    maxDelayMs = 30000,
    onOpen,
    onStateChange,
    onMessage,
    onClose,
  } = options;

  const [connectionState, setConnectionState] = useState<ConnectionState>(
    enabled ? 'connecting' : 'disconnected'
  );
  const [retryCount, setRetryCount] = useState(0);
  const [isReconnectScheduled, setIsReconnectScheduled] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const shouldReconnectRef = useRef(true);
  // Use ref for retry count in reconnection logic to avoid recreating connect callback
  const retryCountRef = useRef(0);
  // Monotonically increasing generation prevents stale token fetches or delayed onclose events from clobbering state
  const generationRef = useRef(0);
  const isActiveRef = useRef(enabled);

  // Store callbacks in refs to avoid recreating connect on callback changes
  const onOpenRef = useRef(onOpen);
  const onMessageRef = useRef(onMessage);
  const onCloseRef = useRef(onClose);
  const onStateChangeRef = useRef(onStateChange);

  // Keep refs in sync with latest callbacks
  onOpenRef.current = onOpen;
  onMessageRef.current = onMessage;
  onCloseRef.current = onClose;
  onStateChangeRef.current = onStateChange;

  // Update connection state and notify callback
  const updateState = useCallback((state: ConnectionState) => {
    setConnectionState(state);
    onStateChangeRef.current?.(state);
  }, []);

  // Detach handlers before closing so delayed close events from old sockets cannot clobber newer sockets
  const closeSocket = useCallback(() => {
    if (wsRef.current) {
      const oldWs = wsRef.current;
      wsRef.current = null;
      oldWs.onopen = null;
      oldWs.onmessage = null;
      oldWs.onerror = null;
      oldWs.onclose = null;
      oldWs.close(WS_CLOSE_CODES.NORMAL);
    }
  }, []);

  // Schedule exponential backoff reconnection for a given connection generation
  const scheduleReconnect = useCallback(
    (generation: number, connectFn: () => void) => {
      const currentRetry = retryCountRef.current;
      if (shouldReconnectRef.current && currentRetry < maxRetries) {
        const delay = Math.min(baseDelayMs * Math.pow(2, currentRetry), maxDelayMs);
        const jitter = Math.random() * 1000;
        const totalDelay = delay + jitter;
        const nextRetry = currentRetry + 1;

        retryCountRef.current = nextRetry;
        setRetryCount(nextRetry);
        setIsReconnectScheduled(true);

        debugLog('Scheduling reconnection', {
          attempt: nextRetry,
          maxRetries,
          delayMs: Math.round(totalDelay),
        });

        reconnectTimeoutRef.current = window.setTimeout(() => {
          reconnectTimeoutRef.current = null;
          if (generation !== generationRef.current || !shouldReconnectRef.current) {
            return;
          }
          setIsReconnectScheduled(false);
          connectFn();
        }, totalDelay);
      } else if (currentRetry >= maxRetries) {
        setIsReconnectScheduled(false);
        debugLog('Max retries reached, giving up');
      }
    },
    [baseDelayMs, maxDelayMs, maxRetries]
  );

  // Connect to WebSocket (requests token first, then establishes connection)
  const connect = useCallback(async () => {
    if (!enabled) {
      return;
    }

    const generation = ++generationRef.current;

    // Clear any existing reconnect timeout
    if (reconnectTimeoutRef.current !== null) {
      window.clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    setIsReconnectScheduled(false);

    // Close existing connection if any
    closeSocket();

    updateState('connecting');

    // Request WebSocket token before connecting (Story 9.1)
    let token: string;
    try {
      debugLog('Requesting WebSocket token');
      const tokenData = await requestWebSocketToken();
      if (generation !== generationRef.current || !isActiveRef.current) {
        debugLog('Aborting connection: stale generation or unmounted/disabled after token resolve');
        return;
      }
      token = tokenData.token;
      debugLog('Token acquired', { expiresInSeconds: tokenData.expiresInSeconds });
    } catch (error) {
      if (generation !== generationRef.current || !isActiveRef.current) {
        debugLog('Ignoring token error: stale generation or unmounted/disabled');
        return;
      }
      debugLog('Token request failed', { error: String(error) });
      updateState('token_error');
      if (!isAuthTokenError(error)) {
        scheduleReconnect(generation, () => {
          void connect();
        });
      }
      return;
    }

    // Build URL with token and connect
    const url = buildConsoleWebSocketUrl(token, historyLines);
    debugLog('Connecting', { url: url.replace(/token=[^&]+/, 'token=***') });
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      if (generation !== generationRef.current) return;
      debugLog('Connected');
      retryCountRef.current = 0;
      setRetryCount(0);
      setIsReconnectScheduled(false);
      updateState('connected');
      onOpenRef.current?.(ws);
    };

    ws.onmessage = (event) => {
      if (generation !== generationRef.current) return;
      onMessageRef.current?.(event.data);
    };

    ws.onclose = (event) => {
      if (generation !== generationRef.current) return;
      if (wsRef.current === ws) {
        wsRef.current = null;
      }

      debugLog('Connection closed', { code: event.code, reason: event.reason });
      onCloseRef.current?.(event);

      // Handle specific close codes
      if (event.code === WS_CLOSE_CODES.FORBIDDEN) {
        debugLog('Access forbidden');
        updateState('forbidden');
        return;
      }

      if (event.code === WS_CLOSE_CODES.UNAUTHORIZED) {
        debugLog('Unauthorized');
        updateState('forbidden');
        return;
      }

      // Normal close - don't reconnect
      if (event.code === WS_CLOSE_CODES.NORMAL) {
        debugLog('Normal close, not reconnecting');
        updateState('disconnected');
        return;
      }

      // Unexpected close - attempt reconnection
      updateState('disconnected');
      scheduleReconnect(generation, () => {
        void connect();
      });
    };

    ws.onerror = (event) => {
      if (generation !== generationRef.current) return;
      debugLog('WebSocket error', { event: String(event) });
      // Error will trigger onclose
    };
  }, [enabled, historyLines, updateState, closeSocket, scheduleReconnect]);

  // Send a command to the server
  const sendCommand = useCallback((command: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'command', content: command }));
    }
  }, []);

  // Manual reconnect
  const reconnect = useCallback(() => {
    if (!enabled) {
      return;
    }
    shouldReconnectRef.current = true;
    retryCountRef.current = 0;
    setRetryCount(0);
    setIsReconnectScheduled(false);
    void connect();
  }, [connect, enabled]);

  // Disconnect
  const disconnect = useCallback(() => {
    generationRef.current += 1;
    shouldReconnectRef.current = false;

    if (reconnectTimeoutRef.current !== null) {
      window.clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }

    setIsReconnectScheduled(false);
    retryCountRef.current = 0;
    setRetryCount(0);
    closeSocket();
    updateState('disconnected');
  }, [closeSocket, updateState]);

  // Connect when enabled, disconnect when disabled or unmounted
  useEffect(() => {
    isActiveRef.current = enabled;

    if (enabled) {
      shouldReconnectRef.current = true;
      retryCountRef.current = 0;
      setRetryCount(0);
      setIsReconnectScheduled(false);
      void connect();
    } else {
      disconnect();
    }

    return () => {
      isActiveRef.current = false;
      generationRef.current += 1;
      shouldReconnectRef.current = false;

      if (reconnectTimeoutRef.current !== null) {
        window.clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }

      closeSocket();
    };
  }, [connect, disconnect, closeSocket, enabled]);

  return {
    connectionState,
    retryCount,
    isReconnecting: isReconnectScheduled || (retryCount > 0 && connectionState === 'connecting'),
    wsRef,
    sendCommand,
    reconnect,
    disconnect,
  };
}
