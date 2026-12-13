/**
 * ModCard - Card component for displaying a single mod in the browse grid.
 *
 * Displays: thumbnail (or placeholder), name, author, download count,
 * and short description.
 *
 * Story 10.5: Enhanced with thumbnail.
 * Story 10.8: Added install button with confirmation dialog.
 * Story 17.2: Install sends the lookup's `installModId` and `latestVersion` (what a
 * plain install picks); when the details could not be loaded it sends the card's
 * slug and no version, and the API picks (never the string 'latest').
 * Story 17.4: the card shows Installed when any of the entry's mod IDs is installed,
 * matched without case, with the same helper as the detail page.
 * Story 18.3: the card says whether the entry has a release tagged for the installed
 * game version (Epic 18 ADR-3); not a compatibility verdict.
 * The Install button is for Admin keys only; every key sees what is installed.
 */

import { useState, useEffect } from 'react';
import { Download, Users, TrendingUp, ExternalLink, Package, Check, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { InstallConfirmDialog } from '@/components/InstallConfirmDialog';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useModDetail } from '@/hooks/use-mod-detail';
import { formatNumber } from '@/lib/utils';
import { SideBadge } from '@/components/SideBadge';
import { findInstalledModByIds } from '@/lib/mod-ids';
import { OPENS_IN_NEW_TAB } from '@/lib/new-tab';
import type { ModBrowseItem } from '@/api/types';

interface ModCardProps {
  /** Mod data to display */
  mod: ModBrowseItem;
  /** Click handler for card navigation (optional) */
  onClick?: () => void;
  /** Installed mods, their `slug` is the mod ID; omit to hide the install footer */
  installedMods?: readonly { slug: string }[];
  /** The game version the cards' flags refer to; from the browse response (Story 18.3) */
  gameVersion?: string | null;
}

/**
 * Whether the entry has a release tagged for the installed game version (Story 18.3,
 * Epic 18 ADR-3). Not a compatibility verdict: the detail page judges the release an
 * install would pick. Shows nothing when the flag or the version is unknown.
 */
function GameVersionIndicator({
  slug,
  hasRelease,
  gameVersion,
}: {
  slug: string;
  hasRelease: boolean | null;
  gameVersion: string | null | undefined;
}) {
  if (!gameVersion) return null;
  if (hasRelease === true) {
    return (
      <div className="mt-2" data-testid={`mod-card-game-version-${slug}`} data-has-release="true">
        <Badge variant="secondary" className="max-w-full whitespace-normal text-left">
          Has a release for {gameVersion}
        </Badge>
      </div>
    );
  }
  // VSS-4f3, maintainer's open choice: delete this block for positive-only cards
  if (hasRelease === false) {
    return (
      <p
        className="mt-2 text-xs text-muted-foreground"
        data-testid={`mod-card-game-version-${slug}`}
        data-has-release="false"
      >
        No release for {gameVersion}
      </p>
    );
  }
  return null;
}

/**
 * Card displaying mod information in the browse grid.
 *
 * Shows thumbnail (or placeholder), name, author, download count,
 * and short description.
 *
 * @example
 * <ModCard mod={modBrowseItem} />
 */
export function ModCard({ mod, onClick, installedMods, gameVersion }: ModCardProps) {
  const { isAdmin } = useIsAdmin();
  const [isInstallDialogOpen, setIsInstallDialogOpen] = useState(false);
  const [shouldFetchDetails, setShouldFetchDetails] = useState(false);
  // The logo that failed to load; another URL is tried again
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);

  // Check if this mod is already installed, under any of its mod IDs (Story 17.4)
  const isInstalled = findInstalledModByIds(installedMods, [mod.slug, ...mod.modIds]) !== undefined;

  // Only apply clickable styles when onClick handler is provided
  const clickableStyles = onClick ? 'cursor-pointer hover:shadow-lg transition-shadow' : '';

  // Lazy-load mod details when Install button is clicked
  const {
    data: modDetails,
    isLoading: isLoadingDetails,
    isError,
  } = useModDetail(shouldFetchDetails ? mod.slug : '');

  // Handle install button click - fetch details first, then open dialog
  const handleInstallClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShouldFetchDetails(true);
  };

  // Open dialog once details are loaded or fetch fails
  useEffect(() => {
    if (shouldFetchDetails && !isLoadingDetails && (modDetails || isError)) {
      setIsInstallDialogOpen(true);
      // Note: Don't reset shouldFetchDetails here - it keeps the query enabled
      // so modDetails stays available. Reset when dialog closes instead.
    }
  }, [shouldFetchDetails, modDetails, isLoadingDetails, isError]);

  // Reset fetch state when dialog closes (keeps query enabled while dialog is open)
  const handleDialogOpenChange = (open: boolean) => {
    setIsInstallDialogOpen(open);
    if (!open) {
      setShouldFetchDetails(false);
    }
  };

  return (
    <>
      <Card
        className={`h-full ${clickableStyles}`}
        data-testid={`mod-card-${mod.slug}`}
        onClick={onClick}
      >
        {/* Thumbnail */}
        <div
          className="relative aspect-video overflow-hidden rounded-t-lg bg-muted"
          data-testid={`mod-card-thumbnail-${mod.slug}`}
        >
          {mod.logoUrl && mod.logoUrl !== failedLogoUrl ? (
            <img
              src={mod.logoUrl}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setFailedLogoUrl(mod.logoUrl)}
              alt={`${mod.name} thumbnail`}
              className="h-full w-full object-cover"
              data-testid={`mod-card-logo-${mod.slug}`}
            />
          ) : (
            <div
              className="flex h-full items-center justify-center"
              data-testid={`mod-card-placeholder-${mod.slug}`}
            >
              <Package className="h-12 w-12 text-muted-foreground" />
            </div>
          )}
        </div>

        <CardHeader className="pb-2">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="text-base">
              <span className="inline-flex items-center gap-1">
                <span
                  className={`hover:underline${onClick ? ' cursor-pointer' : ''}`}
                  data-testid={`mod-card-name-${mod.slug}`}
                  {...(onClick && {
                    role: 'button',
                    tabIndex: 0,
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onClick();
                      }
                    },
                  })}
                >
                  {mod.name}
                </span>
                <a
                  href={`https://mods.vintagestory.at/show/mod/${mod.assetId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-muted-foreground hover:text-foreground focus:outline-none focus:ring-1 focus:ring-ring rounded"
                  onClick={(e) => e.stopPropagation()}
                  data-testid={`mod-card-link-${mod.slug}`}
                  title="Open on ModDB"
                  aria-label={`Open ${mod.name} on ModDB ${OPENS_IN_NEW_TAB}`}
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </span>
            </CardTitle>
          </div>
          <p className="text-sm text-muted-foreground" data-testid={`mod-card-author-${mod.slug}`}>
            by {mod.author}
          </p>
        </CardHeader>
        <CardContent className="pt-0 flex-1 flex flex-col">
          {mod.summary && (
            <p
              className="text-sm text-muted-foreground line-clamp-2 mb-3"
              data-testid={`mod-card-summary-${mod.slug}`}
            >
              {mod.summary}
            </p>
          )}
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <span
              className="inline-flex items-center gap-1"
              title="Downloads"
              data-testid={`mod-card-downloads-${mod.slug}`}
            >
              <Download className="h-3.5 w-3.5" />
              {formatNumber(mod.downloads)}
            </span>
            <span
              className="inline-flex items-center gap-1"
              title="Followers"
              data-testid={`mod-card-follows-${mod.slug}`}
            >
              <Users className="h-3.5 w-3.5" />
              {formatNumber(mod.follows)}
            </span>
            <span
              className="inline-flex items-center gap-1"
              title="Trending"
              data-testid={`mod-card-trending-${mod.slug}`}
            >
              <TrendingUp className="h-3.5 w-3.5" />
              {formatNumber(mod.trendingPoints)}
            </span>
          </div>
          <div className="mt-2" data-testid={`mod-card-side-${mod.slug}`}>
            <SideBadge side={mod.side} />
          </div>
          <GameVersionIndicator
            slug={mod.slug}
            hasRelease={mod.hasReleaseForGameVersion}
            gameVersion={gameVersion}
          />

          {/* Install button or Installed indicator (Story 10.8) */}
          {installedMods !== undefined && (isInstalled || isAdmin) && (
            <div className="mt-auto pt-3 border-t">
              {isInstalled ? (
                <div
                  className="flex items-center gap-1.5 text-sm text-success"
                  data-testid={`mod-card-installed-${mod.slug}`}
                >
                  <Check className="h-4 w-4" />
                  <span>Installed</span>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  onClick={handleInstallClick}
                  disabled={isLoadingDetails}
                  data-testid={`mod-card-install-${mod.slug}`}
                >
                  {isLoadingDetails ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                      Loading...
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4 mr-1.5" />
                      Install
                    </>
                  )}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Install confirmation dialog */}
      <InstallConfirmDialog
        mod={{
          // An empty install mod ID (an entry without mod IDs) falls back to the card slug
          slug: modDetails?.data?.installModId || mod.slug,
          name: mod.name,
          version: modDetails?.data?.latestVersion,
          logoUrl: mod.logoUrl,
          author: mod.author,
        }}
        compatibility={{
          status: modDetails?.data?.compatibility?.status ?? 'not_verified',
          message: modDetails?.data?.compatibility?.message,
        }}
        open={isInstallDialogOpen}
        onOpenChange={handleDialogOpenChange}
      />
    </>
  );
}
