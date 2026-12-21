import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  fetchBrowseMods,
  fetchGameVersions,
  fetchMods,
  lookupMod,
  installMod,
  enableMod,
  disableMod,
  removeMod,
  fetchModTags,
  fetchModUpdates,
  checkModUpdates,
  changeModVersion,
  applyAllModUpdates,
  fetchUnusedFiles,
  deleteUnusedFile,
  rescanMods,
  fetchModpackExportPreview,
  modpackExportQuery,
  downloadModpack,
} from './mods';
import type {
  ApiResponse,
  GameVersionsData,
  ModBrowseData,
  ModsListData,
  ModLookupData,
  ModInstallData,
  ModEnableDisableData,
  ModRemoveData,
  ModTagsData,
} from './types';

describe('fetchBrowseMods', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockBrowseResponse: ApiResponse<ModBrowseData> = {
    status: 'ok',
    data: {
      mods: [
        {
          slug: 'test-mod',
          modIds: ['test-mod'],
          urlalias: 'test-mod',
          assetId: 12345,
          name: 'Test Mod',
          author: 'TestAuthor',
          summary: 'A test mod',
          downloads: 1000,
          follows: 50,
          trendingPoints: 100,
          side: 'both',
          modType: 'mod',
          logoUrl: 'https://example.com/logo.png',
          tags: ['utility', 'tools'],
          lastReleased: '2024-01-15T10:00:00Z',
          hasReleaseForGameVersion: null,
        },
      ],
      pagination: {
        page: 1,
        pageSize: 20,
        totalItems: 100,
        totalPages: 5,
        hasNext: true,
        hasPrev: false,
      },
      gameVersion: null,
    },
  };

  it('calls the browse endpoint with no parameters', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/browse');
  });

  it('includes page parameter when provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ page: 2 });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/browse?page=2');
  });

  it('includes pageSize parameter when provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ pageSize: 50 });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/browse?page_size=50');
  });

  it('includes sort parameter when provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ sort: 'downloads' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/browse?sort=downloads');
  });

  it('combines multiple parameters correctly', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ page: 3, pageSize: 25, sort: 'trending' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('/api/v1alpha1/mods/browse?');
    expect(url).toContain('page=3');
    expect(url).toContain('page_size=25');
    expect(url).toContain('sort=trending');
  });

  it('sends search parameter to API', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ search: 'test' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('search=test');
  });

  it('trims search parameter before sending', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ search: '  farming  ' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('search=farming');
  });

  it('does not send empty search parameter', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ search: '   ' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).not.toContain('search');
  });

  it('returns the API response with mods and pagination', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await fetchBrowseMods();

    expect(result.status).toBe('ok');
    expect(result.data.mods).toHaveLength(1);
    expect(result.data.mods[0].slug).toBe('test-mod');
    expect(result.data.pagination.totalItems).toBe(100);
  });

  it('converts the game version fields from the wire format (Story 18.3)', async () => {
    const wire = {
      status: 'ok',
      data: {
        mods: [{ slug: 'test-mod', has_release_for_game_version: true }],
        pagination: { page: 1, page_size: 20, total_items: 1, total_pages: 1 },
        game_version: '1.22.7',
      },
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(wire),
    });

    const result = await fetchBrowseMods();

    expect(result.data.gameVersion).toBe('1.22.7');
    expect(result.data.mods[0].hasReleaseForGameVersion).toBe(true);
  });

  it('includes page=0 when explicitly set (API validates min value)', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    // page=0 is still sent - API will validate the min value
    await fetchBrowseMods({ page: 0 });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/browse?page=0');
  });

  // VSS-vth: Game version filter tests
  it('includes version parameter when provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ version: '1.21.3' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('version=1.21.3');
  });

  it('trims version parameter before sending', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ version: '  1.21.3  ' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('version=1.21.3');
    expect(url).not.toContain('version=++');
  });

  it('does not send empty version parameter', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ version: '   ' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).not.toContain('version');
  });

  it('combines version with other parameters', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ page: 2, version: '1.21.3', search: 'farming' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('page=2');
    expect(url).toContain('version=1.21.3');
    expect(url).toContain('search=farming');
  });

  // VSS-y7u: Server-side filter tests
  it('includes side parameter when provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ side: 'server' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('side=server');
  });

  it('includes modType parameter when provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ modType: 'mod' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('mod_type=mod');
  });

  it('includes tags parameter as comma-separated string', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ tags: ['farming', 'tools', 'utility'] });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('tags=farming%2Ctools%2Cutility');
  });

  it('handles single tag in array', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ tags: ['farming'] });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('tags=farming');
  });

  it('does not send tags parameter when empty array', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ tags: [] });

    const [url] = mockFetch.mock.calls[0];
    expect(url).not.toContain('tags');
  });

  it('sends the name sort to the API (Story 16.8)', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ sort: 'name', page: 2, pageSize: 20 });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(
      'http://localhost:8080/api/v1alpha1/mods/browse?page=2&page_size=20&sort=name'
    );
  });

  it('combines all filter types correctly', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({
      page: 2,
      pageSize: 50,
      sort: 'downloads',
      search: 'farming',
      version: '1.21.3',
      side: 'both',
      modType: 'mod',
      tags: ['farming', 'crops'],
    });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('page=2');
    expect(url).toContain('page_size=50');
    expect(url).toContain('sort=downloads');
    expect(url).toContain('search=farming');
    expect(url).toContain('version=1.21.3');
    expect(url).toContain('side=both');
    expect(url).toContain('mod_type=mod');
    expect(url).toContain('tags=farming%2Ccrops');
  });

  it('handles special characters in search parameter', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ search: 'mod & tool' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('search=mod+%26+tool');
  });

  it('handles special characters in version parameter', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockBrowseResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchBrowseMods({ version: '1.21.3-rc.1' });

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('version=1.21.3-rc.1');
  });
});

// VSS-vth: Game versions endpoint tests
describe('fetchGameVersions', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockVersionsResponse: ApiResponse<GameVersionsData> = {
    status: 'ok',
    data: {
      versions: ['1.21.3', '1.21.2', '1.21.1', '1.21.0', '1.20.0'],
    },
  };

  it('calls the gameversions endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockVersionsResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchGameVersions();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/gameversions');
  });

  it('returns the list of versions', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockVersionsResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await fetchGameVersions();

    expect(result.status).toBe('ok');
    expect(result.data.versions).toHaveLength(5);
    expect(result.data.versions[0]).toBe('1.21.3');
  });
});

// VSS-y7u: Mod tags endpoint tests
describe('fetchModTags', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockTagsResponse: ApiResponse<ModTagsData> = {
    status: 'ok',
    data: {
      tags: ['farming', 'tools', 'utility', 'decorative', 'magic'],
    },
  };

  it('calls the tags endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockTagsResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchModTags();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/tags');
  });

  it('returns the list of tags', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockTagsResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await fetchModTags();

    expect(result.status).toBe('ok');
    expect(result.data.tags).toHaveLength(5);
    expect(result.data.tags).toContain('farming');
    expect(result.data.tags).toContain('magic');
  });
});

describe('fetchMods', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockModsResponse: ApiResponse<ModsListData> = {
    status: 'ok',
    data: {
      mods: [
        {
          filename: 'testmod.zip',
          slug: 'testmod',
          version: '1.0.0',
          enabled: true,
          installedAt: '2026-01-15T10:00:00Z',
          assetId: 12345,
          name: 'Test Mod',
          authors: ['TestAuthor'],
          description: 'A test mod',
          side: 'Both',
          source: 'moddb',
          sourceUrl: null,
        },
      ],
      pendingRestart: false,
    },
  };

  it('calls the mods list endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockModsResponse),
    });
    globalThis.fetch = mockFetch;

    await fetchMods();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods');
  });

  it('returns the list of installed mods', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockModsResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await fetchMods();

    expect(result.status).toBe('ok');
    expect(result.data.mods).toHaveLength(1);
    expect(result.data.mods[0].slug).toBe('testmod');
    expect(result.data.mods[0].enabled).toBe(true);
    expect(result.data.pendingRestart).toBe(false);
  });
});

describe('lookupMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockLookupResponse: ApiResponse<ModLookupData> = {
    status: 'ok',
    data: {
      slug: 'testmod',
      urlalias: 'test-mod',
      assetId: 12345,
      name: 'Test Mod',
      author: 'TestAuthor',
      description: 'A comprehensive test mod',
      latestVersion: '1.0.0',
      installModId: 'testmod',
      downloads: 1000,
      follows: 50,
      side: 'Both',
      compatibility: {
        status: 'compatible',
        gameVersion: '1.21.3',
        modVersion: '1.0.0',
        message: 'Compatible with game version',
        latestSupportedGameVersion: '1.21.3',
      },
      logoUrl: 'https://example.com/logo.png',
      releases: [],
      tags: ['utility', 'tools'],
      homepageUrl: 'https://example.com',
      sourceUrl: 'https://github.com/example/testmod',
      created: '2024-01-01T00:00:00Z',
      lastReleased: '2024-01-15T10:00:00Z',
      screenshots: [],
      trailerUrl: null,
    },
  };

  it('calls the lookup endpoint with URL-encoded slug', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockLookupResponse),
    });
    globalThis.fetch = mockFetch;

    await lookupMod('testmod');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/lookup/testmod');
  });

  it('adds the release version as an encoded query parameter (Story 16.3)', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockLookupResponse),
    });
    globalThis.fetch = mockFetch;

    await lookupMod('testmod', '2.0.0-rc.1+build');

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe(
      'http://localhost:8080/api/v1alpha1/mods/lookup/testmod?version=2.0.0-rc.1%2Bbuild'
    );
  });

  it('URL-encodes special characters in slug', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockLookupResponse),
    });
    globalThis.fetch = mockFetch;

    await lookupMod('mod/with/slashes');

    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/lookup/mod%2Fwith%2Fslashes');
  });

  it('URL-encodes URLs with protocols', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockLookupResponse),
    });
    globalThis.fetch = mockFetch;

    await lookupMod('https://mods.vintagestory.at/testmod');

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('lookup/https%3A%2F%2Fmods.vintagestory.at%2Ftestmod');
  });

  it('returns mod details with compatibility information', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockLookupResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await lookupMod('testmod');

    expect(result.status).toBe('ok');
    expect(result.data.slug).toBe('testmod');
    expect(result.data.name).toBe('Test Mod');
    expect(result.data.compatibility.status).toBe('compatible');
  });

  it('maps screenshots and the trailer URL to camelCase (Story 18.1)', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            slug: 'testmod',
            screenshots: [
              {
                image_url: 'https://moddbcdn.vintagestory.at/a.png',
                thumbnail_url: 'https://moddbcdn.vintagestory.at/a_55_60.png',
                filename: 'a.png',
              },
            ],
            trailer_url: 'https://www.youtube-nocookie.com/embed/mJHZH_sThDM',
          },
        }),
    });
    globalThis.fetch = mockFetch;

    const result = await lookupMod('testmod');

    expect(result.data.screenshots).toEqual([
      {
        imageUrl: 'https://moddbcdn.vintagestory.at/a.png',
        thumbnailUrl: 'https://moddbcdn.vintagestory.at/a_55_60.png',
        filename: 'a.png',
      },
    ]);
    expect(result.data.trailerUrl).toBe('https://www.youtube-nocookie.com/embed/mJHZH_sThDM');
  });
});

describe('installMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockInstallResponse: ApiResponse<ModInstallData> = {
    status: 'ok',
    data: {
      slug: 'testmod',
      version: '1.0.0',
      filename: 'testmod-1.0.0.zip',
      compatibility: 'compatible',
      pendingRestart: true,
    },
  };

  it('calls the install endpoint with POST method', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockInstallResponse),
    });
    globalThis.fetch = mockFetch;

    await installMod('testmod');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods');
    expect(options.method).toBe('POST');
  });

  it('sends slug in request body', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockInstallResponse),
    });
    globalThis.fetch = mockFetch;

    await installMod('testmod');

    const [, options] = mockFetch.mock.calls[0];
    const body = JSON.parse(options.body);
    expect(body.slug).toBe('testmod');
  });

  it('sends no version key when no version is given (Story 17.2)', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockInstallResponse),
    });
    globalThis.fetch = mockFetch;

    await installMod('x');

    const [, options] = mockFetch.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ slug: 'x' });
  });

  it('sends version in request body when provided', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockInstallResponse),
    });
    globalThis.fetch = mockFetch;

    await installMod('testmod', '1.2.3');

    const [, options] = mockFetch.mock.calls[0];
    const body = JSON.parse(options.body);
    expect(body.slug).toBe('testmod');
    expect(body.version).toBe('1.2.3');
  });

  it('returns installation result', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockInstallResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await installMod('testmod');

    expect(result.status).toBe('ok');
    expect(result.data.slug).toBe('testmod');
    expect(result.data.compatibility).toBe('compatible');
    expect(result.data.pendingRestart).toBe(true);
  });
});

describe('enableMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockEnableResponse: ApiResponse<ModEnableDisableData> = {
    status: 'ok',
    data: {
      slug: 'testmod',
      enabled: true,
      pendingRestart: true,
    },
  };

  it('calls the enable endpoint with POST method', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockEnableResponse),
    });
    globalThis.fetch = mockFetch;

    await enableMod('testmod');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/testmod/enable');
    expect(options.method).toBe('POST');
  });

  it('URL-encodes special characters in slug', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockEnableResponse),
    });
    globalThis.fetch = mockFetch;

    await enableMod('mod-with-special@chars');

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('mods/mod-with-special%40chars/enable');
  });

  it('returns enable result with pending restart status', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockEnableResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await enableMod('testmod');

    expect(result.status).toBe('ok');
    expect(result.data.slug).toBe('testmod');
    expect(result.data.enabled).toBe(true);
    expect(result.data.pendingRestart).toBe(true);
  });
});

describe('disableMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockDisableResponse: ApiResponse<ModEnableDisableData> = {
    status: 'ok',
    data: {
      slug: 'testmod',
      enabled: false,
      pendingRestart: true,
    },
  };

  it('calls the disable endpoint with POST method', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockDisableResponse),
    });
    globalThis.fetch = mockFetch;

    await disableMod('testmod');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/testmod/disable');
    expect(options.method).toBe('POST');
  });

  it('URL-encodes special characters in slug', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockDisableResponse),
    });
    globalThis.fetch = mockFetch;

    await disableMod('mod/with/slashes');

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('mods/mod%2Fwith%2Fslashes/disable');
  });

  it('returns disable result with pending restart status', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockDisableResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await disableMod('testmod');

    expect(result.status).toBe('ok');
    expect(result.data.slug).toBe('testmod');
    expect(result.data.enabled).toBe(false);
    expect(result.data.pendingRestart).toBe(true);
  });
});

describe('removeMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const mockRemoveResponse: ApiResponse<ModRemoveData> = {
    status: 'ok',
    data: {
      slug: 'testmod',
      pendingRestart: true,
    },
  };

  it('calls the remove endpoint with DELETE method', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockRemoveResponse),
    });
    globalThis.fetch = mockFetch;

    await removeMod('testmod');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/testmod');
    expect(options.method).toBe('DELETE');
  });

  it('URL-encodes special characters in slug', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockRemoveResponse),
    });
    globalThis.fetch = mockFetch;

    await removeMod('mod with spaces');

    const [url] = mockFetch.mock.calls[0];
    expect(url).toContain('mods/mod%20with%20spaces');
  });

  it('returns remove result with pending restart status', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockRemoveResponse),
    });
    globalThis.fetch = mockFetch;

    const result = await removeMod('testmod');

    expect(result.status).toBe('ok');
    expect(result.data.slug).toBe('testmod');
    expect(result.data.pendingRestart).toBe(true);
  });
});

describe('mod update API', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const updatesBody = {
    status: 'ok',
    data: {
      game_version: '1.22.7',
      checked_at: '2026-11-09T00:00:00Z',
      update_count: 1,
      mods: [
        {
          slug: 'carryon',
          name: 'Carry On',
          installed_version: '1.14.1',
          status: 'update_available',
          offered_version: '1.14.3',
          offered_compatibility: 'compatible',
          offered_prerelease: false,
          reason: null,
          checked_at: '2026-11-09T00:00:00Z',
          error: null,
        },
      ],
    },
  };

  function mockOk(body: unknown) {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(body),
    });
    globalThis.fetch = mockFetch;
    return mockFetch;
  }

  it('fetchModUpdates reads the update status', async () => {
    const mockFetch = mockOk(updatesBody);

    const result = await fetchModUpdates();

    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/updates');
    expect(options.method ?? 'GET').toBe('GET');
    expect(result.data.updateCount).toBe(1);
    expect(result.data.mods[0].offeredVersion).toBe('1.14.3');
    expect(result.data.mods[0].installedVersion).toBe('1.14.1');
  });

  it('checkModUpdates posts to the check endpoint', async () => {
    const mockFetch = mockOk({
      ...updatesBody,
      data: { ...updatesBody.data, check: { checked: 1, failed: 0, failed_slugs: [] } },
    });

    const result = await checkModUpdates();

    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/updates/check');
    expect(options.method).toBe('POST');
    expect(result.data.check).toEqual({ checked: 1, failed: 0, failedSlugs: [] });
  });

  it('changeModVersion puts the version and confirm flag', async () => {
    const mockFetch = mockOk({
      status: 'ok',
      data: {
        slug: 'carryon',
        previous_version: '1.14.1',
        version: '1.14.3',
        filename: 'carryon_1.14.3.zip',
        compatibility: 'compatible',
        changed: true,
        pending_restart: false,
      },
    });

    const result = await changeModVersion('carry on', '1.14.3', true);

    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/carry%20on/version');
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body)).toEqual({ version: '1.14.3', confirm: true });
    expect(result.data.previousVersion).toBe('1.14.1');
    expect(result.data.pendingRestart).toBe(false);
  });

  it('changeModVersion sends confirm false by default', async () => {
    const mockFetch = mockOk({ status: 'ok', data: {} });

    await changeModVersion('carryon', '1.14.3');

    const [, options] = mockFetch.mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ version: '1.14.3', confirm: false });
  });

  it('applyAllModUpdates posts to the apply-all endpoint', async () => {
    const mockFetch = mockOk({
      status: 'ok',
      data: {
        results: [
          {
            slug: 'carryon',
            name: 'Carry On',
            from_version: '1.14.1',
            to_version: '1.14.3',
            outcome: 'updated',
            reasons: [],
            error: null,
          },
        ],
        updated: 1,
        skipped: 0,
        failed: 0,
        pending_restart: true,
      },
    });

    const result = await applyAllModUpdates();

    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/updates/apply-all');
    expect(options.method).toBe('POST');
    expect(result.data.results[0].fromVersion).toBe('1.14.1');
    expect(result.data.pendingRestart).toBe(true);
  });
});

describe('unused files and rescan (Story 24.6)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function mockOk(body: unknown) {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(body) });
    globalThis.fetch = mockFetch;
    return mockFetch;
  }

  it('fetchUnusedFiles reads the listing in camelCase', async () => {
    const mockFetch = mockOk({
      status: 'ok',
      data: {
        files: [
          {
            name: 'a.zip',
            size_bytes: 10,
            modified_at: '2026-11-01T00:00:00Z',
            reason: 'duplicate_mod_id',
            installed_as: 'b.zip',
          },
        ],
      },
    });

    const result = await fetchUnusedFiles();

    expect(mockFetch.mock.calls[0][0]).toBe('http://localhost:8080/api/v1alpha1/mods/unused-files');
    expect(result.data.files[0]).toEqual({
      name: 'a.zip',
      sizeBytes: 10,
      modifiedAt: '2026-11-01T00:00:00Z',
      reason: 'duplicate_mod_id',
      installedAs: 'b.zip',
    });
  });

  it('deleteUnusedFile sends DELETE with the name encoded', async () => {
    const mockFetch = mockOk({
      status: 'ok',
      data: { name: 'my file#1.bak', pending_restart: false },
    });

    await deleteUnusedFile('my file#1.bak');

    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/unused-files/my%20file%231.bak');
    expect(options.method).toBe('DELETE');
  });

  it('rescanMods posts and reads the summary', async () => {
    const mockFetch = mockOk({
      status: 'ok',
      data: { added: 1, removed: 0, skipped: 2, pending_restart: true },
    });

    const result = await rescanMods();

    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/rescan');
    expect(options.method).toBe('POST');
    expect(result.data).toEqual({ added: 1, removed: 0, skipped: 2, pendingRestart: true });
  });
});

// Story 34.5, on Story 34.1's API
describe('modpack export', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('reads the preview of a variant in camelCase', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            variant: 'server',
            name: 'World (Server)',
            file_name: 'World (Server).json',
            game_version: '1.22.7',
            mods: [],
            left_out: [],
            client_only: [],
            config_files: [{ key: 'a/b.json', size: 3 }],
            config_files_skipped: [],
            config_files_truncated: false,
            can_include_configs: true,
            bookmark: { available: false, host: null, name: null, port: null, reason: 'r' },
          },
        }),
    });
    globalThis.fetch = fetchMock;

    const response = await fetchModpackExportPreview('server');

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:8080/api/v1alpha1/mods/modpack/preview-export?variant=server'
    );
    expect(response.data.fileName).toBe('World (Server).json');
    expect(response.data.canIncludeConfigs).toBe(true);
    expect(response.data.configFiles).toEqual([{ key: 'a/b.json', size: 3 }]);
  });

  it('repeats configs and adds bookmark only when chosen', () => {
    expect(modpackExportQuery({ variant: 'all', configs: [], bookmark: false })).toBe(
      'variant=all'
    );
    expect(
      modpackExportQuery({ variant: 'server', configs: ['a.json', 'sub/b c.json'], bookmark: true })
    ).toBe('variant=server&configs=a.json&configs=sub%2Fb+c.json&bookmark=true');
  });

  it("downloads the file with the server's name and the left-out count", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{}', {
        status: 200,
        headers: {
          'Content-Disposition': `attachment; filename="Caf_.json"; filename*=UTF-8''Caf%C3%A9.json`,
          'X-Modpack-Left-Out-Count': '2',
        },
      })
    );
    globalThis.fetch = fetchMock;

    const download = await downloadModpack({ variant: 'all', configs: ['x.json'], bookmark: true });

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:8080/api/v1alpha1/mods/modpack?variant=all&configs=x.json&bookmark=true'
    );
    expect(download.fileName).toBe('Café.json');
    expect(download.leftOutCount).toBe(2);
    expect(await download.blob.text()).toBe('{}');
  });

  it('falls back to the given name and 0 without the headers', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));

    const download = await downloadModpack(
      { variant: 'all', configs: [], bookmark: false },
      'World.json'
    );

    expect(download.fileName).toBe('World.json');
    expect(download.leftOutCount).toBe(0);
  });
});
