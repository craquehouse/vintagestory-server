import { useState } from 'react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router';
import { Home, Settings, Terminal, Package } from 'lucide-react';
import { ExpandableNavItem, type SubNavItem } from './ExpandableNavItem';

// Mock ResizeObserver for Radix UI components
class ResizeObserverMock {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

beforeAll(() => {
  global.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
});

// Mock lucide-react icons to include test identifiers
vi.mock('lucide-react', async (importOriginal) => {
  const original = await importOriginal<typeof import('lucide-react')>();
  return {
    ...original,
    ChevronDown: (props: React.SVGProps<SVGSVGElement>) => (
      <svg {...props} data-testid="chevron-down" />
    ),
    ChevronRight: (props: React.SVGProps<SVGSVGElement>) => (
      <svg {...props} data-testid="chevron-right" />
    ),
  };
});

const mockSubItems: SubNavItem[] = [
  { to: '/parent/version', icon: Home, label: 'Version' },
  { to: '/parent/settings', icon: Settings, label: 'Settings' },
  { to: '/parent/mods', icon: Package, label: 'Mods' },
  { to: '/parent/console', icon: Terminal, label: 'Console' },
];

const defaultProps = {
  icon: Home,
  label: 'Parent Item',
  subItems: mockSubItems,
  routePrefix: '/parent',
};

interface RenderOptions {
  initialRoute?: string;
  isExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  isCollapsed?: boolean;
}

const renderWithRouter = (options: RenderOptions = {}) => {
  const {
    initialRoute = '/',
    isExpanded = false,
    onExpandedChange = vi.fn(),
    isCollapsed = false,
  } = options;

  return {
    ...render(
      <MemoryRouter initialEntries={[initialRoute]}>
        <ExpandableNavItem
          {...defaultProps}
          isExpanded={isExpanded}
          onExpandedChange={onExpandedChange}
          isCollapsed={isCollapsed}
        />
      </MemoryRouter>
    ),
    onExpandedChange,
  };
};

describe('ExpandableNavItem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Expanded Sidebar Mode', () => {
    it('renders parent item with label and icon', () => {
      renderWithRouter();

      expect(screen.getByText('Parent Item')).toBeInTheDocument();
      expect(screen.getByTestId('expandable-nav-toggle')).toBeInTheDocument();
    });

    it('shows chevron-right when collapsed', () => {
      renderWithRouter({ isExpanded: false });

      expect(screen.getByTestId('chevron-right')).toBeInTheDocument();
      expect(screen.queryByTestId('chevron-down')).not.toBeInTheDocument();
    });

    it('shows chevron-down when expanded', () => {
      renderWithRouter({ isExpanded: true });

      expect(screen.getByTestId('chevron-down')).toBeInTheDocument();
      expect(screen.queryByTestId('chevron-right')).not.toBeInTheDocument();
    });

    it('hides sub-items when collapsed', () => {
      renderWithRouter({ isExpanded: false });

      const container = screen.getByTestId('sub-items-container');
      expect(container).toHaveClass('grid-rows-[0fr]', 'opacity-0');
    });

    it('shows sub-items when expanded', () => {
      renderWithRouter({ isExpanded: true });

      const container = screen.getByTestId('sub-items-container');
      expect(container).toHaveClass('grid-rows-[1fr]', 'opacity-100');

      // All sub-items should be visible
      expect(screen.getByRole('link', { name: /version/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /settings/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /mods/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /console/i })).toBeInTheDocument();
    });

    it('toggles expanded state when parent clicked', async () => {
      const user = userEvent.setup();
      const onExpandedChange = vi.fn();
      renderWithRouter({ isExpanded: false, onExpandedChange });

      const toggle = screen.getByTestId('expandable-nav-toggle');
      await user.click(toggle);

      expect(onExpandedChange).toHaveBeenCalledWith(true);
    });

    it('toggles collapsed state when parent clicked while expanded', async () => {
      const user = userEvent.setup();
      const onExpandedChange = vi.fn();
      renderWithRouter({ isExpanded: true, onExpandedChange });

      const toggle = screen.getByTestId('expandable-nav-toggle');
      await user.click(toggle);

      expect(onExpandedChange).toHaveBeenCalledWith(false);
    });

    it('sets aria-expanded attribute correctly when collapsed', () => {
      renderWithRouter({ isExpanded: false });

      const toggle = screen.getByTestId('expandable-nav-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it('sets aria-expanded attribute correctly when expanded', () => {
      renderWithRouter({ isExpanded: true });

      const toggle = screen.getByTestId('expandable-nav-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
    });

    it('renders sub-items with correct links', () => {
      renderWithRouter({ isExpanded: true });

      expect(screen.getByRole('link', { name: /version/i })).toHaveAttribute(
        'href',
        '/parent/version'
      );
      expect(screen.getByRole('link', { name: /settings/i })).toHaveAttribute(
        'href',
        '/parent/settings'
      );
      expect(screen.getByRole('link', { name: /mods/i })).toHaveAttribute('href', '/parent/mods');
      expect(screen.getByRole('link', { name: /console/i })).toHaveAttribute(
        'href',
        '/parent/console'
      );
    });

    it('applies transition classes for animation', () => {
      renderWithRouter({ isExpanded: false });

      const container = screen.getByTestId('sub-items-container');
      expect(container).toHaveClass('grid', 'transition-all', 'duration-200', 'ease-in-out');
      // The items' own height, clipped while the row closes (no fixed maximum)
      expect(container.firstElementChild).toHaveClass('min-h-0', 'overflow-hidden');
    });

    it('marks collapsed sub-items container as inert when closed and interactive when open', () => {
      const { rerender } = render(
        <MemoryRouter initialEntries={['/']}>
          <ExpandableNavItem {...defaultProps} isExpanded={false} onExpandedChange={vi.fn()} />
        </MemoryRouter>
      );

      expect(screen.getByTestId('sub-items-container')).toHaveAttribute('inert');

      rerender(
        <MemoryRouter initialEntries={['/']}>
          <ExpandableNavItem {...defaultProps} isExpanded={true} onExpandedChange={vi.fn()} />
        </MemoryRouter>
      );

      expect(screen.getByTestId('sub-items-container')).not.toHaveAttribute('inert');
    });

    it('fits any number of sub-items when open', () => {
      // Story 27.6 added a fifth Game Server item; a fixed max-h-40 cut it off
      renderWithRouter({ isExpanded: true });

      const container = screen.getByTestId('sub-items-container');
      expect(container.className).not.toMatch(/max-h-/);
      expect(container).toHaveClass('grid-rows-[1fr]');
    });
  });

  describe('Auto-expand on route match and manual collapse', () => {
    function StatefulExpandableNav({
      initialExpanded,
      onExpandedChangeSpy,
    }: {
      initialExpanded: boolean;
      onExpandedChangeSpy: (expanded: boolean) => void;
    }) {
      const [isExpanded, setIsExpanded] = useState(initialExpanded);
      const navigate = useNavigate();

      const handleExpandedChange = (expanded: boolean) => {
        setIsExpanded(expanded);
        onExpandedChangeSpy(expanded);
      };

      return (
        <div>
          <button type="button" onClick={() => navigate('/other')}>
            Go Other
          </button>
          <button type="button" onClick={() => navigate('/parent/settings')}>
            Go Parent Settings
          </button>
          <button type="button" onClick={() => navigate('/parent/mods')}>
            Go Parent Mods
          </button>
          <ExpandableNavItem
            {...defaultProps}
            isExpanded={isExpanded}
            onExpandedChange={handleExpandedChange}
          />
        </div>
      );
    }

    it('auto-expands when navigating to a matching route', async () => {
      const onExpandedChange = vi.fn();
      renderWithRouter({
        initialRoute: '/parent/settings',
        isExpanded: false,
        onExpandedChange,
      });

      await waitFor(() => {
        expect(onExpandedChange).toHaveBeenCalledWith(true);
      });
    });

    it('does not auto-expand when on non-matching route', () => {
      const onExpandedChange = vi.fn();
      renderWithRouter({
        initialRoute: '/other/page',
        isExpanded: false,
        onExpandedChange,
      });

      expect(onExpandedChange).not.toHaveBeenCalled();
    });

    it('does not trigger callback when already expanded on matching route', () => {
      const onExpandedChange = vi.fn();
      renderWithRouter({
        initialRoute: '/parent/settings',
        isExpanded: true,
        onExpandedChange,
      });

      expect(onExpandedChange).not.toHaveBeenCalled();
    });

    it('stays collapsed when user manually collapses while on a matching route', async () => {
      const user = userEvent.setup();
      const onExpandedChangeSpy = vi.fn();
      render(
        <MemoryRouter initialEntries={['/parent/settings']}>
          <StatefulExpandableNav initialExpanded={true} onExpandedChangeSpy={onExpandedChangeSpy} />
        </MemoryRouter>
      );

      const toggle = screen.getByTestId('expandable-nav-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('sub-items-container')).not.toHaveAttribute('inert');

      await user.click(toggle);

      expect(onExpandedChangeSpy).toHaveBeenCalledTimes(1);
      expect(onExpandedChangeSpy).toHaveBeenCalledWith(false);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('sub-items-container')).toHaveAttribute('inert');

      // Navigating between sub-routes inside the same prefix keeps it collapsed
      await user.click(screen.getByRole('button', { name: 'Go Parent Mods' }));
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('sub-items-container')).toHaveAttribute('inert');
    });

    it('auto-expands when entering routePrefix from outside, then allows manual collapse', async () => {
      const user = userEvent.setup();
      const onExpandedChangeSpy = vi.fn();
      render(
        <MemoryRouter initialEntries={['/other']}>
          <StatefulExpandableNav
            initialExpanded={false}
            onExpandedChangeSpy={onExpandedChangeSpy}
          />
        </MemoryRouter>
      );

      const toggle = screen.getByTestId('expandable-nav-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      await user.click(screen.getByRole('button', { name: 'Go Parent Settings' }));

      await waitFor(() => {
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
      });
      expect(onExpandedChangeSpy).toHaveBeenCalledWith(true);

      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(onExpandedChangeSpy).toHaveBeenLastCalledWith(false);
    });
  });

  describe('Active state highlighting', () => {
    it('highlights parent when a sub-item is active', () => {
      renderWithRouter({
        initialRoute: '/parent/settings',
        isExpanded: true,
      });

      const toggle = screen.getByTestId('expandable-nav-toggle');
      expect(toggle).toHaveClass('bg-sidebar-accent/50');
    });

    it('highlights active sub-item link in expanded mode without stringifying className', () => {
      renderWithRouter({
        initialRoute: '/parent/settings',
        isExpanded: true,
      });

      const settingsLink = screen.getByRole('link', { name: /settings/i });
      const versionLink = screen.getByRole('link', { name: /version/i });

      expect(settingsLink).toHaveAttribute('aria-current', 'page');
      expect(settingsLink).toHaveClass(
        'bg-sidebar-border/40',
        'text-sidebar-foreground',
        'font-medium'
      );
      expect(settingsLink.className).not.toContain('=>');

      expect(versionLink).not.toHaveAttribute('aria-current');
      expect(versionLink).not.toHaveClass('bg-sidebar-border/40');
      expect(versionLink.className).not.toContain('=>');
    });

    it('does not highlight parent when no sub-item is active', () => {
      renderWithRouter({
        initialRoute: '/other/page',
        isExpanded: true,
      });

      const toggle = screen.getByTestId('expandable-nav-toggle');
      expect(toggle).not.toHaveClass('bg-sidebar-accent/50');
    });
  });

  describe('Collapsed Sidebar Mode', () => {
    it('renders only icon button with accessible name when collapsed', () => {
      renderWithRouter({ isCollapsed: true });

      // Should not show the expanded nav toggle
      expect(screen.queryByTestId('expandable-nav-toggle')).not.toBeInTheDocument();
      // Should show collapsed nav trigger instead with accessible name and touch target
      const trigger = screen.getByRole('button', { name: 'Parent Item' });
      expect(trigger).toBe(screen.getByTestId('collapsed-nav-trigger'));
      expect(trigger).toHaveClass('max-lg:size-11');
      // Should not show expanded mode sub-items container
      expect(screen.queryByTestId('sub-items-container')).not.toBeInTheDocument();
      // Should show collapsed mode sub-items container
      expect(screen.getByTestId('collapsed-sub-items-container')).toBeInTheDocument();
    });

    it('marks collapsed-mode sub-items container as inert when closed and interactive when open', () => {
      const { rerender } = render(
        <MemoryRouter initialEntries={['/']}>
          <ExpandableNavItem
            {...defaultProps}
            isCollapsed={true}
            isExpanded={false}
            onExpandedChange={vi.fn()}
          />
        </MemoryRouter>
      );

      expect(screen.getByTestId('collapsed-sub-items-container')).toHaveAttribute('inert');

      rerender(
        <MemoryRouter initialEntries={['/']}>
          <ExpandableNavItem
            {...defaultProps}
            isCollapsed={true}
            isExpanded={true}
            onExpandedChange={vi.fn()}
          />
        </MemoryRouter>
      );

      expect(screen.getByTestId('collapsed-sub-items-container')).not.toHaveAttribute('inert');
    });

    it('gives collapsed sub-item links accessible names and active highlight without stringifying className', () => {
      renderWithRouter({
        initialRoute: '/parent/settings',
        isCollapsed: true,
        isExpanded: true,
      });

      const settingsLink = screen.getByRole('link', { name: 'Settings' });
      const versionLink = screen.getByRole('link', { name: 'Version' });

      expect(settingsLink).toHaveClass(
        'bg-sidebar-border/40',
        'text-sidebar-foreground',
        'font-medium',
        'max-lg:size-11'
      );
      expect(settingsLink).toHaveAttribute('aria-current', 'page');
      expect(settingsLink.className).not.toContain('=>');

      expect(versionLink).toHaveClass('max-lg:size-11');
      expect(versionLink).not.toHaveClass('bg-sidebar-border/40');
      expect(versionLink).not.toHaveAttribute('aria-current');
      expect(versionLink.className).not.toContain('=>');
    });

    it('applies active styling when on sub-route in collapsed mode', () => {
      renderWithRouter({
        isCollapsed: true,
        initialRoute: '/parent/settings',
      });

      const button = screen.getByTestId('collapsed-nav-trigger');
      expect(button).toHaveClass('bg-sidebar-accent/50');
    });

    it('toggles expansion when clicked in collapsed mode', async () => {
      const user = userEvent.setup();
      const onExpandedChange = vi.fn();
      renderWithRouter({
        isCollapsed: true,
        isExpanded: false,
        onExpandedChange,
      });

      const button = screen.getByTestId('collapsed-nav-trigger');
      await user.click(button);

      expect(onExpandedChange).toHaveBeenCalledWith(true);
    });

    it('shows sub-item icons when expanded in collapsed mode', () => {
      renderWithRouter({ isCollapsed: true, isExpanded: true });

      const container = screen.getByTestId('collapsed-sub-items-container');
      expect(container).toHaveClass('grid-rows-[1fr]', 'opacity-100');

      // Sub-items should be links
      const links = screen.getAllByRole('link');
      expect(links).toHaveLength(4);
    });

    it('hides sub-items when collapsed in collapsed mode', () => {
      renderWithRouter({ isCollapsed: true, isExpanded: false });

      const container = screen.getByTestId('collapsed-sub-items-container');
      expect(container).toHaveClass('grid-rows-[0fr]', 'opacity-0');
    });

    it('sets aria-expanded correctly in collapsed mode', () => {
      renderWithRouter({ isCollapsed: true, isExpanded: true });

      const trigger = screen.getByTestId('collapsed-nav-trigger');
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
    });
  });

  describe('State sync with props', () => {
    it('syncs internal state when isExpanded prop changes', () => {
      const { rerender } = render(
        <MemoryRouter>
          <ExpandableNavItem {...defaultProps} isExpanded={false} onExpandedChange={vi.fn()} />
        </MemoryRouter>
      );

      // Initially collapsed
      expect(screen.getByTestId('chevron-right')).toBeInTheDocument();

      // Rerender with expanded=true
      rerender(
        <MemoryRouter>
          <ExpandableNavItem {...defaultProps} isExpanded={true} onExpandedChange={vi.fn()} />
        </MemoryRouter>
      );

      // Should now show expanded state
      expect(screen.getByTestId('chevron-down')).toBeInTheDocument();
    });
  });
});

describe('ExpandableNavItem badges (Story 14.5)', () => {
  const badged: SubNavItem[] = [
    { to: '/parent/version', icon: Home, label: 'Version' },
    {
      to: '/parent/mods',
      icon: Package,
      label: 'Mods',
      badge: 3,
      badgeLabel: '3 mod updates available',
    },
  ];

  function renderBadged(options: {
    isExpanded: boolean;
    isCollapsed?: boolean;
    items?: SubNavItem[];
  }) {
    return render(
      <MemoryRouter initialEntries={['/']}>
        <ExpandableNavItem
          {...defaultProps}
          subItems={options.items ?? badged}
          isExpanded={options.isExpanded}
          onExpandedChange={vi.fn()}
          isCollapsed={options.isCollapsed ?? false}
        />
      </MemoryRouter>
    );
  }

  it('shows the count on the sub-item with a screen reader label', () => {
    renderBadged({ isExpanded: true });

    expect(screen.getByTestId('nav-badge-Mods')).toHaveTextContent('3');
    expect(screen.getByRole('link', { name: /Mods.*3 mod updates available/ })).toHaveAttribute(
      'href',
      '/parent/mods'
    );
    expect(screen.queryByTestId('nav-parent-badge')).not.toBeInTheDocument();
  });

  it('marks the parent while the group is closed, label first', async () => {
    renderBadged({ isExpanded: false });

    expect(screen.getByTestId('nav-parent-badge')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Parent Item, 3 mod updates available' });
    await userEvent.hover(toggle);
    expect((await screen.findAllByText('Parent Item (3)')).length).toBeGreaterThan(0);
  });

  it('shows no badge when the count is 0', () => {
    renderBadged({
      isExpanded: false,
      items: [{ to: '/parent/mods', icon: Package, label: 'Mods', badge: 0 }],
    });

    expect(screen.queryByTestId('nav-parent-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nav-badge-Mods')).not.toBeInTheDocument();
  });

  it('names the item and its updates in the collapsed sidebar', async () => {
    renderBadged({ isExpanded: true, isCollapsed: true });

    const link = screen.getByRole('link', { name: 'Mods, 3 mod updates available' });
    expect(link).toHaveAttribute('href', '/parent/mods');
    await userEvent.hover(link);
    expect((await screen.findAllByText('Mods (3)')).length).toBeGreaterThan(0);
  });

  it('names the parent and its updates in the collapsed sidebar while closed', async () => {
    renderBadged({ isExpanded: false, isCollapsed: true });

    const trigger = screen.getByRole('button', { name: 'Parent Item, 3 mod updates available' });
    await userEvent.hover(trigger);
    expect((await screen.findAllByText('Parent Item (3)')).length).toBeGreaterThan(0);
  });
});
