import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render as renderUi, screen, type RenderOptions } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ModCard } from './ModCard';
import { formatNumber } from '@/lib/utils';
import * as useMods from '@/hooks/use-mods';
import * as useModDetail from '@/hooks/use-mod-detail';
import type { ModBrowseItem, ReleaseCompatibility } from '@/api/types';
import { seedRole } from '../../tests/role';

// The links need a router, and the Install button the key's role
function render(ui: ReactElement, options?: RenderOptions) {
  return renderUi(<MemoryRouter>{ui}</MemoryRouter>, { wrapper: createWrapper(), ...options });
}

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Mock useInstallMod hook - return default mock for all tests
vi.mock('@/hooks/use-mods', async () => {
  const actual = await vi.importActual('@/hooks/use-mods');
  return {
    ...actual,
    useInstallMod: vi.fn(() => ({
      mutate: vi.fn(),
      isPending: false,
      isError: false,
      error: null,
      isSuccess: false,
      isIdle: true,
      data: undefined,
      variables: undefined,
      reset: vi.fn(),
      status: 'idle',
      mutateAsync: vi.fn(),
      context: undefined,
      failureCount: 0,
      failureReason: null,
      submittedAt: 0,
      isPaused: false,
    })),
  };
});

// Story 21.6 (backlog drawdown): typed mod detail results, as Story 21.5 typed the
// install status. UseQueryResult is a union keyed on `status`, so each helper builds
// one member of it with its literal flags.
type ModDetailResult = ReturnType<typeof useModDetail.useModDetail>;
type ModDetailData = NonNullable<ModDetailResult['data']>;

/** The query before it fetches: no slug yet, so disabled. */
function idleModDetail(): ModDetailResult {
  return {
    data: undefined,
    error: null,
    isError: false,
    isPending: true,
    isLoading: false,
    isLoadingError: false,
    isRefetchError: false,
    isSuccess: false,
    isPlaceholderData: false,
    status: 'pending',
    fetchStatus: 'idle',
    dataUpdatedAt: 0,
    errorUpdatedAt: 0,
    failureCount: 0,
    failureReason: null,
    errorUpdateCount: 0,
    isFetched: false,
    isFetchedAfterMount: false,
    isFetching: false,
    isInitialLoading: false,
    isPaused: false,
    isRefetching: false,
    isStale: false,
    isEnabled: false,
    refetch: vi.fn(),
  };
}

/** The query waiting for its first answer. */
function loadingModDetail(): ModDetailResult {
  return {
    data: undefined,
    error: null,
    isError: false,
    isPending: true,
    isLoading: true,
    isLoadingError: false,
    isRefetchError: false,
    isSuccess: false,
    isPlaceholderData: false,
    status: 'pending',
    fetchStatus: 'fetching',
    dataUpdatedAt: 0,
    errorUpdatedAt: 0,
    failureCount: 0,
    failureReason: null,
    errorUpdateCount: 0,
    isFetched: false,
    isFetchedAfterMount: false,
    isFetching: true,
    isInitialLoading: true,
    isPaused: false,
    isRefetching: false,
    isStale: false,
    isEnabled: true,
    refetch: vi.fn(),
  };
}

/** The query with an answer. */
function successModDetail(data: ModDetailData): ModDetailResult {
  return {
    data,
    error: null,
    isError: false,
    isPending: false,
    isLoading: false,
    isLoadingError: false,
    isRefetchError: false,
    isSuccess: true,
    isPlaceholderData: false,
    status: 'success',
    fetchStatus: 'idle',
    dataUpdatedAt: Date.now(),
    errorUpdatedAt: 0,
    failureCount: 0,
    failureReason: null,
    errorUpdateCount: 0,
    isFetched: true,
    isFetchedAfterMount: true,
    isFetching: false,
    isInitialLoading: false,
    isPaused: false,
    isRefetching: false,
    isStale: false,
    isEnabled: true,
    refetch: vi.fn(),
  };
}

/** The query whose first fetch failed. */
function errorModDetail(error: Error): ModDetailResult {
  return {
    data: undefined,
    error,
    isError: true,
    isPending: false,
    isLoading: false,
    isLoadingError: true,
    isRefetchError: false,
    isSuccess: false,
    isPlaceholderData: false,
    status: 'error',
    fetchStatus: 'idle',
    dataUpdatedAt: 0,
    errorUpdatedAt: Date.now(),
    failureCount: 1,
    failureReason: error,
    errorUpdateCount: 1,
    isFetched: true,
    isFetchedAfterMount: true,
    isFetching: false,
    isInitialLoading: false,
    isPaused: false,
    isRefetching: false,
    isStale: false,
    isEnabled: true,
    refetch: vi.fn(),
  };
}

// Mock useModDetail hook - return default mock for all tests
vi.mock('@/hooks/use-mod-detail', () => ({
  useModDetail: vi.fn(() => idleModDetail()),
}));

// Helper to create a QueryClient wrapper
function createWrapper(role: 'admin' | 'monitor' = 'admin') {
  const queryClient = seedRole(
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    }),
    role
  );
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

// Mock mod data for testing
const mockMod: ModBrowseItem = {
  slug: 'carrycapacity',
  modIds: ['carrycapacity'],
  urlalias: 'carrycapacity',
  assetId: 12345,
  name: 'Carry Capacity',
  author: 'copygirl',
  summary: 'Allows picking up chests and other containers while keeping their contents',
  downloads: 50000,
  follows: 500,
  trendingPoints: 100,
  side: 'both',
  modType: 'mod',
  logoUrl: null,
  tags: ['utility', 'qol'],
  lastReleased: '2024-01-15T10:00:00Z',
  hasReleaseForGameVersion: null,
};

const mockModWithLogo: ModBrowseItem = {
  ...mockMod,
  slug: 'modwithlogo',
  name: 'Mod With Logo',
  logoUrl: 'https://mods.vintagestory.at/assets/modlogo.png',
};

const mockModNoSummary: ModBrowseItem = {
  ...mockMod,
  slug: 'testmod',
  name: 'Test Mod',
  summary: null,
};

describe('formatNumber', () => {
  it('formats small numbers as-is', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1)).toBe('1');
    expect(formatNumber(999)).toBe('999');
  });

  it('formats thousands with K suffix', () => {
    expect(formatNumber(1000)).toBe('1.0K');
    expect(formatNumber(1234)).toBe('1.2K');
    expect(formatNumber(50000)).toBe('50.0K');
    expect(formatNumber(999999)).toBe('1000.0K');
  });

  it('formats millions with M suffix', () => {
    expect(formatNumber(1000000)).toBe('1.0M');
    expect(formatNumber(1234567)).toBe('1.2M');
    expect(formatNumber(10500000)).toBe('10.5M');
  });
});

describe('ModCard', () => {
  describe('rendering', () => {
    it('renders the mod name as a link to its detail page', () => {
      render(<ModCard mod={mockMod} />);

      const name = screen.getByTestId('mod-card-name-carrycapacity');
      expect(name).toBe(screen.getByRole('link', { name: 'Carry Capacity' }));
      expect(name).toHaveAttribute('href', '/game-server/mods/browse/carrycapacity');
      // Its hit area covers the card
      expect(name).toHaveClass('after:absolute', 'after:inset-0');
      expect(screen.getByTestId('mod-card-carrycapacity')).toHaveClass('relative');
    });

    it('renders external link icon separately from mod name', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const link = screen.getByTestId('mod-card-link-carrycapacity');
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute('href', 'https://mods.vintagestory.at/show/mod/12345');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link).toHaveAttribute('title', 'Open on ModDB');
      expect(link).toHaveAttribute(
        'aria-label',
        'Open Carry Capacity on ModDB (opens in a new tab)'
      );
      // Link should NOT contain the mod name text (it's just the icon)
      expect(link).not.toHaveTextContent('Carry Capacity');
    });

    it('renders the author name', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const author = screen.getByTestId('mod-card-author-carrycapacity');
      expect(author).toBeInTheDocument();
      expect(author).toHaveTextContent('by copygirl');
    });

    it('renders the summary when present', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const summary = screen.getByTestId('mod-card-summary-carrycapacity');
      expect(summary).toBeInTheDocument();
      expect(summary).toHaveTextContent('Allows picking up chests');
    });

    it('does not render summary when null', () => {
      render(<ModCard mod={mockModNoSummary} />, { wrapper: createWrapper() });

      expect(screen.queryByTestId('mod-card-summary-testmod')).not.toBeInTheDocument();
    });

    it('renders download count', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const downloads = screen.getByTestId('mod-card-downloads-carrycapacity');
      expect(downloads).toBeInTheDocument();
      expect(downloads).toHaveTextContent('50.0K');
    });

    it('renders follower count', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const follows = screen.getByTestId('mod-card-follows-carrycapacity');
      expect(follows).toBeInTheDocument();
      expect(follows).toHaveTextContent('500');
    });

    it('renders trending points', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const trending = screen.getByTestId('mod-card-trending-carrycapacity');
      expect(trending).toBeInTheDocument();
      expect(trending).toHaveTextContent('100');
    });

    it('renders the card with correct test id', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      expect(screen.getByTestId('mod-card-carrycapacity')).toBeInTheDocument();
    });

    // VSS-qal: SideBadge integration test
    it('renders SideBadge with correct side value', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const sideContainer = screen.getByTestId('mod-card-side-carrycapacity');
      expect(sideContainer).toBeInTheDocument();
      // mockMod has side: 'both', so both badges should show
      expect(screen.getByTestId('side-badge-client')).toBeInTheDocument();
      expect(screen.getByTestId('side-badge-server')).toBeInTheDocument();
    });

    it('renders SideBadge for client-only mod', () => {
      const clientOnlyMod = { ...mockMod, side: 'client' as const };
      render(<ModCard mod={clientOnlyMod} />, { wrapper: createWrapper() });

      expect(screen.getByTestId('side-badge-client')).toBeInTheDocument();
      expect(screen.queryByTestId('side-badge-server')).not.toBeInTheDocument();
    });

    it('renders SideBadge for server-only mod', () => {
      const serverOnlyMod = { ...mockMod, side: 'server' as const };
      render(<ModCard mod={serverOnlyMod} />, { wrapper: createWrapper() });

      expect(screen.queryByTestId('side-badge-client')).not.toBeInTheDocument();
      expect(screen.getByTestId('side-badge-server')).toBeInTheDocument();
    });
  });

  describe('with different mod data', () => {
    it('handles high download counts', () => {
      const popularMod: ModBrowseItem = {
        ...mockMod,
        slug: 'popular',
        downloads: 2500000,
        follows: 15000,
        trendingPoints: 5000,
      };

      render(<ModCard mod={popularMod} />, { wrapper: createWrapper() });

      expect(screen.getByTestId('mod-card-downloads-popular')).toHaveTextContent('2.5M');
      expect(screen.getByTestId('mod-card-follows-popular')).toHaveTextContent('15.0K');
      expect(screen.getByTestId('mod-card-trending-popular')).toHaveTextContent('5.0K');
    });

    it('handles low counts (no suffix)', () => {
      const unpopularMod: ModBrowseItem = {
        ...mockMod,
        slug: 'new',
        downloads: 50,
        follows: 5,
        trendingPoints: 10,
      };

      render(<ModCard mod={unpopularMod} />, { wrapper: createWrapper() });

      expect(screen.getByTestId('mod-card-downloads-new')).toHaveTextContent('50');
      expect(screen.getByTestId('mod-card-follows-new')).toHaveTextContent('5');
      expect(screen.getByTestId('mod-card-trending-new')).toHaveTextContent('10');
    });

    it('handles zero counts', () => {
      const noActivityMod: ModBrowseItem = {
        ...mockMod,
        slug: 'empty',
        downloads: 0,
        follows: 0,
        trendingPoints: 0,
      };

      render(<ModCard mod={noActivityMod} />, { wrapper: createWrapper() });

      expect(screen.getByTestId('mod-card-downloads-empty')).toHaveTextContent('0');
      expect(screen.getByTestId('mod-card-follows-empty')).toHaveTextContent('0');
      expect(screen.getByTestId('mod-card-trending-empty')).toHaveTextContent('0');
    });
  });

  describe('thumbnail display (AC 1, 4)', () => {
    it('displays logo image when logoUrl is provided', () => {
      render(<ModCard mod={mockModWithLogo} />, { wrapper: createWrapper() });

      const image = screen.getByTestId('mod-card-logo-modwithlogo');
      expect(image).toBeInTheDocument();
      expect(image).toHaveAttribute('src', 'https://mods.vintagestory.at/assets/modlogo.png');
      expect(image).toHaveAttribute('alt', 'Mod With Logo thumbnail');
      // Story 19.6: the CDN gets no Referer
      expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
      expect(image).toHaveAttribute('loading', 'lazy');
    });

    it('shows the placeholder when the logo fails to load, and tries a new URL', () => {
      const { rerender } = render(<ModCard mod={mockModWithLogo} />, { wrapper: createWrapper() });

      fireEvent.error(screen.getByTestId('mod-card-logo-modwithlogo'));

      expect(screen.getByTestId('mod-card-placeholder-modwithlogo')).toBeInTheDocument();
      expect(screen.queryByTestId('mod-card-logo-modwithlogo')).not.toBeInTheDocument();

      rerender(
        <MemoryRouter>
          <ModCard mod={{ ...mockModWithLogo, logoUrl: 'https://example.com/new.png' }} />
        </MemoryRouter>
      );
      expect(screen.getByTestId('mod-card-logo-modwithlogo')).toBeInTheDocument();
    });

    it('displays placeholder icon when logoUrl is null', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      const placeholder = screen.getByTestId('mod-card-placeholder-carrycapacity');
      expect(placeholder).toBeInTheDocument();
      // Logo image should not exist
      expect(screen.queryByTestId('mod-card-logo-carrycapacity')).not.toBeInTheDocument();
    });

    it('displays thumbnail in correct aspect ratio container', () => {
      render(<ModCard mod={mockModWithLogo} />, { wrapper: createWrapper() });

      const thumbnail = screen.getByTestId('mod-card-thumbnail-modwithlogo');
      expect(thumbnail).toBeInTheDocument();
      // Check for aspect ratio styling (CSS class)
      expect(thumbnail.className).toContain('aspect-');
    });
  });

  describe('navigation (AC 3)', () => {
    function LocationText() {
      const location = useLocation();
      return (
        <output data-testid="location">
          {location.pathname} {JSON.stringify(location.state)}
        </output>
      );
    }

    it('opens the detail page with the link state and reports it', async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();
      render(
        <>
          <ModCard mod={mockMod} onOpen={onOpen} linkState={{ browseSearch: '?q=carry' }} />
          <LocationText />
        </>
      );

      await user.click(screen.getByRole('link', { name: 'Carry Capacity' }));

      expect(onOpen).toHaveBeenCalledExactlyOnceWith('carrycapacity');
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/game-server/mods/browse/carrycapacity {"browseSearch":"?q=carry"}'
      );
    });

    it('opens with Enter on the focused link', async () => {
      const user = userEvent.setup();
      render(
        <>
          <ModCard mod={mockMod} />
          <LocationText />
        </>
      );

      await user.tab();
      expect(screen.getByRole('link', { name: 'Carry Capacity' })).toHaveFocus();
      await user.keyboard('{Enter}');

      expect(screen.getByTestId('location')).toHaveTextContent(
        '/game-server/mods/browse/carrycapacity'
      );
    });

    it.each(['metaKey', 'ctrlKey', 'shiftKey'])(
      'leaves a click with %s to the browser, which opens a new tab or window',
      (modifier) => {
        const onOpen = vi.fn();
        render(
          <>
            <ModCard mod={mockMod} onOpen={onOpen} />
            <LocationText />
          </>
        );

        const link = screen.getByRole('link', { name: 'Carry Capacity' });
        fireEvent.click(link, { [modifier]: true });

        expect(onOpen).not.toHaveBeenCalled();
        expect(screen.getByTestId('location')).not.toHaveTextContent('carrycapacity');
      }
    );

    it('keeps the other controls above the link', () => {
      render(<ModCard mod={mockMod} installedMods={[]} />, { wrapper: createWrapper() });

      expect(screen.getByTestId('mod-card-link-carrycapacity')).toHaveClass('relative', 'z-10');
      expect(screen.getByTestId('mod-card-install-carrycapacity').parentElement).toHaveClass(
        'relative',
        'z-10'
      );
    });
  });

  describe('install button (Story 10.8)', () => {
    const mockMutate = vi.fn();

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(useMods.useInstallMod).mockReturnValue({
        mutate: mockMutate,
        isPending: false,
        isError: false,
        error: null,
        isSuccess: false,
        isIdle: true,
        data: undefined,
        variables: undefined,
        reset: vi.fn(),
        status: 'idle',
        mutateAsync: vi.fn(),
        context: undefined,
        failureCount: 0,
        failureReason: null,
        submittedAt: 0,
        isPaused: false,
      });
      // Default mock for useModDetail - not loading, no data
      vi.mocked(useModDetail.useModDetail).mockReturnValue(idleModDetail());
    });

    it('does not show install button when installedMods is not provided', () => {
      render(<ModCard mod={mockMod} />, { wrapper: createWrapper() });

      expect(screen.queryByTestId('mod-card-install-carrycapacity')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mod-card-installed-carrycapacity')).not.toBeInTheDocument();
    });

    describe('an entry with several mod IDs (Story 17.4)', () => {
      const instrumentsMod: ModBrowseItem = {
        ...mockMod,
        slug: 'instruments',
        modIds: ['instruments', 'vsinstruments', 'vsinstrumentsbase'],
        name: 'Instruments',
      };

      it('shows Installed when a mod ID other than the first is installed', () => {
        render(<ModCard mod={instrumentsMod} installedMods={[{ slug: 'vsinstrumentsbase' }]} />, {
          wrapper: createWrapper(),
        });

        expect(screen.getByTestId('mod-card-installed-instruments')).toHaveTextContent('Installed');
        expect(screen.queryByTestId('mod-card-install-instruments')).not.toBeInTheDocument();
      });

      it('shows Installed when the installed mod ID differs only in case', () => {
        render(<ModCard mod={instrumentsMod} installedMods={[{ slug: 'VSInstrumentsBase' }]} />, {
          wrapper: createWrapper(),
        });

        expect(screen.getByTestId('mod-card-installed-instruments')).toBeInTheDocument();
        expect(screen.queryByTestId('mod-card-install-instruments')).not.toBeInTheDocument();
      });

      it('shows the Install button when only another entry is installed', () => {
        render(<ModCard mod={instrumentsMod} installedMods={[{ slug: 'smithingplus' }]} />, {
          wrapper: createWrapper(),
        });

        expect(screen.getByTestId('mod-card-install-instruments')).toBeInTheDocument();
        expect(screen.queryByTestId('mod-card-installed-instruments')).not.toBeInTheDocument();
      });

      it('shows the Install button when nothing is installed', () => {
        render(<ModCard mod={instrumentsMod} installedMods={[]} />, {
          wrapper: createWrapper(),
        });

        expect(screen.getByTestId('mod-card-install-instruments')).toBeInTheDocument();
        expect(screen.queryByTestId('mod-card-installed-instruments')).not.toBeInTheDocument();
      });
    });

    it('shows Install button when mod is not installed', () => {
      const installedMods: { slug: string }[] = [];

      render(<ModCard mod={mockMod} installedMods={installedMods} />, { wrapper: createWrapper() });

      const installButton = screen.getByTestId('mod-card-install-carrycapacity');
      expect(installButton).toBeInTheDocument();
      expect(installButton).toHaveTextContent('Install');
    });

    it('shows Installed indicator when mod is already installed', () => {
      const installedMods = [{ slug: 'carrycapacity' }];

      render(<ModCard mod={mockMod} installedMods={installedMods} />, { wrapper: createWrapper() });

      const indicator = screen.getByTestId('mod-card-installed-carrycapacity');
      expect(indicator).toBeInTheDocument();
      expect(indicator).toHaveTextContent('Installed');
      expect(screen.queryByTestId('mod-card-install-carrycapacity')).not.toBeInTheDocument();
    });

    it('opens confirmation dialog when Install button is clicked', async () => {
      const user = userEvent.setup();
      const installedMods: { slug: string }[] = [];

      // Mock useModDetail to return mod data (simulating successful fetch)
      vi.mocked(useModDetail.useModDetail).mockReturnValue(
        successModDetail({
          status: 'ok',
          data: {
            slug: 'carrycapacity',
            urlalias: null,
            assetId: 12345,
            name: 'Carry Capacity',
            author: 'copygirl',
            description: 'Test description',
            latestVersion: '1.5.0',
            installModId: 'carrycapacity',
            downloads: 50000,
            follows: 500,
            side: 'Both',
            compatibility: {
              status: 'not_verified',
              gameVersion: '1.21.6',
              modVersion: '1.5.0',
              message: '',
              latestSupportedGameVersion: null,
            },
            logoUrl: null,
            releases: [],
            tags: [],
            homepageUrl: null,
            sourceUrl: null,
            created: null,
            lastReleased: null,
            screenshots: [],
            trailerUrl: null,
          },
        })
      );

      render(<ModCard mod={mockMod} installedMods={installedMods} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('mod-card-install-carrycapacity'));

      // Dialog should open
      expect(screen.getByTestId('install-confirm-dialog')).toBeInTheDocument();
      expect(screen.getByTestId('install-dialog-mod-name')).toHaveTextContent('Carry Capacity');
    });

    it('does not open the mod when the Install button is clicked', async () => {
      const user = userEvent.setup();
      const handleOpen = vi.fn();
      const installedMods: { slug: string }[] = [];

      // Mock useModDetail to return mod data
      vi.mocked(useModDetail.useModDetail).mockReturnValue(
        successModDetail({
          status: 'ok',
          data: {
            slug: 'carrycapacity',
            urlalias: null,
            assetId: 12345,
            name: 'Carry Capacity',
            author: 'copygirl',
            description: 'Test description',
            latestVersion: '1.5.0',
            installModId: 'carrycapacity',
            downloads: 50000,
            follows: 500,
            side: 'Both',
            compatibility: {
              status: 'not_verified',
              gameVersion: '1.21.6',
              modVersion: '1.5.0',
              message: '',
              latestSupportedGameVersion: null,
            },
            logoUrl: null,
            releases: [],
            tags: [],
            homepageUrl: null,
            sourceUrl: null,
            created: null,
            lastReleased: null,
            screenshots: [],
            trailerUrl: null,
          },
        })
      );

      render(<ModCard mod={mockMod} onOpen={handleOpen} installedMods={installedMods} />, {
        wrapper: createWrapper(),
      });

      await user.click(screen.getByTestId('mod-card-install-carrycapacity'));

      expect(handleOpen).not.toHaveBeenCalled();
    });

    it('shows loading state when Install button is clicked', async () => {
      const installedMods: { slug: string }[] = [];

      // Mock useModDetail to return loading state
      vi.mocked(useModDetail.useModDetail).mockReturnValue(loadingModDetail());

      render(<ModCard mod={mockMod} installedMods={installedMods} />, { wrapper: createWrapper() });

      const installButton = screen.getByTestId('mod-card-install-carrycapacity');

      // Button should show loading state
      expect(installButton).toBeDisabled();
      expect(installButton).toHaveTextContent('Loading...');
    });

    it('opens dialog with compatible status after fetch completes', async () => {
      const user = userEvent.setup();
      const installedMods: { slug: string }[] = [];

      // Mock useModDetail to return compatible mod
      vi.mocked(useModDetail.useModDetail).mockReturnValue(
        successModDetail({
          status: 'ok',
          data: {
            slug: 'carrycapacity',
            urlalias: null,
            assetId: 12345,
            name: 'Carry Capacity',
            author: 'copygirl',
            description: 'Test description',
            latestVersion: '1.5.0',
            installModId: 'carrycapacity',
            downloads: 50000,
            follows: 500,
            side: 'Both',
            compatibility: {
              status: 'compatible',
              gameVersion: '1.21.6',
              modVersion: '1.5.0',
              message: '',
              latestSupportedGameVersion: null,
            },
            logoUrl: null,
            releases: [],
            tags: [],
            homepageUrl: null,
            sourceUrl: null,
            created: null,
            lastReleased: null,
            screenshots: [],
            trailerUrl: null,
          },
        })
      );

      render(<ModCard mod={mockMod} installedMods={installedMods} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('mod-card-install-carrycapacity'));

      // Dialog should open with compatible status
      expect(screen.getByTestId('install-confirm-dialog')).toBeInTheDocument();
      // Should not show warning for compatible mods
      expect(screen.queryByTestId('install-dialog-warning')).not.toBeInTheDocument();
    });

    it('reports failed details instead of offering an install', async () => {
      const user = userEvent.setup();
      vi.mocked(useModDetail.useModDetail).mockReturnValue(
        errorModDetail(new Error('Network error'))
      );

      render(<ModCard mod={mockMod} installedMods={[]} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('mod-card-install-carrycapacity'));

      expect(toast.error).toHaveBeenCalledExactlyOnceWith(
        'Could not load the details of Carry Capacity',
        { description: 'Network error' }
      );
      expect(screen.queryByTestId('install-confirm-dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('mod-card-install-carrycapacity')).toBeEnabled();
    });

    it('shows the version a plain install picks, from the fetched details', async () => {
      const user = userEvent.setup();
      const installedMods: { slug: string }[] = [];

      // Mock useModDetail to return mod with specific version
      vi.mocked(useModDetail.useModDetail).mockReturnValue(
        successModDetail({
          status: 'ok',
          data: {
            slug: 'carrycapacity',
            urlalias: null,
            assetId: 12345,
            name: 'Carry Capacity',
            author: 'copygirl',
            description: 'Test description',
            latestVersion: '2.3.4',
            installModId: 'carrycapacity',
            downloads: 50000,
            follows: 500,
            side: 'Both',
            compatibility: {
              status: 'not_verified',
              gameVersion: '1.21.6',
              modVersion: '2.3.4',
              message: '',
              latestSupportedGameVersion: null,
            },
            logoUrl: null,
            releases: [],
            tags: [],
            homepageUrl: null,
            sourceUrl: null,
            created: null,
            lastReleased: null,
            screenshots: [],
            trailerUrl: null,
          },
        })
      );

      render(<ModCard mod={mockMod} installedMods={installedMods} />, { wrapper: createWrapper() });

      await user.click(screen.getByTestId('mod-card-install-carrycapacity'));

      // Dialog should show fetched version
      expect(screen.getByTestId('install-dialog-mod-version')).toHaveTextContent('Version: 2.3.4');
    });

    describe('the dialog shows the verdict of the release it installs (VSS-uegj)', () => {
      const compatible: ReleaseCompatibility = { status: 'compatible', message: null };
      const incompatible: ReleaseCompatibility = {
        status: 'incompatible',
        message: 'Last supported game version: 1.20.4.',
      };
      const gameVersionUnknown: ReleaseCompatibility = {
        status: 'not_verified',
        message: 'Game server version unknown - cannot verify compatibility',
      };

      /** The lookup of an entry; like the API, its own verdict is the newest release's. */
      function lookup(
        latestVersion: string,
        releases: [version: string, verdict: ReleaseCompatibility][],
        gameVersion = '1.21.6'
      ): ModDetailData {
        const [newestVersion, newestVerdict] = releases[0];
        return {
          status: 'ok',
          data: {
            slug: 'carrycapacity',
            urlalias: null,
            assetId: 12345,
            name: 'Carry Capacity',
            author: 'copygirl',
            description: null,
            latestVersion,
            installModId: 'carrycapacity',
            downloads: 1,
            follows: 0,
            side: 'Both',
            compatibility: {
              status: newestVerdict.status,
              gameVersion,
              modVersion: newestVersion,
              message: newestVerdict.message ?? '',
              latestSupportedGameVersion: null,
            },
            logoUrl: null,
            releases: releases.map(([version, compatibility], index) => ({
              version,
              filename: `carrycapacity_${version}.zip`,
              fileId: index + 1,
              downloads: 1,
              gameVersions: [],
              created: '2026-01-01 00:00:00',
              changelog: null,
              modidstr: 'carrycapacity',
              compatibility,
            })),
            tags: [],
            homepageUrl: null,
            sourceUrl: null,
            created: null,
            lastReleased: null,
            screenshots: [],
            trailerUrl: null,
          },
        };
      }

      it.each<[string, ModDetailData, string, ReleaseCompatibility]>([
        [
          'the newest is a compatible pre-release',
          lookup('1.0.0', [
            ['2.0.0-rc.1', compatible],
            ['1.0.0', incompatible],
          ]),
          '1.0.0',
          incompatible,
        ],
        [
          'the newest is an incompatible pre-release',
          lookup('1.0.0', [
            ['2.0.0-rc.1', incompatible],
            ['1.0.0', compatible],
          ]),
          '1.0.0',
          compatible,
        ],
        [
          'the newest is stable',
          lookup('2.0.0', [
            ['2.0.0', compatible],
            ['1.0.0', incompatible],
          ]),
          '2.0.0',
          compatible,
        ],
        [
          'no release is compatible',
          lookup('1.0.0', [
            ['2.0.0-rc.1', incompatible],
            ['1.0.0', incompatible],
          ]),
          '1.0.0',
          incompatible,
        ],
        [
          'the game version is unknown',
          lookup(
            '1.0.0',
            [
              ['2.0.0-rc.1', gameVersionUnknown],
              ['1.0.0', gameVersionUnknown],
            ],
            'unknown'
          ),
          '1.0.0',
          gameVersionUnknown,
        ],
      ])('%s', async (_label, details, version, verdict) => {
        const user = userEvent.setup();
        vi.mocked(useModDetail.useModDetail).mockReturnValue(successModDetail(details));
        render(<ModCard mod={mockMod} installedMods={[]} />);
        await user.click(screen.getByTestId('mod-card-install-carrycapacity'));

        expect(screen.getByTestId('install-dialog-mod-version')).toHaveTextContent(
          `Version: ${version}`
        );
        const badge = screen.getByTestId('compatibility-badge');
        expect(badge).toHaveAttribute('data-status', verdict.status);
        expect(badge.getAttribute('title')).toBe(verdict.message);
        expect(screen.queryAllByTestId('install-dialog-warning')).toHaveLength(
          verdict.status === 'compatible' ? 0 : 1
        );

        await user.click(screen.getByTestId('install-dialog-confirm'));
        expect(mockMutate).toHaveBeenCalledExactlyOnceWith(
          { slug: 'carrycapacity', version },
          expect.anything()
        );
      });
    });

    describe('Story 17.2: the install request follows the lookup', () => {
      it('installs the install mod ID at the lookup latest version', async () => {
        const user = userEvent.setup();
        vi.mocked(useModDetail.useModDetail).mockReturnValue(
          successModDetail({
            status: 'ok',
            data: {
              slug: 'carrycapacity',
              urlalias: null,
              assetId: 12345,
              name: 'Carry Capacity',
              author: 'copygirl',
              description: null,
              latestVersion: '1.4.0',
              installModId: 'carrycapacityplus',
              downloads: 1,
              follows: 0,
              side: 'Both',
              compatibility: {
                status: 'compatible',
                gameVersion: '1.21.6',
                modVersion: '1.4.0',
                message: '',
                latestSupportedGameVersion: null,
              },
              logoUrl: null,
              releases: [],
              tags: [],
              homepageUrl: null,
              sourceUrl: null,
              created: null,
              lastReleased: null,
              screenshots: [],
              trailerUrl: null,
            },
          })
        );

        render(<ModCard mod={mockMod} installedMods={[]} />, {
          wrapper: createWrapper(),
        });
        await user.click(screen.getByTestId('mod-card-install-carrycapacity'));
        expect(screen.getByTestId('install-dialog-mod-version')).toHaveTextContent(
          'Version: 1.4.0'
        );
        await user.click(screen.getByTestId('install-dialog-confirm'));

        expect(mockMutate).toHaveBeenCalledWith(
          { slug: 'carrycapacityplus', version: '1.4.0' },
          expect.anything()
        );
      });

      it('sends the card slug when the lookup has an empty install mod ID', async () => {
        const user = userEvent.setup();
        vi.mocked(useModDetail.useModDetail).mockReturnValue(
          successModDetail({
            status: 'ok',
            data: {
              slug: 'carrycapacity',
              urlalias: null,
              assetId: 12345,
              name: 'Carry Capacity',
              author: 'copygirl',
              description: null,
              latestVersion: '1.4.0',
              installModId: '',
              downloads: 1,
              follows: 0,
              side: 'Both',
              compatibility: {
                status: 'not_verified',
                gameVersion: '1.21.6',
                modVersion: 'unknown',
                message: '',
                latestSupportedGameVersion: null,
              },
              logoUrl: null,
              releases: [],
              tags: [],
              homepageUrl: null,
              sourceUrl: null,
              created: null,
              lastReleased: null,
              screenshots: [],
              trailerUrl: null,
            },
          })
        );

        render(<ModCard mod={mockMod} installedMods={[]} />, {
          wrapper: createWrapper(),
        });
        await user.click(screen.getByTestId('mod-card-install-carrycapacity'));
        await user.click(screen.getByTestId('install-dialog-confirm'));

        expect(mockMutate).toHaveBeenCalledWith(
          { slug: 'carrycapacity', version: '1.4.0' },
          expect.anything()
        );
      });

      it('offers no install when no release has a file', async () => {
        const user = userEvent.setup();
        vi.mocked(useModDetail.useModDetail).mockReturnValue(
          successModDetail({
            status: 'ok',
            data: {
              slug: 'carrycapacity',
              urlalias: null,
              assetId: 12345,
              name: 'Carry Capacity',
              author: 'copygirl',
              description: null,
              latestVersion: null,
              installModId: '',
              downloads: 1,
              follows: 0,
              side: 'Both',
              compatibility: {
                status: 'not_verified',
                gameVersion: '1.21.6',
                modVersion: 'unknown',
                message: '',
                latestSupportedGameVersion: null,
              },
              logoUrl: null,
              releases: [],
              tags: [],
              homepageUrl: null,
              sourceUrl: null,
              created: null,
              lastReleased: null,
              screenshots: [],
              trailerUrl: null,
            },
          })
        );

        render(<ModCard mod={mockMod} installedMods={[]} />, {
          wrapper: createWrapper(),
        });
        await user.click(screen.getByTestId('mod-card-install-carrycapacity'));

        expect(toast.error).toHaveBeenCalledExactlyOnceWith('Carry Capacity cannot be installed', {
          description: 'The mod database has no downloadable release of this mod.',
        });
        expect(screen.queryByTestId('install-confirm-dialog')).not.toBeInTheDocument();
        expect(mockMutate).not.toHaveBeenCalled();
      });
    });
  });

  describe('game version indicator (Story 18.3)', () => {
    const hasRelease: ModBrowseItem = { ...mockMod, hasReleaseForGameVersion: true };
    const noRelease: ModBrowseItem = { ...mockMod, hasReleaseForGameVersion: false };

    it('shows a badge when the entry has a release for the game version', () => {
      render(<ModCard mod={hasRelease} gameVersion="1.22.7" />, { wrapper: createWrapper() });

      const indicator = screen.getByTestId('mod-card-game-version-carrycapacity');
      expect(indicator).toHaveTextContent('Has a release for 1.22.7');
      expect(indicator).toHaveAttribute('data-has-release', 'true');
      expect(screen.getByTestId('mod-card-carrycapacity')).not.toHaveTextContent(/compatible/i);
    });

    it('shows muted text when the entry has no release for the game version', () => {
      render(<ModCard mod={noRelease} gameVersion="1.22.7" />, { wrapper: createWrapper() });

      const indicator = screen.getByTestId('mod-card-game-version-carrycapacity');
      expect(indicator).toHaveTextContent('No release for 1.22.7');
      expect(indicator).toHaveAttribute('data-has-release', 'false');
      expect(screen.getByTestId('mod-card-carrycapacity')).not.toHaveTextContent(/compatible/i);
    });

    it('shows nothing when the flag is not known', () => {
      render(<ModCard mod={mockMod} gameVersion="1.22.7" />, { wrapper: createWrapper() });

      expect(screen.queryByTestId('mod-card-game-version-carrycapacity')).not.toBeInTheDocument();
    });

    it('shows nothing when the game version is null or not passed', () => {
      const { unmount } = render(<ModCard mod={hasRelease} gameVersion={null} />, {
        wrapper: createWrapper(),
      });
      expect(screen.queryByTestId('mod-card-game-version-carrycapacity')).not.toBeInTheDocument();
      unmount();

      render(<ModCard mod={hasRelease} />, { wrapper: createWrapper() });
      expect(screen.queryByTestId('mod-card-game-version-carrycapacity')).not.toBeInTheDocument();
    });

    it('shows the indicator beside the install footer', () => {
      render(<ModCard mod={hasRelease} gameVersion="1.22.7" installedMods={[]} />, {
        wrapper: createWrapper(),
      });

      expect(screen.getByTestId('mod-card-game-version-carrycapacity')).toHaveTextContent(
        'Has a release for 1.22.7'
      );
      expect(screen.getByTestId('mod-card-install-carrycapacity')).toBeInTheDocument();
    });
  });

  describe('a Monitor key', () => {
    it('has no Install button, and no empty footer', () => {
      render(<ModCard mod={mockMod} installedMods={[]} />, { wrapper: createWrapper('monitor') });

      expect(screen.getByTestId('mod-card-name-carrycapacity')).toBeInTheDocument();
      expect(screen.queryByTestId('mod-card-install-carrycapacity')).not.toBeInTheDocument();
    });

    it('still sees which mods are installed', () => {
      render(<ModCard mod={mockMod} installedMods={[{ slug: 'carrycapacity' }]} />, {
        wrapper: createWrapper('monitor'),
      });

      expect(screen.getByTestId('mod-card-installed-carrycapacity')).toBeInTheDocument();
    });
  });
});
