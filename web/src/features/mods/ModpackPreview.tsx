/**
 * What a RiftLauncher modpack would change, and the choice of what to take (Story 34.6,
 * Epic 34 ADR-5 decisions 3 to 5). Shared by the Import modpack dialog (against the active
 * world) and the New world dialog's "From a modpack…" (against an empty world).
 *
 * The mods are grouped as Epic 32's copy dialog groups its list: to add, other version
 * (downgrades marked), to enable and not in the pack, then the substitutes the mod database
 * offers and what cannot be chosen. Settings files follow, each with its changes against the
 * file on disk, then the pack's bookmarks (shown only). The game version difference is a
 * warning, and what RiftLauncher's reader dropped is reported. The starting choice and
 * whether a row can be chosen are the preview's (`chosen`, `choosable`, `blockedReason`);
 * nothing here judges them again. Only an Admin chooses: a Monitor sees the same groups
 * without checkboxes.
 */

import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ModpackPreviewData, ModpackPreviewMod, ModpackPreviewSetting } from '@/api/types';
import { formatFileSize } from '@/lib/file-size';
import { lineDiff, withContext } from '@/lib/line-diff';
import type { ModpackChoice } from '@/lib/modpack-choice';
import { packSettingText } from '@/lib/modpack-file';

type GroupKind = 'added' | 'version' | 'enabled' | 'removed' | 'substitute' | 'blocked' | 'same';

/** Which group a mod shows in. */
function groupOf(mod: ModpackPreviewMod): GroupKind {
  if (mod.change === 'same') return 'same';
  if (!mod.choosable) return 'blocked';
  if (mod.moddb?.status === 'unavailable') return 'substitute';
  return mod.change;
}

/** The groups in ADR-5 decision 3's order, with what each means. */
const GROUPS: { kind: Exclude<GroupKind, 'same'>; title: string; hint: string }[] = [
  { kind: 'added', title: 'To add', hint: 'In the pack, not installed' },
  { kind: 'version', title: 'Other version', hint: 'Installed at another version' },
  { kind: 'enabled', title: 'To enable', hint: 'Installed at the pack’s version, disabled' },
  {
    kind: 'removed',
    title: 'Not in the pack',
    hint: 'Installed, not listed in the pack. Unchecked: the import adds to the world as RiftLauncher does; check them to delete them, so the world matches the pack.',
  },
  {
    kind: 'substitute',
    title: 'Other release offered',
    hint: 'The mod database does not publish the pack’s version; the release offered instead is installed',
  },
  { kind: 'blocked', title: 'Can’t be chosen', hint: 'These cannot be imported' },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a mod's row says about the change. */
function changeText(mod: ModpackPreviewMod): string {
  const installed = mod.installed;
  switch (mod.change) {
    case 'added':
      return `Install ${mod.packVersion}`;
    case 'enabled':
      return `Enable ${mod.packVersion}`;
    case 'removed':
      return `Delete ${installed?.version ?? ''}${installed && !installed.enabled ? ' (disabled)' : ''}`;
    case 'same':
      return `${mod.packVersion}`;
    case 'version': {
      const direction =
        mod.direction === 'downgrade'
          ? ' (downgrade)'
          : mod.direction === 'upgrade'
            ? ' (upgrade)'
            : '';
      return `${installed?.version ?? '?'} → ${mod.packVersion}${direction}`;
    }
  }
}

/** The substitute line of a row whose version the mod database does not publish. */
function substituteText(mod: ModpackPreviewMod): string | null {
  const substitute = mod.moddb?.status === 'unavailable' ? mod.moddb.substitute : null;
  if (!substitute) return null;
  const compatibility = substitute.compatibility.replace('_', ' ');
  const downgrade = substitute.direction === 'downgrade' ? ', a downgrade' : '';
  return `${mod.packVersion} is not published; ${substitute.version} (${compatibility}${downgrade}) is offered instead.`;
}

/** Why a row cannot be chosen, as the preview says. */
function blockedText(mod: ModpackPreviewMod): string {
  return mod.blockedReason ?? mod.moddb?.message ?? 'It cannot be imported.';
}

function ModRow({ mod }: { mod: ModpackPreviewMod }) {
  const substitute = substituteText(mod);
  const isDowngrade = mod.change === 'version' && mod.direction === 'downgrade';
  const compatibility = mod.moddb?.status === 'available' ? mod.moddb.compatibility : null;
  return (
    <div className="min-w-0 flex-1">
      <div className="min-w-0 font-medium break-words">
        {mod.name}{' '}
        <span className="font-mono text-xs font-normal break-all text-muted-foreground">
          {mod.modid}
        </span>
      </div>
      <div
        className={`break-words ${isDowngrade ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}
        data-testid="modpack-mod-change"
      >
        {changeText(mod)}
        {compatibility && compatibility !== 'compatible' && ` · ${compatibility.replace('_', ' ')}`}
      </div>
      {substitute && (
        <div className="break-words text-muted-foreground" data-testid="modpack-mod-substitute">
          {substitute}
        </div>
      )}
      {!mod.choosable && mod.change !== 'same' && (
        <div className="break-words text-destructive" data-testid="modpack-mod-blocked">
          {blockedText(mod)}
        </div>
      )}
    </div>
  );
}

/** A group's checkbox: checks or clears the group, mixed when partly checked. */
function GroupCheckbox({
  id,
  label,
  checkedCount,
  total,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checkedCount: number;
  total: number;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const isMixed = checkedCount > 0 && checkedCount < total;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = isMixed;
  }, [isMixed]);
  return (
    <input
      ref={ref}
      id={id}
      type="checkbox"
      className="mt-0.5 h-4 w-4 shrink-0"
      aria-label={label}
      checked={total > 0 && checkedCount === total}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

/** What the settings row says about the file on disk. */
function settingStatusText(setting: ModpackPreviewSetting): string {
  switch (setting.status) {
    case 'new':
      return `New file, ${formatFileSize(setting.size)}`;
    case 'differs':
      return `Differs from the file on disk (${formatFileSize(setting.disk?.size ?? 0)} → ${formatFileSize(setting.size)})`;
    case 'same':
      return 'The same as the file on disk';
    case 'blocked':
      return 'Can’t be written';
  }
}

/** Why the diff is not shown, from the preview's `textOmitted`. */
const TEXT_OMITTED: Record<string, string> = {
  monitor: 'Only an Admin key sees the text of the file on disk, so its changes are not shown.',
  'too-large': 'The file on disk is too large to show its changes.',
  'not-utf8': 'The file on disk is not UTF-8 text, so its changes cannot be shown.',
};

/**
 * The changes the pack's text makes to the file on disk, as lines. Story 34.6 review: the
 * diff (up to `MAX_DIFF_CELLS` of work) is computed once per pair of texts, not at every
 * render: checking a box re-renders the preview and every diff shown in it.
 */
const SettingDiff = memo(function SettingDiff({
  before,
  after,
}: {
  before: string;
  after: string;
}) {
  const shown = useMemo(() => {
    const diff = lineDiff(before, after);
    return diff === null ? null : withContext(diff);
  }, [before, after]);
  if (shown === null) {
    // The row's status already gives both sizes
    return (
      <p className="text-muted-foreground" data-testid="modpack-setting-diff-too-large">
        The files are too large to compare line by line.
      </p>
    );
  }
  return (
    <pre
      className="max-h-64 overflow-auto rounded-md border bg-muted/40 p-2 font-mono text-xs"
      data-testid="modpack-setting-diff"
    >
      {shown.map((line, index) => {
        if (line.kind === 'gap') {
          return (
            <div key={index} className="text-muted-foreground italic">
              … {plural(line.count, 'unchanged line')}
            </div>
          );
        }
        const mark = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ';
        const color =
          line.kind === 'added'
            ? 'bg-green-500/15 text-green-800 dark:text-green-300'
            : line.kind === 'removed'
              ? 'bg-red-500/15 text-red-800 dark:text-red-300'
              : '';
        return (
          <div key={index} className={`whitespace-pre-wrap break-all ${color}`}>
            <span aria-hidden="true">{mark} </span>
            <span className="sr-only">
              {line.kind === 'added' ? 'Added: ' : line.kind === 'removed' ? 'Removed: ' : ''}
            </span>
            {line.text}
          </div>
        );
      })}
    </pre>
  );
});

function SettingRow({
  setting,
  pack,
  checkbox,
}: {
  setting: ModpackPreviewSetting;
  pack: Record<string, unknown>;
  checkbox: React.ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const packText = packSettingText(pack, setting.key) ?? '';
  const disk = setting.disk;
  // `new` diffs against nothing; `differs` against the disk text, when the preview gave it
  const canDiff =
    setting.status === 'new' || (setting.status === 'differs' && typeof disk?.text === 'string');
  const omitted =
    setting.status === 'differs' && disk && disk.text === null && disk.textOmitted
      ? TEXT_OMITTED[disk.textOmitted]
      : null;
  return (
    <li className="min-w-0" data-testid={`modpack-setting-${setting.key}`}>
      <div className="flex min-w-0 items-start gap-2">
        {checkbox}
        <div className="min-w-0 flex-1">
          <div className="font-mono text-xs break-all">{setting.key}</div>
          <div className="break-words text-muted-foreground" data-testid="modpack-setting-status">
            {settingStatusText(setting)}
          </div>
          {!setting.choosable && (
            <div className="break-words text-destructive" data-testid="modpack-setting-blocked">
              {setting.blockedReason ??
                (setting.digestMatches
                  ? 'It cannot be imported.'
                  : 'Its sha256 does not match its text, so it cannot be imported.')}
            </div>
          )}
          {omitted && (
            <div
              className="break-words text-muted-foreground"
              data-testid="modpack-setting-omitted"
            >
              {omitted}
            </div>
          )}
          {canDiff && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0"
              aria-expanded={isOpen}
              onClick={() => setOpen((open) => !open)}
              data-testid="modpack-setting-diff-toggle"
            >
              {isOpen ? 'Hide changes' : 'Show changes'}
            </Button>
          )}
          {canDiff && isOpen && (
            <SettingDiff
              before={setting.status === 'new' ? '' : (disk?.text ?? '')}
              after={packText}
            />
          )}
        </div>
      </div>
    </li>
  );
}

/** The warning for a pack made for another game version (ADR-3 decision 8), or null. */
function gameVersionText(preview: ModpackPreviewData): string | null {
  const { pack, installed, comparison } = preview.gameVersion;
  if (comparison === 'same') return null;
  if (installed === null) {
    return `The pack is for game version ${pack}, and no game server is installed to compare it with.`;
  }
  if (comparison === 'unknown') {
    return `The pack is for game version ${pack}; this server has ${installed}.`;
  }
  return `The pack is for game version ${pack}, ${comparison} than this server’s ${installed}. The mod database marks what has no release for ${installed}.`;
}

/** What RiftLauncher's reader dropped from the pack, and duplicate mod IDs (FR443). */
function droppedLines(preview: ModpackPreviewData): string[] {
  const { dropped, duplicateMods } = preview;
  const lines: string[] = [];
  if (dropped.settingsRefused) {
    lines.push(
      `The pack’s settings files were dropped, as RiftLauncher drops them: ${dropped.settingsRefused.message}`
    );
  }
  if (dropped.serversIgnored) {
    lines.push('The pack’s bookmarks are not a list, so RiftLauncher reads none of them.');
  }
  if (dropped.droppedServerCount > 0) {
    const reasons = dropped.droppedServers.map((s) => s.message).join(' ');
    lines.push(
      `${plural(dropped.droppedServerCount, 'bookmark')} dropped, as RiftLauncher drops them${reasons ? `: ${reasons}` : '.'}`
    );
  }
  if (dropped.serversPastLimit > 0) {
    lines.push(
      `${plural(dropped.serversPastLimit, 'bookmark')} past the first 50 not read, as RiftLauncher stops there.`
    );
  }
  for (const duplicate of duplicateMods) {
    lines.push(
      `The pack lists ${duplicate.modid} again (version ${duplicate.version}); its first entry is used.`
    );
  }
  return lines;
}

interface ModpackPreviewProps {
  preview: ModpackPreviewData;
  /** The file's JSON object: the pack's side of each settings diff */
  pack: Record<string, unknown>;
  choice: ModpackChoice;
  onChoiceChange: (choice: ModpackChoice) => void;
  /** Whether the viewer chooses at all (Admin); a Monitor sees no checkboxes */
  canChoose: boolean;
  /** Whether choosing is paused (an import running, a preview reloading) */
  disabled: boolean;
}

export function ModpackPreview({
  preview,
  pack,
  choice,
  onChoiceChange,
  canChoose,
  disabled,
}: ModpackPreviewProps) {
  const groupId = useId();
  const versionWarning = gameVersionText(preview);
  const dropped = droppedLines(preview);
  const same = preview.mods.filter((m) => groupOf(m) === 'same');

  const setMods = (modids: string[], isChecked: boolean) => {
    const next = new Set(choice.mods);
    for (const modid of modids) {
      if (isChecked) next.add(modid);
      else next.delete(modid);
    }
    onChoiceChange({ ...choice, mods: next });
  };
  const setSetting = (key: string, isChecked: boolean) => {
    const next = new Set(choice.settings);
    if (isChecked) next.add(key);
    else next.delete(key);
    onChoiceChange({ ...choice, settings: next });
  };

  return (
    <div className="min-w-0 space-y-4 text-sm" data-testid="modpack-preview">
      <p className="min-w-0 break-words" data-testid="modpack-summary">
        <span className="font-medium">{preview.pack.name}</span>:{' '}
        {plural(preview.pack.modCount, 'mod')}
        {preview.pack.settingCount > 0 && `, ${plural(preview.pack.settingCount, 'settings file')}`}
        {preview.pack.serverCount > 0 && `, ${plural(preview.pack.serverCount, 'bookmark')}`}, for
        game version {preview.gameVersion.pack}.
      </p>

      {versionWarning && (
        <p
          role="note"
          className="flex min-w-0 items-start gap-2 break-words text-amber-700 dark:text-amber-400"
          data-testid="modpack-game-version"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {versionWarning}
        </p>
      )}

      {dropped.length > 0 && (
        <ul
          className="min-w-0 list-disc space-y-1 pl-5 break-words text-muted-foreground"
          data-testid="modpack-dropped"
        >
          {dropped.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}

      {GROUPS.map(({ kind, title, hint }) => {
        const items = preview.mods.filter((m) => groupOf(m) === kind);
        if (items.length === 0) return null;
        const choosable = kind !== 'blocked' && canChoose;
        const modids = items.map((m) => m.modid);
        return (
          <section key={kind} className="min-w-0" data-testid={`modpack-group-${kind}`}>
            <div className="flex min-w-0 items-start gap-2">
              {choosable && (
                <GroupCheckbox
                  id={`${groupId}-${kind}`}
                  label={`All: ${title}`}
                  checkedCount={modids.filter((id) => choice.mods.has(id)).length}
                  total={modids.length}
                  disabled={disabled}
                  onChange={(isChecked) => setMods(modids, isChecked)}
                />
              )}
              <div className="min-w-0">
                <h3 className="font-medium">
                  {choosable ? (
                    <label htmlFor={`${groupId}-${kind}`} className="cursor-pointer">
                      {title} ({items.length})
                    </label>
                  ) : (
                    `${title} (${items.length})`
                  )}
                </h3>
                <p className="break-words text-muted-foreground">{hint}</p>
              </div>
            </div>
            <ul className={choosable ? 'mt-1 space-y-2 pl-6' : 'mt-1 space-y-2'}>
              {items.map((mod) => (
                <li key={mod.modid} data-testid={`modpack-mod-${mod.modid}`}>
                  {choosable ? (
                    <label className="flex min-w-0 cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 shrink-0"
                        aria-label={`${mod.name} (${mod.modid})`}
                        checked={choice.mods.has(mod.modid)}
                        disabled={disabled}
                        onChange={(e) => setMods([mod.modid], e.target.checked)}
                      />
                      <ModRow mod={mod} />
                    </label>
                  ) : (
                    <div className="flex min-w-0 items-start gap-2">
                      <ModRow mod={mod} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {same.length > 0 && (
        <p className="min-w-0 break-words text-muted-foreground" data-testid="modpack-same">
          Already as the pack lists {same.length === 1 ? 'it' : 'them'}:{' '}
          {same.map((m) => m.modid).join(', ')}.
        </p>
      )}

      {preview.settings.length > 0 && (
        <section className="min-w-0" data-testid="modpack-group-settings">
          <h3 className="font-medium">Mod settings files ({preview.settings.length})</h3>
          <p className="break-words text-muted-foreground">
            {preview.against === 'empty'
              ? 'Files for the new world’s ModConfig folder. Unchecked: check the ones to write.'
              : 'Unchecked: a checked file overwrites the file of the same name in ModConfig, which is copied to a backup folder first.'}
          </p>
          <ul className="mt-1 space-y-2">
            {preview.settings.map((setting) => (
              <SettingRow
                key={setting.key}
                setting={setting}
                pack={pack}
                checkbox={
                  canChoose ? (
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-label={setting.key}
                      checked={choice.settings.has(setting.key)}
                      disabled={disabled || !setting.choosable}
                      onChange={(e) => setSetting(setting.key, e.target.checked)}
                    />
                  ) : null
                }
              />
            ))}
          </ul>
        </section>
      )}

      {preview.servers.length > 0 && (
        <section className="min-w-0" data-testid="modpack-group-servers">
          <h3 className="font-medium">Server bookmarks ({preview.servers.length})</h3>
          <p className="break-words text-muted-foreground">
            Shown only: RiftLauncher adds them to a player’s server list, and a server has no use
            for them.
          </p>
          <ul className="mt-1 space-y-1">
            {preview.servers.map((server) => (
              <li key={server.id} className="min-w-0 break-words">
                {server.name}{' '}
                <span className="font-mono text-xs break-all text-muted-foreground">
                  {server.host}:{server.port}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
