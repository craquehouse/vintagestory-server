/**
 * PreferencesContext - Unified user preferences management.
 *
 * Stores UI preferences in a cookie for cross-session persistence.
 * Syncs theme preference with next-themes for proper theme handling.
 *
 * Story: UI-017 - User preferences cookie persistence
 */

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { useTheme } from 'next-themes';
import { getCookie, setCookie } from '@/lib/cookies';
import { readSidebarPreference, type SidebarPreference } from '@/lib/sidebar-preference';

/** Theme preference options */
export type ThemePreference = 'light' | 'dark' | 'system';

/** Sort direction for table columns */
export type SortDirection = 'asc' | 'desc';

/** Sortable columns in the installed mods table */
export type InstalledModsSortColumn = 'name' | 'version' | 'enabled';

/** Sort preference for installed mods table */
export interface InstalledModsSort {
  column: InstalledModsSortColumn;
  direction: SortDirection;
}

/** User preferences stored in cookie */
export interface UserPreferences {
  theme: ThemePreference;
  consoleFontSize: number;
  /** Story 35.2: console lines in the colour of their level */
  consoleLevelColors: boolean;
  /** Story 35.3: the game's markup shown as styling, not as raw text */
  consoleMarkup: boolean;
  /** Story 21.8 (ADR-14): `auto` follows the width; replaces `sidebarCollapsed` */
  sidebar: SidebarPreference;
  gameServerNavExpanded: boolean;
  installedModsSort: InstalledModsSort;
}

/** Default preferences for new users */
const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'system',
  consoleFontSize: 14,
  consoleLevelColors: false,
  consoleMarkup: true,
  sidebar: 'auto',
  gameServerNavExpanded: true,
  installedModsSort: { column: 'name', direction: 'asc' },
};

/** Cookie name for preferences storage */
const PREFS_COOKIE_NAME = 'vs_ui_prefs';

/** Console font size constraints */
export const FONT_SIZE_MIN = 10;
export const FONT_SIZE_MAX = 24;
export const FONT_SIZE_DEFAULT = 14;

/** Context interface */
interface PreferencesContextType {
  preferences: UserPreferences;
  setThemePreference: (theme: ThemePreference) => void;
  setConsoleFontSize: (size: number) => void;
  setConsoleLevelColors: (isOn: boolean) => void;
  setConsoleMarkup: (isOn: boolean) => void;
  setSidebarPreference: (sidebar: SidebarPreference) => void;
  setGameServerNavExpanded: (expanded: boolean) => void;
  setInstalledModsSort: (sort: InstalledModsSort) => void;
}

const PreferencesContext = createContext<PreferencesContextType | undefined>(undefined);

interface PreferencesProviderProps {
  children: ReactNode;
}

/** A parsed JSON value that is an object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Load preferences from cookie, merging with defaults.
 *
 * Story 21.8: the cookie is read as `unknown`; anything but a JSON object gives the defaults.
 * The sidebar key written before Story 21.8 (`sidebarCollapsed`) is migrated by
 * `readSidebarPreference` and not written back.
 *
 * Story 35.6: `public/theme.js` reads the theme from the same cookie before the first paint and
 * must choose the same one; `theme-script.test.tsx` holds the two together.
 */
function loadPreferences(): UserPreferences {
  try {
    // Inside the try: a value that cannot be decoded throws (Story 35.6)
    const cookieValue = getCookie(PREFS_COOKIE_NAME);
    if (!cookieValue) {
      return { ...DEFAULT_PREFERENCES };
    }
    const parsed: unknown = JSON.parse(cookieValue);
    if (!isRecord(parsed)) {
      return { ...DEFAULT_PREFERENCES };
    }
    return {
      theme: isValidTheme(parsed.theme) ? parsed.theme : DEFAULT_PREFERENCES.theme,
      consoleFontSize: isValidFontSize(parsed.consoleFontSize)
        ? parsed.consoleFontSize
        : DEFAULT_PREFERENCES.consoleFontSize,
      consoleLevelColors:
        typeof parsed.consoleLevelColors === 'boolean'
          ? parsed.consoleLevelColors
          : DEFAULT_PREFERENCES.consoleLevelColors,
      consoleMarkup:
        typeof parsed.consoleMarkup === 'boolean'
          ? parsed.consoleMarkup
          : DEFAULT_PREFERENCES.consoleMarkup,
      sidebar: readSidebarPreference(parsed),
      gameServerNavExpanded:
        typeof parsed.gameServerNavExpanded === 'boolean'
          ? parsed.gameServerNavExpanded
          : DEFAULT_PREFERENCES.gameServerNavExpanded,
      installedModsSort: isValidInstalledModsSort(parsed.installedModsSort)
        ? parsed.installedModsSort
        : DEFAULT_PREFERENCES.installedModsSort,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/**
 * Validate theme preference value.
 */
function isValidTheme(theme: unknown): theme is ThemePreference {
  return theme === 'light' || theme === 'dark' || theme === 'system';
}

/**
 * Validate font size value.
 */
function isValidFontSize(size: unknown): size is number {
  return (
    typeof size === 'number' &&
    size >= FONT_SIZE_MIN &&
    size <= FONT_SIZE_MAX &&
    Number.isInteger(size)
  );
}

/**
 * Clamp font size to valid range.
 */
function clampFontSize(size: number): number {
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(size)));
}

/** Valid sort columns */
const VALID_SORT_COLUMNS: InstalledModsSortColumn[] = ['name', 'version', 'enabled'];

/** Valid sort directions */
const VALID_SORT_DIRECTIONS: SortDirection[] = ['asc', 'desc'];

/**
 * Validate installed mods sort preference value.
 */
function isValidInstalledModsSort(sort: unknown): sort is InstalledModsSort {
  if (typeof sort !== 'object' || sort === null) {
    return false;
  }
  const s = sort as Record<string, unknown>;
  return (
    VALID_SORT_COLUMNS.includes(s.column as InstalledModsSortColumn) &&
    VALID_SORT_DIRECTIONS.includes(s.direction as SortDirection)
  );
}

/**
 * Preferences provider that persists user preferences to a cookie.
 *
 * Must be rendered inside ThemeProvider to sync theme preferences.
 */
export function PreferencesProvider({ children }: PreferencesProviderProps) {
  const { setTheme: setNextTheme } = useTheme();
  const [preferences, setPreferences] = useState<UserPreferences>(loadPreferences);

  // Persist preferences to cookie whenever they change; on mount they are what was loaded.
  // Compared with the last written object: StrictMode's second run defeats a "first run" flag.
  const persisted = useRef(preferences);
  useEffect(() => {
    if (persisted.current === preferences) return;
    persisted.current = preferences;
    setCookie(PREFS_COOKIE_NAME, JSON.stringify(preferences));
  }, [preferences]);

  // Sync theme preference with next-themes on mount and changes
  useEffect(() => {
    setNextTheme(preferences.theme);
  }, [preferences.theme, setNextTheme]);

  const setThemePreference = useCallback((theme: ThemePreference) => {
    setPreferences((prev) => ({ ...prev, theme }));
  }, []);

  const setConsoleFontSize = useCallback((size: number) => {
    const clampedSize = clampFontSize(size);
    setPreferences((prev) => ({ ...prev, consoleFontSize: clampedSize }));
  }, []);

  const setConsoleLevelColors = useCallback((isOn: boolean) => {
    setPreferences((prev) => ({ ...prev, consoleLevelColors: isOn }));
  }, []);

  const setConsoleMarkup = useCallback((isOn: boolean) => {
    setPreferences((prev) => ({ ...prev, consoleMarkup: isOn }));
  }, []);

  const setSidebarPreference = useCallback((sidebar: SidebarPreference) => {
    setPreferences((prev) => ({ ...prev, sidebar }));
  }, []);

  const setGameServerNavExpanded = useCallback((expanded: boolean) => {
    setPreferences((prev) => ({ ...prev, gameServerNavExpanded: expanded }));
  }, []);

  const setInstalledModsSort = useCallback((sort: InstalledModsSort) => {
    setPreferences((prev) => ({ ...prev, installedModsSort: sort }));
  }, []);

  const value = useMemo(
    () => ({
      preferences,
      setThemePreference,
      setConsoleFontSize,
      setConsoleLevelColors,
      setConsoleMarkup,
      setSidebarPreference,
      setGameServerNavExpanded,
      setInstalledModsSort,
    }),
    [
      preferences,
      setThemePreference,
      setConsoleFontSize,
      setConsoleLevelColors,
      setConsoleMarkup,
      setSidebarPreference,
      setGameServerNavExpanded,
      setInstalledModsSort,
    ]
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

/**
 * Hook to access user preferences.
 *
 * @throws Error if used outside PreferencesProvider
 */
export function usePreferences(): PreferencesContextType {
  const context = useContext(PreferencesContext);
  if (context === undefined) {
    throw new Error('usePreferences must be used within a PreferencesProvider');
  }
  return context;
}
