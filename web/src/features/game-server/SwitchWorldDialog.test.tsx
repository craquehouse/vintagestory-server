/**
 * Story 31.4: the Switch dialog, with Stop and switch (Epic 31 ADR-7 decision 3).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { queryKeys } from '@/api/query-keys';
import type { ServerState } from '@/api/types';
import { refusal, twoWorlds, worldsData, worldsResponse } from '../../../tests/worlds';
import { SwitchWorldDialog } from './SwitchWorldDialog';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

let state: ServerState;
let calls: string[];
let stopAnswer: () => unknown;
let activateAnswer: () => unknown;

function ok(data: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve({ status: 'ok', data }) };
}

function stubApi() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') calls.push(`${method} ${url}`);
      if (url.endsWith('/server/stop')) {
        const answer = stopAnswer();
        if ((answer as { ok: boolean }).ok) state = 'installed';
        return Promise.resolve(answer);
      }
      if (url.endsWith('/activate')) return Promise.resolve(activateAnswer());
      if (url.endsWith('/server/status')) return Promise.resolve(ok({ state, version: '1.22.7' }));
      if (url.endsWith('/metrics/current')) return Promise.resolve(ok({ players_online: 3 }));
      if (url.endsWith('/worlds')) return Promise.resolve(worldsResponse(twoWorlds()));
      if (url.endsWith('/mods')) return Promise.resolve(ok({ mods: [], pending_restart: false }));
      return Promise.reject(new Error(`unexpected ${url}`));
    })
  );
}

function renderDialog(target: 'main' | 'test' = 'test') {
  const worlds = twoWorlds(target === 'test' ? 'main' : 'test');
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role: 'admin' } });
  queryClient.setQueryData(queryKeys.server.status, { status: 'ok', data: { state } });
  queryClient.setQueryData(queryKeys.worlds.all, { status: 'ok', data: worldsData(worlds) });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <SwitchWorldDialog
        target={worlds.find((w) => w.id === target)!}
        active={worlds.find((w) => w.active)}
        onClose={onClose}
      />
    </QueryClientProvider>
  );
  return { onClose, queryClient };
}

const confirmButton = () => screen.getByTestId('switch-world-confirm');

describe('SwitchWorldDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
    state = 'installed';
    calls = [];
    stopAnswer = () => ok({ message: 'stopped' });
    activateAnswer = () => worldsResponse(twoWorlds('test'));
    stubApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('names both worlds and says the game stays stopped', () => {
    renderDialog();
    expect(screen.getByRole('heading', { name: 'Switch to Test world?' })).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'From Main world to Test world. The game server stays stopped after the switch; start it when you are ready.'
    );
    expect(screen.getByTestId('switch-world-not-primary')).toHaveTextContent(
      'Test world is not the primary world; the header will show it in the warning colour.'
    );
  });

  it('says nothing about the warning colour for the primary world', () => {
    renderDialog('main');
    expect(screen.getByRole('heading', { name: 'Switch to Main world?' })).toBeInTheDocument();
    expect(screen.queryByTestId('switch-world-not-primary')).not.toBeInTheDocument();
  });

  it.each<ServerState>(['installed', 'not_installed', 'error'])(
    'switches at once when the game is %s, with one request',
    async (current) => {
      state = current;
      const user = userEvent.setup();
      const { onClose } = renderDialog();

      expect(confirmButton()).toHaveTextContent(/^Switch$/);
      expect(screen.queryByTestId('switch-world-players')).not.toBeInTheDocument();
      await user.click(confirmButton());

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(calls).toEqual(['POST /api/v1alpha1/worlds/test/activate']);
      expect(toast.success).toHaveBeenCalledWith('Switched to world "Test world"');
    }
  );

  it('stops a running game first, with the players online, and then switches', async () => {
    state = 'running';
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    expect(confirmButton()).toHaveTextContent('Stop and switch');
    await waitFor(() =>
      expect(screen.getByTestId('switch-world-players')).toHaveTextContent(
        '3 players are online and will be disconnected.'
      )
    );
    await user.click(confirmButton());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toEqual([
      'POST /api/v1alpha1/server/stop',
      'POST /api/v1alpha1/worlds/test/activate',
    ]);
    expect(toast.success).toHaveBeenCalledWith('Switched to world "Test world"');
  });

  it('does not switch when the stop fails, and stays open', async () => {
    state = 'running';
    stopAnswer = () => refusal(500, 'SERVER_ERROR', 'The game did not stop');
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    await user.click(confirmButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^The game server did not stop, so the world was not switched\.$/
    );
    expect(calls).toEqual(['POST /api/v1alpha1/server/stop']);
    expect(onClose).not.toHaveBeenCalled();
    // useStopServer reports the stop's own failure
    expect(toast.error).toHaveBeenCalledWith('Failed to stop server', {
      description: 'The game did not stop',
    });
  });

  it('says the game is stopped when the switch is refused after the stop', async () => {
    state = 'running';
    activateAnswer = () =>
      refusal(
        409,
        'WORLD_SWITCH_BLOCKED',
        'A mod operation is running; try again when it is done',
        {
          reason: 'mod_operation',
        }
      );
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    await user.click(confirmButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A mod operation is running; try again when it is done. The game server is stopped.'
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ['game_running', 'Stop the game server before switching worlds'],
    ['lifecycle_busy', 'The game server is starting or stopping; try again when it is stopped'],
  ])(
    'does not say the game is stopped when it was started again after the stop (%s)',
    async (reason, message) => {
      state = 'running';
      activateAnswer = () => refusal(409, 'WORLD_SWITCH_BLOCKED', message, { reason });
      const user = userEvent.setup();
      renderDialog();

      await user.click(confirmButton());

      expect(await screen.findByRole('alert')).toHaveTextContent(new RegExp(`^${message}$`));
      expect(calls).toEqual([
        'POST /api/v1alpha1/server/stop',
        'POST /api/v1alpha1/worlds/test/activate',
      ]);
    }
  );

  it.each<ServerState>(['starting', 'stopping', 'installing'])(
    'waits while the game is %s',
    (current) => {
      state = current;
      renderDialog();
      expect(confirmButton()).toBeDisabled();
      expect(confirmButton()).toHaveAccessibleDescription(
        'The game server is starting or stopping (or installing); switch when it is stopped.'
      );
    }
  );

  it.each([
    ['game_running', 'Stop the game server before switching worlds'],
    ['lifecycle_busy', 'The game server is starting or stopping; try again when it is stopped'],
    ['install_running', 'The game server is being installed; try again when it is done'],
    ['mod_operation', 'A mod operation is running; try again when it is done'],
    ['world_creating', 'A world is being created; try again when it is done'],
    ['world_not_ready', 'That world is being created or failed, so it cannot be switched to'],
  ])('shows a refused switch (%s) and lets it be tried again', async (reason, message) => {
    activateAnswer = () => refusal(409, 'WORLD_SWITCH_BLOCKED', message, { reason });
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    await user.click(confirmButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(new RegExp(`^${message}$`));
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(confirmButton()).not.toHaveAttribute('aria-disabled', 'true'));
    await user.click(confirmButton());
    await waitFor(() => expect(calls).toHaveLength(2));
  });

  it('shows a world whose paths point into another world', async () => {
    const message =
      "WorldConfig.SaveFileLocation in this world's serverconfig.json points into the folder of world 'main'; change it so each world uses its own folders";
    activateAnswer = () =>
      refusal(409, 'WORLD_PATHS_SHARED', message, {
        setting: 'WorldConfig.SaveFileLocation',
        world_id: 'main',
      });
    const user = userEvent.setup();
    renderDialog();

    await user.click(confirmButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('closes on Cancel without a request', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
