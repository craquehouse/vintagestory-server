/**
 * Worlds page (Story 31.4, FR413, Epic 31 ADR-7 decision 2).
 *
 * Lists every world with its marks, state, created date, source and size. An Admin key
 * creates, switches, renames, makes primary and deletes worlds from here; a Monitor key
 * sees the list only, with no change control rendered at all. Worlds exist whether or not
 * a game server is installed, so the page always shows.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ArrowRightLeft, Loader2, Plus } from 'lucide-react';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { ApiError } from '@/api/errors';
import type { World } from '@/api/types';
import { PAGE_CONTENT_WIDTH } from '@/components/layout/content-width';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useWorlds } from '@/hooks/use-worlds';
import { adminOnlyNote } from '@/lib/admin-only-note';
import { formatFileSize } from '@/lib/file-size';
import { relativeTime } from '@/lib/relative-time';
import { NewWorldDialog } from './NewWorldDialog';
import { SwitchWorldDialog } from './SwitchWorldDialog';
import { findWorld, worldErrorText, worldSourceText } from './world-display';

/** The 502 an unreadable worlds.json gets: the page says what it means. */
const WORLDS_INVALID_TEXT =
  'The worlds list (worlds.json) cannot be read, so worlds cannot be shown or changed. The manager runs the main world until it is repaired; see the README, Worlds.';

function WorldState({ world }: { world: World }) {
  if (world.state === 'creating') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground"
        data-testid="world-state"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Creating…
      </span>
    );
  }
  if (world.state === 'failed') {
    return (
      <span className="block text-sm break-words text-destructive" data-testid="world-state">
        Failed: {worldErrorText(world.error)}
      </span>
    );
  }
  return null;
}

function WorldSize({ world }: { world: World }) {
  if (world.sizeBytes === null) {
    return <span data-testid="world-size">Not measured yet</span>;
  }
  return (
    <span
      data-testid="world-size"
      title={world.sizeAt ? `Measured ${relativeTime(world.sizeAt)}` : undefined}
    >
      {formatFileSize(world.sizeBytes)}
    </span>
  );
}

/**
 * Say when a world being created is ready or failed, once per world: the states seen are
 * remembered, so a later answer does not report it again.
 */
function useWorldStateToasts(worlds: World[]) {
  const seen = useRef(new Map<string, World['state']>());
  useEffect(() => {
    for (const world of worlds) {
      const before = seen.current.get(world.id);
      seen.current.set(world.id, world.state);
      if (before !== 'creating') continue;
      if (world.state === 'ready') toast.success(`World "${world.name}" is ready`);
      if (world.state === 'failed') {
        toast.error(`World "${world.name}" could not be created: ${worldErrorText(world.error)}`);
      }
    }
  }, [worlds]);
}

interface WorldRowProps {
  world: World;
  worlds: World[];
  /** The row's buttons; none for a Monitor key */
  actions?: React.ReactNode;
}

function WorldRow({ world, worlds, actions }: WorldRowProps) {
  const created = new Date(world.createdAt);
  return (
    <li
      className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-2"
      data-testid={`world-row-${world.id}`}
    >
      <span className="min-w-0 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium break-all" data-testid="world-name">
            {world.name}
          </span>
          {world.active && <Badge data-testid="world-active">Active</Badge>}
          {world.primary && (
            <Badge variant="outline" data-testid="world-primary">
              Primary
            </Badge>
          )}
          <WorldState world={world} />
        </span>
        <span className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
          <span>
            Created{' '}
            <time
              dateTime={world.createdAt}
              title={created.toLocaleString()}
              data-testid="world-created"
            >
              {created.toLocaleDateString()}
            </time>
          </span>
          <span aria-hidden="true">·</span>
          <span data-testid="world-source">{worldSourceText(world, worlds)}</span>
          <span aria-hidden="true">·</span>
          <WorldSize world={world} />
        </span>
      </span>
      {actions && <span className="flex flex-wrap gap-2">{actions}</span>}
    </li>
  );
}

export function WorldsPage() {
  const role = useIsAdmin();
  const { isAdmin } = role;
  // While the role loads the controls are shown disabled, so an Admin sees none jump in
  const roleLoading = !role.isKnown && !role.isError;
  const showControls = isAdmin || roleLoading;
  const worldsQuery = useWorlds();
  const heading = useRef<HTMLHeadingElement>(null);

  const [switchTarget, setSwitchTarget] = useState<World | null>(null);
  const [newWorldOpen, setNewWorldOpen] = useState(false);
  // A new key for each opening, so the form starts empty
  const [newWorldKey, setNewWorldKey] = useState(0);
  const creatingNoteId = useId();
  const newWorldNoteId = useId();

  const worlds = worldsQuery.data?.data?.worlds ?? [];
  const isCreating = worlds.some((w) => w.state === 'creating');
  const activeId = worldsQuery.data?.data?.active;
  // Story 31.3: the game cannot start while its own world is being copied (WORLD_BUSY)
  const copyingActive = worlds.some(
    (w) => w.state === 'creating' && w.source.startFrom === 'copy' && w.source.worldId === activeId
  );
  useWorldStateToasts(worlds);
  const { error } = worldsQuery;
  const invalid = error instanceof ApiError && error.code === 'WORLDS_INVALID';
  const readOnlyNote = adminOnlyNote(role, 'create, switch, rename or delete worlds');

  return (
    <div className="h-full overflow-auto" data-testid="worlds-page">
      <div className={`${PAGE_CONTENT_WIDTH} space-y-4`}>
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none">
            Worlds
          </h1>
          {showControls && (
            <Button
              className="min-h-11"
              disabled={!isAdmin || invalid || isCreating || !worldsQuery.data}
              aria-describedby={isCreating ? newWorldNoteId : undefined}
              onClick={() => {
                setNewWorldKey((key) => key + 1);
                setNewWorldOpen(true);
              }}
              data-testid="world-new"
            >
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              New world
            </Button>
          )}
        </div>

        {showControls && isCreating && (
          <p
            id={newWorldNoteId}
            className="text-sm text-muted-foreground"
            data-testid="worlds-one-at-a-time"
          >
            A world is being created; one at a time.
          </p>
        )}

        {copyingActive && (
          <p role="status" className="text-sm text-warning" data-testid="worlds-copying-active">
            The game server cannot be started until the copy is done.
          </p>
        )}

        {readOnlyNote && (
          <p role="note" className="text-sm text-muted-foreground" data-testid="worlds-read-only">
            {readOnlyNote}
          </p>
        )}

        {invalid ? (
          <div
            role="alert"
            className="space-y-1 text-sm text-destructive"
            data-testid="worlds-invalid"
          >
            <p>{WORLDS_INVALID_TEXT}</p>
            <p>{error.message}</p>
          </div>
        ) : (
          error && (
            // A failed poll keeps the last list (as the bans)
            <p className="text-sm text-destructive" data-testid="worlds-error">
              Could not read the worlds: {error.message}
              {worldsQuery.data ? ' Showing the last list read.' : ''}
            </p>
          )
        )}

        {worldsQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading worlds…</p>
        ) : invalid || worlds.length === 0 ? null : (
          <ul className="divide-y rounded-md border" data-testid="world-rows">
            {worlds.map((world) => (
              <WorldRow
                key={world.id}
                world={world}
                worlds={worlds}
                actions={
                  showControls &&
                  world.state === 'ready' &&
                  !world.active && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      disabled={!isAdmin || isCreating}
                      aria-describedby={isCreating ? creatingNoteId : undefined}
                      aria-label={`Switch to ${world.name}`}
                      onClick={() => setSwitchTarget(world)}
                      data-testid="world-switch"
                    >
                      <ArrowRightLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                      Switch
                    </Button>
                  )
                }
              />
            ))}
          </ul>
        )}

        {showControls && isCreating && (
          <p
            id={creatingNoteId}
            className="text-sm text-muted-foreground"
            data-testid="worlds-creating-note"
          >
            A world is being created; switch when it is done.
          </p>
        )}

        {isAdmin && (
          <NewWorldDialog
            key={newWorldKey}
            open={newWorldOpen}
            onOpenChange={setNewWorldOpen}
            worlds={worlds}
          />
        )}

        {isAdmin && switchTarget && (
          <SwitchWorldDialog
            key={switchTarget.id}
            target={switchTarget}
            active={findWorld(worldsQuery.data, worldsQuery.data?.data?.active)}
            onClose={() => setSwitchTarget(null)}
          />
        )}
      </div>
    </div>
  );
}
