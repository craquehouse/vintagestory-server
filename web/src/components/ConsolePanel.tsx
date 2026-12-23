/**
 * ConsolePanel component for reusable server console display.
 *
 * Extracted from Terminal.tsx for use in split layouts.
 * Provides real-time console output and command input.
 * Also supports streaming log files from the Logs directory.
 *
 * Story 6.4: Settings UI
 * Polish: UI-005, API-006 - Log file streaming
 */

import { useRef, useState, useCallback, useEffect } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { Terminal as XTerminal } from '@xterm/xterm';
import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConsoleSearchBar } from '@/components/ConsoleSearchBar';
import { ConsoleViewMenu } from '@/components/ConsoleViewMenu';
import { TerminalView } from '@/components/terminal/TerminalView';
import { ConnectionStatus } from '@/components/terminal/ConnectionStatus';
import { useConsoleSearch } from '@/hooks/use-console-search';
import { useConsoleWebSocket } from '@/hooks/use-console-websocket';
import { useLogStream } from '@/hooks/use-log-stream';
import { useLogFiles } from '@/hooks/use-log-files';
import { useServerStatus } from '@/hooks/use-server-status';
import { useTheme } from '@/hooks/use-theme';
import { usePreferences, FONT_SIZE_MIN, FONT_SIZE_MAX } from '@/contexts/PreferencesContext';
import { ConsoleScreen } from '@/lib/console-screen';
import { getSearchColors } from '@/lib/terminal-themes';
import { cn } from '@/lib/utils';

export const MAX_COMMAND_LENGTH = 1000;
const MAX_COMMAND_HISTORY = 100;

/**
 * Extract text to copy from the terminal: active selection if present,
 * otherwise the visible viewport buffer lines.
 */
export function getTerminalCopyText(terminal: XTerminal): string {
  if (terminal.hasSelection()) {
    const selected = terminal.getSelection();
    if (selected) {
      return selected;
    }
  }

  const buffer = terminal.buffer?.active;
  if (!buffer) {
    return '';
  }

  const startRow = buffer.viewportY;
  const endRow = Math.min(startRow + terminal.rows, buffer.length);
  const lines: string[] = [];

  for (let row = startRow; row < endRow; row++) {
    const line = buffer.getLine(row);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length > 0) {
      lines[lines.length - 1] += text;
    } else {
      lines.push(text);
    }
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  return lines.join('\n');
}

/**
 * Output source type - either the live console or a log file.
 */
export type OutputSource = { type: 'console' } | { type: 'logfile'; filename: string };

/**
 * Props for the ConsolePanel component.
 */
export interface ConsolePanelProps {
  /**
   * Optional title override.
   * @default "Server Console"
   */
  title?: string;

  /**
   * Whether to omit the card title (e.g. when rendered inside a page with its own h1).
   * @default false
   */
  hideTitle?: boolean;

  /**
   * Whether to show the header.
   * @default true
   */
  showHeader?: boolean;

  /**
   * Additional CSS class names.
   */
  className?: string;
}

/**
 * Reusable console panel for displaying server output.
 *
 * Features:
 * - Real-time console output via WebSocket
 * - Log file streaming via WebSocket
 * - Source selector dropdown (Console vs Log files)
 * - Command input field for sending commands (console mode only)
 * - Connection status indicator
 * - Search of the shown lines, with a button or Ctrl+F and Cmd+F inside the panel
 * - Theme-aware styling
 *
 * @example
 * // In split layout
 * <ConsolePanel className="flex-1" />
 *
 * @example
 * // Without header for compact views
 * <ConsolePanel showHeader={false} />
 */
export function ConsolePanel({
  title = 'Server Console',
  hideTitle = false,
  showHeader = true,
  className,
}: ConsolePanelProps) {
  const terminalRef = useRef<XTerminal | null>(null);
  const [command, setCommand] = useState('');
  const [copied, setCopied] = useState(false);
  const copyTimeoutRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const commandHistoryRef = useRef<string[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const draftCommandRef = useRef<string>('');
  const [source, setSource] = useState<OutputSource>({ type: 'console' });
  const prevSourceRef = useRef<OutputSource>(source);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  // Fetch available log files
  const { data: logFilesResponse } = useLogFiles();
  const logFiles = logFilesResponse?.data?.files ?? [];

  // Get server status for connection indicator
  const { data: statusResponse } = useServerStatus();
  const serverState = statusResponse?.data?.state;

  // Get the console's preferences
  const { preferences, setConsoleFontSize } = usePreferences();

  // The kept lines of the current source, and what the terminal shows of them
  const { consoleLevelColors: levelColors, consoleMarkup: markup } = preferences;
  const [consoleScreen] = useState(() => new ConsoleScreen({ levelColors, markup }));
  useEffect(() => {
    consoleScreen.setOptions({ levelColors, markup });
  }, [consoleScreen, levelColors, markup]);
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    consoleScreen.setSearchColors(getSearchColors(resolvedTheme === 'dark' ? 'dark' : 'light'));
  }, [consoleScreen, resolvedTheme]);
  const search = useConsoleSearch(consoleScreen);
  const handleConnectionOpen = useCallback(() => consoleScreen.connectionOpened(), [consoleScreen]);
  const handleConsoleMessage = useCallback(
    (data: string) => consoleScreen.receive(data, 'console'),
    [consoleScreen]
  );
  const handleLogMessage = useCallback(
    (data: string) => consoleScreen.receive(data, 'logfile'),
    [consoleScreen]
  );

  // Console WebSocket - only active when source is console
  const {
    connectionState: consoleConnectionState,
    sendCommand,
    reconnect: reconnectConsole,
    retryCount: consoleRetryCount,
    isReconnecting: isConsoleReconnecting,
  } = useConsoleWebSocket({
    enabled: source.type === 'console',
    onOpen: handleConnectionOpen,
    onMessage: handleConsoleMessage,
  });

  // Log file WebSocket - only active when source is a log file
  const {
    connectionState: logConnectionState,
    reconnect: reconnectLog,
    retryCount: logRetryCount,
    isReconnecting: isLogReconnecting,
  } = useLogStream({
    filename: source.type === 'logfile' ? source.filename : '',
    enabled: source.type === 'logfile',
    onOpen: handleConnectionOpen,
    onMessage: handleLogMessage,
  });

  const isConsoleMode = source.type === 'console';
  const connectionState = isConsoleMode ? consoleConnectionState : logConnectionState;
  const retryCount = isConsoleMode ? consoleRetryCount : logRetryCount;
  const isReconnecting = isConsoleMode ? isConsoleReconnecting : isLogReconnecting;
  const reconnect = isConsoleMode ? reconnectConsole : reconnectLog;
  const canReconnect = connectionState === 'disconnected' || connectionState === 'token_error';

  // Start with no lines and a fresh terminal when the source changes
  useEffect(() => {
    if (
      prevSourceRef.current.type !== source.type ||
      (prevSourceRef.current.type === 'logfile' &&
        source.type === 'logfile' &&
        prevSourceRef.current.filename !== source.filename)
    ) {
      consoleScreen.changeSource();
      prevSourceRef.current = source;
    }
  }, [source, consoleScreen]);

  // Handle terminal ready - draw the lines received so far
  const handleTerminalReady = useCallback(
    (terminal: XTerminal) => {
      terminalRef.current = terminal;
      consoleScreen.attach(terminal);
    },
    [consoleScreen]
  );

  // Handle terminal cleanup
  const handleTerminalDispose = useCallback(() => {
    terminalRef.current = null;
    consoleScreen.detach();
  }, [consoleScreen]);

  // Handle command submission
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmedCommand = command.trim();
    if (
      trimmedCommand &&
      source.type === 'console' &&
      consoleConnectionState === 'connected' &&
      serverState === 'running'
    ) {
      sendCommand(trimmedCommand);
      const history = commandHistoryRef.current;
      if (history[history.length - 1] !== trimmedCommand) {
        history.push(trimmedCommand);
        if (history.length > MAX_COMMAND_HISTORY) {
          history.shift();
        }
      }
      historyIndexRef.current = -1;
      draftCommandRef.current = '';
      setCommand('');
    }
  };

  // Handle Enter and session command history navigation (ArrowUp / ArrowDown)
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
      return;
    }

    const history = commandHistoryRef.current;
    if (e.key === 'ArrowUp') {
      if (history.length === 0) return;
      e.preventDefault();
      if (historyIndexRef.current === -1) {
        draftCommandRef.current = command;
        historyIndexRef.current = history.length - 1;
      } else if (historyIndexRef.current > 0) {
        historyIndexRef.current -= 1;
      }
      setCommand(history[historyIndexRef.current]);
    } else if (e.key === 'ArrowDown') {
      if (historyIndexRef.current === -1) return;
      e.preventDefault();
      if (historyIndexRef.current < history.length - 1) {
        historyIndexRef.current += 1;
        setCommand(history[historyIndexRef.current]);
      } else {
        historyIndexRef.current = -1;
        setCommand(draftCommandRef.current);
      }
    }
  };

  // Toolbar actions
  const handleClear = useCallback(() => {
    consoleScreen.clear();
  }, [consoleScreen]);

  const handleCopy = useCallback(async () => {
    const terminal = terminalRef.current;
    if (!terminal) return;

    const text = getTerminalCopyText(terminal);
    if (!text) {
      toast.info('Nothing to copy');
      return;
    }

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = window.setTimeout(() => {
        copyTimeoutRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      toast.error('Failed to copy output');
    }
  }, []);

  const handleScrollToBottom = useCallback(() => {
    terminalRef.current?.scrollToBottom();
  }, []);

  const isConnected = connectionState === 'connected';
  const isServerRunning = serverState === 'running';
  const canSendCommands = isConsoleMode && isConnected && isServerRunning;

  // Determine input placeholder based on state
  const getPlaceholder = () => {
    if (!isConsoleMode) return 'Viewing log file (read-only)';
    if (!isConnected) return 'Disconnected';
    if (!isServerRunning) return 'Server not running';
    return 'Enter command...';
  };

  // Get display name for current source
  const getSourceLabel = () => {
    if (source.type === 'console') return 'Console';
    return source.filename;
  };

  return (
    <Card
      className={cn('flex flex-col gap-0 overflow-hidden py-0', className)}
      data-testid="console-panel"
      onKeyDownCapture={search.handleKeyDownCapture}
    >
      {showHeader && (
        <CardHeader className="flex-shrink-0 border-b py-3 [.border-b]:pb-3">
          {/* Story 21.7: on phones the font size and connection status wrap under the title */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {!hideTitle && <CardTitle className="text-lg">{title}</CardTitle>}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    data-testid="source-selector"
                  >
                    {source.type === 'console' ? (
                      <Terminal className="h-3 w-3" />
                    ) : (
                      <FileText className="h-3 w-3" />
                    )}
                    {getSourceLabel()}
                    <ChevronDown className="h-3 w-3 opacity-50" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuLabel>Output Source</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => setSource({ type: 'console' })}
                    className={cn(source.type === 'console' && 'bg-accent text-accent-foreground')}
                  >
                    <Terminal className="mr-2 h-4 w-4" />
                    Live Console
                  </DropdownMenuItem>
                  {logFiles.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        Log Files
                      </DropdownMenuLabel>
                      {logFiles.map((file) => (
                        <DropdownMenuItem
                          key={file.name}
                          onClick={() => setSource({ type: 'logfile', filename: file.name })}
                          className={cn(
                            source.type === 'logfile' &&
                              source.filename === file.name &&
                              'bg-accent text-accent-foreground'
                          )}
                        >
                          <FileText className="mr-2 h-4 w-4" />
                          <span className="truncate">{file.name}</span>
                        </DropdownMenuItem>
                      ))}
                    </>
                  )}
                  {logFiles.length === 0 && (
                    <DropdownMenuItem disabled>
                      <span className="text-muted-foreground text-xs">No log files available</span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* Terminal toolbar controls */}
              <div className="flex items-center gap-1" data-testid="console-toolbar">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleClear}
                  aria-label="Clear console output"
                  title="Clear output"
                  data-testid="console-clear"
                  className="h-7 w-7"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => {
                    void handleCopy();
                  }}
                  aria-label="Copy console output"
                  title={copied ? 'Copied' : 'Copy output'}
                  data-testid="console-copy"
                  className="h-7 w-7"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-success" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleScrollToBottom}
                  aria-label="Jump to bottom"
                  title="Jump to bottom"
                  data-testid="console-scroll-bottom"
                  className="h-7 w-7"
                >
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                </Button>
                <Button
                  ref={search.buttonRef}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={search.isOpen ? search.close : search.open}
                  aria-label="Find in console"
                  aria-expanded={search.isOpen}
                  title="Find in console (Ctrl+F)"
                  data-testid="console-search-open"
                  className="h-7 w-7"
                >
                  <Search className="h-3.5 w-3.5" />
                </Button>
                <ConsoleViewMenu />
              </div>
              {/* Font size controls */}
              <div className="flex items-center gap-1" data-testid="font-size-controls">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setConsoleFontSize(preferences.consoleFontSize - 1)}
                  disabled={preferences.consoleFontSize <= FONT_SIZE_MIN}
                  aria-label="Decrease font size"
                  data-testid="console-font-decrease"
                  className="h-7 w-7 max-lg:size-11"
                >
                  <Minus className="h-3 w-3" />
                </Button>
                <span
                  className="text-xs text-muted-foreground w-8 text-center tabular-nums"
                  data-testid="console-font-size"
                >
                  {preferences.consoleFontSize}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setConsoleFontSize(preferences.consoleFontSize + 1)}
                  disabled={preferences.consoleFontSize >= FONT_SIZE_MAX}
                  aria-label="Increase font size"
                  data-testid="console-font-increase"
                  className="h-7 w-7 max-lg:size-11"
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </div>
              <ConnectionStatus
                state={connectionState}
                serverState={isConsoleMode ? serverState : undefined}
                isReconnecting={isReconnecting}
                retryCount={retryCount}
              />
              {canReconnect && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={reconnect}
                  className="h-7 gap-1 px-2 text-xs"
                  data-testid="console-reconnect"
                >
                  <RefreshCw className="h-3 w-3" />
                  Reconnect
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
      )}
      <CardContent className="flex flex-1 flex-col overflow-hidden p-0">
        {search.isOpen && (
          <ConsoleSearchBar
            query={search.query}
            result={search.result}
            inputRef={search.inputRef}
            onQueryChange={search.changeQuery}
            onNext={() => consoleScreen.searchNext()}
            onPrevious={() => consoleScreen.searchPrevious()}
            onClose={search.close}
          />
        )}
        <div className="flex-1 overflow-hidden">
          <TerminalView
            onReady={handleTerminalReady}
            onDispose={handleTerminalDispose}
            className="h-full w-full"
          />
        </div>
        <form onSubmit={handleSubmit} className="flex gap-2 border-t bg-muted/50 p-3">
          <Input
            ref={inputRef}
            type="text"
            value={command}
            onChange={(e) => {
              setCommand(e.target.value);
              historyIndexRef.current = -1;
            }}
            onKeyDown={handleKeyDown}
            maxLength={MAX_COMMAND_LENGTH}
            placeholder={getPlaceholder()}
            disabled={!canSendCommands}
            className="flex-1 font-mono"
            aria-label="Command input"
          />
          <Button type="submit" disabled={!canSendCommands || !command.trim()} variant="default">
            Send
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
