/**
 * Story 32.5: the Reset dialog (Epic 32 ADR-5 decision 2; API: Story 32.3).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { queryKeys } from '@/api/query-keys';
import type { ServerState, World } from '@/api/types';
import { refusal, twoWorlds, worldsResponse } from '../../../tests/worlds';
import {
  rawWorldOptions,
  unavailableWorldOptions,
  worldOptionsData,
} from '../../../tests/world-options';
import {
  rawRecommendations,
  recommendationsData,
  terraPrety,
} from '../../../tests/worldgen-recommendations';
import { RESET_GENERATION_NOTE, ResetWorldDialog } from './ResetWorldDialog';
import {
  OVERRIDE_ERROR_HINT,
  RECOMMENDATIONS_FAILED,
  RECOMMENDATIONS_LOADING,
} from './world-recommendations';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

let posts: { url: string; body: unknown }[];
let optionsUrls: string[];
let resetAnswer: () => unknown;
let optionsAnswer: () => unknown;
let state: ServerState;
let recsAnswer: () => unknown;
let recsUrls: string[];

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

function renderDialog(target: World) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/worldgen-recommendations')) {
        recsUrls.push(url);
        return Promise.resolve(recsAnswer());
      }
      if (url.endsWith('/reset') && init?.method === 'POST') {
        posts.push({ url, body: JSON.parse(String(init.body)) });
        return Promise.resolve(resetAnswer());
      }
      if (url.endsWith('/worlds')) return Promise.resolve(worldsResponse(twoWorlds()));
      if (url.includes('/world-options')) {
        optionsUrls.push(url);
        return Promise.resolve(optionsAnswer());
      }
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
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <ResetWorldDialog world={target} onClose={onClose} />
    </QueryClientProvider>
  );
  return { onClose, queryClient };
}

/**
 * Waits for the dialog's reads (the worlds, the world options) to answer, so a test that
 * checks only what renders first does not end with an update outside act (Story 32.5 review).
 */
async function settled(queryClient: QueryClient) {
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
}
const [MAIN, TEST] = twoWorlds();
const submit = () => screen.getByTestId('reset-world-submit');
const heightInput = () => screen.getByRole('spinbutton', { name: 'World height' });
const confirmField = (name: string) => screen.getByLabelText(`Type ${name} to confirm`);

async function confirmAndReset(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.type(confirmField(name), name);
  await user.click(submit());
}

describe('ResetWorldDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
    posts = [];
    optionsUrls = [];
    state = 'installed';
    optionsAnswer = () => optionsOk(unavailableWorldOptions());
    recsAnswer = () => recsOk();
    recsUrls = [];
    resetAnswer = () =>
      worldsResponse(twoWorlds(), {
        world_id: 'test',
        old_save: 'BackupSaves/default-before-reset-20261219T020546Z.vcdbs',
      });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says what is lost and what is kept', async () => {
    const { queryClient } = renderDialog(TEST);
    await settled(queryClient);
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Reset Test world?');
    expect(screen.getByTestId('reset-world-lost')).toHaveTextContent(
      "the save: the terrain, buildings and chests, and every player's inventory and position"
    );
    expect(screen.getByTestId('reset-world-kept')).toHaveTextContent(
      "the world's name, mods and mod settings, serverconfig.json, whitelist, bans and roles"
    );
    expect(screen.getByRole('radio', { name: 'Keep the seed' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Keep the old save in BackupSaves' })).toBeChecked();
  });

  it('resets only once the name is typed exactly, keeping the seed and the old save', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog(TEST);
    expect(submit()).toBeDisabled();
    await user.type(confirmField('Test world'), 'test world');
    expect(submit()).toBeDisabled();
    await user.clear(confirmField('Test world'));
    await confirmAndReset(user, 'Test world');

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posts).toEqual([
      { url: '/api/v1alpha1/worlds/test/reset', body: { confirm: 'test', keep_old_save: true } },
    ]);
    expect(toast.success).toHaveBeenCalledWith(
      'World "Test world" was reset. Its old save is in BackupSaves/default-before-reset-20261219T020546Z.vcdbs.'
    );
  });

  it('asks for a new random seed with null, and deletes the old save when told to', async () => {
    resetAnswer = () => worldsResponse(twoWorlds(), { world_id: 'main', old_save: null });
    const user = userEvent.setup();
    renderDialog(MAIN);
    await user.click(screen.getByRole('radio', { name: 'New random seed' }));
    await user.click(screen.getByRole('switch', { name: 'Keep the old save in BackupSaves' }));
    expect(screen.getByTestId('reset-world-delete-note')).toHaveTextContent(
      'The old save is deleted. This cannot be undone.'
    );
    await confirmAndReset(user, 'Main world');

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ confirm: 'main', seed: null, keep_old_save: false });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('World "Main world" was reset.')
    );
  });

  it('sends a typed seed, trimmed, and needs one', async () => {
    const user = userEvent.setup();
    renderDialog(TEST);
    await user.click(screen.getByRole('radio', { name: 'This seed:' }));
    await user.type(confirmField('Test world'), 'Test world');
    expect(submit()).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Seed' }), ' 3232 ');
    await user.click(submit());

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ confirm: 'test', seed: '3232', keep_old_save: true });
  });

  it.each([
    ['the active world', true],
    ['another world', false],
  ])(
    'refetches the world options after a reset of %s with a seed, and serverconfig.json only for the active one',
    async (_, active) => {
      const user = userEvent.setup();
      const { queryClient } = renderDialog({ ...TEST, active });
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
      await user.click(screen.getByRole('radio', { name: 'New random seed' }));
      await confirmAndReset(user, 'Test world');

      await waitFor(() => expect(posts).toHaveLength(1));
      await waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.worldOptions.all })
      );
      const calledWith = (filters: object) =>
        invalidate.mock.calls.some(([f]) => JSON.stringify(f) === JSON.stringify(filters));
      expect(calledWith({ queryKey: queryKeys.config.game })).toBe(active);
      expect(calledWith({ queryKey: queryKeys.config.file('serverconfig.json') })).toBe(active);
    }
  );

  // Story 33.3: the height needs no game
  it('offers only the height when the options are not available, and sends it changed', async () => {
    const user = userEvent.setup();
    renderDialog(TEST);
    await user.click(await screen.findByRole('button', { name: 'World generation' }));
    expect(screen.queryByRole('combobox', { name: 'Play style' })).not.toBeInTheDocument();
    await user.clear(heightInput());
    await user.type(heightInput(), '448');
    await confirmAndReset(user, 'Test world');

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ confirm: 'test', keep_old_save: true, map_size_y: 448 });
  });

  it('has no World generation section when the options cannot be read', async () => {
    optionsAnswer = () => refusal(500, 'INTERNAL_ERROR', 'Broken');
    const { queryClient } = renderDialog(TEST);
    await settled(queryClient);
    expect(screen.queryByRole('button', { name: 'World generation' })).not.toBeInTheDocument();
  });

  // Story 33.3 (Epic 33 ADR-5 decision 1, ADR-1 decision 5)
  describe('World height', () => {
    const tall = () => {
      const base = worldOptionsData();
      return worldOptionsData({
        world: { ...base.primary, worldId: 'test', mapSizeY: 448 },
      });
    };

    it("starts from this world's own height, not the primary's, and sends none unchanged", async () => {
      optionsAnswer = () => optionsOk(tall());
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      expect(heightInput()).toHaveValue(448);
      expect(screen.getByTestId('world-height-warning')).toHaveTextContent("you've selected 448.");
      await confirmAndReset(user, 'Test world');

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].body).toEqual({ confirm: 'test', keep_old_save: true });
    });

    it('sends a changed height with the seed and options', async () => {
      optionsAnswer = () => optionsOk(tall());
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(screen.getByRole('radio', { name: 'New random seed' }));
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.clear(heightInput());
      await user.type(heightInput(), '256');
      await user.click(screen.getByRole('switch', { name: 'Gravity' }));
      await confirmAndReset(user, 'Test world');

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].body).toEqual({
        confirm: 'test',
        keep_old_save: true,
        seed: null,
        world_options: { allowFallingBlocks: false },
        map_size_y: 256,
      });
    });

    // Story 33.3 (ADR-5 decision 3, ADR-2 decision 6): asked with the world being reset
    it("shows the world's own recommendations and applies one only on Apply", async () => {
      recsAnswer = () => recsOk(recommendationsData([terraPrety()], { world: 'test' }));
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      expect(await screen.findByTestId('recommendation-terraprety')).toHaveTextContent(
        'Recommended by Terra Prety'
      );
      expect(recsUrls).toEqual(['/api/v1alpha1/worldgen-recommendations?world=test']);
      expect(heightInput()).toHaveValue(256);
      await user.click(screen.getByRole('button', { name: "Apply Terra Prety's settings" }));
      expect(heightInput()).toHaveValue(448);
      await confirmAndReset(user, 'Test world');

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].body).toEqual({ confirm: 'test', keep_old_save: true, map_size_y: 448 });
    });

    // Story 33.3 review: the recommendations' trouble is said, not hidden as "none"
    it('says the recommendations could not be read, closed and open', async () => {
      recsAnswer = () => refusal(500, 'INTERNAL_ERROR', 'Something went wrong');
      const user = userEvent.setup();
      const { queryClient } = renderDialog(TEST);
      expect(await screen.findByTestId('world-generation-closed-note')).toHaveTextContent(
        RECOMMENDATIONS_FAILED
      );
      await settled(queryClient);
      await user.click(screen.getByRole('button', { name: 'World generation' }));
      expect(screen.getByTestId('recommendations-failed')).toHaveTextContent(
        RECOMMENDATIONS_FAILED
      );
    });

    it('says the recommendations are being read, in the open section', async () => {
      recsAnswer = () => new Promise(() => {});
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      expect(await screen.findByTestId('recommendations-loading')).toHaveTextContent(
        RECOMMENDATIONS_LOADING
      );
    });

    it('names a broken operator file under the closed section, with no recommendation', async () => {
      recsAnswer = () =>
        recsOk(
          recommendationsData([], { world: 'test', overrideError: 'line 3: Expecting value' })
        );
      const user = userEvent.setup();
      const { queryClient } = renderDialog(TEST);
      expect(await screen.findByTestId('world-generation-closed-note')).toHaveTextContent(
        OVERRIDE_ERROR_HINT
      );
      await settled(queryClient);
      await user.click(screen.getByRole('button', { name: 'World generation' }));
      expect(screen.getByTestId('recommendations-override-error')).toHaveTextContent(
        'line 3: Expecting value'
      );
    });

    it("shows a disabled mod's recommendation as disabled, still applicable", async () => {
      recsAnswer = () =>
        recsOk(recommendationsData([terraPrety({ enabled: false })], { world: 'test' }));
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      const card = await screen.findByTestId('recommendation-terraprety');
      expect(card).toHaveTextContent('Recommended by Terra Prety (disabled in this world)');
      await user.click(within(card).getByRole('button', { name: "Apply Terra Prety's settings" }));
      expect(heightInput()).toHaveValue(448);
      expect(screen.getByTestId('world-height-status')).toHaveTextContent(
        'Recommended by Terra Prety'
      );
    });

    it('blocks Reset on a height the API would refuse', async () => {
      optionsAnswer = () => optionsOk(tall());
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.type(confirmField('Test world'), 'Test world');
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.clear(heightInput());
      await user.type(heightInput(), '1000');
      expect(submit()).toBeDisabled();
      expect(screen.getByTestId('world-height-problem')).toHaveTextContent('multiple of 32');
    });
  });

  it('sends the play style and options chosen in World generation', async () => {
    optionsAnswer = () => optionsOk();
    const user = userEvent.setup();
    renderDialog(MAIN);
    await user.click(await screen.findByRole('button', { name: 'World generation' }));
    expect(screen.getByTestId('world-generation-note')).toHaveTextContent(
      "Starts from this world's settings."
    );
    await user.click(screen.getByRole('button', { name: "Use the play style's defaults" }));
    await user.click(screen.getByRole('switch', { name: 'Gravity' }));
    await confirmAndReset(user, 'Main world');

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({
      confirm: 'main',
      keep_old_save: true,
      play_style: 'surviveandbuild',
      world_options: { allowFallingBlocks: false },
    });
  });

  describe("another world's own settings (GET /world-options?world=)", () => {
    // The primary runs Standard with 12-day months; the test world runs Exploration with
    // 3-day months, so Gravity is off and storms are off there
    const testWorldOptions = () =>
      worldOptionsData({
        world: {
          worldId: 'test',
          playStyle: 'exploration',
          playStyleLangCode: 'preset-exploration',
          worldType: 'standard',
          worldConfiguration: { daysPerMonth: '3' },
          mapSizeY: 256,
        },
      });

    beforeEach(() => {
      optionsAnswer = () => optionsOk(testWorldOptions());
    });

    it('asks for the world being reset and starts from its values, not the primary', async () => {
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));

      expect(optionsUrls).toEqual(['/api/v1alpha1/world-options?world=test']);
      expect(screen.getByTestId('world-generation-play-style')).toHaveTextContent('Exploration');
      expect(screen.getByTestId('world-option-daysPerMonth')).toHaveTextContent('3 days');
      expect(screen.getByRole('switch', { name: 'Gravity' })).not.toBeChecked();
      expect(screen.getByTestId('world-option-temporalStorms')).toHaveTextContent('Off');
      expect(screen.getByTestId('world-generation-note')).toHaveTextContent(RESET_GENERATION_NOTE);
    });

    it("says a play style resets the game's other options, not that only changes are written", async () => {
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      const note = screen.getByTestId('world-generation-note');
      expect(note).toHaveTextContent(
        "except that choosing a play style, or its defaults, also sets the game's other options to that play style's"
      );
      expect(note).not.toHaveTextContent('primary');
    });

    it("uses this world's play style for its defaults", async () => {
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      await user.click(screen.getByRole('button', { name: "Use the play style's defaults" }));
      // Exploration sets no month length: the game's default
      expect(screen.getByTestId('world-option-daysPerMonth')).toHaveTextContent('9 days');
      await confirmAndReset(user, 'Test world');

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].body).toEqual({
        confirm: 'test',
        keep_old_save: true,
        play_style: 'exploration',
      });
    });

    it("sends a change from the world's value, and nothing once it is back at it", async () => {
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      const gravity = screen.getByRole('switch', { name: 'Gravity' });
      await user.click(gravity);
      expect(gravity).toBeChecked();
      await user.click(gravity);
      expect(gravity).not.toBeChecked();
      await confirmAndReset(user, 'Test world');

      // Back at the world's own value: its config keeps it, so nothing is sent
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].body).toEqual({ confirm: 'test', keep_old_save: true });
    });

    it('sends a value the primary has but this world does not (12-day months)', async () => {
      const user = userEvent.setup();
      renderDialog(TEST);
      await user.click(await screen.findByRole('button', { name: 'World generation' }));
      // From the keyboard: under jsdom a click does not open a select inside a dialog
      screen.getByTestId('world-option-daysPerMonth').focus();
      await user.keyboard('{Enter}');
      await user.click(await screen.findByTestId('world-option-daysPerMonth-12'));
      await confirmAndReset(user, 'Test world');

      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].body).toEqual({
        confirm: 'test',
        keep_old_save: true,
        world_options: { daysPerMonth: '12' },
      });
    });
  });

  it('says the game must be stopped when it runs the world', async () => {
    state = 'running';
    const { queryClient } = renderDialog({ ...TEST, active: true });
    await settled(queryClient);
    expect(screen.getByTestId('reset-world-running')).toHaveTextContent(
      'The game server runs this world; stop it before resetting.'
    );
    expect(submit()).toHaveAccessibleDescription(
      'The game server runs this world; stop it before resetting.'
    );
  });

  it('says nothing about the game for a world it does not run', async () => {
    state = 'running';
    const { queryClient } = renderDialog(TEST);
    await settled(queryClient);
    expect(screen.queryByTestId('reset-world-running')).not.toBeInTheDocument();
  });

  it.each([
    [
      'WORLD_RESET_BLOCKED',
      409,
      'Stop the game server before resetting the world it runs',
      { reason: 'game_running' },
    ],
    [
      'WORLD_RESET_BLOCKED',
      409,
      'A new world is being made from this one; try again when it is done',
      { reason: 'creation_source' },
    ],
    ['WORLD_CONFIRM_MISMATCH', 422, "confirm must be the world's id, 'test'", {}],
    [
      'WORLD_SAVE_OUTSIDE',
      409,
      "This world's save (WorldConfig.SaveFileLocation) is outside its folder",
      {},
    ],
    [
      'WORLD_RESET_FAILED',
      500,
      "The reset stopped at step 'config'; the steps before it are done. Reset the world again to finish it",
      { step: 'config' },
    ],
    [
      'WORLD_OPTION_INVALID',
      422,
      "The game offers no option 'gone'",
      { field: 'world_options.gone' },
    ],
  ])('shows %s (%s) in the dialog and keeps the form', async (code, status, message, extra) => {
    resetAnswer = () => refusal(status, code, message, extra);
    const user = userEvent.setup();
    const { onClose } = renderDialog(TEST);
    await user.click(screen.getByRole('radio', { name: 'New random seed' }));
    await confirmAndReset(user, 'Test world');

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'New random seed' })).toBeChecked();
    expect(confirmField('Test world')).toHaveValue('Test world');
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(submit()).not.toHaveAttribute('aria-disabled', 'true'));
  });

  it('gives every control a 44px target', async () => {
    const { queryClient } = renderDialog(TEST);
    await settled(queryClient);
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.closest('label')).toHaveClass('min-h-11');
    }
    expect(
      screen.getByRole('switch', { name: 'Keep the old save in BackupSaves' }).closest('label')
    ).toHaveClass('min-h-11');
    expect(confirmField('Test world')).toHaveClass('min-h-11');
    expect(submit()).toHaveClass('min-h-11');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('min-h-11');
  });
});
