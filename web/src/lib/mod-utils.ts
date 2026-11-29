/**
 * Mod-related utility functions.
 *
 * VSS-195: Slug and URL detection for the BrowseTab search.
 */

/**
 * Pattern to match VintageStory mod database URLs.
 * Captures the slug portion, stopping at query params (?) or hash (#).
 *
 * Examples:
 * - https://mods.vintagestory.at/smithingplus → captures "smithingplus"
 * - mods.vintagestory.at/modname?tab=files → captures "modname"
 */
const MODDB_URL_PATTERN = /mods\.vintagestory\.at\/([a-zA-Z0-9_-]+)(?:[?#]|$)/;

/**
 * Valid slug character pattern.
 * Slugs can contain: letters, numbers, underscores, hyphens.
 */
const VALID_SLUG_PATTERN = /^[a-zA-Z0-9_-]+$/;

/**
 * Checks if a string looks like a mod slug (valid characters only).
 *
 * Valid slug characters: letters (a-z, A-Z), numbers (0-9), underscores (_), hyphens (-).
 *
 * @param input - String to check
 * @returns true if input matches slug pattern (non-empty, valid chars only)
 */
export function isValidSlug(input: string): boolean {
  return VALID_SLUG_PATTERN.test(input.trim());
}

/**
 * Detects if input looks like a mod slug or URL (not a search query).
 *
 * Returns the extracted slug if the input appears to be a direct mod reference,
 * or null if it looks like a regular search query.
 *
 * Detection heuristics:
 * - Contains mods.vintagestory.at URL pattern
 * - Is a single word matching slug pattern (no spaces, valid chars: a-zA-Z0-9_-)
 *
 * @param input - User input from search field
 * @returns Extracted slug or null if input is a search query
 */
export function detectSlugOrUrl(input: string): string | null {
  const trimmed = input.trim();

  if (!trimmed) {
    return null;
  }

  // Check for URL pattern first
  const urlMatch = trimmed.match(MODDB_URL_PATTERN);
  if (urlMatch) {
    return urlMatch[1].toLowerCase();
  }

  // If it has spaces, it's a search query
  if (trimmed.includes(' ')) {
    return null;
  }

  // Single word - check if it looks like a slug
  // Must be all valid slug characters
  if (isValidSlug(trimmed)) {
    return trimmed.toLowerCase();
  }

  return null;
}

/**
 * A mod's page on the mod database, `mods.vintagestory.at/show/mod/<asset id>` (VSS-4ry8).
 * The number is the asset ID, which the mod API does not look up; the manager's lookup
 * route resolves the whole link to the mod.
 */
const MOD_PAGE_PATTERN = /^(?:https?:\/\/)?mods\.vintagestory\.at\/show\/mod\/(\d+)\/?(?:[?#]|$)/i;

/**
 * Whether the input is a mod page link (`https://mods.vintagestory.at/show/mod/79152`,
 * with or without the scheme, a query string or a fragment).
 *
 * @param input - User input from the search field
 * @returns The link, trimmed, or null for anything else
 */
export function detectModPageLink(input: string): string | null {
  const trimmed = input.trim();
  return MOD_PAGE_PATTERN.test(trimmed) ? trimmed : null;
}
