/**
 * Worlds for tests (Story 31.4): as the API sends them (snake_case, for fetch stubs) and
 * as the client gives them (camelCase, for seeding the cache).
 */

import type { World, WorldsData } from '@/api/types';

/** A world as the client gives it; ready, neither active nor primary, unless overridden. */
export function world(overrides: Partial<World> & { id: string }): World {
  return {
    name: overrides.id,
    active: false,
    primary: false,
    state: 'ready',
    error: null,
    errorMessage: null,
    createdAt: '2026-12-01T10:00:00Z',
    source: { startFrom: 'blank', worldId: null, name: null },
    sizeBytes: 2048,
    sizeAt: '2026-12-01T10:05:00Z',
    resetAt: null,
    missingDependencies: null,
    ...overrides,
  };
}

/** The list for `worlds`; `active` and `primary` are read from their flags. */
export function worldsData(worlds: World[]): WorldsData {
  return {
    active: worlds.find((w) => w.active)?.id ?? '',
    primary: worlds.find((w) => w.primary)?.id ?? '',
    worlds,
  };
}

/** The same list as the API sends it, in snake_case. */
export function rawWorldsData(worlds: World[]) {
  const data = worldsData(worlds);
  return {
    active: data.active,
    primary: data.primary,
    worlds: worlds.map((w) => ({
      id: w.id,
      name: w.name,
      active: w.active,
      primary: w.primary,
      state: w.state,
      error: w.error,
      created_at: w.createdAt,
      source: { start_from: w.source.startFrom, world_id: w.source.worldId, name: w.source.name },
      size_bytes: w.sizeBytes,
      size_at: w.sizeAt,
      reset_at: w.resetAt,
      error_message: w.errorMessage,
      missing_dependencies:
        w.missingDependencies?.map((d) => ({
          modid: d.modid,
          version: d.version,
          required_by: d.requiredBy,
          status: d.status,
        })) ?? null,
    })),
  };
}

/** A fetch answer: `{status: 'ok', data}` with the list in snake_case. */
export function worldsResponse(worlds: World[], extra: Record<string, unknown> = {}) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve({ status: 'ok', data: { ...rawWorldsData(worlds), ...extra } }),
  };
}

/** A refused change, as the API answers it. */
export function refusal(status: number, code: string, message: string, extra = {}) {
  return {
    ok: false,
    status,
    statusText: 'Refused',
    json: () => Promise.resolve({ detail: { code, message, ...extra } }),
  };
}

/** Two worlds: the primary `main` and `test`, ready. `active` names the active one. */
export function twoWorlds(active: 'main' | 'test' = 'main'): World[] {
  return [
    world({
      id: 'main',
      name: 'Main world',
      primary: true,
      active: active === 'main',
      source: { startFrom: 'existing', worldId: null, name: null },
    }),
    world({
      id: 'test',
      name: 'Test world',
      active: active === 'test',
      source: { startFrom: 'mods', worldId: 'main', name: null },
    }),
  ];
}
