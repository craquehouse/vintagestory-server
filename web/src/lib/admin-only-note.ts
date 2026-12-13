import type { useIsAdmin } from '@/api/hooks/use-auth-me';

/**
 * Why an Admin-only control or view is not available to this key, or null.
 *
 * Null for an Admin key and while the role is loading, so an Admin never sees the note
 * flash by.
 *
 * @param role - The result of useIsAdmin
 * @param action - What only an Admin key can do, e.g. "change the bans"
 */
export function adminOnlyNote(role: ReturnType<typeof useIsAdmin>, action: string): string | null {
  if (role.isAdmin) return null;
  if (role.isKnown) return `Only an Admin key can ${action}.`;
  if (role.isError) return `Could not check this key's role; only an Admin key can ${action}.`;
  return null;
}
