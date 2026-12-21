/**
 * ApiSettingsPanel component for managing API operational settings.
 *
 * Displays API settings with auto-save on blur.
 * Settings control server auto-start, environment handling, and refresh intervals.
 *
 * Story 6.4: Settings UI - AC6
 * VSS-c9o: Debug logging toggle
 * Story 14.6: Mod update webhook
 * Story 17.6: A saved interval that could not be applied shows a warning
 * Story 22.5: bounds and defaults match the API
 * Story 22.5: interval jobs can be turned off; Metrics Collection field
 * Story 22.6: Scheduled Restarts and Backup Cleanup groups
 * Story 34.5: Public address, for the bookmark of an exported modpack
 */

import { AlertCircle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  API_SETTING_DEFAULTS,
  MAX_BACKUP_KEEP_COUNT,
  MAX_CONFIG_HISTORY_AGE_DAYS,
  MAX_CONFIG_HISTORY_KEEP_COUNT,
  MAX_INTERVAL_SECONDS,
} from '@/api/config';
import { ApiError } from '@/api/errors';
import { ConnectionLostBanner } from '@/components/ConnectionLostBanner';
import { DurationSettingField } from '@/components/DurationSettingField';
import { SettingField } from '@/components/SettingField';
import { SettingGroup } from '@/components/SettingGroup';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useApiSettings, useUpdateApiSetting } from '@/hooks/use-api-settings';
import { useDebugStatus, useToggleDebug } from '@/hooks/use-debug';
import { validators } from '@/hooks/use-setting-field';
import { ModUpdateWebhookSetting } from './ModUpdateWebhookSetting';
import { ScheduledRestartsSetting } from './ScheduledRestartsSetting';
import type { ApiSettingValue } from '@/api/types';

/** The Backups kept field's message for a value outside the API's bounds (Story 22.6). */
const BACKUP_LIMIT_MESSAGE = `Must be between 0 and ${MAX_BACKUP_KEEP_COUNT}`;
const HISTORY_COUNT_MESSAGE = `Must be between 1 and ${MAX_CONFIG_HISTORY_KEEP_COUNT}`;
const HISTORY_AGE_MESSAGE = `Must be between 0 and ${MAX_CONFIG_HISTORY_AGE_DAYS}`;

/**
 * Props for the ApiSettingsPanel component.
 */
export interface ApiSettingsPanelProps {
  /**
   * Additional CSS class names.
   */
  className?: string;
}

/**
 * Panel for managing API operational settings.
 *
 * Fetches settings from API and provides auto-save on blur.
 */
export function ApiSettingsPanel({ className }: ApiSettingsPanelProps) {
  const { data, isLoading, error, refetch } = useApiSettings();
  const updateMutation = useUpdateApiSetting();
  const { data: debugData, isLoading: isDebugLoading, error: debugError } = useDebugStatus();
  const toggleDebug = useToggleDebug();

  // Handle save with toast notification
  const handleSave = async (params: { key: string; value: ApiSettingValue }) => {
    try {
      const result = await updateMutation.mutateAsync(params);
      toast.success(`${params.key} updated`);
      return result;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'API_SETTING_NOT_APPLIED') {
        // Story 17.6: the value is saved and applies at the next API start
        toast.warning('Saved, not applied yet', { description: err.message });
        throw err;
      }
      const message = err instanceof Error ? err.message : 'Failed to update setting';
      toast.error('Update failed', { description: message });
      throw err;
    }
  };

  // Handle debug toggle with toast notification
  const handleDebugToggle = async (enabled: boolean) => {
    try {
      const result = await toggleDebug.mutateAsync({ enabled });
      if (result.data?.changed) {
        toast.success(`Debug logging ${enabled ? 'enabled' : 'disabled'}`);
      } else {
        toast.info(`Debug logging was already ${enabled ? 'enabled' : 'disabled'}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to toggle debug logging';
      toast.error('Update failed', { description: message });
    }
  };

  // Loading state
  if (isLoading) {
    return (
      <div className={className} data-testid="api-settings-loading">
        <div className="space-y-4">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  // Error state, only with nothing to show: a failed poll keeps the fields mounted
  if (error && !data) {
    return (
      <div className={className} data-testid="api-settings-error">
        <div className="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-4">
          <AlertCircle className="h-5 w-5 text-destructive" />
          <div>
            <p className="font-medium text-destructive">Failed to load settings</p>
            <p className="text-sm text-muted-foreground">
              {error.message || 'Unable to load API settings'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const settings = data?.data?.settings;

  return (
    <div className={className} data-testid="api-settings-panel">
      <div className="space-y-4">
        {error && <ConnectionLostBanner error={error} onRetry={() => void refetch()} />}
        {/* Server Behavior Settings */}
        <SettingGroup
          title="Server Behavior"
          description="Control how the API server manages the game server"
        >
          <SettingField
            settingKey="auto_start_server"
            label="Auto-Start Server"
            value={settings?.autoStartServer ?? API_SETTING_DEFAULTS.auto_start_server}
            type="bool"
            description="Automatically start the game server when the API starts"
            onSave={handleSave}
          />
          {/* Story 34.5 (Epic 34 ADR-5 decision 2) */}
          <SettingField
            settingKey="public_host"
            label="Public address"
            type="string"
            value={settings?.publicHost ?? API_SETTING_DEFAULTS.public_host}
            description="What players type to join this server: a host name or IP address, without the port (for example play.example.org). Used only for the server bookmark of an exported modpack. Empty: no bookmark can be added."
            onSave={handleSave}
          />
        </SettingGroup>

        {/* Scheduled Restarts (Story 22.6) */}
        <SettingGroup
          title="Scheduled Restarts"
          description="Restart the game server every day at these times"
        >
          <ScheduledRestartsSetting
            times={settings?.scheduledRestartTimes ?? API_SETTING_DEFAULTS.scheduled_restart_times}
            onSave={handleSave}
          />
        </SettingGroup>

        {/* Backup Cleanup (Story 22.6) */}
        <SettingGroup title="Backup Cleanup" description="Delete old backup files every day">
          <SettingField
            settingKey="backup_keep_count"
            label="Backups kept"
            type="int"
            value={settings?.backupKeepCount ?? API_SETTING_DEFAULTS.backup_keep_count}
            validate={validators.compose(
              validators.positiveInt(BACKUP_LIMIT_MESSAGE),
              validators.range(0, MAX_BACKUP_KEEP_COUNT, BACKUP_LIMIT_MESSAGE)
            )}
            description="Newest files kept in serverdata/Backups. 0 keeps all (the default). Every day at 03:00 server time (TZ, UTC unless set) older files are deleted permanently. BackupSaves and the world are never touched."
            onSave={handleSave}
          />
        </SettingGroup>

        {/* Config History (Story 23.7, Epic 23 ADR-8 decision 4) */}
        <SettingGroup
          title="Config History"
          description="Earlier versions of config files saved in the file browser"
        >
          <SettingField
            settingKey="config_history_keep_count"
            label="Versions kept"
            type="int"
            value={
              settings?.configHistoryKeepCount ?? API_SETTING_DEFAULTS.config_history_keep_count
            }
            validate={validators.compose(
              validators.positiveInt(HISTORY_COUNT_MESSAGE),
              validators.range(1, MAX_CONFIG_HISTORY_KEEP_COUNT, HISTORY_COUNT_MESSAGE)
            )}
            description="Earlier versions kept for each config file (1 to 200, 20 by default). History is kept only for files saved in the file browser, not for changes by the game, mods or by hand. A lower limit applies when a file is next saved."
            onSave={handleSave}
          />
          <SettingField
            settingKey="config_history_max_age_days"
            label="Maximum age (days)"
            type="int"
            value={
              settings?.configHistoryMaxAgeDays ?? API_SETTING_DEFAULTS.config_history_max_age_days
            }
            validate={validators.compose(
              validators.positiveInt(HISTORY_AGE_MESSAGE),
              validators.range(0, MAX_CONFIG_HISTORY_AGE_DAYS, HISTORY_AGE_MESSAGE)
            )}
            description="Earlier versions older than this are deleted when the file is next saved; the newest is always kept. 0 keeps them whatever their age (the default)."
            onSave={handleSave}
          />
        </SettingGroup>

        {/* Environment Settings */}
        <SettingGroup
          title="Environment Variables"
          description="Control how VS_CFG_* environment variables are handled"
        >
          <SettingField
            settingKey="block_env_managed_settings"
            label="Block Env-Managed Settings"
            value={
              settings?.blockEnvManagedSettings ?? API_SETTING_DEFAULTS.block_env_managed_settings
            }
            type="bool"
            description="Prevent changes to settings managed by environment variables"
            onSave={handleSave}
          />
          <SettingField
            settingKey="enforce_env_on_restart"
            label="Enforce Env on Restart"
            value={settings?.enforceEnvOnRestart ?? API_SETTING_DEFAULTS.enforce_env_on_restart}
            type="bool"
            description="Re-apply environment variable values when the server restarts"
            onSave={handleSave}
          />
        </SettingGroup>

        {/* Refresh Intervals */}
        <SettingGroup
          title="Refresh Intervals"
          description="Configure how often data is refreshed (e.g., 4h, 30m, 1d)"
          collapsible
        >
          <DurationSettingField
            settingKey="mod_list_refresh_interval"
            label="Mod List Refresh"
            value={
              settings?.modListRefreshInterval ?? API_SETTING_DEFAULTS.mod_list_refresh_interval
            }
            min={60}
            max={MAX_INTERVAL_SECONDS}
            minMessage="Must be at least {min}"
            maxMessage="Must be at most {max}"
            description="How often to refresh the installed mods list"
            offValue={0}
            onValue={API_SETTING_DEFAULTS.mod_list_refresh_interval}
            onSave={handleSave}
          />
          <DurationSettingField
            settingKey="server_versions_refresh_interval"
            label="Server Versions Refresh"
            value={
              settings?.serverVersionsRefreshInterval ??
              API_SETTING_DEFAULTS.server_versions_refresh_interval
            }
            min={60}
            max={MAX_INTERVAL_SECONDS}
            minMessage="Must be at least {min}"
            maxMessage="Must be at most {max}"
            description="How often to check for new game server versions"
            offValue={0}
            onValue={API_SETTING_DEFAULTS.server_versions_refresh_interval}
            onSave={handleSave}
          />
          <DurationSettingField
            settingKey="metrics_collection_interval"
            label="Metrics Collection"
            value={
              settings?.metricsCollectionInterval ??
              API_SETTING_DEFAULTS.metrics_collection_interval
            }
            min={1}
            max={3600}
            minMessage="Must be at least {min}"
            maxMessage="Must be at most {max}"
            description="How often the dashboard's metrics are collected. When off, the dashboard's charts and its memory and players cards stop updating; /metrics is read live and keeps working."
            offValue={0}
            onValue={API_SETTING_DEFAULTS.metrics_collection_interval}
            onSave={handleSave}
          />
        </SettingGroup>

        {/* Mod update alerts (Story 14.6) */}
        <SettingGroup
          title="Update Alerts"
          description="Get notified in chat when mod updates are found"
        >
          <ModUpdateWebhookSetting configured={settings?.modUpdateWebhookConfigured ?? false} />
        </SettingGroup>

        {/* Debug Logging (VSS-c9o) */}
        <SettingGroup
          title="Debug Logging"
          description="Enable verbose logging for troubleshooting"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <label htmlFor="debug_logging" className="text-sm font-medium text-foreground">
                Enable
              </label>
              {toggleDebug.isPending && (
                <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
              )}
            </div>
            {debugError ? (
              <p className="text-xs text-destructive">Unable to load debug status</p>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  {isDebugLoading ? (
                    <Skeleton className="h-5 w-9" />
                  ) : (
                    <Switch
                      id="debug_logging"
                      checked={debugData?.data?.debugEnabled ?? false}
                      onCheckedChange={handleDebugToggle}
                      disabled={toggleDebug.isPending}
                      data-testid="debug-logging-toggle"
                      aria-describedby="debug_logging-desc"
                    />
                  )}
                  <span className="text-sm text-muted-foreground">
                    {debugData?.data?.debugEnabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
                <p id="debug_logging-desc" className="text-xs text-muted-foreground">
                  Enable DEBUG-level logging at runtime without server restart
                </p>
              </>
            )}
          </div>
        </SettingGroup>
      </div>
    </div>
  );
}
