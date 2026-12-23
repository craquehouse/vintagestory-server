import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  PreferencesProvider,
  usePreferences,
  FONT_SIZE_MIN,
  FONT_SIZE_MAX,
  FONT_SIZE_DEFAULT,
} from './PreferencesContext';
import * as cookies from '@/lib/cookies';
import type { SidebarPreference } from '@/lib/sidebar-preference';

// Mock cookies module
vi.mock('@/lib/cookies', () => ({
  getCookie: vi.fn(),
  setCookie: vi.fn(),
}));

// Mock next-themes to avoid matchMedia issues
const mockSetTheme = vi.fn();
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'system',
    setTheme: mockSetTheme,
    systemTheme: 'dark',
    resolvedTheme: 'dark',
  }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockedGetCookie = vi.mocked(cookies.getCookie);
const mockedSetCookie = vi.mocked(cookies.setCookie);

// Simple wrapper with just PreferencesProvider
function Wrapper({ children }: { children: React.ReactNode }) {
  return <PreferencesProvider>{children}</PreferencesProvider>;
}

describe('PreferencesContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetCookie.mockReturnValue(null);
  });

  describe('initialization', () => {
    it('loads default preferences when no cookie exists', () => {
      mockedGetCookie.mockReturnValue(null);

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences).toEqual({
        theme: 'system',
        consoleFontSize: FONT_SIZE_DEFAULT,
        consoleLevelColors: false,
        consoleMarkup: true,
        sidebar: 'auto',
        gameServerNavExpanded: true,
        installedModsSort: { column: 'name', direction: 'asc' },
      });
    });

    it('loads preferences from cookie when present', () => {
      mockedGetCookie.mockReturnValue(
        JSON.stringify({
          theme: 'dark',
          consoleFontSize: 16,
          sidebarCollapsed: true,
          gameServerNavExpanded: false,
          installedModsSort: { column: 'version', direction: 'desc' },
        })
      );

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences).toEqual({
        theme: 'dark',
        consoleFontSize: 16,
        consoleLevelColors: false, // Story 35.2: not in a cookie from before it
        consoleMarkup: true,
        sidebar: 'collapsed', // Story 21.8: the old key, migrated
        gameServerNavExpanded: false,
        installedModsSort: { column: 'version', direction: 'desc' },
      });
    });

    it('uses defaults for missing or invalid cookie values', () => {
      mockedGetCookie.mockReturnValue(
        JSON.stringify({
          theme: 'invalid',
          consoleFontSize: 100, // Out of range
        })
      );

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences).toEqual({
        theme: 'system', // Default for invalid
        consoleFontSize: FONT_SIZE_DEFAULT, // Default for out of range
        consoleLevelColors: false,
        consoleMarkup: true,
        sidebar: 'auto', // Default for missing
        gameServerNavExpanded: true, // Default for missing
        installedModsSort: { column: 'name', direction: 'asc' }, // Default for missing
      });
    });

    it('handles corrupted cookie JSON gracefully', () => {
      mockedGetCookie.mockReturnValue('not valid json {{{');

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences).toEqual({
        theme: 'system',
        consoleFontSize: FONT_SIZE_DEFAULT,
        consoleLevelColors: false,
        consoleMarkup: true,
        sidebar: 'auto',
        gameServerNavExpanded: true,
        installedModsSort: { column: 'name', direction: 'asc' },
      });
    });

    // Story 35.6: decodeURIComponent throws on a stray %, which used to stop the whole app
    it('uses the defaults for a cookie that cannot be decoded', () => {
      mockedGetCookie.mockImplementation(() => decodeURIComponent('%7B%22theme%22%3A%'));

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences.theme).toBe('system');
      expect(result.current.preferences.consoleFontSize).toBe(FONT_SIZE_DEFAULT);
    });

    it.each([true, false])('writes no cookie until a change (StrictMode: %s)', (strict) => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ theme: 'dark' }));

      const { result } = renderHook(() => usePreferences(), {
        wrapper: Wrapper,
        reactStrictMode: strict,
      });
      expect(mockedSetCookie).not.toHaveBeenCalled();

      act(() => result.current.setThemePreference('light'));
      expect(mockedSetCookie).toHaveBeenCalledTimes(1);
    });

    it('keeps the context value between renders that change nothing', () => {
      const { result, rerender } = renderHook(() => usePreferences(), { wrapper: Wrapper });
      const first = result.current;

      rerender();

      expect(result.current).toBe(first);
    });

    it('syncs theme with next-themes on mount', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ theme: 'dark' }));

      renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(mockSetTheme).toHaveBeenCalledWith('dark');
    });
  });

  describe('setThemePreference', () => {
    it('updates theme preference', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setThemePreference('dark');
      });

      expect(result.current.preferences.theme).toBe('dark');
    });

    it('persists theme to cookie', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setThemePreference('light');
      });

      expect(mockedSetCookie).toHaveBeenCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"theme":"light"')
      );
    });

    it('syncs theme with next-themes', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setThemePreference('light');
      });

      expect(mockSetTheme).toHaveBeenCalledWith('light');
    });
  });

  describe('setConsoleFontSize', () => {
    it('updates font size', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setConsoleFontSize(18);
      });

      expect(result.current.preferences.consoleFontSize).toBe(18);
    });

    it('clamps font size to minimum', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setConsoleFontSize(5);
      });

      expect(result.current.preferences.consoleFontSize).toBe(FONT_SIZE_MIN);
    });

    it('clamps font size to maximum', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setConsoleFontSize(50);
      });

      expect(result.current.preferences.consoleFontSize).toBe(FONT_SIZE_MAX);
    });

    it('rounds fractional font sizes', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setConsoleFontSize(15.7);
      });

      expect(result.current.preferences.consoleFontSize).toBe(16);
    });

    it('persists font size to cookie', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setConsoleFontSize(20);
      });

      expect(mockedSetCookie).toHaveBeenCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"consoleFontSize":20')
      );
    });
  });

  describe('setConsoleLevelColors (Story 35.2)', () => {
    it.each([true, false])('stores %s and reads it back', (value) => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ consoleLevelColors: !value }));
      const { result, unmount } = renderHook(() => usePreferences(), { wrapper: Wrapper });
      act(() => result.current.setConsoleLevelColors(value));
      expect(result.current.preferences.consoleLevelColors).toBe(value);

      const [name, written] = mockedSetCookie.mock.calls.at(-1)!;
      expect(name).toBe('vs_ui_prefs');
      unmount();
      mockedGetCookie.mockReturnValue(written);
      const again = renderHook(() => usePreferences(), { wrapper: Wrapper });
      expect(again.result.current.preferences.consoleLevelColors).toBe(value);
    });

    it.each(['true', 1, null, {}, []])('reads %j as off and keeps the others', (value) => {
      mockedGetCookie.mockReturnValue(
        JSON.stringify({ consoleLevelColors: value, consoleFontSize: 16 })
      );
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });
      expect(result.current.preferences.consoleLevelColors).toBe(false);
      expect(result.current.preferences.consoleFontSize).toBe(16);
    });
  });

  describe('setConsoleMarkup (Story 35.3)', () => {
    it.each([true, false])('stores %s and reads it back', (value) => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ consoleMarkup: !value }));
      const { result, unmount } = renderHook(() => usePreferences(), { wrapper: Wrapper });
      act(() => result.current.setConsoleMarkup(value));
      expect(result.current.preferences.consoleMarkup).toBe(value);

      const [name, written] = mockedSetCookie.mock.calls.at(-1)!;
      expect(name).toBe('vs_ui_prefs');
      unmount();
      mockedGetCookie.mockReturnValue(written);
      const again = renderHook(() => usePreferences(), { wrapper: Wrapper });
      expect(again.result.current.preferences.consoleMarkup).toBe(value);
    });

    it.each([undefined, 'false', 0, null, {}, []])(
      'reads %j as on, keeping the others',
      (value) => {
        mockedGetCookie.mockReturnValue(
          JSON.stringify({ consoleMarkup: value, consoleLevelColors: true })
        );
        const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });
        expect(result.current.preferences.consoleMarkup).toBe(true);
        expect(result.current.preferences.consoleLevelColors).toBe(true);
      }
    );
  });

  describe('the sidebar preference (Story 21.8)', () => {
    /** The JSON of the last vs_ui_prefs cookie written, parsed. */
    function lastWrittenPrefs(): Record<string, unknown> {
      const call = mockedSetCookie.mock.calls.at(-1);
      expect(call?.[0]).toBe('vs_ui_prefs');
      return JSON.parse(call?.[1] ?? '{}');
    }

    it('writes "sidebar":"auto" and no sidebarCollapsed on the first change with no cookie', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });
      act(() => result.current.setConsoleFontSize(16));

      const first = mockedSetCookie.mock.calls[0];
      expect(first?.[0]).toBe('vs_ui_prefs');
      const written = JSON.parse(first?.[1] ?? '{}');
      expect(written.sidebar).toBe('auto');
      expect(written).not.toHaveProperty('sidebarCollapsed');
    });

    it('migrates the old sidebarCollapsed: true to collapsed and drops the old key', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ sidebarCollapsed: true }));

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences.sidebar).toBe('collapsed');
      act(() => result.current.setConsoleFontSize(16));
      const written = lastWrittenPrefs();
      expect(written.sidebar).toBe('collapsed');
      expect(written).not.toHaveProperty('sidebarCollapsed');
    });

    it('migrates the old sidebarCollapsed: false to auto', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ sidebarCollapsed: false }));

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences.sidebar).toBe('auto');
      act(() => result.current.setConsoleFontSize(16));
      expect(lastWrittenPrefs()).not.toHaveProperty('sidebarCollapsed');
    });

    it.each([['not valid json {{{'], ['null'], ['5'], ['"x"'], ['[]']])(
      'uses the defaults for the cookie %s without throwing',
      (cookie) => {
        mockedGetCookie.mockReturnValue(cookie);

        const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

        expect(result.current.preferences).toEqual({
          theme: 'system',
          consoleFontSize: FONT_SIZE_DEFAULT,
          consoleLevelColors: false,
          consoleMarkup: true,
          sidebar: 'auto',
          gameServerNavExpanded: true,
          installedModsSort: { column: 'name', direction: 'asc' },
        });
      }
    );

    it('reads an unknown sidebar value as auto and keeps the other preferences', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ sidebar: 'bogus', theme: 'dark' }));

      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      expect(result.current.preferences.sidebar).toBe('auto');
      expect(result.current.preferences.theme).toBe('dark');
    });

    it.each<SidebarPreference>(['expanded', 'collapsed', 'auto'])(
      'setSidebarPreference(%s) updates the state and the cookie',
      (value) => {
        mockedGetCookie.mockReturnValue(
          JSON.stringify({ sidebar: value === 'auto' ? 'collapsed' : 'auto' })
        );
        const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

        act(() => {
          result.current.setSidebarPreference(value);
        });

        expect(result.current.preferences.sidebar).toBe(value);
        expect(lastWrittenPrefs().sidebar).toBe(value);
      }
    );
  });

  describe('setGameServerNavExpanded', () => {
    it('updates game server nav expanded state', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      // Default is true, so set to false
      act(() => {
        result.current.setGameServerNavExpanded(false);
      });

      expect(result.current.preferences.gameServerNavExpanded).toBe(false);
    });

    it('persists game server nav expanded state to cookie', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      act(() => {
        result.current.setGameServerNavExpanded(false);
      });

      expect(mockedSetCookie).toHaveBeenCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"gameServerNavExpanded":false')
      );
    });

    it('can toggle game server nav expanded state', () => {
      const { result } = renderHook(() => usePreferences(), { wrapper: Wrapper });

      // Start expanded (default), collapse, then expand again
      expect(result.current.preferences.gameServerNavExpanded).toBe(true);

      act(() => {
        result.current.setGameServerNavExpanded(false);
      });
      expect(result.current.preferences.gameServerNavExpanded).toBe(false);

      act(() => {
        result.current.setGameServerNavExpanded(true);
      });
      expect(result.current.preferences.gameServerNavExpanded).toBe(true);
    });
  });

  describe('usePreferences outside provider', () => {
    it('throws error when used outside PreferencesProvider', () => {
      // Suppress console.error for this test
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      expect(() => {
        renderHook(() => usePreferences());
      }).toThrow('usePreferences must be used within a PreferencesProvider');

      consoleSpy.mockRestore();
    });
  });
});
