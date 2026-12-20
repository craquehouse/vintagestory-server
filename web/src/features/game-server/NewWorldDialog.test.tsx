/**
 * Story 31.4: the New world dialog (Epic 31 ADR-7 decision 4).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { queryKeys } from '@/api/query-keys';
import type { ServerState, World } from '@/api/types';
import { refusal, twoWorlds, world, worldsResponse } from '../../../tests/worlds';
import {
  rawWorldOptions,
  unavailableWorldOptions,
  worldOptionsData,
} from '../../../tests/world-options';
import {
  heightConflict,
  rawRecommendations,
  recommendationsData,
  stormlessMod,
  terraPrety,
} from '../../../tests/worldgen-recommendations';
import { PACK, emptyPreview, gate, heldFile, ok, packFile } from '../../../tests/modpack';
import { NEW_WORLD_GENERATION_NOTE, NewWorldDialog } from './NewWorldDialog';
import {
  OVERRIDE_ERROR_HINT,
  RECOMMENDATIONS_FAILED,
  RECOMMENDATIONS_LOADING,
} from './world-recommendations';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

let state: ServerState;
let posts: unknown[];
let createAnswer: () => unknown;
/** Story 32.5: the world options answer (unavailable unless a test says otherwise) */
let optionsAnswer: () => unknown;
/** Story 33.3: the recommendations answer (none unless a test says otherwise), and the asks */
let recsAnswer: (url: string) => unknown;
let recsUrls: string[];
/** Story 34.6: the modpack preview's answer, and the asks */
let previewAnswer: () => unknown;
let previewUrls: string[];

const recsOk = (data = recommendationsData([])) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ status: 'ok', data: rawRecommendations(data) }),
});

const optionsOk = (data = worldOptionsData()) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ status: 'ok', data: rawWorldOptions(data) }),
});

const WORLDS: World[] = [
  ...twoWorlds(),
  world({ id: 'third', name: 'Third' }),
  world({ id: 'busy', name: 'Busy', state: 'creating' }),
  world({ id: 'broken', name: 'Broken', state: 'failed', error: 'copy_failed' }),
];

function renderDialog(worlds: World[] = WORLDS) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/worldgen-recommendations')) {
        recsUrls.push(url);
        return Promise.resolve(recsAnswer(url));
      }
      if (url.includes('/mods/modpack/preview')) {
        previewUrls.push(url);
        return Promise.resolve(previewAnswer());
      }
      if (url.endsWith('/worlds') && init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return Promise.resolve(createAnswer());
      }
      if (url.endsWith('/worlds')) return Promise.resolve(worldsResponse(worlds));
      if (url.endsWith('/world-options')) return Promise.resolve(optionsAnswer());
      if (url.endsWith('/server/status')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: { state, version: '1.22.7' } }),
        });
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    })
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(queryKeys.server.status, { status: 'ok', data: { state } });
  const onOpenChange = vi.fn();
  const dialog = (list: World[]) => (
    <QueryClientProvider client={queryClient}>
      <NewWorldDialog open onOpenChange={onOpenChange} worlds={list} />
    </QueryClientProvider>
  );
  const { rerender } = render(dialog(worlds));
  /** Renders the dialog again with another worlds list (another active world, say) */
  const showWorlds = (list: World[]) => rerender(dialog(list));
  return { onOpenChange, queryClient, showWorlds };
}

/**
 * Waits for the dialog's reads (the worlds, the world options) to answer, so a test that
 * checks only what renders first does not end with an update outside act (Story 32.5 review).
 */
async function settled(queryClient: QueryClient) {
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
}
const nameField = () => screen.getByLabelText('Name');
const createButton = () => screen.getByTestId('new-world-create');

const heightInput = () => screen.getByRole('spinbutton', { name: 'World height' });

/**
 * Opens a select from the keyboard: under jsdom a click does not open one inside a dialog.
 * The focus is inside act: it blurs the field focused before (the Name field marks itself
 * touched on blur), and that update outside act warned (Story 33.3 third review).
 */
async function openSelect(user: ReturnType<typeof userEvent.setup>, field: string) {
  act(() => screen.getByRole('combobox', { name: field }).focus());
  await user.keyboard('{Enter}');
}

async function pick(user: ReturnType<typeof userEvent.setup>, field: string, item: string) {
  await openSelect(user, field);
  await user.click(await screen.findByTestId(item));
}

describe('NewWorldDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
    state = 'installed';
    posts = [];
    optionsAnswer = () => optionsOk(unavailableWorldOptions());
    recsAnswer = () => recsOk();
    recsUrls = [];
    previewAnswer = () => ok(emptyPreview());
    previewUrls = [];
    createAnswer = () =>
      worldsResponse([...twoWorlds(), world({ id: 'new', name: 'New', state: 'creating' })], {
        world_id: 'new',
      });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says what every new world gets', async () => {
    const user = userEvent.setup();
    renderDialog();
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'New worlds have the whitelist on, and their server name ends in " - its name" so players can see which world they joined.'
    );
    await user.type(nameField(), 'Spring');
    expect(screen.getByRole('dialog')).toHaveTextContent('their server name ends in " - Spring"');
  });

  describe('fields per kind', () => {
    it('Blank: name, seed and players; no source, no ModConfig', async () => {
      const { queryClient } = renderDialog();
      await settled(queryClient);
      expect(screen.getByRole('radio', { name: 'Blank' })).toBeChecked();
      expect(screen.getByRole('group', { name: 'Start from' })).toBeInTheDocument();
      expect(screen.getByLabelText('Seed')).toHaveAccessibleDescription(
        'Leave empty for a random seed'
      );
      expect(
        screen.getByRole('combobox', { name: 'Copy whitelist, bans and roles from…' })
      ).toHaveTextContent('None');
      expect(
        screen.getByRole('combobox', { name: 'Copy whitelist, bans and roles from…' })
      ).toHaveAccessibleDescription("Without this, the new world's whitelist is on and empty.");
      expect(screen.queryByRole('combobox', { name: 'Source world' })).not.toBeInTheDocument();
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    });

    it('Mods: source (the active world), seed, ModConfig on, players', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      expect(screen.getByRole('combobox', { name: 'Source world' })).toHaveTextContent(
        'Main world'
      );
      expect(screen.getByLabelText('Seed')).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Copy mod settings (ModConfig)' })).toBeChecked();
      expect(
        screen.getByRole('combobox', { name: 'Copy whitelist, bans and roles from…' })
      ).toBeInTheDocument();
    });

    it('Copy: the source (the primary) only', async () => {
      const user = userEvent.setup();
      renderDialog(twoWorlds('test'));
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      expect(screen.getByRole('combobox', { name: 'Source world' })).toHaveTextContent(
        'Main world'
      );
      expect(screen.queryByLabelText('Seed')).not.toBeInTheDocument();
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('combobox', { name: 'Copy whitelist, bans and roles from…' })
      ).not.toBeInTheDocument();
    });

    it('lists only ready worlds as sources', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await openSelect(user, 'Source world');
      const options = (await screen.findAllByRole('option')).map((o) => o.textContent);
      expect(options).toEqual(['Main world', 'Test world', 'Third']);
    });
  });

  describe('the running world', () => {
    it('cannot be copied while the game runs', async () => {
      state = 'running';
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));

      // The primary is the running world, so nothing is picked
      const source = screen.getByRole('combobox', { name: 'Source world' });
      expect(source).toHaveTextContent('Pick a world');
      expect(source).toHaveAccessibleDescription('A full copy needs a stopped world.');
      expect(createButton()).toBeDisabled();
      await openSelect(user, 'Source world');
      const running = await screen.findByTestId('new-world-source-main');
      expect(running).toHaveTextContent('Main world (running)');
      expect(running).toHaveAttribute('aria-disabled', 'true');
      await user.click(screen.getByTestId('new-world-source-test'));
      expect(source).toHaveTextContent('Test world');
    });

    it('can give its mods while the game runs', async () => {
      state = 'running';
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      expect(screen.getByRole('combobox', { name: 'Source world' })).toHaveTextContent(
        'Main world'
      );
      expect(screen.queryByTestId('new-world-source-note')).not.toBeInTheDocument();
      await user.type(nameField(), 'Spring');
      expect(createButton()).toBeEnabled();
    });

    it('can be copied when the game is stopped', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      expect(screen.getByRole('combobox', { name: 'Source world' })).toHaveTextContent(
        'Main world'
      );
      expect(screen.queryByTestId('new-world-source-note')).not.toBeInTheDocument();
    });
  });

  describe('the name', () => {
    it('is required', async () => {
      const user = userEvent.setup();
      renderDialog();
      expect(createButton()).toBeDisabled();
      await user.type(nameField(), '   ');
      expect(createButton()).toBeDisabled();
      expect(screen.getByTestId('new-world-name-problem')).toHaveTextContent('Enter a name.');
    });

    it('is at most 64 characters', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'A'.repeat(65));
      expect(createButton()).toBeDisabled();
      expect(nameField()).toHaveAccessibleDescription('At most 64 characters.');
      await user.type(nameField(), '{Backspace}');
      expect(createButton()).toBeEnabled();
    });

    it("must not be another world's, ignoring case", async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'test WORLD');
      expect(createButton()).toBeDisabled();
      expect(nameField()).toHaveAccessibleDescription('Another world has this name.');
    });
  });

  describe('the request', () => {
    it('creates a blank world with its name alone, and closes', async () => {
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();
      await user.type(nameField(), '  Spring  ');
      await user.click(createButton());

      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(posts).toEqual([{ name: 'Spring', start_from: 'blank' }]);
      expect(toast.success).toHaveBeenCalledWith('Creating world "Spring"');
    });

    it('creates a blank world with a seed and the players of another', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.type(screen.getByLabelText('Seed'), ' 1234 ');
      await pick(user, 'Copy whitelist, bans and roles from…', 'new-world-players-main');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Spring',
        start_from: 'blank',
        seed: '1234',
        copy_players_from: 'main',
      });
    });

    it('creates a mods world from another source, without ModConfig', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await pick(user, 'Source world', 'new-world-source-third');
      await user.click(screen.getByRole('switch', { name: 'Copy mod settings (ModConfig)' }));
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Spring',
        start_from: 'mods',
        source: 'third',
        copy_mod_config: false,
      });
    });

    it('creates a mods world with a seed, ModConfig and the players', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.type(screen.getByLabelText('Seed'), 'abc');
      await pick(user, 'Copy whitelist, bans and roles from…', 'new-world-players-test');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Spring',
        start_from: 'mods',
        source: 'main',
        seed: 'abc',
        copy_mod_config: true,
        copy_players_from: 'test',
      });
    });

    it('creates a copy with its source alone, after other kinds were filled in', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.type(screen.getByLabelText('Seed'), 'abc');
      await pick(user, 'Copy whitelist, bans and roles from…', 'new-world-players-test');
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      await pick(user, 'Source world', 'new-world-source-test');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Spring', start_from: 'copy', source: 'test' });
    });

    it('chooses None again to copy no players', async () => {
      const user = userEvent.setup();
      const { onOpenChange, queryClient } = renderDialog();
      await settled(queryClient);
      await user.type(nameField(), 'Spring');
      await pick(user, 'Copy whitelist, bans and roles from…', 'new-world-players-main');
      await pick(user, 'Copy whitelist, bans and roles from…', 'new-world-players-none');
      await user.click(createButton());

      // Until the dialog closes, so the request's answer lands inside the test
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(posts).toEqual([{ name: 'Spring', start_from: 'blank' }]);
    });
  });

  it.each([
    ['WORLD_NAME_TAKEN', 409, "Another world is already named 'Spring'"],
    ['WORLD_BUSY', 409, 'A world is being created; try again when it is done'],
    ['WORLD_SOURCE_RUNNING', 409, 'Stop the game server to make a full copy of the world it runs'],
    [
      'WORLD_SAVE_OUTSIDE',
      409,
      "The source world's save (WorldConfig.SaveFileLocation) is outside its folder, so it cannot be copied; use a world whose save is in its own folder",
    ],
    ['WORLD_DISK_SPACE', 409, 'The new world needs 2048 MiB with a 1 GiB margin; 900 MiB is free'],
    ['WORLDS_WRITE_FAILED', 500, 'The worlds list could not be saved; nothing was changed'],
  ])('shows %s in the dialog and keeps the form', async (code, status, message) => {
    createAnswer = () => refusal(status, code, message);
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog();
    await user.type(nameField(), 'Spring');
    await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
    await user.type(screen.getByLabelText('Seed'), 'abc');
    await user.click(createButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(nameField()).toHaveValue('Spring');
    expect(screen.getByRole('radio', { name: 'Mods from…' })).toBeChecked();
    expect(screen.getByLabelText('Seed')).toHaveValue('abc');
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(createButton()).not.toHaveAttribute('aria-disabled', 'true'));
  });

  // Story 32.5 (Epic 32 ADR-5 decision 1)
  describe('World generation', () => {
    const section = () => screen.queryByRole('button', { name: 'World generation' });

    it('is offered, closed, for Blank and Mods from…, and not for Copy of…', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      expect(await screen.findByRole('button', { name: 'World generation' })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      expect(section()).toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      expect(section()).not.toBeInTheDocument();
    });

    it("says what it starts from, and that a play style resets the game's other options", async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      const note = screen.getByTestId('world-generation-note');
      expect(note).toHaveTextContent(NEW_WORLD_GENERATION_NOTE);
      expect(note).toHaveTextContent(
        "Starts from the primary world's settings. Only what you change here, the height included, is written to the new world's config, except that choosing a play style, or its defaults, also sets the game's other options to that play style's."
      );
    });

    it('creates a world with the play style and options chosen', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await pick(user, 'Play style', 'world-generation-play-style-exploration');
      await user.click(screen.getByRole('switch', { name: 'Gravity' }));
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Spring',
        start_from: 'blank',
        play_style: 'exploration',
        world_options: { allowFallingBlocks: true },
      });
    });

    it('sends neither field when nothing was chosen', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Spring',
        start_from: 'mods',
        source: 'main',
        copy_mod_config: true,
      });
    });

    it('sends no option chosen before switching to Copy of…', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(screen.getByRole('switch', { name: 'Gravity' }));
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Spring', start_from: 'copy', source: 'main' });
    });

    it('is not shown when the options cannot be read, and a seed still works', async () => {
      optionsAnswer = () => refusal(500, 'INTERNAL_ERROR', 'Broken');
      const user = userEvent.setup();
      const { queryClient } = renderDialog();
      await user.type(nameField(), 'Spring');
      await user.type(screen.getByLabelText('Seed'), '42');
      await settled(queryClient);
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Spring', start_from: 'blank', seed: '42' });
      expect(section()).not.toBeInTheDocument();
    });

    // Story 33.3: the height needs no game
    it('offers only the height when the options are not available, and a seed still works', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.type(screen.getByLabelText('Seed'), '42');
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      expect(heightInput()).toHaveValue(256);
      expect(screen.queryByRole('combobox', { name: 'Play style' })).not.toBeInTheDocument();
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Spring', start_from: 'blank', seed: '42' });
    });

    it('shows WORLD_OPTION_INVALID in the dialog', async () => {
      optionsAnswer = () => optionsOk();
      createAnswer = () =>
        refusal(422, 'WORLD_OPTION_INVALID', "The game offers no option 'gone'", {
          field: 'world_options.gone',
        });
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(screen.getByRole('switch', { name: 'Gravity' }));
      await user.click(createButton());

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "The game offers no option 'gone'"
      );
      expect(screen.getByRole('switch', { name: 'Gravity' })).not.toBeChecked();
    });
  });

  // Story 33.3 (Epic 33 ADR-5 decisions 1 and 2)
  describe('World height', () => {
    async function openSection(user: ReturnType<typeof userEvent.setup>) {
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
    }

    async function setHeight(user: ReturnType<typeof userEvent.setup>, text: string) {
      await user.clear(heightInput());
      await user.type(heightInput(), text);
    }

    it("starts from the primary's height and sends none unchanged", async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await openSection(user);
      expect(heightInput()).toHaveValue(256);
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Spring', start_from: 'blank' });
    });

    it.each([
      ['Blank', { name: 'Spring', start_from: 'blank', map_size_y: 448 }],
      [
        'Mods from…',
        {
          name: 'Spring',
          start_from: 'mods',
          source: 'main',
          copy_mod_config: true,
          map_size_y: 448,
        },
      ],
    ])('creates a %s world with a changed height, warning as the game does', async (kind, body) => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await user.click(screen.getByRole('radio', { name: kind }));
      await openSection(user);
      await setHeight(user, '448');
      expect(screen.getByTestId('world-height-warning')).toHaveTextContent(
        "The recommended world height for survival is 256 blocks, you've selected 448."
      );
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual(body);
    });

    it('sends a height without the game installed', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await openSection(user);
      await setHeight(user, '512');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Spring', start_from: 'blank', map_size_y: 512 });
    });

    it('blocks Create on a height the API would refuse, until it is fixed', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await openSection(user);
      await setHeight(user, '300');
      expect(createButton()).toBeDisabled();
      expect(screen.getByTestId('world-height-problem')).toBeInTheDocument();
      await setHeight(user, '320');
      expect(createButton()).toBeEnabled();
    });

    it("shows a primary's non-standard height as it is, open, and blocks Create", async () => {
      const base = worldOptionsData();
      optionsAnswer = () =>
        optionsOk(worldOptionsData({ primary: { ...base.primary, mapSizeY: 300 } }));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      expect(await screen.findByRole('spinbutton', { name: 'World height' })).toHaveValue(300);
      expect(createButton()).toBeDisabled();
      // A copy keeps its source's config: the primary's height does not block it
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      expect(createButton()).toBeEnabled();
    });

    it('sends no height chosen before switching to Copy of…', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Spring');
      await openSection(user);
      await setHeight(user, '448');
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Spring', start_from: 'copy', source: 'main' });
    });
  });

  // Story 33.3 (Epic 33 ADR-5 decision 3, ADR-2 decision 6)
  describe('recommended settings', () => {
    const toggle = () => screen.getByRole('button', { name: 'World generation' });

    it('asks with the source world for Mods from…, and not for Blank or Copy of…', async () => {
      const user = userEvent.setup();
      const { queryClient } = renderDialog();
      await settled(queryClient);
      expect(recsUrls).toEqual([]);
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await waitFor(() =>
        expect(recsUrls).toEqual(['/api/v1alpha1/worldgen-recommendations?world=main'])
      );
      await pick(user, 'Source world', 'new-world-source-third');
      await waitFor(() =>
        expect(recsUrls).toContain('/api/v1alpha1/worldgen-recommendations?world=third')
      );
      await user.click(screen.getByRole('radio', { name: 'Copy of…' }));
      await user.click(screen.getByRole('radio', { name: 'Blank' }));
      await settled(queryClient);
      expect(recsUrls).toHaveLength(2);
    });

    it('shows Terra Prety, fills nothing without Apply, and Apply fills the editable height', async () => {
      recsAnswer = () => recsOk(recommendationsData([terraPrety()]));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Tall');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      expect(await screen.findByTestId('world-generation-recommended-hint')).toHaveTextContent(
        'Recommended settings from Terra Prety'
      );
      await user.click(toggle());
      const card = screen.getByTestId('recommendation-terraprety');
      expect(card).toHaveTextContent('Recommended by Terra Prety');
      expect(card).toHaveTextContent('Height 448');
      expect(within(card).getByRole('link')).toHaveAttribute(
        'href',
        'https://mods.vintagestory.at/terraprety'
      );
      expect(screen.getByTestId('recommendation-ignored')).toHaveTextContent('Not applied');
      // Nothing is filled until Apply
      expect(heightInput()).toHaveValue(256);

      await user.click(screen.getByRole('button', { name: "Apply Terra Prety's settings" }));
      expect(heightInput()).toHaveValue(448);
      expect(screen.getByTestId('world-height-warning')).toHaveTextContent("you've selected 448.");
      expect(screen.getByTestId('world-height-recommended-by')).toHaveTextContent(
        'Recommended by Terra Prety'
      );
      expect(heightInput()).toBeEnabled();
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Tall',
        start_from: 'mods',
        source: 'main',
        copy_mod_config: true,
        map_size_y: 448,
      });
    });

    it('sends no recommendation that was not applied', async () => {
      recsAnswer = () => recsOk(recommendationsData([terraPrety()]));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Plain');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await screen.findByTestId('world-generation-recommended-hint');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).not.toHaveProperty('map_size_y');
    });

    it('applies the options too when the game knows them, and they stay editable', async () => {
      optionsAnswer = () => optionsOk();
      recsAnswer = () => recsOk(recommendationsData([stormlessMod()]));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Calm');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(await screen.findByRole('button', { name: "Apply Stormless's settings" }));
      expect(heightInput()).toHaveValue(384);
      expect(screen.getByRole('combobox', { name: 'Temporal storms' })).toHaveTextContent('Off');
      // Edited after Apply
      await pick(user, 'Days per month', 'world-option-daysPerMonth-9');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Calm',
        start_from: 'mods',
        source: 'main',
        copy_mod_config: true,
        world_options: { daysPerMonth: '9', temporalStorms: 'off' },
        map_size_y: 384,
      });
    });

    it('shows conflicts under a warning and applies the mod chosen', async () => {
      recsAnswer = () =>
        recsOk(
          recommendationsData([terraPrety(), stormlessMod()], { conflicts: [heightConflict()] })
        );
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Either');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      expect(await screen.findByTestId('recommendation-conflict')).toHaveTextContent(
        'Height: 448 (Terra Prety), 384 (Stormless)'
      );
      expect(heightInput()).toHaveValue(256);
      await user.click(screen.getByRole('button', { name: "Apply Stormless's settings" }));
      expect(heightInput()).toHaveValue(384);
      await user.click(screen.getByRole('button', { name: "Apply Terra Prety's settings" }));
      expect(heightInput()).toHaveValue(448);
      // Typing over it drops "Recommended by"
      await user.clear(heightInput());
      await user.type(heightInput(), '480');
      expect(screen.queryByTestId('world-height-recommended-by')).not.toBeInTheDocument();
    });
  });

  // Story 33.3 review: what Apply set belongs to the source world it came from
  describe('leaving the source world after Apply', () => {
    const toggle = () => screen.getByRole('button', { name: 'World generation' });

    it('undoes the height and options when another source world is picked', async () => {
      optionsAnswer = () => optionsOk();
      // The main world has Stormless; the third has no worldgen mod
      recsAnswer = (url) =>
        recsOk(recommendationsData(url.endsWith('world=main') ? [stormlessMod()] : []));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Calm');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(await screen.findByRole('button', { name: "Apply Stormless's settings" }));
      expect(heightInput()).toHaveValue(384);
      expect(screen.getByRole('combobox', { name: 'Temporal storms' })).toHaveTextContent('Off');

      await pick(user, 'Source world', 'new-world-source-third');
      expect(heightInput()).toHaveValue(256);
      expect(screen.queryByTestId('world-height-recommended-by')).not.toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Temporal storms' })).toHaveTextContent(
        'Every few days'
      );
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('12 days');
      await waitFor(() =>
        expect(screen.queryByTestId('recommendation-stormless')).not.toBeInTheDocument()
      );
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Calm',
        start_from: 'mods',
        source: 'third',
        copy_mod_config: true,
      });
    });

    it('undoes the height when switching to Blank, and keeps one typed after Apply', async () => {
      recsAnswer = () => recsOk(recommendationsData([terraPrety()]));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Flat');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await screen.findByTestId('world-generation-recommended-hint');
      await user.click(toggle());
      await user.click(screen.getByRole('button', { name: "Apply Terra Prety's settings" }));
      expect(heightInput()).toHaveValue(448);

      await user.click(screen.getByRole('radio', { name: 'Blank' }));
      expect(heightInput()).toHaveValue(256);
      expect(screen.queryByTestId('world-height-recommended-by')).not.toBeInTheDocument();
      expect(screen.queryByTestId('worldgen-recommendations')).not.toBeInTheDocument();

      // Typed over after Apply: the Admin's own height stays
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: "Apply Terra Prety's settings" }));
      await user.clear(heightInput());
      await user.type(heightInput(), '480');
      await user.click(screen.getByRole('radio', { name: 'Blank' }));
      expect(heightInput()).toHaveValue(480);
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({ name: 'Flat', start_from: 'blank', map_size_y: 480 });
    });

    // Second review: an Apply after a play style change was left applied
    it('undoes an option applied after choosing a play style, and keeps the play style', async () => {
      optionsAnswer = () => optionsOk();
      recsAnswer = () => recsOk(recommendationsData([terraPrety(), stormlessMod()]));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Restyled');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(await screen.findByRole('button', { name: "Apply Terra Prety's settings" }));
      await pick(user, 'Play style', 'world-generation-play-style-exploration');
      await user.click(screen.getByRole('button', { name: "Apply Stormless's settings" }));
      expect(heightInput()).toHaveValue(384);
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('3 days');

      await user.click(screen.getByRole('radio', { name: 'Blank' }));
      expect(heightInput()).toHaveValue(256);
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('9 days');
      expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveTextContent('Exploration');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Restyled',
        start_from: 'blank',
        play_style: 'exploration',
      });
    });

    // Third review: a play style round trip made the Admin's own value look applied
    it('keeps an option the Admin set after a round trip through another play style', async () => {
      optionsAnswer = () => optionsOk();
      recsAnswer = () => recsOk(recommendationsData([stormlessMod()]));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Roundtrip');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await pick(user, 'Play style', 'world-generation-play-style-exploration');
      await user.click(await screen.findByRole('button', { name: "Apply Stormless's settings" }));
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('3 days');

      await pick(user, 'Play style', 'world-generation-play-style-surviveandbuild');
      await pick(user, 'Play style', 'world-generation-play-style-exploration');
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('9 days');
      // The Admin chooses the value Apply had set, themselves
      await pick(user, 'Days per month', 'world-option-daysPerMonth-3');

      await user.click(screen.getByRole('radio', { name: 'Blank' }));
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('3 days');
      expect(screen.getByRole('combobox', { name: 'Play style' })).toHaveTextContent('Exploration');
      // The height Apply set still goes back
      expect(heightInput()).toHaveValue(256);
      expect(screen.queryByTestId('world-height-recommended-by')).not.toBeInTheDocument();
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Roundtrip',
        start_from: 'blank',
        play_style: 'exploration',
        world_options: { daysPerMonth: '3' },
      });
    });

    // Fourth review: an option edit that leaves no change was taken for the defaults
    it('still undoes the applied options after an edit puts the last change back', async () => {
      optionsAnswer = () => optionsOk();
      const twelveDays = stormlessMod({
        worldOptions: { daysPerMonth: '12', temporalStorms: 'off' },
      });
      recsAnswer = () => recsOk(recommendationsData([twelveDays]));
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Edited');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await pick(user, 'Days per month', 'world-option-daysPerMonth-3');
      await user.click(await screen.findByRole('button', { name: "Apply Stormless's settings" }));
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('12 days');
      // Storms back to the start: the choice holds no change now, but no play style restarted
      await pick(user, 'Temporal storms', 'world-option-temporalStorms-sometimes');

      await user.click(screen.getByRole('radio', { name: 'Blank' }));
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('3 days');
      expect(screen.getByRole('combobox', { name: 'Temporal storms' })).toHaveTextContent(
        'Every few days'
      );
      expect(heightInput()).toHaveValue(256);
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Edited',
        start_from: 'blank',
        world_options: { daysPerMonth: '3' },
      });
    });

    // Second review: a world switch resets the world options while the source changes
    it('undoes the options once the world options are read again after a world switch', async () => {
      optionsAnswer = () => optionsOk();
      recsAnswer = (url) =>
        recsOk(recommendationsData(url.endsWith('world=main') ? [stormlessMod()] : []));
      const user = userEvent.setup();
      const { queryClient, showWorlds } = renderDialog();
      await user.type(nameField(), 'Switched');
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(await screen.findByRole('button', { name: "Apply Stormless's settings" }));
      expect(heightInput()).toHaveValue(384);

      // The active world becomes Test world: every query is reset and read again
      // (useRefreshOnWorldChange), so the world options are unknown as the source changes
      let answerOptions = () => {};
      optionsAnswer = () =>
        new Promise((resolve) => {
          answerOptions = () => resolve(optionsOk());
        });
      act(() => {
        void queryClient.resetQueries({ queryKey: queryKeys.worldOptions.all });
      });
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'World generation' })).not.toBeInTheDocument()
      );
      showWorlds(WORLDS.map((w) => ({ ...w, active: w.id === 'test' })));
      expect(screen.getByRole('combobox', { name: 'Source world' })).toHaveTextContent(
        'Test world'
      );

      act(() => answerOptions());
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      expect(heightInput()).toHaveValue(256);
      expect(screen.getByRole('combobox', { name: 'Temporal storms' })).toHaveTextContent(
        'Every few days'
      );
      expect(screen.getByRole('combobox', { name: 'Days per month' })).toHaveTextContent('12 days');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Switched',
        start_from: 'mods',
        source: 'test',
        copy_mod_config: true,
      });
    });
  });

  // Story 33.3 review: the recommendations' trouble is said, not hidden as "none"
  describe('when the recommendations are not read', () => {
    const toggle = () => screen.getByRole('button', { name: 'World generation' });

    it('says they could not be read, closed and open', async () => {
      recsAnswer = () =>
        refusal(409, 'MODS_SOURCE_UNREADABLE', "The source world's mods.json cannot be read");
      const user = userEvent.setup();
      const { queryClient } = renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      expect(await screen.findByTestId('world-generation-closed-note')).toHaveTextContent(
        RECOMMENDATIONS_FAILED
      );
      await settled(queryClient);
      await user.click(toggle());
      expect(screen.getByTestId('recommendations-failed')).toHaveTextContent(
        RECOMMENDATIONS_FAILED
      );
      expect(screen.queryByTestId('world-generation-closed-note')).not.toBeInTheDocument();
    });

    it('says they are being read, in the open section only', async () => {
      recsAnswer = () => new Promise(() => {});
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      expect(await screen.findByTestId('recommendations-loading')).toHaveTextContent(
        RECOMMENDATIONS_LOADING
      );
      await user.click(toggle());
      expect(screen.queryByTestId('world-generation-closed-note')).not.toBeInTheDocument();
    });

    it('names a broken operator file under the closed section, with no recommendation', async () => {
      recsAnswer = () =>
        recsOk(recommendationsData([], { overrideError: 'line 3: Expecting value' }));
      const user = userEvent.setup();
      const { queryClient } = renderDialog();
      await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
      expect(await screen.findByTestId('world-generation-closed-note')).toHaveTextContent(
        OVERRIDE_ERROR_HINT
      );
      expect(screen.queryByTestId('world-generation-recommended-hint')).not.toBeInTheDocument();
      await settled(queryClient);
      await user.click(toggle());
      expect(screen.getByTestId('recommendations-override-error')).toHaveTextContent(
        'line 3: Expecting value'
      );
    });
  });

  it("shows a disabled mod's recommendation as disabled, still applicable", async () => {
    recsAnswer = () => recsOk(recommendationsData([terraPrety({ enabled: false })]));
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
    await user.click(await screen.findByRole('button', { name: 'World generation' }));
    const card = await screen.findByTestId('recommendation-terraprety');
    expect(card).toHaveTextContent('Recommended by Terra Prety (disabled in this world)');
    await user.click(within(card).getByRole('button', { name: "Apply Terra Prety's settings" }));
    expect(heightInput()).toHaveValue(448);
  });

  // Story 33.3 review: focus stays on Apply, so what it changes is announced
  it('announces what Apply changes under the height, and the conflicts', async () => {
    recsAnswer = () =>
      recsOk(
        recommendationsData([terraPrety(), stormlessMod()], { conflicts: [heightConflict()] })
      );
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole('radio', { name: 'Mods from…' }));
    await user.click(await screen.findByRole('button', { name: 'World generation' }));
    expect(await screen.findByTestId('recommendation-conflicts')).toHaveAttribute('role', 'status');
    const status = screen.getByTestId('world-height-status');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toBeEmptyDOMElement();
    await user.click(screen.getByRole('button', { name: "Apply Terra Prety's settings" }));
    expect(status).toHaveTextContent("you've selected 448.");
    expect(status).toHaveTextContent('Recommended by Terra Prety');
  });

  // Story 34.6 (Epic 34 ADR-5 decision 4)
  describe('From a modpack…', () => {
    async function choosePack(user: ReturnType<typeof userEvent.setup>, file = packFile()) {
      await user.click(screen.getByRole('radio', { name: 'From a modpack…' }));
      await user.upload(screen.getByLabelText('Modpack file'), file);
    }

    it('offers a file, a seed and world generation, and no source world or players', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('radio', { name: 'From a modpack…' }));
      expect(screen.getByLabelText('Modpack file')).toBeInTheDocument();
      expect(screen.getByLabelText('Seed')).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'World generation' })).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Source world' })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('combobox', { name: 'Copy whitelist, bans and roles from…' })
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: 'Copy mod settings (ModConfig)' })).toBeNull();
      // No file yet: nothing to create from
      await user.type(nameField(), 'Pack world');
      expect(createButton()).toBeDisabled();
    });

    it('previews the file against an empty world, with every mod to add', async () => {
      const user = userEvent.setup();
      renderDialog();
      await choosePack(user);
      const preview = await screen.findByTestId('modpack-preview');
      expect(previewUrls).toEqual(['/api/v1alpha1/mods/modpack/preview?against=empty']);
      expect(within(preview).getByText('To add (4)')).toBeInTheDocument();
      expect(within(preview).queryByTestId('modpack-group-removed')).not.toBeInTheDocument();
      expect(screen.getByRole('checkbox', { name: 'Alpha (alpha)' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'new.json' })).not.toBeChecked();
      expect(within(preview).getByTestId('modpack-group-settings')).toHaveTextContent(
        'Files for the new world’s ModConfig folder.'
      );
    });

    it('creates the world with the pack, the chosen mods and settings, the seed and the height', async () => {
      optionsAnswer = () => optionsOk();
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();
      await user.type(nameField(), 'Pack world');
      await choosePack(user);
      await screen.findByTestId('modpack-preview');
      await user.click(screen.getByRole('checkbox', { name: 'Gamma (gamma)' }));
      await user.click(screen.getByRole('checkbox', { name: 'new.json' }));
      await user.type(screen.getByLabelText('Seed'), '42');
      await user.click(screen.getByRole('button', { name: 'World generation' }));
      await user.clear(heightInput());
      await user.type(heightInput(), '384');
      await user.click(createButton());

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).toEqual({
        name: 'Pack world',
        start_from: 'modpack',
        seed: '42',
        map_size_y: 384,
        modpack: PACK,
        mods: [
          { modid: 'alpha' },
          { modid: 'delta' },
          { modid: 'epsilon', version: '0.6.4' },
          { modid: 'eta' },
        ],
        settings: ['new.json'],
      });
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(toast.success).toHaveBeenCalledWith('Creating world "Pack world"');
    });

    it('shows a refused file and creates nothing', async () => {
      previewAnswer = () => refusal(422, 'MODPACK_INVALID', 'mods: missing', { field: 'mods' });
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Pack world');
      await choosePack(user);
      expect(await screen.findByTestId('new-world-modpack-error')).toHaveTextContent(
        'RiftLauncher would refuse this file: mods: missing'
      );
      expect(createButton()).toBeDisabled();
    });

    it('says a file that is not JSON is not a modpack', async () => {
      const user = userEvent.setup();
      renderDialog();
      await choosePack(user, new File(['oops'], 'oops.json'));
      expect(await screen.findByTestId('modpack-file-error')).toHaveTextContent(
        'oops.json is not a JSON file'
      );
      expect(previewUrls).toHaveLength(0);
    });

    it('previews again when the mod database answers otherwise (MODS_CHANGED)', async () => {
      createAnswer = () => refusal(409, 'MODS_CHANGED', 'The release offered for epsilon changed.');
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();
      await user.type(nameField(), 'Pack world');
      await choosePack(user);
      await screen.findByTestId('modpack-preview');
      await user.click(createButton());
      expect(await screen.findByTestId('new-world-error')).toHaveTextContent(
        'The mod database now offers another release than the preview showed, so no world was made.'
      );
      await waitFor(() => expect(previewUrls).toHaveLength(2));
      await screen.findByTestId('modpack-preview');
      await waitFor(() =>
        expect(screen.getByTestId('new-world-error')).toHaveTextContent(
          'It was previewed again: check the mods and create again.'
        )
      );
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });

    it('says the pack is being previewed again, and when that failed, after MODS_CHANGED', async () => {
      createAnswer = () => refusal(409, 'MODS_CHANGED', 'The release offered for epsilon changed.');
      const again = gate<unknown>();
      previewAnswer = () => {
        previewAnswer = () => again.promise;
        return ok(emptyPreview());
      };
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Pack world');
      await choosePack(user);
      await screen.findByTestId('modpack-preview');
      await user.click(createButton());
      await waitFor(() =>
        expect(screen.getByTestId('new-world-error')).toHaveTextContent('Previewing again…')
      );
      expect(screen.getByTestId('new-world-error')).not.toHaveTextContent('It was previewed again');

      again.open(refusal(422, 'MODPACK_TOO_LARGE', 'A modpack lists at most 2000 mods.'));
      await waitFor(() =>
        expect(screen.getByTestId('new-world-error')).toHaveTextContent('Previewing again failed.')
      );
      expect(screen.getByTestId('new-world-modpack-error')).toBeInTheDocument();
    });

    it('clears a refusal when another kind is chosen', async () => {
      createAnswer = () => refusal(409, 'MODS_CHANGED', 'The release offered for epsilon changed.');
      const user = userEvent.setup();
      const { queryClient } = renderDialog();
      await user.type(nameField(), 'Pack world');
      await choosePack(user);
      await screen.findByTestId('modpack-preview');
      await user.click(createButton());
      expect(await screen.findByTestId('new-world-error')).toBeInTheDocument();
      await settled(queryClient);

      await user.click(screen.getByRole('radio', { name: 'Blank' }));
      expect(screen.queryByTestId('new-world-error')).not.toBeInTheDocument();

      createAnswer = () => refusal(409, 'WORLD_NAME_TAKEN', 'A world named Pack world exists.');
      await user.click(createButton());
      expect(await screen.findByTestId('new-world-error')).toHaveTextContent(
        'A world named Pack world exists.'
      );
      await user.click(screen.getByRole('radio', { name: 'From a modpack…' }));
      expect(screen.queryByTestId('new-world-error')).not.toBeInTheDocument();
      await settled(queryClient);
    });

    it('keeps the latest file picked when an earlier one finishes reading after it', async () => {
      const user = userEvent.setup();
      renderDialog();
      const slow = heldFile('slow.json');
      await choosePack(user, slow.file);
      await user.upload(screen.getByLabelText('Modpack file'), packFile());
      await screen.findByTestId('modpack-preview');

      await act(async () => {
        slow.open('oops');
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.queryByTestId('modpack-file-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('modpack-file-name')).toHaveTextContent('friends.json');
      expect(screen.getByTestId('modpack-preview')).toBeInTheDocument();
      expect(previewUrls).toHaveLength(1);
    });

    it('shows another refusal with its message', async () => {
      createAnswer = () =>
        refusal(422, 'MODPACK_SETTING_PATH', 'ModConfig/new.json cannot be written safely.');
      const user = userEvent.setup();
      renderDialog();
      await user.type(nameField(), 'Pack world');
      await choosePack(user);
      await screen.findByTestId('modpack-preview');
      await user.click(createButton());
      expect(await screen.findByTestId('new-world-error')).toHaveTextContent(
        'ModConfig/new.json cannot be written safely.'
      );
    });
  });

  it('gives every control a 44px target', async () => {
    const { queryClient } = renderDialog();
    await settled(queryClient);
    expect(nameField()).toHaveClass('min-h-11');
    expect(screen.getByLabelText('Seed')).toHaveClass('min-h-11');
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.closest('label')).toHaveClass('min-h-11');
    }
    expect(createButton()).toHaveClass('min-h-11');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' })).toHaveClass(
      'min-h-11'
    );
  });
});
