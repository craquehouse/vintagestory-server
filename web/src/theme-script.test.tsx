/**
 * `public/theme.js` and the app choose the same theme (Story 35.6, Epic 35 ADR-8 decision 4).
 *
 * Runs the real script file, then mounts the real providers (next-themes included) over the
 * same cookie, `localStorage` copy and system setting. Every class put on `<html>` while the
 * app mounts is recorded: one that differs from the script's would be a flash.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { act, render } from '@testing-library/react';
import { useTheme } from 'next-themes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesProvider, usePreferences } from '@/contexts/PreferencesContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { installMatchMedia } from '../tests/viewport';

type Resolved = 'light' | 'dark';
type Preference = Resolved | 'system';

const root = document.documentElement;
const scriptSource = readFileSync(path.resolve(import.meta.dirname, '../public/theme.js'), 'utf8');
const runScript = new Function(scriptSource);

/** The system's setting, for the script and for next-themes. */
function setSystemTheme(system: Resolved): void {
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const list = new EventTarget() as MediaQueryList;
    return Object.assign(list, {
      matches: query === '(prefers-color-scheme: dark)' && system === 'dark',
      media: query,
      addListener: () => {},
      removeListener: () => {},
    });
  });
}

const encoded = (value: unknown) => encodeURIComponent(JSON.stringify(value));

function themeOnPage() {
  return {
    dark: root.classList.contains('dark'),
    light: root.classList.contains('light'),
    colorScheme: root.style.colorScheme,
  };
}

function expected(theme: Resolved) {
  return { dark: theme === 'dark', light: theme === 'light', colorScheme: theme };
}

/** What the app chose, read from its two sources. */
let chosen: { preference?: Preference; nextTheme?: string };

function Probe() {
  chosen = { preference: usePreferences().preferences.theme, nextTheme: useTheme().theme };
  return null;
}

/** Mount the app's providers and return every class put on `<html>` meanwhile. */
function mountApp(): string[] {
  const add = vi.spyOn(root.classList, 'add');
  render(
    <ThemeProvider>
      <PreferencesProvider>
        <Probe />
      </PreferencesProvider>
    </ThemeProvider>
  );
  return add.mock.calls.flat();
}

function forgetEverything() {
  document.cookie = 'vs_ui_prefs=; path=/; max-age=0';
  document.cookie = 'before=; path=/; max-age=0';
  localStorage.clear();
  root.removeAttribute('class');
  root.removeAttribute('style');
}

beforeEach(() => {
  forgetEverything();
  chosen = {};
});

afterEach(() => {
  vi.restoreAllMocks();
  installMatchMedia();
  forgetEverything();
});

/** `null` is no cookie. The preference is what both must read from it. */
const COOKIES: Array<[name: string, cookie: string | null, preference: Preference]> = [
  ['no cookie', null, 'system'],
  ['dark', encoded({ theme: 'dark' }), 'dark'],
  ['light', encoded({ theme: 'light' }), 'light'],
  ['system', encoded({ theme: 'system' }), 'system'],
  ['dark among the other preferences', encoded({ consoleFontSize: 16, theme: 'dark' }), 'dark'],
  ['a value that is not encoded', '{"theme":"dark"}', 'dark'],
  ['an encoded value with = and ; in it', encoded({ note: 'a=b; theme=x', theme: 'dark' }), 'dark'],
  ['an empty value', '', 'system'],
  ['broken JSON', encodeURIComponent('{"theme":"dark"'), 'system'],
  ['a value that cannot be decoded', '%7B%22theme%22%3A%22dark%22%7D%', 'system'],
  ['an unknown theme', encoded({ theme: 'sepia' }), 'system'],
  ['a theme in another case', encoded({ theme: 'Dark' }), 'system'],
  ['no theme', encoded({ consoleFontSize: 16 }), 'system'],
  ['a theme that is a number', encoded({ theme: 1 }), 'system'],
  ['a theme that is an array', encoded({ theme: ['dark'] }), 'system'],
  ['a theme that is null', encoded({ theme: null }), 'system'],
  ['null', encoded(null), 'system'],
  ['a string', encoded('dark'), 'system'],
  ['an array', encoded([{ theme: 'dark' }]), 'system'],
];

const COPIES: Array<string | null> = [null, 'light', 'dark', 'system', 'sepia'];

describe.each<Resolved>(['light', 'dark'])('the theme script, system set to %s', (system) => {
  describe.each(COOKIES)('with %s in the cookie', (_name, cookie, preference) => {
    it.each(COPIES)('and the app agree when the next-themes copy is %s', (copy) => {
      setSystemTheme(system);
      document.cookie = 'before=1; path=/';
      if (cookie !== null) document.cookie = `vs_ui_prefs=${cookie}; path=/`;
      if (copy !== null) localStorage.setItem('theme', copy);
      const theme = preference === 'system' ? system : preference;

      runScript();
      expect(themeOnPage()).toEqual(expected(theme));

      const classesAdded = mountApp();
      expect(chosen).toEqual({ preference, nextTheme: preference });
      expect(new Set(classesAdded)).toEqual(new Set([theme]));
      expect(themeOnPage()).toEqual(expected(theme));
    });
  });
});

describe('the theme script', () => {
  it('also decides for the page without an API key, which reads only the next-themes copy', () => {
    setSystemTheme('light');
    document.cookie = `vs_ui_prefs=${encoded({ theme: 'dark' })}; path=/`;
    localStorage.setItem('theme', 'light');

    runScript();
    render(<ThemeProvider>page</ThemeProvider>);

    expect(themeOnPage()).toEqual(expected('dark'));
  });

  it('leaves later changes of the theme to the app', () => {
    setSystemTheme('light');
    document.cookie = `vs_ui_prefs=${encoded({ theme: 'dark' })}; path=/`;
    runScript();
    let choose: (theme: Preference) => void = () => {};
    function Chooser() {
      choose = usePreferences().setThemePreference;
      return null;
    }
    render(
      <ThemeProvider>
        <PreferencesProvider>
          <Chooser />
        </PreferencesProvider>
      </ThemeProvider>
    );

    act(() => choose('light'));

    expect(themeOnPage()).toEqual(expected('light'));
  });

  it('keeps the chosen theme when localStorage throws', () => {
    setSystemTheme('light');
    document.cookie = `vs_ui_prefs=${encoded({ theme: 'dark' })}; path=/`;
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(runScript).not.toThrow();
    expect(themeOnPage()).toEqual(expected('dark'));
  });

  it('follows the system when the cookies cannot be read', () => {
    setSystemTheme('dark');
    vi.spyOn(document, 'cookie', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(runScript).not.toThrow();
    expect(themeOnPage()).toEqual(expected('dark'));
  });

  it.each([
    ['dark', encoded({ theme: 'dark' }), 'dark'],
    ['no choice', '', 'light'],
  ] as const)(
    'does not throw when matchMedia fails, with %s in the cookie',
    (_n, cookie, theme) => {
      vi.spyOn(window, 'matchMedia').mockImplementation(() => {
        throw new Error('missing');
      });
      document.cookie = `vs_ui_prefs=${cookie}; path=/`;

      expect(runScript).not.toThrow();
      expect(themeOnPage()).toEqual(expected(theme));
    }
  );
});
