/**
 * GameConfigPanel component for managing game server settings.
 *
 * Displays game settings organized into groups with validation.
 * Handles loading, error states, and auto-save on blur.
 *
 * Layout (Story 16.6, Epic 16 ADR-3): the panel is at most 1280px wide and centered
 * (PAGE_CONTENT_WIDTH, shared with Layout since Story 21.8).
 * Below `xl` the groups stack in one column. From `xl` Server Info spans the panel with
 * its fields in two columns, followed by two independent column stacks (Player Settings
 * then Network on the left, World Settings on the right), so collapsing a group only
 * moves its own column and no card stretches to its neighbor's height.
 *
 * Story 6.4: Settings UI
 * Story 17.5: a secret setting whose value the API withheld (it has `configured`, which
 * only a key that is not Admin receives) shows whether it is set instead of a field.
 * Story 17.6: a boolean with no value is shown at the game's `default` when the API
 * sends one (the secret branch above stays first; a secret never has a default).
 * Story 23.3: only an Admin key can change settings, so for any other key (and while the
 * role is loading or unknown) every field is disabled, with a note saying why.
 * Story 25.2: a warning above the groups when a mod or save path in serverconfig.json is
 * wrong (ServerConfigPathsWarning, its own query).
 * Story 25.4: a setting the game keeps (Entity Spawning, it has `source`) can be changed
 * only when its value came from the running game; otherwise the description says when
 * the game last reported it. The settings are fetched again when the server state
 * changes, and on each status poll while the game has not reported the value yet.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { SettingField } from '@/components/SettingField';
import { SettingGroup } from '@/components/SettingGroup';
import { SecretSettingStatus } from '@/components/SecretSettingStatus';
import { ServerConfigPathsWarning } from '@/components/ServerConfigPathsWarning';
import { ConnectionLostBanner } from '@/components/ConnectionLostBanner';
import { Skeleton } from '@/components/ui/skeleton';
import { useGameConfig, useUpdateGameSetting } from '@/hooks/use-game-config';
import { useServerStatus } from '@/hooks/use-server-status';
import { queryKeys } from '@/api/query-keys';
import { relativeTime } from '@/lib/relative-time';
import { validators, type SettingValue, type Validator } from '@/hooks/use-setting-field';
import type { GameSetting, SettingType } from '@/api/types';
import { PAGE_CONTENT_WIDTH } from '@/components/layout/content-width';
import { useIsAdmin } from '@/api/hooks/use-auth-me';

/**
 * Setting definition with display metadata.
 */
interface SettingDefinition {
  key: string;
  label: string;
  description?: ReactNode;
  validate?: Validator<SettingValue>;
  /** Story 16.8: mask the value (password) behind a show/hide toggle */
  masked?: boolean;
}

/**
 * Server Info settings - basic server identification.
 */
const SERVER_INFO_SETTINGS: SettingDefinition[] = [
  {
    key: 'ServerName',
    label: 'Server Name',
    description: 'The name shown in the server browser',
    validate: validators.required('Server name is required'),
  },
  {
    key: 'ServerDescription',
    label: 'Description',
    description: 'A brief description of your server',
  },
  {
    key: 'WelcomeMessage',
    label: 'Welcome Message',
    description: 'Message shown when players join (MOTD)',
  },
  {
    key: 'Password',
    label: 'Password',
    description: 'Leave empty for no password protection',
    masked: true,
  },
];

/**
 * Player settings - player-related configuration.
 */
const PLAYER_SETTINGS: SettingDefinition[] = [
  {
    key: 'MaxClients',
    label: 'Max Players',
    description: 'Maximum number of simultaneous players',
    validate: validators.compose(
      validators.positiveInt('Must be a positive integer'),
      validators.range(1, 128, 'Must be between 1 and 128')
    ),
  },
  {
    key: 'AllowPvP',
    label: 'Allow PvP',
    description: 'Allow players to attack each other',
  },
  {
    // Story 27.3: the choice shows what each value means for joining
    key: 'WhitelistMode',
    label: 'Whitelist Mode',
    description: (
      <>
        Who may join; manage the list on the{' '}
        <Link
          to="/game-server/players"
          className="underline underline-offset-2 hover:text-foreground"
        >
          Players page
        </Link>
      </>
    ),
  },
];

/**
 * World settings - gameplay mechanics.
 */
const WORLD_SETTINGS: SettingDefinition[] = [
  {
    key: 'MaxChunkRadius',
    label: 'Max Chunk Radius',
    description: 'Maximum view distance (affects performance)',
    validate: validators.compose(
      validators.positiveInt('Must be a positive integer'),
      validators.range(1, 32, 'Must be between 1 and 32')
    ),
  },
  {
    key: 'AllowFireSpread',
    label: 'Allow Fire Spread',
    description: 'Whether fire can spread to nearby blocks',
  },
  {
    key: 'AllowFallingBlocks',
    label: 'Allow Falling Blocks',
    description: 'Whether blocks can fall (gravel, sand, etc.)',
  },
  {
    key: 'EntitySpawning',
    label: 'Entity Spawning',
    description: 'Whether creatures can spawn naturally',
  },
  {
    key: 'PassTimeWhenEmpty',
    label: 'Pass Time When Empty',
    description: 'Continue time progression when no players online',
  },
];

/**
 * Network settings - connection and visibility.
 */
const NETWORK_SETTINGS: SettingDefinition[] = [
  {
    key: 'Port',
    label: 'Port',
    description: 'Server port',
    validate: validators.port('Port must be between 1 and 65535'),
  },
  {
    key: 'Ip',
    label: 'IP Address',
    description: 'IP to bind to',
  },
  {
    key: 'AdvertiseServer',
    label: 'Advertise Server',
    description: 'Show server in public server list',
  },
  {
    key: 'Upnp',
    label: 'UPnP',
    description: 'Enable automatic port forwarding',
  },
];

/** The read-only note's id, which disabled fields name in aria-describedby (Story 23.3). */
const READ_ONLY_NOTE_ID = 'game-config-read-only-note';

/**
 * The description of a setting the game keeps (Story 25.4, Epic 25 ADR-5 decision 3): the
 * usual text while the value came from the running game, otherwise when the game last
 * reported it and that it changes only while the server runs.
 */
export function gameKeptDescription(
  description: ReactNode,
  setting: Pick<GameSetting, 'source' | 'observedAt'>,
  now: number = Date.now()
): ReactNode {
  if (setting.source === 'game') {
    return description;
  }
  const when =
    setting.source === 'last_seen' && setting.observedAt
      ? `Last reported by the game ${relativeTime(setting.observedAt, now)}.`
      : 'Not reported by the game yet.';
  return `${when} Changes only while the server runs.`;
}

/**
 * Props for the GameConfigPanel component.
 */
export interface GameConfigPanelProps {
  /**
   * Additional CSS class names.
   */
  className?: string;
}

/**
 * Panel for managing game server settings.
 *
 * Fetches settings from API, organizes them into groups,
 * and provides auto-save on blur with validation.
 */
export function GameConfigPanel({ className }: GameConfigPanelProps) {
  const { data, isLoading, error, refetch } = useGameConfig();
  const updateMutation = useUpdateGameSetting();
  // Story 23.3 (Epic 23 ADR-6): saving is Admin-only in the API, so the fields are too
  const { isAdmin, isKnown, isError: roleError } = useIsAdmin();
  const readOnlyNote =
    isKnown && !isAdmin
      ? 'Only an Admin key can change settings.'
      : roleError
        ? "Could not check this key's role; settings cannot be changed until it loads."
        : null;

  // Story 25.4: a game-kept setting follows the server. Refetch when the state changes,
  // and on every status poll while the server runs and the game has not reported yet.
  const queryClient = useQueryClient();
  const { data: statusData, dataUpdatedAt: statusUpdatedAt } = useServerStatus();
  const serverState = statusData?.data?.state;
  const waitingForGame =
    serverState === 'running' &&
    (data?.data?.settings ?? []).some((s) => s.source !== undefined && s.source !== 'game');
  const lastState = useRef(serverState);
  const lastPoll = useRef(statusUpdatedAt);
  const saving = updateMutation.isPending;
  useEffect(() => {
    const changed = lastState.current !== undefined && lastState.current !== serverState;
    // Only a new status poll counts, not the settings arriving (Story 25.4 review L1)
    const polled = lastPoll.current !== 0 && lastPoll.current !== statusUpdatedAt;
    lastState.current = serverState;
    lastPoll.current = statusUpdatedAt;
    // A refetch during a save could put an older value over the field being saved
    // (review M1); a skipped poll is harmless, the next one comes 5 s later
    if (!saving && (changed || (waitingForGame && polled))) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.config.game, exact: true });
    }
  }, [serverState, statusUpdatedAt, waitingForGame, saving, queryClient]);

  // Handle save with toast notification
  const handleSave = async (params: { key: string; value: string | number | boolean }) => {
    try {
      const result = await updateMutation.mutateAsync(params);
      // Show success toast
      toast.success(`${params.key} updated`, {
        description: result.data.pendingRestart
          ? 'A server restart is required for the change to take effect.'
          : result.data.method === 'console_command'
            ? 'Applied via console command'
            : 'Saved to config file',
      });
      return result;
    } catch (err) {
      // Show error toast
      const message = err instanceof Error ? err.message : 'Failed to update setting';
      toast.error('Update failed', { description: message });
      throw err;
    }
  };

  // Loading state with skeletons
  if (isLoading) {
    return (
      <div className={className} data-testid="game-config-loading">
        <div className={`${PAGE_CONTENT_WIDTH} space-y-4`}>
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  // Error state, only with nothing to show: a failed poll keeps the fields mounted
  if (error && !data) {
    return (
      <div className={className} data-testid="game-config-error">
        <div
          className={`${PAGE_CONTENT_WIDTH} flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-4`}
        >
          <AlertCircle className="h-5 w-5 text-destructive" />
          <div>
            <p className="font-medium text-destructive">Failed to load settings</p>
            <p className="text-sm text-muted-foreground">
              {error.message || 'Unable to load game configuration'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Get setting value from API response
  const getSetting = (key: string): GameSetting | undefined => {
    return data?.data?.settings.find((s) => s.key === key);
  };

  // Render a setting field
  const renderSetting = (def: SettingDefinition) => {
    const setting = getSetting(def.key);

    // Skip if setting not available from API
    if (!setting) {
      return null;
    }

    // Story 17.5: the value was withheld from this key; show only whether it is set.
    // `configured` decides, not `secret`: Admin responses carry `secret` too.
    if (setting.configured !== undefined) {
      return (
        <SecretSettingStatus
          key={def.key}
          settingKey={def.key}
          label={def.label}
          configured={setting.configured}
        />
      );
    }

    // Story 25.4: a setting the game keeps changes only when the game reported it
    const gameKept = setting.source !== undefined;
    const fromGame = setting.source === 'game';

    return (
      <SettingField
        key={def.key}
        settingKey={def.key}
        label={def.label}
        value={setting.value}
        type={setting.type as SettingType}
        validate={def.validate}
        envManaged={setting.envManaged}
        envVar={setting.envVar}
        requiresRestart={setting.requiresRestart === true || setting.liveUpdate === false}
        description={gameKept ? gameKeptDescription(def.description, setting) : def.description}
        masked={def.masked}
        gameDefault={typeof setting.default === 'boolean' ? setting.default : undefined}
        choices={setting.choices}
        choiceDefault={typeof setting.default === 'string' ? setting.default : undefined}
        unsetLabel={gameKept ? 'Not known yet' : undefined}
        disabled={!isAdmin || (gameKept && !fromGame)}
        disabledReasonId={readOnlyNote ? READ_ONLY_NOTE_ID : undefined}
        onSave={handleSave}
      />
    );
  };

  // Render a setting group with available settings
  const renderGroup = (
    title: string,
    description: string,
    definitions: SettingDefinition[],
    collapsible = false,
    contentClassName?: string
  ) => {
    // Filter to only include settings that exist in API response
    const availableSettings = definitions.filter((def) => getSetting(def.key));

    // Skip group if no settings available
    if (availableSettings.length === 0) {
      return null;
    }

    return (
      <SettingGroup
        title={title}
        description={description}
        collapsible={collapsible}
        contentClassName={contentClassName}
      >
        {availableSettings.map(renderSetting)}
      </SettingGroup>
    );
  };

  return (
    <div className={className} data-testid="game-config-panel">
      <div className={`${PAGE_CONTENT_WIDTH} space-y-4`} data-testid="game-config-layout">
        {error && <ConnectionLostBanner error={error} onRetry={() => void refetch()} />}
        {readOnlyNote && (
          <p
            id={READ_ONLY_NOTE_ID}
            role="note"
            className="text-sm text-muted-foreground"
            data-testid="game-config-read-only-note"
          >
            {readOnlyNote}
          </p>
        )}
        <ServerConfigPathsWarning />
        {renderGroup(
          'Server Info',
          'Basic server identification',
          SERVER_INFO_SETTINGS,
          false,
          'xl:grid xl:grid-cols-2 xl:gap-4 xl:space-y-0'
        )}
        <div className="grid gap-4 xl:grid-cols-2 xl:items-start" data-testid="game-config-columns">
          <div className="space-y-4" data-testid="game-config-column-left">
            {renderGroup('Player Settings', 'Player-related configuration', PLAYER_SETTINGS)}
            {renderGroup(
              'Network',
              'Connection and visibility',
              NETWORK_SETTINGS,
              true // collapsible
            )}
          </div>
          <div className="space-y-4" data-testid="game-config-column-right">
            {renderGroup(
              'World Settings',
              'Gameplay mechanics',
              WORLD_SETTINGS,
              true // collapsible
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
