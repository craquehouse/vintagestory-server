import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UIPreferencesPanel } from './UIPreferencesPanel';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import * as cookies from '@/lib/cookies';
import type { SidebarPreference } from '@/lib/sidebar-preference';
import { setViewportWidth } from '../../../tests/viewport';

// Mock cookies module
vi.mock('@/lib/cookies', () => ({
  getCookie: vi.fn(),
  setCookie: vi.fn(),
}));

// Mock next-themes
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'system',
    setTheme: vi.fn(),
    systemTheme: 'dark',
    resolvedTheme: 'dark',
  }),
}));

const mockedGetCookie = vi.mocked(cookies.getCookie);
const mockedSetCookie = vi.mocked(cookies.setCookie);

// Helper to render with PreferencesProvider
function renderPanel(initialPrefs: string | null = null) {
  mockedGetCookie.mockReturnValue(initialPrefs);
  return render(
    <PreferencesProvider>
      <UIPreferencesPanel />
    </PreferencesProvider>
  );
}

describe('UIPreferencesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGetCookie.mockReturnValue(null);
  });

  describe('rendering', () => {
    it('renders the panel with all setting groups', () => {
      renderPanel();

      expect(screen.getByText('Appearance')).toBeInTheDocument();
      expect(screen.getByText('Console')).toBeInTheDocument();
      expect(screen.getByText('Layout')).toBeInTheDocument();
    });

    it('renders theme selection buttons', () => {
      renderPanel();

      expect(screen.getByTestId('theme-system')).toBeInTheDocument();
      expect(screen.getByTestId('theme-light')).toBeInTheDocument();
      expect(screen.getByTestId('theme-dark')).toBeInTheDocument();
    });

    it('renders font size controls', () => {
      renderPanel();

      expect(screen.getByTestId('font-size-decrease')).toBeInTheDocument();
      expect(screen.getByTestId('font-size-value')).toBeInTheDocument();
      expect(screen.getByTestId('font-size-increase')).toBeInTheDocument();
    });

    it('renders the three sidebar buttons in the group named Sidebar', () => {
      renderPanel();

      const group = screen.getByRole('group', { name: 'Sidebar' });
      const buttons = within(group).getAllByRole('button');
      expect(buttons.map((button) => button.textContent)).toEqual([
        'Automatic',
        'Expanded',
        'Collapsed',
      ]);
      expect(buttons.map((button) => button.dataset.testid)).toEqual([
        'sidebar-auto',
        'sidebar-expanded',
        'sidebar-collapsed',
      ]);
    });

    it('displays default font size of 14px', () => {
      renderPanel();

      expect(screen.getByTestId('font-size-value')).toHaveTextContent('14px');
    });
  });

  describe('theme selection', () => {
    it('highlights system theme by default', () => {
      renderPanel();

      const systemBtn = screen.getByTestId('theme-system');
      // Default variant should be applied (not outline)
      expect(systemBtn).not.toHaveClass('border');
    });

    // Story 32.5 (VSS-wshu): with a wide font the three wrap instead of overflowing 320px
    it('lets the theme buttons wrap, each growing from its own width', () => {
      renderPanel();
      const dark = screen.getByTestId('theme-dark');
      expect(dark.parentElement).toHaveClass('flex', 'flex-wrap');
      for (const id of ['theme-light', 'theme-dark', 'theme-system']) {
        expect(screen.getByTestId(id)).toHaveClass('grow');
        expect(screen.getByTestId(id)).not.toHaveClass('flex-1');
      }
    });

    it('updates theme when clicking light button', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByTestId('theme-light'));

      expect(mockedSetCookie).toHaveBeenCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"theme":"light"')
      );
    });

    it('updates theme when clicking dark button', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByTestId('theme-dark'));

      expect(mockedSetCookie).toHaveBeenCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"theme":"dark"')
      );
    });
  });

  describe('font size controls', () => {
    it('increases font size when clicking plus button', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByTestId('font-size-increase'));

      expect(screen.getByTestId('font-size-value')).toHaveTextContent('15px');
    });

    it('decreases font size when clicking minus button', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByTestId('font-size-decrease'));

      expect(screen.getByTestId('font-size-value')).toHaveTextContent('13px');
    });

    it('disables decrease button at minimum font size (10px)', () => {
      renderPanel(JSON.stringify({ consoleFontSize: 10 }));

      expect(screen.getByTestId('font-size-decrease')).toBeDisabled();
    });

    it('disables increase button at maximum font size (24px)', () => {
      renderPanel(JSON.stringify({ consoleFontSize: 24 }));

      expect(screen.getByTestId('font-size-increase')).toBeDisabled();
    });

    it('persists font size changes to cookie', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByTestId('font-size-increase'));

      expect(mockedSetCookie).toHaveBeenCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"consoleFontSize":15')
      );
    });
  });

  describe('level colours (Story 35.2)', () => {
    const theSwitch = () => screen.getByRole('switch', { name: 'Colour lines by level' });

    it('is off by default and stores a change', async () => {
      const user = userEvent.setup();
      renderPanel();
      expect(theSwitch()).not.toBeChecked();
      expect(theSwitch()).toHaveAccessibleDescription(/errors, warnings/);

      await user.click(theSwitch());
      expect(theSwitch()).toBeChecked();
      expect(mockedSetCookie).toHaveBeenLastCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"consoleLevelColors":true')
      );
    });

    it('shows the stored value', () => {
      renderPanel(JSON.stringify({ consoleLevelColors: true }));
      expect(theSwitch()).toBeChecked();
    });
  });

  describe('markup in the console (Story 35.3)', () => {
    const theSwitch = () => screen.getByRole('switch', { name: 'Show markup as styling' });

    it('is on by default and stores a change', async () => {
      const user = userEvent.setup();
      renderPanel();
      expect(theSwitch()).toBeChecked();
      expect(theSwitch()).toHaveAccessibleDescription(/raw text with its tags/);

      await user.click(theSwitch());
      expect(theSwitch()).not.toBeChecked();
      expect(mockedSetCookie).toHaveBeenLastCalledWith(
        'vs_ui_prefs',
        expect.stringContaining('"consoleMarkup":false')
      );
    });

    it('shows the stored value', () => {
      renderPanel(JSON.stringify({ consoleMarkup: false }));
      expect(theSwitch()).not.toBeChecked();
    });
  });

  describe('sidebar preference (Story 21.8)', () => {
    /** The sidebar value of the last vs_ui_prefs cookie written. */
    function storedSidebar(): unknown {
      const call = mockedSetCookie.mock.calls.at(-1);
      expect(call?.[0]).toBe('vs_ui_prefs');
      return JSON.parse(call?.[1] ?? '{}').sidebar;
    }

    function expectPressed(pressed: SidebarPreference) {
      for (const value of ['auto', 'expanded', 'collapsed']) {
        expect(screen.getByTestId(`sidebar-${value}`)).toHaveAttribute(
          'aria-pressed',
          String(value === pressed)
        );
      }
    }

    it('presses Automatic by default', () => {
      renderPanel();

      expectPressed('auto');
    });

    it('presses Collapsed for the old sidebarCollapsed: true', () => {
      renderPanel(JSON.stringify({ sidebarCollapsed: true }));

      expectPressed('collapsed');
    });

    it('presses Expanded for sidebar: expanded', () => {
      renderPanel(JSON.stringify({ sidebar: 'expanded' }));

      expectPressed('expanded');
    });

    it.each<SidebarPreference>(['expanded', 'collapsed', 'auto'])(
      'stores %s when its button is clicked',
      async (value) => {
        const user = userEvent.setup();
        renderPanel(JSON.stringify({ sidebar: value === 'auto' ? 'expanded' : 'auto' }));

        await user.click(screen.getByTestId(`sidebar-${value}`));

        expect(storedSidebar()).toBe(value);
        expectPressed(value);
      }
    );

    it('stores auto when Automatic is clicked after Collapsed', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByTestId('sidebar-collapsed'));
      expect(storedSidebar()).toBe('collapsed');
      await user.click(screen.getByTestId('sidebar-auto'));

      expect(storedSidebar()).toBe('auto');
    });

    it('shows the stored value, not the drawn one: Automatic at 900px', () => {
      setViewportWidth(900);
      renderPanel();

      expectPressed('auto');
    });
  });

  describe('persistence', () => {
    it('loads saved preferences from cookie', () => {
      renderPanel(
        JSON.stringify({
          theme: 'dark',
          consoleFontSize: 18,
          sidebar: 'collapsed',
        })
      );

      expect(screen.getByTestId('font-size-value')).toHaveTextContent('18px');
      expect(screen.getByTestId('sidebar-collapsed')).toHaveAttribute('aria-pressed', 'true');
    });
  });
});
