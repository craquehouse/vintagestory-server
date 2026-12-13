/**
 * Players page (Epic 27, ADR-9): who may join the game server.
 *
 * Story 27.6: the whitelist mode and the whitelist. Story 27.7: the bans. The lists are read from the game at
 * any time; adding and removing go through the running game, so they are disabled while
 * it is not running. A Monitor key sees the lists without any change control.
 */

import { ServerStatusBadge } from '@/components/ServerStatusBadge';
import { EmptyServerState } from '@/components/EmptyServerState';
import { useServerStatus } from '@/hooks/use-server-status';
import { adminOnlyNote } from '@/lib/admin-only-note';
import { isServerInstalled } from '@/lib/server-utils';
import { PAGE_CONTENT_WIDTH } from '@/components/layout/content-width';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { WhitelistModeSection } from './WhitelistModeSection';
import { WhitelistSection } from './WhitelistSection';
import { BansSection } from './BansSection';

export function PlayersPage() {
  const { data: statusResponse, isLoading, error } = useServerStatus();
  const serverState = statusResponse?.data?.state ?? 'not_installed';
  const isInstalled = isServerInstalled(serverState);
  const role = useIsAdmin();
  const { isAdmin } = role;
  const running = serverState === 'running';

  return (
    <div className="h-full overflow-auto" data-testid="players-page">
      <div className={`${PAGE_CONTENT_WIDTH} space-y-4`} data-testid="players-page-content">
        <div className="mb-6 flex items-center justify-between" data-testid="players-page-header">
          <h1 className="text-2xl font-bold">Players</h1>
          {isInstalled && <ServerStatusBadge state={serverState} />}
        </div>

        {isLoading ? (
          <p className="text-muted-foreground">Loading server status...</p>
        ) : error ? (
          <p className="text-destructive">Error: {error.message}</p>
        ) : isInstalled ? (
          <>
            <WhitelistModeSection
              canChange={isAdmin}
              readOnlyNote={adminOnlyNote(role, 'change the whitelist mode')}
            />
            <WhitelistSection
              canChange={isAdmin}
              readOnlyNote={adminOnlyNote(role, 'change the whitelist')}
              running={running}
            />
            <BansSection
              canChange={isAdmin}
              readOnlyNote={adminOnlyNote(role, 'ban or unban players')}
              running={running}
            />
          </>
        ) : (
          <EmptyServerState
            isInstalling={serverState === 'installing'}
            notInstalledMessage="Install a VintageStory server to manage its players."
            installingMessage="Players will be available once installation completes."
            testId="players-page-empty"
          />
        )}
      </div>
    </div>
  );
}
