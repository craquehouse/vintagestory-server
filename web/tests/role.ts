import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/api/query-keys';

/**
 * Answer /auth/me from the cache, so role-gated controls know the key's role at once.
 * Returns the client, to wrap a `new QueryClient(...)`.
 */
export function seedRole(queryClient: QueryClient, role: 'admin' | 'monitor' = 'admin') {
  queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role } });
  return queryClient;
}
