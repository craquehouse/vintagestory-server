/**
 * ModCard - Card component for displaying a single mod in the browse grid.
 *
 * Displays: thumbnail (or placeholder), name, author, download count,
 * and short description.
 *
 * Story 10.5: Enhanced with thumbnail.
 * Story 10.8: Added install button with confirmation dialog.
 * Story 17.2: Install sends the lookup's `installModId` and `latestVersion` (what a
 * plain install picks). When the details could not be loaded, or no release has a file,
 * a toast says so and nothing is offered to install. The dialog shows the compatibility
 * of that release, not the one of the newest release, which can be a pre-release.
 * Story 17.4: the card shows Installed when any of the entry's mod IDs is installed,
 * matched without case, with the same helper as the detail page.
 * Story 18.3: the card says whether the entry has a release tagged for the installed
 * game version (Epic 18 ADR-3); not a compatibility verdict.
 *
 * The name is a link to the detail page whose hit area covers the card, so middle-click,
 * Cmd/Ctrl+click and the keyboard work as on any link. Controls that do something else
 * are raised above it (`relative z-10`).
 *
 * The Install button is for Admin keys only; every key sees what is installed.
 */

import { useState, useEffect } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Download, Users, TrendingUp, ExternalLink, Package, Check, Loader2 } from 'lucide-react';
import { Card, CardContent, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { InstallConfirmDialog } from '@/components/InstallConfirmDialog';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useModDetail } from '@/hooks/use-mod-detail';
import { formatNumber } from '@/lib/utils';
import { SideBadge } from '@/components/SideBadge';
import { installCompatibility } from '@/lib/mod-compatibility';
import { findInstalledModByIds } from '@/lib/mod-ids';
import { OPENS_IN_NEW_TAB } from '@/lib/new-tab';
import { BROWSE_PATH } from '@/lib/browse-search';
import type { ModBrowseItem } from '@/api/types';

interface ModCardProps {
  /** Mod data to display */
  mod: ModBrowseItem;
  /** Called when the card's link opens the mod in this tab (not in a new tab or window) */
  onOpen?: (slug: string) => void;
  /** Navigation state of the card's link */
  linkState?: unknown;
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
export function ModCard({ mod, onOpen, linkState, installedMods, gameVersion }: ModCardProps) {
  const { isAdmin } = useIsAdmin();
  const [isInstallDialogOpen, setIsInstallDialogOpen] = useState(false);
  const [shouldFetchDetails, setShouldFetchDetails] = useState(false);
  // The logo that failed to load; another URL is tried again
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);

  // Check if this mod is already installed, under any of its mod IDs (Story 17.4)
  const isInstalled = findInstalledModByIds(installedMods, [mod.slug, ...mod.modIds]) !== undefined;

  // Lazy-load mod details when Install button is clicked
  const {
    data: modDetails,
    isLoading: isLoadingDetails,
    error: detailsError,
  } = useModDetail(shouldFetchDetails ? mod.slug : '');

  // Handle install button click - fetch details first, then open dialog
  const handleInstallClick = () => setShouldFetchDetails(true);

  // Open the dialog once the details are loaded; without a release to install, say why
  const detailsLoaded = modDetails !== undefined;
  const hasInstallableRelease = Boolean(modDetails?.data?.latestVersion);
  useEffect(() => {
    if (!shouldFetchDetails || isLoadingDetails) return;
    if (hasInstallableRelease) {
      setIsInstallDialogOpen(true);
      // Note: Don't reset shouldFetchDetails here - it keeps the query enabled
      // so modDetails stays available. Reset when dialog closes instead.
    } else if (detailsLoaded) {
      toast.error(`${mod.name} cannot be installed`, {
        description: 'The mod database has no downloadable release of this mod.',
      });
      setShouldFetchDetails(false);
    } else if (detailsError) {
      toast.error(`Could not load the details of ${mod.name}`, {
        description: detailsError.message,
      });
      setShouldFetchDetails(false);
    }
  }, [
    shouldFetchDetails,
    isLoadingDetails,
    hasInstallableRelease,
    detailsLoaded,
    detailsError,
    mod.name,
  ]);

  // Reset fetch state when dialog closes (keeps query enabled while dialog is open)
  const handleDialogOpenChange = (open: boolean) => {
    setIsInstallDialogOpen(open);
    if (!open) {
      setShouldFetchDetails(false);
    }
  };

  const handleLinkClick = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    onOpen?.(mod.slug);
  };

  return (
    <>
      <Card
        className="relative h-full transition-shadow hover:shadow-lg"
        data-testid={`mod-card-${mod.slug}`}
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

        {/* Not CardHeader: it is a size container, which some browsers make the containing
            block of the name link's hit area, so the link would not cover the card */}
        <div className="flex flex-col gap-2 px-6 pb-2">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="text-base">
              <span className="inline-flex items-center gap-1">
                <Link
                  to={`${BROWSE_PATH}/${mod.slug}`}
                  state={linkState}
                  onClick={handleLinkClick}
                  className="outline-none after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  data-testid={`mod-card-name-${mod.slug}`}
                >
                  {mod.name}
                </Link>
                <a
                  href={`https://mods.vintagestory.at/show/mod/${mod.assetId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="relative z-10 text-muted-foreground hover:text-foreground focus:outline-none focus:ring-1 focus:ring-ring rounded"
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
        </div>
        <CardContent className="pt-0 flex-1 flex flex-col">
          {mod.summary && (
            <p
              className="text-sm text-muted-foreground line-clamp-2 mb-3"
              data-testid={`mod-card-summary-${mod.slug}`}
            >
              {mod.summary}
            </p>
          )}
          {/* Raised so the pointer reaches the tooltips that name the icons */}
          <div className="relative z-10 flex w-fit items-center gap-4 text-sm text-muted-foreground">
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
            // Raised as a whole, so a click on the disabled button does not open the mod
            <div className="relative z-10 mt-auto border-t pt-3">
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
        compatibility={installCompatibility(modDetails?.data, modDetails?.data?.latestVersion)}
        open={isInstallDialogOpen}
        onOpenChange={handleDialogOpenChange}
      />
    </>
  );
}
