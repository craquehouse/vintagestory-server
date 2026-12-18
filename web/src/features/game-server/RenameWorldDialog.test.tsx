/**
 * Story 31.4: the Rename dialog (Epic 31 ADR-5 decision 1).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { refusal, twoWorlds, worldsResponse } from '../../../tests/worlds';
import { RenameWorldDialog } from './RenameWorldDialog';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

let requests: { url: string; method: string; body: unknown }[];
let answer: () => unknown;

function renderDialog() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method) {
        requests.push({ url, method: init.method, body: JSON.parse(String(init.body)) });
        return Promise.resolve(answer());
      }
      return Promise.resolve(worldsResponse(twoWorlds()));
    })
  );
  const worlds = twoWorlds();
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <RenameWorldDialog world={worlds[1]} worlds={worlds} onClose={onClose} />
    </QueryClientProvider>
  );
  return { onClose };
}

const field = () => screen.getByLabelText('Name');
const save = () => screen.getByTestId('rename-world-save');

async function retype(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.clear(field());
  if (text) await user.type(field(), text);
}

describe('RenameWorldDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
    requests = [];
    answer = () => worldsResponse(twoWorlds());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts with the name, says what changes, and cannot save it unchanged', () => {
    renderDialog();
    expect(field()).toHaveValue('Test world');
    expect(screen.getByRole('dialog')).toHaveTextContent(
      "Only the name shown here changes; the world's folders and its serverconfig.json (WorldName, ServerName) stay as they are."
    );
    expect(save()).toBeDisabled();
  });

  it('sends the new name, trimmed, and closes', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await retype(user, '  Spring  ');
    await user.click(save());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(requests).toEqual([
      { url: '/api/v1alpha1/worlds/test', method: 'PATCH', body: { name: 'Spring' } },
    ]);
    expect(toast.success).toHaveBeenCalledWith('World renamed to "Spring"');
  });

  it.each([
    ['empty', ''],
    ['spaces', '   '],
    ['over 64 characters', 'A'.repeat(65)],
    ['unchanged but for spaces', ' Test world '],
    ["another world's name in other letters", 'MAIN WORLD'],
  ])('cannot save a name that is %s', async (_, text) => {
    const user = userEvent.setup();
    renderDialog();
    await retype(user, text);
    expect(save()).toBeDisabled();
  });

  it('can save its own name in other letters', async () => {
    const user = userEvent.setup();
    renderDialog();
    await retype(user, 'TEST WORLD');
    expect(save()).toBeEnabled();
    await user.click(save());
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].body).toEqual({ name: 'TEST WORLD' });
  });

  it('can save 64 characters', async () => {
    const user = userEvent.setup();
    renderDialog();
    await retype(user, 'B'.repeat(64));
    expect(save()).toBeEnabled();
  });

  it.each([
    ['WORLD_NAME_TAKEN', 409, "Another world is already named 'Spring'"],
    ['WORLD_NAME_INVALID', 422, 'A world name has no control characters'],
    ['WORLD_NOT_FOUND', 404, "There is no world 'test'"],
    ['WORLDS_WRITE_FAILED', 500, 'The worlds list could not be saved; nothing was changed'],
  ])('shows %s in the dialog and keeps the text', async (code, status, message) => {
    answer = () => refusal(status, code, message);
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await retype(user, 'Spring');
    await user.click(save());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(field()).toHaveValue('Spring');
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
