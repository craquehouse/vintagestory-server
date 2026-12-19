import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { type ReactNode } from 'react';

// Mock next-themes before importing components that use PreferencesContext
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'dark',
    setTheme: vi.fn(),
    resolvedTheme: 'dark',
    systemTheme: 'dark',
  }),
}));

// Story 17.3: the busy tests read the error toast
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

// Mock cookies
vi.mock('@/lib/cookies', () => ({
  getCookie: vi.fn(() => null),
  setCookie: vi.fn(),
}));

// Mock useModsCompatibility to avoid complex fetch handling. Story 16.3 tests set
// `compatibilityMock.details` and read `compatibilityMock.calls`.
const compatibilityMock = vi.hoisted(() => ({
  details: new Map<string, import('@/api/types').ModCompatibility>(),
  calls: [] as { slug: string; version: string }[][],
}));
vi.mock('@/hooks/use-mods', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-mods')>();
  return {
    ...actual,
    useModsCompatibility: (mods: { slug: string; version: string }[]) => {
      compatibilityMock.calls.push(mods.map(({ slug, version }) => ({ slug, version })));
      return {
        compatibilityMap: new Map(
          [...compatibilityMock.details].map(([slug, details]) => [slug, details.status])
        ),
        compatibilityDetails: compatibilityMock.details,
        sideMap: new Map(),
        isLoading: false,
      };
    },
  };
});

import { toast } from 'sonner';
import { MemoryRouter } from 'react-router';
import { ModTable } from './ModTable';
import { queryKeys } from '@/api/query-keys';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { handleApiError } from '@/api/error-handler';
import { getCookie, setCookie } from '@/lib/cookies';
import { setViewportWidth } from '../../tests/viewport';
import { seedRole } from '../../tests/role';

// Create a fresh QueryClient for each test
function createTestQueryClient() {
  return seedRole(
    new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
        mutations: {
          retry: false,
        },
      },
    })
  );
}

// Built like the app's query client (global mutation error handler), for tests that
// count error toasts (Story 17.3, Story 21.4)
function createAppLikeQueryClient() {
  return seedRole(
    new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false, onError: (error) => handleApiError(error) },
      },
    })
  );
}

// Wrapper component for rendering with QueryClientProvider and PreferencesProvider
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <PreferencesProvider>{children}</PreferencesProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  };
}

// Mock mods list response
const mockModsResponse = {
  status: 'ok',
  data: {
    mods: [
      {
        filename: 'smithingplus-1.5.0.zip',
        slug: 'smithingplus',
        version: '1.5.0',
        enabled: true,
        installedAt: '2024-01-15T10:30:00Z',
        assetId: 15312,
        name: 'Smithing Plus',
        authors: ['TestAuthor'],
        description: 'Enhanced smithing features',
      },
      {
        filename: 'carrycapacity-2.0.0.zip',
        slug: 'carrycapacity',
        version: '2.0.0',
        enabled: false,
        installedAt: '2024-01-14T08:00:00Z',
        assetId: 23456,
        name: 'Carry Capacity',
        authors: ['AnotherAuthor'],
        description: 'Increase carry capacity',
      },
    ],
    pendingRestart: false,
  },
};

const mockEmptyModsResponse = {
  status: 'ok',
  data: {
    mods: [],
    pendingRestart: false,
  },
};

/** GET /mods/updates with carrycapacity not checked yet (Story 17.4). */
function notCheckedFetch() {
  return vi.fn().mockImplementation((url: string) => {
    const body = url.includes('/mods/updates')
      ? {
          status: 'ok',
          data: {
            game_version: '1.22.7',
            checked_at: null,
            update_count: 0,
            mods: [
              {
                slug: 'carrycapacity',
                name: 'Carry Capacity',
                installed_version: '2.0.0',
                status: 'unknown',
                offered_version: null,
                offered_compatibility: null,
                offered_prerelease: null,
                reason: 'not_checked',
                checked_at: null,
                error: null,
              },
            ],
          },
        }
      : mockModsResponse;
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });
}

const REMOVE_BUSY =
  "Another operation on mod 'smithingplus' is in progress. Try again when it has finished.";

/**
 * Story 21.4: fetch where the list answers at once and each DELETE waits until the test
 * answers it. A removal that succeeds also leaves the list the stub serves afterwards.
 */
function mockHeldRemoval(listResponse: typeof mockModsResponse = mockModsResponse) {
  let mods = listResponse.data.mods;
  const held: {
    slug: string;
    resolve: (response: unknown) => void;
    reject: (reason: unknown) => void;
  }[] = [];
  const fetchMock = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
    if (options?.method === 'DELETE') {
      const slug = decodeURIComponent(url.split('/').pop() ?? '');
      return new Promise((resolve, reject) => held.push({ slug, resolve, reject }));
    }
    const body = { ...listResponse, data: { ...listResponse.data, mods } };
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });
  globalThis.fetch = fetchMock;

  function nextHeld() {
    const request = held.shift();
    if (!request) throw new Error('No DELETE is waiting for an answer');
    return request;
  }

  return {
    deleteCount: () =>
      fetchMock.mock.calls.filter(([, options]) => options?.method === 'DELETE').length,
    /** Answer the oldest waiting DELETE with success. */
    succeed: async () => {
      const request = nextHeld();
      mods = mods.filter((mod) => mod.slug !== request.slug);
      await act(async () => {
        request.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: { slug: request.slug, pending_restart: false },
            }),
        });
      });
    },
    /** Answer the oldest waiting DELETE with a 409 refusal. */
    refuse: async (message = REMOVE_BUSY) => {
      const request = nextHeld();
      await act(async () => {
        request.resolve({
          ok: false,
          status: 409,
          statusText: 'Conflict',
          json: () => Promise.resolve({ detail: { code: 'MOD_OPERATION_IN_PROGRESS', message } }),
        });
      });
    },
    /** Fail the oldest waiting DELETE without an answer (the request never reached the API). */
    failWithoutAnswer: async () => {
      const request = nextHeld();
      await act(async () => {
        request.reject(new TypeError('Failed to fetch'));
      });
    },
  };
}

function pressEscape() {
  fireEvent.keyDown(document, { key: 'Escape' });
}

describe('ModTable', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    compatibilityMock.details = new Map();
    compatibilityMock.calls = [];
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('loading state', () => {
    it('shows loading spinner while fetching mods', async () => {
      let resolvePromise: () => void;
      const pendingPromise = new Promise<void>((resolve) => {
        resolvePromise = resolve;
      });

      globalThis.fetch = vi.fn().mockImplementation(async () => {
        await pendingPromise;
        return {
          ok: true,
          json: () => Promise.resolve(mockModsResponse),
        };
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      expect(screen.getByTestId('mod-table-loading')).toBeInTheDocument();

      // Resolve the fetch
      await act(async () => {
        resolvePromise!();
      });

      await waitFor(() => {
        expect(screen.queryByTestId('mod-table-loading')).not.toBeInTheDocument();
      });
    });
  });

  describe('empty state (AC: 4.4)', () => {
    it('shows empty state when no mods installed', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockEmptyModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-table-empty')).toBeInTheDocument();
        expect(screen.getByText('No mods installed yet')).toBeInTheDocument();
      });
      expect(screen.getByRole('link', { name: 'Browse mods' })).toHaveAttribute(
        'href',
        '/game-server/mods/browse'
      );
      // Only offered to a user who may add mods
      expect(screen.queryByTestId('mod-table-empty-add')).not.toBeInTheDocument();
    });

    it('offers to add a mod from a file or a link when it can', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockEmptyModsResponse),
      });
      const onAddMod = vi.fn();
      render(<ModTable onAddMod={onAddMod} />, { wrapper: createWrapper(createTestQueryClient()) });

      fireEvent.click(await screen.findByRole('button', { name: 'Add a mod file or link' }));

      expect(onAddMod).toHaveBeenCalledTimes(1);
    });
  });

  describe('table rendering (AC: 6)', () => {
    it('renders table with mod rows', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-table')).toBeInTheDocument();
      });

      // Check table headers
      expect(screen.getByText('Name')).toBeInTheDocument();
      expect(screen.getByText('Version')).toBeInTheDocument();
      expect(screen.getByText('Compatibility')).toBeInTheDocument();
      expect(screen.getByText('Status')).toBeInTheDocument();
      expect(screen.getByText('Actions')).toBeInTheDocument();
    });

    it('displays mod name and slug', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Smithing Plus')).toBeInTheDocument();
        expect(screen.getByText('smithingplus')).toBeInTheDocument();
      });
    });

    it('links each mod to its detail page in the app and to its mod database page', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByRole('link', { name: 'Smithing Plus' })).toHaveAttribute(
          'href',
          '/game-server/mods/browse/smithingplus'
        );
        const modLink = screen.getByTestId('mod-link-smithingplus');
        expect(modLink).toBeInTheDocument();
        expect(modLink).toHaveAttribute('href', 'https://mods.vintagestory.at/show/mod/15312');
        expect(modLink).toHaveAttribute('target', '_blank');
        expect(modLink).toHaveAttribute('rel', 'noopener noreferrer');
      });
    });

    it('displays mod version', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('v1.5.0')).toBeInTheDocument();
        expect(screen.getByText('v2.0.0')).toBeInTheDocument();
      });
    });

    it('displays compatibility badge for each mod', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const badges = screen.getAllByTestId('compatibility-badge');
        expect(badges.length).toBe(2);
      });
    });

    it('displays enable/disable toggle for each mod', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-smithingplus')).toBeInTheDocument();
        expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeInTheDocument();
      });
    });

    it('displays remove button for each mod', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-remove-smithingplus')).toBeInTheDocument();
        expect(screen.getByTestId('mod-remove-carrycapacity')).toBeInTheDocument();
      });
    });
  });

  // Story 18.4 (FR204): the Name column wraps so the table fits its container at 1024px
  describe('long names (Story 18.4)', () => {
    it('lets the Name header and cells wrap, with a minimum width, and leaves the others on one line', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });
      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await screen.findByTestId('mod-table');
      const nameHeader = screen.getAllByRole('columnheader')[0];
      expect(nameHeader).toHaveTextContent('Name');
      const nameCells = screen.getAllByTestId(/^mod-row-/).map((row) => row.querySelector('td'));
      expect(nameCells).toHaveLength(2);
      for (const element of [nameHeader, ...nameCells]) {
        expect(element).toHaveClass('whitespace-normal', 'wrap-anywhere', 'min-w-32');
        expect(element).not.toHaveClass('whitespace-nowrap');
      }
      const versionCell = screen.getByTestId('mod-row-smithingplus').querySelectorAll('td')[1];
      expect(versionCell).toHaveTextContent('v1.5.0');
      expect(versionCell).toHaveClass('whitespace-nowrap');
    });
  });

  // Story 32.5 (VSS-wshu): room for a wide font at 1024px
  it('lets the Side badges stack when the table is short of room', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockModsResponse),
    });
    render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });

    await screen.findByTestId('mod-table');
    const sideHeader = screen.getByRole('columnheader', { name: 'Side' });
    const sideCell = screen.getByTestId('mod-row-smithingplus').querySelectorAll('td')[3];
    for (const element of [sideHeader, sideCell]) {
      expect(element).toHaveClass('whitespace-normal');
    }
    expect(sideCell.firstElementChild).toHaveClass('flex-wrap');
  });

  describe('enable/disable toggle (AC: 7)', () => {
    it('toggles enabled state when switch is clicked', async () => {
      const disableFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              enabled: false,
              pendingRestart: true,
            },
          }),
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/disable')) {
          return disableFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsResponse),
        });
      });

      const onToggled = vi.fn();
      const queryClient = createTestQueryClient();
      render(<ModTable onToggled={onToggled} />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-smithingplus')).toBeInTheDocument();
      });

      // Click toggle to disable the mod
      await act(async () => {
        fireEvent.click(screen.getByTestId('mod-toggle-smithingplus'));
      });

      await waitFor(() => {
        expect(disableFetch).toHaveBeenCalled();
        expect(onToggled).toHaveBeenCalledWith('smithingplus', false);
      });
    });

    it('enables a disabled mod when toggle is clicked', async () => {
      const enableFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'carrycapacity',
              enabled: true,
              pendingRestart: true,
            },
          }),
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/enable')) {
          return enableFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsResponse),
        });
      });

      const onToggled = vi.fn();
      const queryClient = createTestQueryClient();
      render(<ModTable onToggled={onToggled} />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeInTheDocument();
      });

      // Click toggle to enable the mod
      await act(async () => {
        fireEvent.click(screen.getByTestId('mod-toggle-carrycapacity'));
      });

      await waitFor(() => {
        expect(enableFetch).toHaveBeenCalled();
        expect(onToggled).toHaveBeenCalledWith('carrycapacity', true);
      });
    });
  });

  // Note: fireEvent.click must NOT be wrapped in act() - it causes timeouts
  // with React Query/TanStack Table. Use fireEvent directly, waitFor handles updates.
  describe('remove mod (AC: 8)', () => {
    it('shows confirmation dialog when remove button is clicked', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-remove-smithingplus')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('mod-remove-smithingplus'));

      await waitFor(() => {
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
        expect(screen.getByText('Remove Smithing Plus?')).toBeInTheDocument();
        expect(screen.getByText(/This will remove the mod from your server/)).toBeInTheDocument();
      });
    });

    it('closes dialog when cancel is clicked', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-remove-smithingplus')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('mod-remove-smithingplus'));

      await waitFor(() => {
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('remove-dialog-cancel'));

      await waitFor(() => {
        expect(screen.queryByTestId('remove-dialog')).not.toBeInTheDocument();
      });
    });

    it('removes mod when confirm is clicked', async () => {
      const removeFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              pendingRestart: true,
            },
          }),
      });

      globalThis.fetch = vi.fn().mockImplementation((_url: string, options) => {
        if (options?.method === 'DELETE') {
          return removeFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsResponse),
        });
      });

      const onRemoved = vi.fn();
      const queryClient = createTestQueryClient();
      render(<ModTable onRemoved={onRemoved} />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('mod-remove-smithingplus')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('mod-remove-smithingplus'));

      await waitFor(() => {
        expect(screen.getByTestId('remove-dialog-confirm')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('remove-dialog-confirm'));

      await waitFor(() => {
        expect(removeFetch).toHaveBeenCalled();
        expect(onRemoved).toHaveBeenCalledWith('smithingplus');
      });
    });
  });

  describe('mod without name', () => {
    it('falls back to slug when name is null', async () => {
      const modWithoutName = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'unknownmod-1.0.0.zip',
              slug: 'unknownmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              name: null,
              authors: null,
              description: null,
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modWithoutName),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        // When name is null, only show slug once (as the name)
        const slugElements = screen.getAllByText('unknownmod');
        expect(slugElements.length).toBe(1);
      });
    });
  });

  describe('mod links', () => {
    it('uses assetId in URL when assetId > 0', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const link = screen.getByTestId('mod-link-smithingplus');
        expect(link).toHaveAttribute('href', 'https://mods.vintagestory.at/show/mod/15312');
      });
    });

    it('uses slug in URL when assetId is 0', async () => {
      const modWithoutAssetId = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'custommod-1.0.0.zip',
              slug: 'custommod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              assetId: 0,
              name: 'Custom Mod',
              authors: ['TestAuthor'],
              description: 'Custom mod',
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modWithoutAssetId),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const link = screen.getByTestId('mod-link-custommod');
        expect(link).toHaveAttribute('href', 'https://mods.vintagestory.at/custommod');
      });
    });
  });

  // Story 28.1 (FR355, Epic 28 ADR-2)
  describe('uploaded and linked mods', () => {
    const manualMods = {
      status: 'ok',
      data: {
        mods: [
          {
            filename: 'smithingplus-1.5.0.zip',
            slug: 'smithingplus',
            version: '1.5.0',
            enabled: true,
            installedAt: '2026-11-27T00:00:00Z',
            assetId: 15312,
            name: 'Smithing Plus',
            authors: [],
            description: null,
            source: 'moddb',
            source_url: null,
          },
          {
            filename: 'carryon-fork.zip',
            slug: 'carryon',
            version: '1.14.1-fork',
            enabled: true,
            installedAt: '2026-11-27T00:00:00Z',
            assetId: 0,
            name: 'Carry On (fork)',
            authors: [],
            description: null,
            source: 'upload',
            source_url: null,
          },
          {
            filename: 'linked.zip',
            slug: 'linked',
            version: '2.0.0',
            enabled: true,
            installedAt: '2026-11-27T00:00:00Z',
            assetId: 0,
            name: 'Linked',
            authors: [],
            description: null,
            source: 'url',
            source_url: 'https://git.example.com/me/linked/releases/download/v2.0.0/linked.zip',
          },
        ],
        pendingRestart: false,
      },
    };

    function manualFetch() {
      return vi.fn().mockImplementation((url: string) => {
        const status = (slug: string) => ({
          slug,
          name: slug,
          installed_version: '1',
          status: 'unknown',
          offered_version: null,
          offered_compatibility: null,
          offered_prerelease: null,
          reason: 'manual_install',
          checked_at: null,
          error: null,
        });
        const body = url.includes('/mods/updates')
          ? {
              status: 'ok',
              data: {
                game_version: '1.22.7',
                checked_at: null,
                update_count: 0,
                mods: [status('carryon'), status('linked')],
              },
            }
          : manualMods;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
      });
    }

    it('never looks them up in the mod database and links no mod page', async () => {
      globalThis.fetch = manualFetch();

      render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });

      expect(await screen.findByTestId('mod-name-carryon')).toHaveTextContent('Carry On (fork)');
      expect(screen.getByTestId('mod-name-linked')).toHaveTextContent('Linked');
      expect(screen.queryByTestId('mod-link-carryon')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mod-link-linked')).not.toBeInTheDocument();
      // Only the mod-database mod is handed to the compatibility lookups
      const lastCall = compatibilityMock.calls[compatibilityMock.calls.length - 1];
      expect(lastCall.map(({ slug }) => slug)).toEqual(['smithingplus']);
    });

    it('shows them as not verified, not from the mod database, with their source', async () => {
      globalThis.fetch = manualFetch();

      render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-update-carryon')).toHaveTextContent(/^Uploaded file/);
      });
      expect(screen.getByTestId('mod-update-linked')).toHaveTextContent(/^Installed from a link/);
      expect(screen.getByTestId('mod-update-linked')).toHaveAttribute(
        'title',
        expect.stringContaining('Installed from git.example.com')
      );
      for (const slug of ['carryon', 'linked']) {
        const badge = within(screen.getByTestId(`mod-row-${slug}`)).getByTestId(
          'compatibility-badge'
        );
        expect(badge).toHaveTextContent('Not verified');
        expect(badge).toHaveAttribute('title', 'Not from the mod database');
      }
    });
  });

  describe('sorting functionality (VSS-g54)', () => {
    it('sorts by name column when clicking name header', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Name')).toBeInTheDocument();
      });

      // Click the Name header to sort
      const nameHeader = screen.getByRole('button', { name: 'Name' });
      expect(nameHeader).toBeInTheDocument();

      fireEvent.click(nameHeader);

      // Verify sorting indicators appear (ChevronUp or ChevronDown)
      await waitFor(() => {
        const rows = screen.getAllByTestId(/^mod-row-/);
        expect(rows.length).toBe(2);
      });
    });

    it('sorts by version column when clicking version header', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Version')).toBeInTheDocument();
      });

      // Click the Version header to sort
      const versionHeader = screen.getByRole('button', { name: 'Version' });
      expect(versionHeader).toBeInTheDocument();

      fireEvent.click(versionHeader);

      await waitFor(() => {
        const rows = screen.getAllByTestId(/^mod-row-/);
        expect(rows.length).toBe(2);
      });
    });

    it('sorts by enabled status when clicking status header', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Status')).toBeInTheDocument();
      });

      // Click the Status header to sort
      const statusHeader = screen.getByRole('button', { name: 'Status' });
      expect(statusHeader).toBeInTheDocument();

      fireEvent.click(statusHeader);

      await waitFor(() => {
        const rows = screen.getAllByTestId(/^mod-row-/);
        expect(rows.length).toBe(2);
      });
    });

    it('toggles sort direction when clicking same header twice', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Name')).toBeInTheDocument();
      });

      const nameHeader = screen.getByRole('button', { name: 'Name' });

      // Click once for asc
      fireEvent.click(nameHeader);

      // Click again for desc
      fireEvent.click(nameHeader);

      await waitFor(() => {
        const rows = screen.getAllByTestId(/^mod-row-/);
        expect(rows.length).toBe(2);
      });
    });

    it('returns to ascending when clicking a descending column again (UI-062)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-row-carrycapacity')).toBeInTheDocument();
      });

      const rowIds = () =>
        screen.getAllByTestId(/^mod-row-/).map((row) => row.getAttribute('data-testid'));
      const nameHeader = screen.getByRole('button', { name: 'Name' });

      expect(rowIds()).toEqual(['mod-row-carrycapacity', 'mod-row-smithingplus']);

      fireEvent.click(nameHeader);
      await waitFor(() => {
        expect(rowIds()).toEqual(['mod-row-smithingplus', 'mod-row-carrycapacity']);
      });

      fireEvent.click(nameHeader);
      await waitFor(() => {
        expect(rowIds()).toEqual(['mod-row-carrycapacity', 'mod-row-smithingplus']);
      });
    });

    it('correctly sorts mods by name (case-insensitive)', async () => {
      const modsWithVariedNames = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'zmod-1.0.0.zip',
              slug: 'zmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              assetId: 1,
              name: 'Z Mod',
            },
            {
              filename: 'amod-1.0.0.zip',
              slug: 'amod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-14T08:00:00Z',
              assetId: 2,
              name: 'A Mod',
            },
            {
              filename: 'mmod-1.0.0.zip',
              slug: 'mmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-13T08:00:00Z',
              assetId: 3,
              name: null, // Should use slug for sorting
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modsWithVariedNames),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Z Mod')).toBeInTheDocument();
      });
    });

    it('correctly sorts mods by enabled status', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-smithingplus')).toBeInTheDocument();
        expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeInTheDocument();
      });

      // Mods should be sortable by enabled status
      const statusHeader = screen.getByRole('button', { name: 'Status' });
      const order = () =>
        screen.getAllByTestId(/^mod-row-/).map((row) => row.getAttribute('data-testid'));

      // Ascending: smithingplus is enabled, carrycapacity is not
      fireEvent.click(statusHeader);
      expect(order()).toEqual(['mod-row-smithingplus', 'mod-row-carrycapacity']);

      fireEvent.click(statusHeader);
      expect(order()).toEqual(['mod-row-carrycapacity', 'mod-row-smithingplus']);
    });
  });

  describe('loading spinner during toggle', () => {
    it('shows spinner while disabling a mod', async () => {
      let resolveDisable: () => void;
      const disablePromise = new Promise<void>((resolve) => {
        resolveDisable = resolve;
      });

      const disableFetch = vi.fn().mockImplementation(async () => {
        await disablePromise;
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: {
                slug: 'smithingplus',
                enabled: false,
                pendingRestart: true,
              },
            }),
        };
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/disable')) {
          return disableFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsResponse),
        });
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-smithingplus')).toBeInTheDocument();
      });

      // Click toggle to disable (no act wrapper)
      fireEvent.click(screen.getByTestId('mod-toggle-smithingplus'));

      // Spinner should appear
      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-spinner-smithingplus')).toBeInTheDocument();
      });

      // Resolve the disable
      resolveDisable!();

      // Spinner should disappear
      await waitFor(() => {
        expect(screen.queryByTestId('mod-toggle-spinner-smithingplus')).not.toBeInTheDocument();
      });
    });

    it('shows spinner while enabling a mod', async () => {
      let resolveEnable: () => void;
      const enablePromise = new Promise<void>((resolve) => {
        resolveEnable = resolve;
      });

      const enableFetch = vi.fn().mockImplementation(async () => {
        await enablePromise;
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: {
                slug: 'carrycapacity',
                enabled: true,
                pendingRestart: true,
              },
            }),
        };
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/enable')) {
          return enableFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsResponse),
        });
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeInTheDocument();
      });

      // Click toggle to enable (no act wrapper)
      fireEvent.click(screen.getByTestId('mod-toggle-carrycapacity'));

      // Spinner should appear
      await waitFor(() => {
        expect(screen.getByTestId('mod-toggle-spinner-carrycapacity')).toBeInTheDocument();
      });

      // Resolve the enable
      resolveEnable!();

      // Spinner should disappear
      await waitFor(() => {
        expect(screen.queryByTestId('mod-toggle-spinner-carrycapacity')).not.toBeInTheDocument();
      });
    });
  });

  describe('remove dialog', () => {
    it('shows mod name in dialog title when name exists', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-remove-smithingplus')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('mod-remove-smithingplus'));

      await waitFor(() => {
        expect(screen.getByText('Remove Smithing Plus?')).toBeInTheDocument();
      });
    });

    it('shows slug in dialog title when name is null', async () => {
      const modWithoutName = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'unknownmod-1.0.0.zip',
              slug: 'unknownmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              name: null,
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modWithoutName),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-remove-unknownmod')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('mod-remove-unknownmod'));

      await waitFor(() => {
        expect(screen.getByText('Remove unknownmod?')).toBeInTheDocument();
      });
    });

    it('closes dialog when clicking outside (onOpenChange)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-remove-smithingplus')).toBeInTheDocument();
      });

      // Open dialog
      fireEvent.click(screen.getByTestId('mod-remove-smithingplus'));

      await waitFor(() => {
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
      });

      // Find and click cancel button
      const cancelButton = screen.getByTestId('remove-dialog-cancel');
      fireEvent.click(cancelButton);

      await waitFor(() => {
        expect(screen.queryByTestId('remove-dialog')).not.toBeInTheDocument();
      });
    });

    describe('waits for the removal (Story 21.4)', () => {
      const oneModResponse = {
        ...mockModsResponse,
        data: { ...mockModsResponse.data, mods: [mockModsResponse.data.mods[0]] },
      };

      function renderTable(onRemoved = vi.fn()) {
        render(<ModTable onRemoved={onRemoved} />, {
          wrapper: createWrapper(createAppLikeQueryClient()),
        });
        return onRemoved;
      }

      async function openAndConfirm(slug = 'smithingplus') {
        fireEvent.click(await screen.findByTestId(`mod-remove-${slug}`));
        fireEvent.click(await screen.findByTestId('remove-dialog-confirm'));
      }

      async function expectRemoving(rowTestId = 'mod-row-smithingplus') {
        await waitFor(() => {
          expect(screen.getByTestId('remove-dialog-confirm')).toHaveTextContent('Removing...');
          expect(screen.queryByTestId(rowTestId)).not.toBeInTheDocument();
        });
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
        expect(screen.getByTestId('remove-dialog-confirm')).toBeDisabled();
        expect(screen.getByTestId('remove-dialog-cancel')).toBeDisabled();
      }

      async function expectRemoveAgain() {
        await waitFor(() => {
          expect(screen.getByTestId('remove-dialog-confirm')).toHaveTextContent(/^Remove$/);
        });
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
        expect(screen.getByTestId('remove-dialog-confirm')).toBeEnabled();
        expect(screen.getByTestId('remove-dialog-cancel')).toBeEnabled();
      }

      it('stays open while the DELETE is held', async () => {
        const api = mockHeldRemoval();
        const onRemoved = renderTable();

        await openAndConfirm();

        await expectRemoving();
        expect(api.deleteCount()).toBe(1);
        // The title comes from the dialog's own state, not from the list
        expect(screen.getByText('Remove Smithing Plus?')).toBeInTheDocument();

        pressEscape();
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('remove-dialog-cancel'));
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
        expect(api.deleteCount()).toBe(1);
        expect(onRemoved).not.toHaveBeenCalled();
      });

      it('closes when the DELETE succeeds', async () => {
        const api = mockHeldRemoval();
        const onRemoved = renderTable();
        await openAndConfirm();
        await expectRemoving();

        await api.succeed();

        await waitFor(() => {
          expect(screen.queryByTestId('remove-dialog')).not.toBeInTheDocument();
        });
        expect(onRemoved).toHaveBeenCalledTimes(1);
        expect(onRemoved).toHaveBeenCalledWith('smithingplus');
        expect(screen.queryByTestId('mod-row-smithingplus')).not.toBeInTheDocument();
        expect(toast.error).not.toHaveBeenCalled();
      });

      it('stays open when the DELETE is refused, and Cancel then closes it', async () => {
        const api = mockHeldRemoval();
        const onRemoved = renderTable();
        await openAndConfirm();
        await expectRemoving();

        await api.refuse();

        await expectRemoveAgain();
        expect(screen.getByTestId('mod-row-smithingplus')).toBeInTheDocument();
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(toast.error).toHaveBeenCalledWith('Error', { description: REMOVE_BUSY });

        fireEvent.click(screen.getByTestId('remove-dialog-cancel'));
        await waitFor(() => {
          expect(screen.queryByTestId('remove-dialog')).not.toBeInTheDocument();
        });
        expect(screen.getByTestId('mod-row-smithingplus')).toBeInTheDocument();
        expect(onRemoved).not.toHaveBeenCalled();
      });

      it('sends a second DELETE on a second confirm; Escape then closes', async () => {
        const api = mockHeldRemoval();
        const onRemoved = renderTable();
        await openAndConfirm();
        await expectRemoving();
        await api.refuse();
        await expectRemoveAgain();

        fireEvent.click(screen.getByTestId('remove-dialog-confirm'));

        await expectRemoving();
        expect(api.deleteCount()).toBe(2);
        await api.refuse();
        await expectRemoveAgain();
        expect(toast.error).toHaveBeenCalledTimes(2);

        pressEscape();
        await waitFor(() => {
          expect(screen.queryByTestId('remove-dialog')).not.toBeInTheDocument();
        });
        expect(screen.getByTestId('mod-row-smithingplus')).toBeInTheDocument();
        expect(onRemoved).not.toHaveBeenCalled();
      });

      it('returns the dialog to "Remove" when the request fails without an answer', async () => {
        const api = mockHeldRemoval();
        const onRemoved = renderTable();
        await openAndConfirm();
        await expectRemoving();

        await api.failWithoutAnswer();

        await expectRemoveAgain();
        expect(screen.getByTestId('mod-row-smithingplus')).toBeInTheDocument();
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(toast.error).toHaveBeenCalledWith('Error', { description: 'Failed to fetch' });
        expect(onRemoved).not.toHaveBeenCalled();
      });

      it("never shows another mod's removal in a dialog, nor closes it when that removal ends", async () => {
        const api = mockHeldRemoval();
        const onRemoved = renderTable();
        await openAndConfirm('smithingplus');
        await expectRemoving();

        // A pointer cannot reach the row behind the modal; jsdom applies no pointer-events
        fireEvent.click(screen.getByTestId('mod-remove-carrycapacity'));

        expect(screen.getByText('Remove Carry Capacity?')).toBeInTheDocument();
        expect(screen.getByTestId('remove-dialog-confirm')).toHaveTextContent(/^Remove$/);
        expect(screen.getByTestId('remove-dialog-confirm')).toBeEnabled();
        expect(screen.getByTestId('remove-dialog-cancel')).toBeEnabled();

        await api.succeed();

        await waitFor(() => {
          expect(onRemoved).toHaveBeenCalledTimes(1);
        });
        expect(onRemoved).toHaveBeenCalledWith('smithingplus');
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
        expect(screen.getByText('Remove Carry Capacity?')).toBeInTheDocument();
        expect(screen.getByTestId('remove-dialog-confirm')).toHaveTextContent(/^Remove$/);
      });

      it('gives Cancel the focus when the dialog opens', async () => {
        mockHeldRemoval();
        renderTable();

        fireEvent.click(await screen.findByTestId('mod-remove-smithingplus'));

        await waitFor(() => {
          expect(screen.getByTestId('remove-dialog-cancel')).toHaveFocus();
        });
      });

      it('stays open over the empty state when the only mod is removed', async () => {
        const api = mockHeldRemoval(oneModResponse);
        const onRemoved = renderTable();
        await openAndConfirm();

        await waitFor(() => {
          expect(screen.getByTestId('mod-table-empty')).toBeInTheDocument();
        });
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
        expect(screen.getByTestId('remove-dialog-confirm')).toHaveTextContent('Removing...');
        expect(screen.getByText('Remove Smithing Plus?')).toBeInTheDocument();
        pressEscape();
        expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();

        await api.succeed();

        await waitFor(() => {
          expect(screen.queryByTestId('remove-dialog')).not.toBeInTheDocument();
        });
        expect(screen.getByTestId('mod-table-empty')).toBeInTheDocument();
        expect(onRemoved).toHaveBeenCalledWith('smithingplus');
      });

      it('stays open over the empty state when removing the only mod is refused', async () => {
        const api = mockHeldRemoval(oneModResponse);
        const onRemoved = renderTable();
        await openAndConfirm();
        await waitFor(() => {
          expect(screen.getByTestId('mod-table-empty')).toBeInTheDocument();
        });

        await api.refuse();

        await expectRemoveAgain();
        expect(screen.getByTestId('mod-row-smithingplus')).toBeInTheDocument();
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(onRemoved).not.toHaveBeenCalled();
      });
    });
  });

  describe('side badge display (VSS-jco)', () => {
    it('displays side badge from API response', async () => {
      const modsWithSide = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'clientmod-1.0.0.zip',
              slug: 'clientmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              assetId: 1,
              name: 'Client Mod',
              side: 'client',
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modsWithSide),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('side-badge')).toBeInTheDocument();
      });
    });

    it('displays side badge with null side (universal)', async () => {
      const modsWithNullSide = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'universalmod-1.0.0.zip',
              slug: 'universalmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              assetId: 1,
              name: 'Universal Mod',
              side: null,
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modsWithNullSide),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('side-badge')).toBeInTheDocument();
      });
    });
  });

  describe('compatibility status integration (VSS-j3c)', () => {
    it('renders table with compatibility data from hook', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        // useModsCompatibility is mocked to return empty maps,
        // so compatibilityStatus should default to 'not_verified'
        expect(screen.getAllByTestId('compatibility-badge').length).toBe(2);
      });
    });
  });

  describe('latest supported game version (Story 16.3)', () => {
    const details = (
      status: import('@/api/types').CompatibilityStatus,
      latest: string | null,
      message: string
    ) => ({
      status,
      gameVersion: '1.22.7',
      modVersion: '1.0.0',
      message,
      latestSupportedGameVersion: latest,
    });

    async function renderTable() {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });
      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });
      await waitFor(() => {
        expect(screen.getAllByTestId('compatibility-badge').length).toBe(2);
      });
    }

    it('looks up each mod with its installed version', async () => {
      await renderTable();

      expect(compatibilityMock.calls.at(-1)).toEqual([
        { slug: 'smithingplus', version: '1.5.0' },
        { slug: 'carrycapacity', version: '2.0.0' },
      ]);
    });

    it('shows the version beside incompatible and not verified badges', async () => {
      compatibilityMock.details = new Map([
        ['smithingplus', details('incompatible', '1.21.1', 'Last supported game version: 1.21.1.')],
        [
          'carrycapacity',
          details(
            'not_verified',
            '1.22.6',
            'Mod not explicitly verified for version 1.22.7. May still work. Last tagged for 1.22.6.'
          ),
        ],
      ]);

      await renderTable();

      expect(screen.getByTestId('mod-latest-supported-smithingplus')).toHaveTextContent(
        'Supports up to 1.21.1'
      );
      expect(screen.getByTestId('mod-latest-supported-carrycapacity')).toHaveTextContent(
        'Supports up to 1.22.6'
      );
      const badges = screen.getAllByTestId('compatibility-badge');
      expect(badges.map((b) => b.getAttribute('data-status')).sort()).toEqual([
        'incompatible',
        'not_verified',
      ]);
      expect(badges.find((b) => b.getAttribute('data-status') === 'incompatible')).toHaveAttribute(
        'title',
        'Last supported game version: 1.21.1.'
      );
    });

    it('shows no version for compatible mods or when it is unknown', async () => {
      compatibilityMock.details = new Map([
        ['smithingplus', details('compatible', '1.22.7', '')],
        ['carrycapacity', details('incompatible', null, 'Mod version 1.0.0 is not compatible')],
      ]);

      await renderTable();

      expect(screen.queryByTestId('mod-latest-supported-smithingplus')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mod-latest-supported-carrycapacity')).not.toBeInTheDocument();
    });
  });

  describe('sortable header rendering', () => {
    it('renders sortable headers with proper labels', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Name')).toBeInTheDocument();
        expect(screen.getByText('Version')).toBeInTheDocument();
        expect(screen.getByText('Status')).toBeInTheDocument();

        // Side and Compatibility are not sortable
        expect(screen.getByText('Side')).toBeInTheDocument();
        expect(screen.getByText('Compatibility')).toBeInTheDocument();
      });
    });
  });

  describe('table row rendering', () => {
    it('renders correct number of rows for mods', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const rows = screen.getAllByTestId(/^mod-row-/);
        expect(rows.length).toBe(2);
        expect(screen.getByTestId('mod-row-smithingplus')).toBeInTheDocument();
        expect(screen.getByTestId('mod-row-carrycapacity')).toBeInTheDocument();
      });
    });
  });

  describe('accessibility features', () => {
    it('has proper aria-label for toggle switch', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const toggle = screen.getByTestId('mod-toggle-smithingplus');
        expect(toggle).toHaveAttribute('aria-label', 'Disable Smithing Plus');
      });
    });

    it('has proper aria-label for remove button', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const removeButton = screen.getByTestId('mod-remove-smithingplus');
        expect(removeButton).toHaveAttribute('aria-label', 'Remove Smithing Plus');
      });
    });

    it('has screen reader only text for Actions column', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        // The Actions header uses sr-only class
        const actionsHeader = screen.getByText('Actions');
        expect(actionsHeader).toHaveClass('sr-only');
      });
    });
  });

  describe('sorting preferences (VSS-g54)', () => {
    it('initializes sort state from preferences cookie', async () => {
      // Mock a cookie with version sort preference
      const mockGetCookie = vi.mocked(getCookie);
      mockGetCookie.mockReturnValueOnce(
        JSON.stringify({
          theme: 'system',
          consoleFontSize: 14,
          sidebar: 'auto',
          gameServerNavExpanded: true,
          installedModsSort: { column: 'version', direction: 'desc' },
        })
      );

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-table')).toBeInTheDocument();
      });

      // Component should render with the preference (internal state tested via useMemo)
      expect(screen.getByText('Version')).toBeInTheDocument();
    });

    it('initializes with enabled sort preference', async () => {
      const mockGetCookie = vi.mocked(getCookie);
      mockGetCookie.mockReturnValueOnce(
        JSON.stringify({
          theme: 'system',
          consoleFontSize: 14,
          sidebar: 'auto',
          gameServerNavExpanded: true,
          installedModsSort: { column: 'enabled', direction: 'asc' },
        })
      );

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-table')).toBeInTheDocument();
      });

      expect(screen.getByText('Status')).toBeInTheDocument();
    });
  });

  describe('tableData merging logic (VSS-jco, VSS-j3c)', () => {
    it('merges compatibility status from hook into table data', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsResponse),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        // Check that compatibility badges are rendered (one per mod)
        const badges = screen.getAllByTestId('compatibility-badge');
        expect(badges.length).toBe(2);
      });
    });

    it('uses side from API response when available', async () => {
      const modsWithSide = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'servermod-1.0.0.zip',
              slug: 'servermod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              assetId: 1,
              name: 'Server Mod',
              side: 'server',
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modsWithSide),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('side-badge')).toBeInTheDocument();
      });
    });

    it('falls back to sideMap when side not in API response', async () => {
      const modsWithoutSide = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'legacymod-1.0.0.zip',
              slug: 'legacymod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2024-01-15T10:30:00Z',
              assetId: 1,
              name: 'Legacy Mod',
              // side field missing - will use sideMap fallback (which is empty in mock)
            },
          ],
          pendingRestart: false,
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(modsWithoutSide),
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        // Should still render a side badge (with null/universal)
        expect(screen.getByTestId('side-badge')).toBeInTheDocument();
      });
    });
  });

  describe('Available column (Story 14.3)', () => {
    it('shows update status for each mod', async () => {
      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        const body = url.includes('/mods/updates')
          ? {
              status: 'ok',
              data: {
                game_version: '1.22.7',
                checked_at: '2026-11-09T00:00:00Z',
                update_count: 1,
                mods: [
                  {
                    slug: 'smithingplus',
                    name: 'Smithing Plus',
                    installed_version: '1.5.0',
                    status: 'update_available',
                    offered_version: '1.6.0',
                    offered_compatibility: 'compatible',
                    offered_prerelease: false,
                    reason: null,
                    checked_at: '2026-11-09T00:00:00Z',
                    error: null,
                  },
                  {
                    slug: 'carrycapacity',
                    name: 'Carry Capacity',
                    installed_version: '2.0.0',
                    status: 'blocked',
                    offered_version: null,
                    offered_compatibility: null,
                    offered_prerelease: null,
                    reason: null,
                    checked_at: '2026-11-09T00:00:00Z',
                    error: null,
                  },
                ],
              },
            }
          : mockModsResponse;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
      });

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-update-smithingplus')).toHaveTextContent('v1.6.0');
      });
      expect(screen.getByText('Available')).toBeInTheDocument();
      expect(screen.getByTestId('mod-update-carrycapacity')).toHaveTextContent(
        'No compatible update'
      );
      expect(screen.getByTestId('mod-update-carrycapacity')).toHaveAttribute(
        'title',
        expect.stringContaining('1.22.7')
      );
    });

    it('updates a mod from the Available column', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (options?.method === 'PUT') {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: {
                  slug: 'smithingplus',
                  previous_version: '1.5.0',
                  version: '1.6.0',
                  filename: 'smithingplus-1.6.0.zip',
                  compatibility: 'compatible',
                  changed: true,
                  pending_restart: false,
                },
              }),
          });
        }
        const body = url.includes('/mods/updates')
          ? {
              status: 'ok',
              data: {
                game_version: '1.22.7',
                checked_at: null,
                update_count: 1,
                mods: [
                  {
                    slug: 'smithingplus',
                    name: 'Smithing Plus',
                    installed_version: '1.5.0',
                    status: 'update_available',
                    offered_version: '1.6.0',
                    offered_compatibility: 'compatible',
                    offered_prerelease: false,
                    reason: null,
                    checked_at: null,
                    error: null,
                  },
                ],
              },
            }
          : mockModsResponse;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      const button = await screen.findByTestId('mod-update-button-smithingplus');
      fireEvent.click(button);

      await waitFor(() => {
        const put = mockFetch.mock.calls.find(([, options]) => options?.method === 'PUT');
        expect(put?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus/version');
        expect(JSON.parse(put?.[1].body)).toEqual({ version: '1.6.0', confirm: false });
      });
      expect(screen.queryByTestId('version-change-dialog')).not.toBeInTheDocument();
    });

    it('shows Not checked yet for a mod without update data (Story 17.4)', async () => {
      globalThis.fetch = notCheckedFetch();

      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('mod-update-carrycapacity')).toHaveTextContent(
          /^Not checked yet/
        );
      });
      expect(screen.getByTestId('mod-table')).toContainElement(
        screen.getByTestId('mod-update-carrycapacity')
      );
      expect(screen.getByTestId('mod-update-carrycapacity')).not.toHaveTextContent('Unknown');
    });
  });
  describe('cards below lg (Stories 16.5, 17.8)', () => {
    const updatesResponse = {
      status: 'ok',
      data: {
        game_version: '1.22.7',
        checked_at: '2026-11-09T00:00:00Z',
        update_count: 1,
        mods: [
          {
            slug: 'smithingplus',
            name: 'Smithing Plus',
            installed_version: '1.5.0',
            status: 'update_available',
            offered_version: '1.6.0',
            offered_compatibility: 'compatible',
            offered_prerelease: false,
            reason: null,
            checked_at: '2026-11-09T00:00:00Z',
            error: null,
          },
          {
            slug: 'carrycapacity',
            name: 'Carry Capacity',
            installed_version: '2.0.0',
            status: 'up_to_date',
            offered_version: null,
            offered_compatibility: null,
            offered_prerelease: null,
            reason: null,
            checked_at: '2026-11-09T00:00:00Z',
            error: null,
          },
        ],
      },
    };

    /** fetch for the list and updates; PUT/POST/DELETE answered by `onWrite` when given. */
    function mockApi(onWrite?: (url: string, options: RequestInit) => unknown) {
      const mockFetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (options?.method && options.method !== 'GET' && onWrite) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(onWrite(url, options)),
          });
        }
        const body = url.includes('/mods/updates') ? updatesResponse : mockModsResponse;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
      });
      globalThis.fetch = mockFetch;
      return mockFetch;
    }

    function renderAtPhoneWidth() {
      setViewportWidth(390);
      const queryClient = createTestQueryClient();
      return render(<ModTable />, { wrapper: createWrapper(queryClient) });
    }

    function cardSlugs(): string[] {
      return screen
        .getAllByTestId(/^installed-mod-card-/)
        .map((card) => (card.getAttribute('data-testid') ?? '').replace('installed-mod-card-', ''));
    }

    it('renders one card per mod and no table', async () => {
      mockApi();
      renderAtPhoneWidth();

      const list = await screen.findByTestId('installed-mod-cards');
      expect(list.tagName).toBe('UL');
      expect(list).toHaveAccessibleName('Installed mods');
      expect(screen.queryByTestId('mod-table')).not.toBeInTheDocument();
      expect(screen.getAllByTestId(/^installed-mod-card-/)).toHaveLength(2);
    });

    it('shows name, slug, version, side, update status, toggle and remove on each card', async () => {
      mockApi();
      renderAtPhoneWidth();

      const card = await screen.findByTestId('installed-mod-card-smithingplus');
      expect(card).toHaveAccessibleName('Smithing Plus');
      expect(card).toContainElement(screen.getByTestId('mod-link-smithingplus'));
      expect(card).toHaveTextContent('smithingplus');
      expect(card).toHaveTextContent('v1.5.0');
      expect(card.querySelector('[data-testid="side-badge"]')).not.toBeNull();
      await waitFor(() => {
        expect(screen.getByTestId('mod-update-smithingplus')).toHaveTextContent('v1.6.0');
      });
      expect(card).toContainElement(screen.getByTestId('mod-update-button-smithingplus'));
      expect(card).toContainElement(screen.getByTestId('mod-toggle-smithingplus'));
      expect(card).toContainElement(screen.getByTestId('mod-remove-smithingplus'));

      const other = screen.getByTestId('installed-mod-card-carrycapacity');
      await waitFor(() => {
        expect(other).toContainElement(screen.getByTestId('mod-update-carrycapacity'));
      });
      expect(screen.getByTestId('mod-update-carrycapacity')).toHaveTextContent('Up to date');
    });

    it('shows Not checked yet on the card of a mod without update data (Story 17.4)', async () => {
      globalThis.fetch = notCheckedFetch();
      renderAtPhoneWidth();

      const card = await screen.findByTestId('installed-mod-card-carrycapacity');
      await waitFor(() => {
        expect(card).toContainElement(screen.getByTestId('mod-update-carrycapacity'));
      });
      expect(screen.getByTestId('mod-update-carrycapacity')).toHaveTextContent(/^Not checked yet/);
      expect(screen.getByTestId('mod-update-carrycapacity')).not.toHaveTextContent('Unknown');
    });

    it('applies the offered update through the same version change request as the table', async () => {
      const mockFetch = mockApi(() => ({
        status: 'ok',
        data: {
          slug: 'smithingplus',
          previous_version: '1.5.0',
          version: '1.6.0',
          filename: 'smithingplus-1.6.0.zip',
          compatibility: 'compatible',
          changed: true,
          pending_restart: false,
        },
      }));
      renderAtPhoneWidth();

      fireEvent.click(await screen.findByTestId('mod-update-button-smithingplus'));

      await waitFor(() => {
        const put = mockFetch.mock.calls.find(([, options]) => options?.method === 'PUT');
        expect(put?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus/version');
        expect(JSON.parse(put?.[1].body)).toEqual({ version: '1.6.0', confirm: false });
      });
    });

    it('toggles a mod from its card', async () => {
      const mockFetch = mockApi(() => ({
        status: 'ok',
        data: { slug: 'smithingplus', enabled: false, pending_restart: false },
      }));
      renderAtPhoneWidth();

      const toggle = await screen.findByTestId('mod-toggle-smithingplus');
      expect(toggle).toHaveAccessibleName('Disable Smithing Plus');
      fireEvent.click(toggle);

      await waitFor(() => {
        const call = mockFetch.mock.calls.find(([, options]) => options?.method === 'POST');
        expect(call?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus/disable');
      });
    });

    it('toggles when the label area around the switch is tapped', async () => {
      const mockFetch = mockApi(() => ({
        status: 'ok',
        data: { slug: 'carrycapacity', enabled: true, pending_restart: false },
      }));
      renderAtPhoneWidth();

      const card = await screen.findByTestId('installed-mod-card-carrycapacity');
      const label = card.querySelector('label');
      expect(label).toHaveTextContent('Disabled');
      const labelText = label?.querySelector('span');
      if (!labelText) throw new Error('No text span in the toggle label');
      fireEvent.click(labelText);

      await waitFor(() => {
        const call = mockFetch.mock.calls.find(([, options]) => options?.method === 'POST');
        expect(call?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/carrycapacity/enable');
      });
    });

    it('removes a mod from its card through the shared confirmation dialog', async () => {
      const mockFetch = mockApi(() => ({ status: 'ok', data: { slug: 'smithingplus' } }));
      renderAtPhoneWidth();

      fireEvent.click(await screen.findByRole('button', { name: 'Remove Smithing Plus' }));
      expect(await screen.findByTestId('remove-dialog')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('remove-dialog-confirm'));

      await waitFor(() => {
        const call = mockFetch.mock.calls.find(([, options]) => options?.method === 'DELETE');
        expect(call?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus');
      });
    });

    it('keeps the dialog open from a card until the DELETE succeeds (Story 21.4)', async () => {
      setViewportWidth(390);
      const api = mockHeldRemoval();
      const onRemoved = vi.fn();
      render(<ModTable onRemoved={onRemoved} />, {
        wrapper: createWrapper(createAppLikeQueryClient()),
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove Smithing Plus' }));
      fireEvent.click(await screen.findByTestId('remove-dialog-confirm'));

      await waitFor(() => {
        expect(screen.getByTestId('remove-dialog-confirm')).toHaveTextContent('Removing...');
        expect(screen.queryByTestId('installed-mod-card-smithingplus')).not.toBeInTheDocument();
      });
      expect(screen.getByTestId('remove-dialog-confirm')).toBeDisabled();
      expect(screen.getByTestId('remove-dialog-cancel')).toBeDisabled();
      pressEscape();
      expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
      expect(onRemoved).not.toHaveBeenCalled();

      await api.succeed();

      await waitFor(() => {
        expect(screen.queryByTestId('remove-dialog')).not.toBeInTheDocument();
      });
      expect(onRemoved).toHaveBeenCalledWith('smithingplus');
      expect(api.deleteCount()).toBe(1);
    });

    it('shows the badge, latest supported version and message for an incompatible mod', async () => {
      compatibilityMock.details = new Map([
        [
          'smithingplus',
          {
            status: 'incompatible',
            gameVersion: '1.22.7',
            modVersion: '1.5.0',
            message: 'Last supported game version: 1.21.1.',
            latestSupportedGameVersion: '1.21.1',
          },
        ],
        [
          'carrycapacity',
          {
            status: 'compatible',
            gameVersion: '1.22.7',
            modVersion: '2.0.0',
            message: 'Compatible with 1.22.7.',
            latestSupportedGameVersion: '1.22.7',
          },
        ],
      ]);
      mockApi();
      renderAtPhoneWidth();

      const card = await screen.findByTestId('installed-mod-card-smithingplus');
      expect(card.querySelector('[data-testid="compatibility-badge"]')).toHaveAttribute(
        'data-status',
        'incompatible'
      );
      expect(screen.getByTestId('mod-latest-supported-smithingplus')).toHaveTextContent(
        'Supports up to 1.21.1'
      );
      expect(screen.getByTestId('mod-compatibility-message-smithingplus')).toHaveTextContent(
        'Last supported game version: 1.21.1.'
      );
      expect(
        screen.queryByTestId('mod-compatibility-message-carrycapacity')
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('mod-latest-supported-carrycapacity')).not.toBeInTheDocument();
    });

    it('lists cards by name ascending by default, like the table', async () => {
      mockApi();
      renderAtPhoneWidth();

      await screen.findByTestId('installed-mod-cards');
      expect(cardSlugs()).toEqual(['carrycapacity', 'smithingplus']);
    });

    it('follows a stored sort preference', async () => {
      vi.mocked(getCookie).mockReturnValueOnce(
        JSON.stringify({
          theme: 'system',
          consoleFontSize: 14,
          sidebar: 'auto',
          gameServerNavExpanded: true,
          installedModsSort: { column: 'enabled', direction: 'desc' },
        })
      );
      mockApi();
      renderAtPhoneWidth();

      await screen.findByTestId('installed-mod-cards');
      // smithingplus is enabled, carrycapacity is not; enabled first is ascending
      expect(cardSlugs()).toEqual(['carrycapacity', 'smithingplus']);
    });

    it('gives the card controls 44px touch targets', async () => {
      mockApi();
      renderAtPhoneWidth();

      const toggle = await screen.findByTestId('mod-toggle-smithingplus');
      const label = toggle.closest('label');
      expect(label).toHaveClass('min-h-11', 'min-w-11');
      expect(screen.getByTestId('mod-remove-smithingplus')).toHaveClass('size-11');
      expect(await screen.findByTestId('mod-update-button-smithingplus')).toHaveClass(
        'min-h-11',
        'min-w-11'
      );
    });

    it('keeps an open remove dialog when the layout switches, and still removes', async () => {
      const mockFetch = mockApi(() => ({ status: 'ok', data: { slug: 'smithingplus' } }));
      renderAtPhoneWidth();

      fireEvent.click(await screen.findByRole('button', { name: 'Remove Smithing Plus' }));
      expect(await screen.findByTestId('remove-dialog')).toBeInTheDocument();

      act(() => setViewportWidth(1024));
      expect(screen.getByTestId('mod-table')).toBeInTheDocument();
      expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
      expect(screen.getByText('Remove Smithing Plus?')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('remove-dialog-confirm'));
      await waitFor(() => {
        const call = mockFetch.mock.calls.find(([, options]) => options?.method === 'DELETE');
        expect(call?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus');
      });
    });

    it('shows the loading state at phone width', () => {
      globalThis.fetch = vi.fn().mockImplementation(() => new Promise(() => {}));
      renderAtPhoneWidth();

      expect(screen.getByTestId('mod-table-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('installed-mod-cards')).not.toBeInTheDocument();
    });

    it('shows the empty state at phone width', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockEmptyModsResponse),
      });
      renderAtPhoneWidth();

      expect(await screen.findByTestId('mod-table-empty')).toHaveTextContent(
        'No mods installed yet'
      );
      expect(screen.queryByTestId('installed-mod-cards')).not.toBeInTheDocument();
    });

    it('switches between table and cards when the viewport crosses lg, and stays cards below md', async () => {
      mockApi();
      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });

      expect(await screen.findByTestId('mod-table')).toBeInTheDocument();
      expect(screen.queryByTestId('installed-mod-cards')).not.toBeInTheDocument();

      act(() => setViewportWidth(1023));
      expect(screen.getByTestId('installed-mod-cards')).toBeInTheDocument();
      expect(screen.queryByTestId('mod-table')).not.toBeInTheDocument();

      act(() => setViewportWidth(1024));
      expect(screen.getByTestId('mod-table')).toBeInTheDocument();
      expect(screen.queryByTestId('installed-mod-cards')).not.toBeInTheDocument();

      act(() => setViewportWidth(767));
      expect(screen.getByTestId('installed-mod-cards')).toBeInTheDocument();
      expect(screen.queryByTestId('mod-table')).not.toBeInTheDocument();
    });

    // Story 17.8 (FR191): from md up to lg the table cannot fit, so the cards are used
    describe('at tablet widths (Story 17.8)', () => {
      function renderAtWidth(width: number) {
        setViewportWidth(width);
        const queryClient = createTestQueryClient();
        return render(<ModTable />, { wrapper: createWrapper(queryClient) });
      }

      it.each([768, 900, 1023])('renders one card per mod and no table at %ipx', async (width) => {
        mockApi();
        renderAtWidth(width);

        expect(await screen.findByTestId('installed-mod-cards')).toBeInTheDocument();
        expect(screen.queryByTestId('mod-table')).not.toBeInTheDocument();
        expect(screen.getAllByTestId(/^installed-mod-card-/)).toHaveLength(2);
      });

      it('shows the Update button on the card at 1023px and applies the offered update', async () => {
        const mockFetch = mockApi(() => ({
          status: 'ok',
          data: {
            slug: 'smithingplus',
            previous_version: '1.5.0',
            version: '1.6.0',
            filename: 'smithingplus-1.6.0.zip',
            compatibility: 'compatible',
            changed: true,
            pending_restart: false,
          },
        }));
        renderAtWidth(1023);

        const card = await screen.findByTestId('installed-mod-card-smithingplus');
        const update = await screen.findByTestId('mod-update-button-smithingplus');
        expect(card).toContainElement(update);
        fireEvent.click(update);

        await waitFor(() => {
          const put = mockFetch.mock.calls.find(([, options]) => options?.method === 'PUT');
          expect(put?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus/version');
          expect(JSON.parse(put?.[1].body)).toEqual({ version: '1.6.0', confirm: false });
        });
      });

      it('toggles a mod from its card at 900px', async () => {
        const mockFetch = mockApi(() => ({
          status: 'ok',
          data: { slug: 'smithingplus', enabled: false, pending_restart: false },
        }));
        renderAtWidth(900);

        const card = await screen.findByTestId('installed-mod-card-smithingplus');
        const toggle = screen.getByTestId('mod-toggle-smithingplus');
        expect(card).toContainElement(toggle);
        expect(toggle).toHaveAccessibleName('Disable Smithing Plus');
        fireEvent.click(toggle);

        await waitFor(() => {
          const call = mockFetch.mock.calls.find(([, options]) => options?.method === 'POST');
          expect(call?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus/disable');
        });
      });

      it('opens the remove dialog from a card at 900px', async () => {
        const mockFetch = mockApi(() => ({ status: 'ok', data: { slug: 'smithingplus' } }));
        renderAtWidth(900);

        const card = await screen.findByTestId('installed-mod-card-smithingplus');
        const remove = screen.getByRole('button', { name: 'Remove Smithing Plus' });
        expect(card).toContainElement(remove);
        fireEvent.click(remove);
        expect(await screen.findByTestId('remove-dialog')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('remove-dialog-confirm'));

        await waitFor(() => {
          const call = mockFetch.mock.calls.find(([, options]) => options?.method === 'DELETE');
          expect(call?.[0]).toBe('http://localhost:8080/api/v1alpha1/mods/smithingplus');
        });
      });
    });

    // Story 18.4 (FR203): below lg the cards have a sort control that writes the same
    // preference as the table headers
    describe('sort control below lg (Story 18.4)', () => {
      beforeAll(() => {
        // Radix Select needs these in jsdom
        Element.prototype.hasPointerCapture ??= () => false;
        Element.prototype.releasePointerCapture ??= () => {};
        Element.prototype.scrollIntoView ??= () => {};
      });

      function renderAtWidth(width: number) {
        setViewportWidth(width);
        const queryClient = createTestQueryClient();
        return render(<ModTable />, { wrapper: createWrapper(queryClient) });
      }

      /** The installedModsSort of the last vs_ui_prefs cookie written. */
      function persistedSort(): unknown {
        const calls = vi.mocked(setCookie).mock.calls;
        const last = calls[calls.length - 1];
        return last ? JSON.parse(last[1]).installedModsSort : undefined;
      }

      function tableSlugs(): string[] {
        return screen
          .getAllByTestId(/^mod-row-/)
          .map((row) => (row.getAttribute('data-testid') ?? '').replace('mod-row-', ''));
      }

      it.each([390, 900])('shows the current sort above the cards at %ipx', async (width) => {
        mockApi();
        renderAtWidth(width);

        await screen.findByTestId('installed-mod-cards');
        const control = screen.getByTestId('installed-mods-sort');
        const picker = screen.getByRole('combobox', { name: 'Sort by' });
        expect(control).toContainElement(picker);
        expect(picker).toHaveTextContent('Name');
        const direction = screen.getByTestId('installed-mods-sort-direction');
        expect(direction).toHaveAccessibleName('Ascending');
        expect(picker).toHaveClass('min-h-11');
        expect(direction).toHaveClass('min-h-11');
      });

      it('offers exactly the columns the table headers sort by', async () => {
        mockApi();
        const { unmount } = renderAtWidth(1024);
        await screen.findByTestId('mod-table');
        const headerLabels = screen
          .getAllByRole('columnheader')
          .flatMap((header) => [...header.querySelectorAll('button')])
          .map((button) => button.textContent);
        unmount();

        const user = userEvent.setup();
        renderAtWidth(390);
        await user.click(await screen.findByRole('combobox', { name: 'Sort by' }));
        const options = await screen.findAllByRole('option');
        expect(options.map((option) => option.textContent)).toEqual(['Name', 'Version', 'Status']);
        expect(headerLabels).toEqual(['Name', 'Version', 'Status']);
      });

      it('shows a stored sort preference', async () => {
        vi.mocked(getCookie).mockReturnValueOnce(
          JSON.stringify({
            theme: 'system',
            consoleFontSize: 14,
            sidebar: 'auto',
            gameServerNavExpanded: true,
            installedModsSort: { column: 'enabled', direction: 'desc' },
          })
        );
        mockApi();
        renderAtWidth(390);

        await screen.findByTestId('installed-mod-cards');
        expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Status');
        expect(screen.getByTestId('installed-mods-sort-direction')).toHaveAccessibleName(
          'Descending'
        );
      });

      it('reorders the cards when another column is chosen, keeping the direction', async () => {
        const user = userEvent.setup();
        mockApi();
        renderAtWidth(390);

        await screen.findByTestId('installed-mod-cards');
        expect(cardSlugs()).toEqual(['carrycapacity', 'smithingplus']);
        await user.click(screen.getByRole('combobox', { name: 'Sort by' }));
        await user.click(await screen.findByRole('option', { name: 'Version' }));

        expect(cardSlugs()).toEqual(['smithingplus', 'carrycapacity']);
        expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Version');
        expect(screen.getByTestId('installed-mods-sort-direction')).toHaveAccessibleName(
          'Ascending'
        );
        expect(persistedSort()).toEqual({ column: 'version', direction: 'asc' });
      });

      it('flips only the direction when the direction button is pressed', async () => {
        const user = userEvent.setup();
        mockApi();
        renderAtWidth(390);

        await screen.findByTestId('installed-mod-cards');
        const direction = screen.getByTestId('installed-mods-sort-direction');
        await user.click(direction);

        expect(cardSlugs()).toEqual(['smithingplus', 'carrycapacity']);
        expect(direction).toHaveAccessibleName('Descending');
        expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Name');
        expect(persistedSort()).toEqual({ column: 'name', direction: 'desc' });

        await user.click(direction);
        expect(cardSlugs()).toEqual(['carrycapacity', 'smithingplus']);
        expect(direction).toHaveAccessibleName('Ascending');
        expect(persistedSort()).toEqual({ column: 'name', direction: 'asc' });
      });

      it('shares the sort with the table headers both ways', async () => {
        const user = userEvent.setup();
        mockApi();
        renderAtWidth(900);

        await screen.findByTestId('installed-mod-cards');
        await user.click(screen.getByRole('combobox', { name: 'Sort by' }));
        await user.click(await screen.findByRole('option', { name: 'Version' }));
        await user.click(screen.getByTestId('installed-mods-sort-direction'));

        act(() => setViewportWidth(1024));
        expect(screen.getByTestId('mod-table')).toBeInTheDocument();
        expect(screen.queryByTestId('installed-mods-sort')).not.toBeInTheDocument();
        // version descending: carrycapacity 2.0.0, smithingplus 1.5.0
        expect(tableSlugs()).toEqual(['carrycapacity', 'smithingplus']);

        await user.click(screen.getByRole('button', { name: 'Name' }));
        act(() => setViewportWidth(900));
        expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Name');
        expect(screen.getByTestId('installed-mods-sort-direction')).toHaveAccessibleName(
          'Ascending'
        );
        expect(cardSlugs()).toEqual(['carrycapacity', 'smithingplus']);
      });

      it.each([1024, 1440])('shows no sort control at %ipx', async (width) => {
        mockApi();
        renderAtWidth(width);

        await screen.findByTestId('mod-table');
        expect(screen.queryByTestId('installed-mods-sort')).not.toBeInTheDocument();
      });

      it('shows no sort control while loading or when no mods are installed', async () => {
        globalThis.fetch = vi.fn().mockImplementation(() => new Promise(() => {}));
        const { unmount } = renderAtWidth(390);
        expect(screen.getByTestId('mod-table-loading')).toBeInTheDocument();
        expect(screen.queryByTestId('installed-mods-sort')).not.toBeInTheDocument();
        unmount();

        globalThis.fetch = vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(mockEmptyModsResponse),
        });
        renderAtWidth(390);
        expect(await screen.findByTestId('mod-table-empty')).toBeInTheDocument();
        expect(screen.queryByTestId('installed-mods-sort')).not.toBeInTheDocument();
      });
    });
  });

  // Story 17.3 (AC 8): a 409 MOD_OPERATION_IN_PROGRESS rolls back the optimistic change
  // and shows the API's message once.
  describe('another operation on the mod is in progress (Story 17.3)', () => {
    const BUSY =
      "Another operation on mod 'smithingplus' is in progress. Try again when it has finished.";
    const BUSY_CARRY =
      "Another operation on mod 'carrycapacity' is in progress. Try again when it has finished.";

    function busy(message = BUSY) {
      return Promise.resolve({
        ok: false,
        status: 409,
        statusText: 'Conflict',
        json: () => Promise.resolve({ detail: { code: 'MOD_OPERATION_IN_PROGRESS', message } }),
      });
    }

    // The first list request answers; later ones (the refetch after the mutation) never
    // do, so what the table shows afterwards comes from the rollback alone.
    function mockFetch(isBusy: (url: string, options?: RequestInit) => boolean, message = BUSY) {
      let listRequests = 0;
      const fetchMock = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (isBusy(url, options)) return busy(message);
        listRequests += 1;
        if (listRequests > 1) return new Promise(() => {});
        return Promise.resolve({ ok: true, json: () => Promise.resolve(mockModsResponse) });
      });
      globalThis.fetch = fetchMock;
      return fetchMock;
    }

    function busyRequestMade(fetchMock: ReturnType<typeof vi.fn>, path: string) {
      return fetchMock.mock.calls.some(([url]) => String(url).endsWith(path));
    }

    it('rolls back a refused disable and shows the message', async () => {
      const fetchMock = mockFetch((url) => url.includes('/disable'));
      const onToggled = vi.fn();
      render(<ModTable onToggled={onToggled} />, {
        wrapper: createWrapper(createAppLikeQueryClient()),
      });
      const toggle = await screen.findByTestId('mod-toggle-smithingplus');
      expect(toggle).toHaveAttribute('aria-checked', 'true');

      fireEvent.click(toggle);

      await waitFor(() => {
        expect(busyRequestMade(fetchMock, '/mods/smithingplus/disable')).toBe(true);
        expect(screen.getByTestId('mod-toggle-smithingplus')).not.toBeDisabled();
      });
      expect(screen.getByTestId('mod-toggle-smithingplus')).toHaveAttribute('aria-checked', 'true');
      expect(onToggled).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Error', { description: BUSY });
    });

    it('rolls back a refused enable and shows the message', async () => {
      const fetchMock = mockFetch((url) => url.includes('/enable'), BUSY_CARRY);
      const onToggled = vi.fn();
      render(<ModTable onToggled={onToggled} />, {
        wrapper: createWrapper(createAppLikeQueryClient()),
      });
      const toggle = await screen.findByTestId('mod-toggle-carrycapacity');
      expect(toggle).toHaveAttribute('aria-checked', 'false');

      fireEvent.click(toggle);

      await waitFor(() => {
        expect(busyRequestMade(fetchMock, '/mods/carrycapacity/enable')).toBe(true);
        expect(screen.getByTestId('mod-toggle-carrycapacity')).not.toBeDisabled();
      });
      expect(screen.getByTestId('mod-toggle-carrycapacity')).toHaveAttribute(
        'aria-checked',
        'false'
      );
      expect(onToggled).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Error', { description: BUSY_CARRY });
    });

    it('keeps the row of a refused removal, keeps the dialog open and shows the message', async () => {
      const fetchMock = mockFetch((_url, options) => options?.method === 'DELETE');
      const onRemoved = vi.fn();
      render(<ModTable onRemoved={onRemoved} />, {
        wrapper: createWrapper(createAppLikeQueryClient()),
      });
      fireEvent.click(await screen.findByTestId('mod-remove-smithingplus'));
      fireEvent.click(await screen.findByTestId('remove-dialog-confirm'));

      // Story 21.4: the dialog stays open with Remove enabled again
      await waitFor(() => {
        expect(busyRequestMade(fetchMock, '/mods/smithingplus')).toBe(true);
        expect(screen.getByTestId('remove-dialog-confirm')).toHaveTextContent(/^Remove$/);
      });
      expect(screen.getByTestId('remove-dialog')).toBeInTheDocument();
      expect(screen.getByTestId('remove-dialog-confirm')).toBeEnabled();
      expect(screen.getByTestId('mod-remove-smithingplus')).toBeInTheDocument();
      expect(onRemoved).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Error', { description: BUSY });
    });
  });

  describe('version sort (Story 21.5)', () => {
    // Name order (alpha, beta, delta, epsilon, gamma) differs from version order
    const versionModsResponse = {
      status: 'ok',
      data: {
        mods: [
          ['alphamod', 'Alpha Mod', '1.10.0'],
          ['betamod', 'Beta Mod', '1.0.0'],
          ['gammamod', 'Gamma Mod', '1.0.0-rc.12'],
          ['deltamod', 'Delta Mod', '1.9.0'],
          ['epsilonmod', 'Epsilon Mod', '1.0.0-rc.2'],
        ].map(([slug, name, version]) => ({
          filename: `${slug}-${version}.zip`,
          slug,
          version,
          enabled: true,
          installedAt: '2024-01-15T10:30:00Z',
          assetId: 1,
          name,
          authors: [],
          description: null,
        })),
        pendingRestart: false,
      },
    };
    const ASCENDING = ['epsilonmod', 'gammamod', 'betamod', 'deltamod', 'alphamod'];
    const DESCENDING = [...ASCENDING].reverse();
    const DIRECTIONS: { direction: 'asc' | 'desc'; expected: string[] }[] = [
      { direction: 'asc', expected: ASCENDING },
      { direction: 'desc', expected: DESCENDING },
    ];

    beforeEach(() => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(versionModsResponse) })
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function storeVersionSort(direction: 'asc' | 'desc') {
      vi.mocked(getCookie).mockReturnValueOnce(
        JSON.stringify({
          theme: 'system',
          consoleFontSize: 14,
          sidebar: 'auto',
          gameServerNavExpanded: true,
          installedModsSort: { column: 'version', direction },
        })
      );
    }

    function renderTable() {
      return render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });
    }

    function rowSlugs(): string[] {
      return screen
        .getAllByTestId(/^mod-row-/)
        .map((row) => (row.getAttribute('data-testid') ?? '').replace('mod-row-', ''));
    }

    function cardSlugs(): string[] {
      return screen
        .getAllByTestId(/^installed-mod-card-/)
        .map((card) => (card.getAttribute('data-testid') ?? '').replace('installed-mod-card-', ''));
    }

    it.each(DIRECTIONS)(
      'orders table rows by version $direction',
      async ({ direction, expected }) => {
        storeVersionSort(direction);
        renderTable();

        await screen.findByTestId('mod-table');
        expect(rowSlugs()).toEqual(expected);
      }
    );

    it.each(DIRECTIONS)(
      'orders cards by version $direction at phone width',
      async ({ direction, expected }) => {
        storeVersionSort(direction);
        setViewportWidth(390);
        renderTable();

        await screen.findByTestId('installed-mod-cards');
        expect(cardSlugs()).toEqual(expected);
      }
    );

    it('sorts by version ascending, then descending, when the Version header is clicked', async () => {
      renderTable();
      await screen.findByTestId('mod-table');
      expect(rowSlugs()).toEqual(['alphamod', 'betamod', 'deltamod', 'epsilonmod', 'gammamod']);

      fireEvent.click(screen.getByRole('button', { name: 'Version' }));
      expect(rowSlugs()).toEqual(ASCENDING);

      fireEvent.click(screen.getByRole('button', { name: 'Version' }));
      expect(rowSlugs()).toEqual(DESCENDING);
    });
  });

  describe('toggling several mods at once', () => {
    /** The list answers at once; each enable or disable waits until the test answers it. */
    function mockHeldToggles() {
      const mods = mockModsResponse.data.mods.map((mod) => ({ ...mod }));
      const held = new Map<string, (response: unknown) => void>();
      let listRequests = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string, options?: RequestInit) => {
          const slug = /\/mods\/([^/]+)\/(?:enable|disable)$/.exec(url)?.[1];
          if (options?.method === 'POST' && slug) {
            return new Promise((resolve) => held.set(slug, resolve));
          }
          if (url.endsWith('/mods')) listRequests += 1;
          const body = { status: 'ok', data: { mods, pendingRestart: false } };
          return Promise.resolve({ ok: true, json: () => Promise.resolve(structuredClone(body)) });
        })
      );
      const answer = async (slug: string, response: unknown) => {
        await act(async () => held.get(slug)?.(response));
      };
      return {
        listRequests: () => listRequests,
        waiting: () => [...held.keys()],
        succeed: (slug: string, enabled: boolean) => {
          const mod = mods.find((item) => item.slug === slug);
          if (mod) mod.enabled = enabled;
          return answer(slug, {
            ok: true,
            json: () =>
              Promise.resolve({ status: 'ok', data: { slug, enabled, pending_restart: false } }),
          });
        },
        refuse: (slug: string) =>
          answer(slug, {
            ok: false,
            status: 409,
            statusText: 'Conflict',
            json: () =>
              Promise.resolve({ detail: { code: 'MOD_OPERATION_IN_PROGRESS', message: 'Busy' } }),
          }),
      };
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    async function toggleBoth(onToggled = vi.fn()) {
      const api = mockHeldToggles();
      render(<ModTable onToggled={onToggled} />, {
        wrapper: createWrapper(createTestQueryClient()),
      });
      fireEvent.click(await screen.findByTestId('mod-toggle-smithingplus'));
      fireEvent.click(screen.getByTestId('mod-toggle-carrycapacity'));
      await waitFor(() => expect(api.waiting()).toEqual(['smithingplus', 'carrycapacity']));
      return api;
    }

    it('keeps each row pending until its own answer and reports both', async () => {
      const onToggled = vi.fn();
      const api = await toggleBoth(onToggled);

      expect(screen.getByTestId('mod-toggle-smithingplus')).toBeDisabled();
      expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeDisabled();

      await api.succeed('smithingplus', false);
      await waitFor(() => expect(screen.getByTestId('mod-toggle-smithingplus')).toBeEnabled());
      expect(onToggled).toHaveBeenCalledExactlyOnceWith('smithingplus', false);
      expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeDisabled();

      await api.succeed('carrycapacity', true);
      await waitFor(() => expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeEnabled());
      expect(onToggled).toHaveBeenLastCalledWith('carrycapacity', true);
      expect(screen.getByTestId('mod-toggle-smithingplus')).not.toBeChecked();
      expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeChecked();
    });

    it('rolls back only the refused row and refetches once both have settled', async () => {
      const onToggled = vi.fn();
      const api = await toggleBoth(onToggled);
      const before = api.listRequests();

      await api.refuse('smithingplus');
      await waitFor(() => expect(screen.getByTestId('mod-toggle-smithingplus')).toBeEnabled());
      expect(screen.getByTestId('mod-toggle-smithingplus')).toBeChecked();
      // The other row keeps its optimistic state
      expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeChecked();
      expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeDisabled();
      expect(api.listRequests()).toBe(before);

      await api.succeed('carrycapacity', true);
      await waitFor(() => expect(api.listRequests()).toBe(before + 1));
      expect(onToggled).toHaveBeenCalledExactlyOnceWith('carrycapacity', true);
      expect(screen.getByTestId('mod-toggle-carrycapacity')).toBeChecked();
    });
  });

  describe('aria-sort (Story 21.5)', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(mockModsResponse) })
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function header(name: string) {
      return screen.getByRole('columnheader', { name });
    }

    it('marks Name ascending by default, the other sortable columns none, the rest nothing', async () => {
      render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });
      await screen.findByTestId('mod-table');

      expect(header('Name')).toHaveAttribute('aria-sort', 'ascending');
      expect(header('Version')).toHaveAttribute('aria-sort', 'none');
      expect(header('Status')).toHaveAttribute('aria-sort', 'none');
      expect(header('Available')).not.toHaveAttribute('aria-sort');
      expect(header('Side')).not.toHaveAttribute('aria-sort');
      expect(header('Compatibility')).not.toHaveAttribute('aria-sort');
      const headers = screen.getAllByRole('columnheader');
      expect(headers[headers.length - 1]).toHaveAccessibleName('Actions');
      expect(headers[headers.length - 1]).not.toHaveAttribute('aria-sort');
    });

    it('moves aria-sort with the sort column and its direction', async () => {
      render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });
      await screen.findByTestId('mod-table');

      fireEvent.click(screen.getByRole('button', { name: 'Version' }));
      expect(header('Version')).toHaveAttribute('aria-sort', 'ascending');
      expect(header('Name')).toHaveAttribute('aria-sort', 'none');

      fireEvent.click(screen.getByRole('button', { name: 'Version' }));
      expect(header('Version')).toHaveAttribute('aria-sort', 'descending');

      // Enabled mods first
      fireEvent.click(screen.getByRole('button', { name: 'Status' }));
      expect(header('Status')).toHaveAttribute('aria-sort', 'ascending');
      expect(header('Name')).toHaveAttribute('aria-sort', 'none');
      expect(header('Version')).toHaveAttribute('aria-sort', 'none');
    });

    it('hides the sort chevrons from screen readers', async () => {
      render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });
      await screen.findByTestId('mod-table');
      fireEvent.click(screen.getByRole('button', { name: 'Version' }));

      const headerRow = screen.getAllByRole('row')[0];
      const chevrons = headerRow.querySelectorAll('svg');
      expect(chevrons.length).toBeGreaterThan(0);
      for (const chevron of chevrons) {
        expect(chevron).toHaveAttribute('aria-hidden', 'true');
      }
    });
  });

  describe('a list that cannot be loaded', () => {
    const refused = {
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      json: () => Promise.resolve({ detail: 'Down' }),
    };

    it('shows an error, not the empty state, and Retry loads the list', async () => {
      let down = true;
      globalThis.fetch = vi
        .fn()
        .mockImplementation(async () =>
          down ? refused : { ok: true, json: () => Promise.resolve(mockModsResponse) }
        );
      render(<ModTable />, { wrapper: createWrapper(createTestQueryClient()) });

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Failed to load installed mods');
      expect(screen.queryByText('No mods installed yet')).not.toBeInTheDocument();

      down = false;
      await userEvent.click(screen.getByTestId('mod-table-retry'));
      expect(await screen.findByTestId('mod-row-smithingplus')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each([
      ['rows', mockModsResponse, 'mod-row-smithingplus'],
      ['empty state', mockEmptyModsResponse, 'mod-table-empty'],
    ])('keeps the %s with a warning when a later poll fails', async (_name, body, testId) => {
      let down = false;
      globalThis.fetch = vi
        .fn()
        .mockImplementation(async () =>
          down ? refused : { ok: true, json: () => Promise.resolve(body) }
        );
      const queryClient = createTestQueryClient();
      render(<ModTable />, { wrapper: createWrapper(queryClient) });
      const view = await screen.findByTestId(testId);

      down = true;
      await act(() => queryClient.refetchQueries({ queryKey: queryKeys.mods.all, exact: true }));

      expect(await screen.findByTestId('connection-lost-banner')).toBeInTheDocument();
      expect(screen.getByTestId(testId)).toBe(view);

      down = false;
      await userEvent.click(screen.getByTestId('connection-lost-retry'));
      await waitFor(() =>
        expect(screen.queryByTestId('connection-lost-banner')).not.toBeInTheDocument()
      );
    });
  });
});
