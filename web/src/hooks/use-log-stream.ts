import { useCallback, useEffect, useRef, useState } from 'react';
import { requestWebSocketToken, WebSocketTokenError } from '../api/ws-token';
import { MAX_KEPT_LINES } from '../lib/console-lines';

/**
 * Debug logging helper - only logs in development mode, not during tests.
 */
function debugLog(message: string, data?: Record<string, unknown>): void {
  if (import.meta.env.DEV && !import.meta.env.VITEST) {
    if (data) {
      console.log(`[LogStream] ${message}`, data);
    } else {
      console.log(`[LogStream] ${message}`);
    }
  }
}

/**
 * Connection states for the log WebSocket.
 */
export type LogConnectionState =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'forbidden'
  | 'not_found'
  | 'invalid'
  | 'token_error';

/**
 * WebSocket close codes from the backend.
 */
export const LOG_WS_CLOSE_CODES = {
  NORMAL: 1000,
  UNAUTHORIZED: 4001,
  FORBIDDEN: 4003,
  NOT_FOUND: 4004,
  INVALID: 4005,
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
 * Options for the useLogStream hook.
 */
export interface UseLogStreamOptions {
  /** Log file name to stream (e.g., 'server-main.log') */
  filename: string;
  /** Whether to connect (allows conditional connection) */
  enabled?: boolean;
  /** Number of history lines to fetch on connect (default: 2000, as many as the console keeps) */
  historyLines?: number;
  /** Maximum number of reconnection attempts (default: 10) */
  maxRetries?: number;
  /** Base delay for reconnection in ms (default: 1000) */
  baseDelayMs?: number;
  /** Maximum delay for reconnection in ms (default: 30000) */
  maxDelayMs?: number;
  /** Callback when a connection is open, before its first message */
  onOpen?: () => void;
  /** Callback when connection state changes */
  onStateChange?: (state: LogConnectionState) => void;
  /** Callback when a message is received */
  onMessage?: (data: string) => void;
  /** Callback when the connection is closed */
  onClose?: (event: CloseEvent) => void;
}

/**
 * Return value from useLogStream hook.
 */
export interface UseLogStreamResult {
  /** Current connection state */
  connectionState: LogConnectionState;
  /** Current retry count */
  retryCount: number;
  /** Whether currently reconnecting */
  isReconnecting: boolean;
  /** Manually reconnect */
  reconnect: () => void;
  /** Disconnect from the WebSocket */
  disconnect: () => void;
}

/**
 * Build the WebSocket URL for the log streaming endpoint with token authentication.
 *
 * @param filename - Log file name to stream
 * @param token - WebSocket authentication token from requestWebSocketToken()
 * @param historyLines - Number of history lines to request on connect
 */
export function buildLogWebSocketUrl(
  filename: string,
  token: string,
  historyLines: number = MAX_KEPT_LINES
): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;

  return `${protocol}//${host}/api/v1alpha1/console/logs/ws?file=${encodeURIComponent(filename)}&token=${encodeURIComponent(token)}&history_lines=${historyLines}`;
}

/**
 * Custom hook for streaming log file content via WebSocket.
 *
 * Features:
 * - Automatic connection when enabled and filename is provided
 * - Token-based authentication (requests token before connecting)
 * - Exponential backoff reconnection with jitter
 * - Connection state tracking
 * - History lines on connect
 *
 * Story 9.1: Uses secure token authentication instead of API keys in URLs.
 *
 * @example
 * ```tsx
 * function LogViewer({ filename }: { filename: string }) {
 *   const { connectionState } = useLogStream({
 *     filename,
 *     enabled: !!filename,
 *     onMessage: (data) => terminal.write(data),
 *   });
 *
 *   return <div>Status: {connectionState}</div>;
 * }
 * ```
 */
export function useLogStream(options: UseLogStreamOptions): UseLogStreamResult {
  const {
    filename,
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

  const [connectionState, setConnectionState] = useState<LogConnectionState>('disconnected');
  const [retryCount, setRetryCount] = useState(0);
  const [isReconnectScheduled, setIsReconnectScheduled] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<number | null>(null);
  const shouldReconnectRef = useRef(true);
  const retryCountRef = useRef(0);
  // Monotonically increasing generation prevents stale token fetches or delayed onclose events from clobbering state
  const generationRef = useRef(0);
  const isActiveRef = useRef(Boolean(enabled && filename));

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
  const updateState = useCallback((state: LogConnectionState) => {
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
      oldWs.close(LOG_WS_CLOSE_CODES.NORMAL);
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
          filename,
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
    [filename, baseDelayMs, maxDelayMs, maxRetries]
  );

  // Connect to WebSocket (requests token first, then establishes connection)
  const connect = useCallback(async () => {
    if (!filename || !enabled) {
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
    const url = buildLogWebSocketUrl(filename, token, historyLines);
    debugLog('Connecting', {
      filename,
      url: url.replace(/token=[^&]+/, 'token=***'),
    });
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      if (generation !== generationRef.current) return;
      debugLog('Connected', { filename });
      retryCountRef.current = 0;
      setRetryCount(0);
      setIsReconnectScheduled(false);
      updateState('connected');
      onOpenRef.current?.();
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

      debugLog('Connection closed', {
        filename,
        code: event.code,
        reason: event.reason,
      });
      onCloseRef.current?.(event);

      // Handle specific close codes
      if (event.code === LOG_WS_CLOSE_CODES.FORBIDDEN) {
        debugLog('Access forbidden');
        updateState('forbidden');
        return;
      }

      if (event.code === LOG_WS_CLOSE_CODES.UNAUTHORIZED) {
        debugLog('Unauthorized');
        updateState('forbidden');
        return;
      }

      if (event.code === LOG_WS_CLOSE_CODES.NOT_FOUND) {
        debugLog('File not found');
        updateState('not_found');
        return;
      }

      if (event.code === LOG_WS_CLOSE_CODES.INVALID) {
        debugLog('Invalid request');
        updateState('invalid');
        return;
      }

      // Normal close - don't reconnect
      if (event.code === LOG_WS_CLOSE_CODES.NORMAL) {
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
    };
  }, [filename, enabled, historyLines, updateState, closeSocket, scheduleReconnect]);

  // Manual reconnect
  const reconnect = useCallback(() => {
    if (!enabled || !filename) {
      return;
    }
    shouldReconnectRef.current = true;
    retryCountRef.current = 0;
    setRetryCount(0);
    setIsReconnectScheduled(false);
    void connect();
  }, [connect, enabled, filename]);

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

  // Connect on mount or when filename/enabled changes, disconnect on unmount
  useEffect(() => {
    const active = Boolean(enabled && filename);
    isActiveRef.current = active;

    if (active) {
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
  }, [connect, disconnect, closeSocket, enabled, filename]);

  return {
    connectionState,
    retryCount,
    isReconnecting: isReconnectScheduled || (retryCount > 0 && connectionState === 'connecting'),
    reconnect,
    disconnect,
  };
}
