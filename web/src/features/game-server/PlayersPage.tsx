/**
 * Players page (Epic 27, ADR-9): who plays and who may join the game server.
 *
 * Story 27.6: the whitelist mode and the whitelist. Story 27.7: the bans. The lists are read from the game at
 * any time; adding and removing go through the running game, so they are disabled while
 * it is not running. A Monitor key sees the lists without any change control.
 *
 * Story 30.3: the players with their recorded sessions come first. An Admin's private notes
 * are read once here, shown in all three lists and edited in one dialog; no other key asks
 * for them at all.
 */

import { useRef, useState } from 'react';
import { ServerStatusBadge } from '@/components/ServerStatusBadge';
import { EmptyServerState } from '@/components/EmptyServerState';
import { useServerStatus } from '@/hooks/use-server-status';
import { adminOnlyNote } from '@/lib/admin-only-note';
import { usePlayerNotes } from '@/hooks/use-players';
import { isServerInstalled } from '@/lib/server-utils';
import { PAGE_CONTENT_WIDTH } from '@/components/layout/content-width';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { WhitelistModeSection } from './WhitelistModeSection';
import { WhitelistSection } from './WhitelistSection';
import { BansSection } from './BansSection';
import { PlayerNoteDialog } from './PlayerNoteDialog';
import { PlayersSection } from './PlayersSection';
import type { NotedPlayer, PrivateNotes } from './private-notes';

export function PlayersPage() {
  const { data: statusResponse, isLoading, error } = useServerStatus();
  const serverState = statusResponse?.data?.state ?? 'not_installed';
  const isInstalled = isServerInstalled(serverState);
  const role = useIsAdmin();
  const { isAdmin } = role;
  const running = serverState === 'running';

  const notesQuery = usePlayerNotes({ enabled: isAdmin && isInstalled });
  const noteList = isAdmin ? notesQuery.data?.data?.notes : undefined;
  const [noted, setNoted] = useState<NotedPlayer | null>(null);
  const noteOpener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const notes: PrivateNotes | undefined = noteList && {
    byUid: new Map(noteList.map((note) => [note.uid, note])),
    onEdit: (player, opener) => {
      noteOpener.current = opener;
      setNoted(player);
    },
  };

  return (
    <div className="h-full overflow-auto" data-testid="players-page">
      <div className={`${PAGE_CONTENT_WIDTH} space-y-4`} data-testid="players-page-content">
        <div className="mb-6 flex items-center justify-between" data-testid="players-page-header">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
            Players
          </h1>
          {isInstalled && <ServerStatusBadge state={serverState} />}
        </div>

        {isLoading ? (
          <p className="text-muted-foreground">Loading server status...</p>
        ) : error && !statusResponse ? (
          // Only without an earlier answer: a failed poll must not close a dialog with
          // an unsaved note in it
          <p className="text-destructive">Error: {error.message}</p>
        ) : isInstalled ? (
          <>
            <PlayersSection notes={notes} notesError={isAdmin ? notesQuery.error : null} />
            <WhitelistModeSection
              canChange={isAdmin}
              readOnlyNote={adminOnlyNote(role, 'change the whitelist mode')}
            />
            <WhitelistSection
              canChange={isAdmin}
              readOnlyNote={adminOnlyNote(role, 'change the whitelist')}
              running={running}
              notes={notes}
            />
            <BansSection
              canChange={isAdmin}
              readOnlyNote={adminOnlyNote(role, 'ban or unban players')}
              running={running}
              notes={notes}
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

        {isAdmin && (
          <PlayerNoteDialog
            player={noted}
            notes={notes?.byUid}
            onClose={() => setNoted(null)}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              // The row can be gone: a player listed only for a note that was removed
              if (noteOpener.current?.isConnected) noteOpener.current.focus();
              else heading.current?.focus({ preventScroll: true });
            }}
          />
        )}
      </div>
    </div>
  );
}
