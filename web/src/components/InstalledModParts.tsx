/**
 * InstalledModParts - content shared by the installed mods table and its phone cards
 * (Story 16.5).
 *
 * ModTable's columns and InstalledModCard render the same parts, so both layouts show
 * the same information with the same test IDs and accessible names. Only one layout is
 * mounted at a time (ModTable switches with useMediaQuery).
 */

import { Link } from 'react-router';
import { ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { CompatibilityBadge } from '@/components/CompatibilityBadge';
import { OPENS_IN_NEW_TAB } from '@/lib/new-tab';
import { BROWSE_PATH } from '@/lib/browse-search';
import type {
  CompatibilityStatus,
  ModCompatibility as ModCompatibilityInfo,
  ModInfo,
  ModUpdateStatus,
} from '@/api/types';

/** Installed mod with compatibility and update data, as the table and cards render it. */
export interface ModTableRow extends ModInfo {
  compatibilityStatus: CompatibilityStatus;
  /** Story 16.3: message and latest supported game version for the installed release */
  compatibility?: ModCompatibilityInfo;
  /** Story 14.3: update status from GET /mods/updates */
  updateStatus?: ModUpdateStatus;
  /** Story 24.7: false while the compatibility is loading (it then reads not_verified) */
  compatibilityKnown?: boolean;
}

/**
 * Whether the mod was uploaded or installed from a link, so the mod database is never
 * asked about it (Story 28.1, Epic 28 ADR-2).
 */
export function isManualMod(mod: Pick<ModInfo, 'source'>): boolean {
  return mod.source === 'upload' || mod.source === 'url';
}

/**
 * Whether the mod has no mod database page: the database does not know it (Story 24.4,
 * FR335), or it was uploaded or installed from a link (Story 28.1).
 */
export function isLocalMod(mod: ModTableRow): boolean {
  return isManualMod(mod) || mod.updateStatus?.reason === 'not_in_database';
}

function modDatabaseUrl(mod: ModInfo): string {
  return mod.assetId > 0
    ? `https://mods.vintagestory.at/show/mod/${mod.assetId}`
    : `https://mods.vintagestory.at/${mod.slug}`;
}

/**
 * Mod name linking to its detail page in the app, with an icon link to its mod database
 * page and the slug under it when a name exists. A local mod (one the mod database does not know, Story 24.4) has neither: plain text.
 */
export function ModNameLink({ mod, local = false }: { mod: ModInfo; local?: boolean }) {
  if (local) {
    return (
      <div>
        <div className="font-medium" data-testid={`mod-name-${mod.slug}`}>
          {mod.name || mod.slug}
        </div>
        {mod.name && <div className="text-sm text-muted-foreground">{mod.slug}</div>}
      </div>
    );
  }
  return (
    <div>
      <div className="font-medium">
        <Link
          to={`${BROWSE_PATH}/${mod.slug}`}
          className="hover:underline"
          data-testid={`mod-detail-link-${mod.slug}`}
        >
          {mod.name || mod.slug}
        </Link>{' '}
        <a
          href={modDatabaseUrl(mod)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex size-6 items-center justify-center rounded align-middle text-muted-foreground hover:text-foreground max-lg:size-11"
          title="Open on ModDB"
          aria-label={`Open ${mod.name || mod.slug} on ModDB ${OPENS_IN_NEW_TAB}`}
          data-testid={`mod-link-${mod.slug}`}
        >
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
      {mod.name && <div className="text-sm text-muted-foreground">{mod.slug}</div>}
    </div>
  );
}

interface ModCompatibilityProps {
  slug: string;
  status: CompatibilityStatus;
  compatibility?: ModCompatibilityInfo;
  /**
   * Show the compatibility message as text for unverified and incompatible mods.
   * The badge tooltip cannot be reached by touch, so the phone cards turn this on.
   */
  showMessage?: boolean;
}

/**
 * Compatibility badge (message as tooltip) and, for unverified and incompatible mods,
 * the most recent supported game version (Story 16.3, Epic 16 ADR-2 decision 5).
 */
export function ModCompatibility({
  slug,
  status,
  compatibility,
  showMessage,
}: ModCompatibilityProps) {
  const isFlagged = status !== 'compatible';
  const latestSupported = isFlagged ? compatibility?.latestSupportedGameVersion : null;
  const message = showMessage && isFlagged ? compatibility?.message : null;
  const badgeRow = (
    <div className="flex flex-wrap items-center gap-2">
      <CompatibilityBadge status={status} message={compatibility?.message} />
      {latestSupported && (
        <span
          className="text-xs text-muted-foreground whitespace-nowrap"
          data-testid={`mod-latest-supported-${slug}`}
        >
          Supports up to {latestSupported}
        </span>
      )}
    </div>
  );

  if (!message) return badgeRow;

  return (
    <div className="space-y-1">
      {badgeRow}
      <p
        className="text-xs text-muted-foreground break-words"
        data-testid={`mod-compatibility-message-${slug}`}
      >
        {message}
      </p>
    </div>
  );
}

interface ModEnableToggleProps {
  mod: ModInfo;
  isToggling: boolean;
  onToggle: () => void;
  /** False for a key that may not change mods: the switch only shows the state */
  canChange: boolean;
  /** The element saying why the switch cannot be used */
  readOnlyNoteId?: string;
}

/** Enable/disable switch with a spinner while the change is running. */
export function ModEnableToggle({
  mod,
  isToggling,
  onToggle,
  canChange,
  readOnlyNoteId,
}: ModEnableToggleProps) {
  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={mod.enabled}
        onCheckedChange={onToggle}
        disabled={isToggling || !canChange}
        aria-describedby={readOnlyNoteId}
        data-testid={`mod-toggle-${mod.slug}`}
        aria-label={`${mod.enabled ? 'Disable' : 'Enable'} ${mod.name || mod.slug}`}
      />
      {isToggling && (
        <Loader2
          className="h-4 w-4 animate-spin text-muted-foreground"
          data-testid={`mod-toggle-spinner-${mod.slug}`}
        />
      )}
    </div>
  );
}

interface ModRemoveButtonProps {
  mod: ModInfo;
  onRemove: () => void;
  /** Extra classes, e.g. a larger touch size on the cards */
  className?: string;
}

/** Icon button that asks to remove the mod (the confirmation dialog lives in ModTable). */
export function ModRemoveButton({ mod, onRemove, className }: ModRemoveButtonProps) {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onRemove}
      className={className}
      data-testid={`mod-remove-${mod.slug}`}
      aria-label={`Remove ${mod.name || mod.slug}`}
    >
      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
    </Button>
  );
}
