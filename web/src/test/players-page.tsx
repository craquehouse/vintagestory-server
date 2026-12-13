/** A stand-in for the player API, for the tests of the Players page (Story 30.3). */

import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { handleApiError } from '@/api/error-handler';
import { queryKeys } from '@/api/query-keys';

export function ok(data: unknown) {
  return { ok: true, json: () => Promise.resolve({ status: 'ok', data }) };
}

export function refused(status: number, code: string, message: string) {
  return {
    ok: false,
    status,
    statusText: 'Error',
    json: () => Promise.resolve({ detail: { code, message } }),
  };
}

interface Note {
  uid: string;
  name: string;
  text: string;
  updated_at: string;
}

/**
 * The API's answers by request, e.g. `'GET /players/history'`, each a value or a function of
 * the request's body. Saving a note changes the notes that are read next.
 */
export class FakePlayersApi {
  notes: Note[] = [];
  requests: { key: string; body: unknown }[] = [];
  answers: Record<string, (body: never) => unknown> = {
    'GET /server/status': () => ok({ state: 'running', version: '1.22.7' }),
    'GET /config/game': () => ok({ settings: [], source_file: '', last_modified: '' }),
    'GET /players': () => ok({ players: [] }),
    'GET /players/whitelist': () => ok({ entries: [] }),
    'GET /players/bans': () => ok({ entries: [] }),
    'GET /players/history': () => ok({ recording_since: null, players: [] }),
    'GET /players/notes': () => ok({ notes: this.notes }),
    'PUT /players/notes': (body: { uid: string; name: string; text: string }) => {
      const note = body.text.trim() === '' ? null : { ...body, updated_at: '2026-12-13T12:00:00Z' };
      this.notes = [...this.notes.filter((n) => n.uid !== body.uid), ...(note ? [note] : [])];
      return ok({ note });
    },
  };

  /** The bodies sent with one kind of request. */
  sent(key: string): unknown[] {
    return this.requests.filter((r) => r.key === key).map((r) => r.body);
  }

  install() {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        const key = `${init?.method ?? 'GET'} ${url.split('/api/v1alpha1')[1]}`;
        const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
        this.requests.push({ key, body });
        const answer = this.answers[key];
        return answer
          ? Promise.resolve(answer(body as never))
          : Promise.reject(new Error(`unexpected ${key}`));
      })
    );
  }
}

export function renderWithApi(ui: ReactNode, role: 'admin' | 'monitor' = 'admin') {
  const queryClient = new QueryClient({
    // The app's global mutation error toast, as in api/query-client.ts
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, onError: (error) => handleApiError(error) },
    },
  });
  queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role } });
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
    </MemoryRouter>
  );
  return { ...view, queryClient };
}
