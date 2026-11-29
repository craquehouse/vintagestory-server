/**
 * The whitelist mode on the Players page (Story 27.6, ADR-9 decision 2).
 *
 * The same setting as Game Server Settings (Story 27.3): a choice that saves on change and
 * says what the value means for joining. It can be changed while the server is stopped
 * (the manager then writes serverconfig.json), so it is not disabled with the list.
 */

import { useId } from 'react';
import { toast } from 'sonner';
import { SettingField } from '@/components/SettingField';
import { SettingGroup } from '@/components/SettingGroup';
import { useGameConfig, useUpdateGameSetting } from '@/hooks/use-game-config';

export function WhitelistModeSection({ canChange }: { canChange: boolean }) {
  const noteId = useId();
  const { data, isLoading, error } = useGameConfig();
  const update = useUpdateGameSetting();
  const setting = data?.data?.settings.find((s) => s.key === 'WhitelistMode');

  const save = async (params: { key: string; value: string | number | boolean }) => {
    try {
      const result = await update.mutateAsync(params);
      toast.success('Whitelist mode updated', {
        description:
          result.data.method === 'console_command'
            ? 'The game server confirmed it'
            : 'Saved; applies when the server starts',
      });
      return result;
    } catch (err) {
      toast.error('Update failed', {
        description: err instanceof Error ? err.message : 'Failed to update the whitelist mode',
      });
      throw err;
    }
  };

  return (
    <SettingGroup title="Whitelist mode" description="Whether the whitelist decides who can join">
      {!canChange && (
        // Story 27.6 review L3: a disabled control names why, as on Game Settings
        <p id={noteId} role="note" className="text-sm text-muted-foreground">
          Only an Admin key can change the whitelist mode.
        </p>
      )}
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="text-sm text-destructive" role="alert">
          Could not read the whitelist mode: {error.message}
        </p>
      ) : setting ? (
        <SettingField
          settingKey="WhitelistMode"
          label="Whitelist Mode"
          value={setting.value}
          type="choice"
          choices={setting.choices}
          choiceDefault={typeof setting.default === 'string' ? setting.default : undefined}
          envManaged={setting.envManaged}
          envVar={setting.envVar}
          disabled={!canChange}
          disabledReasonId={canChange ? undefined : noteId}
          onSave={save}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          The whitelist mode is not available from this API.
        </p>
      )}
    </SettingGroup>
  );
}
