/**
 * ExportModpackDialog - download the active world's mods as a RiftLauncher modpack
 * (Story 34.5, on Story 34.1's API).
 *
 * Epic 34 ADR-5 decision 1: the dialog reads the export's preview first and offers all
 * enabled mods (the default) or the server-side ones only, reading the preview again on a
 * change. It shows the mods the pack lists and the mods left out, with why, before
 * anything is downloaded, then saves the file under the name the server gives. A refusal's
 * message shows in the dialog. Any role can export (ADR-5 decision 5).
 *
 * The extras are opt-in (ADR-2 decisions 4 and 6): this server as a bookmark, disabled with
 * a hint linking to Settings while the public address is not set (ADR-5 decision 2); and
 * chosen ModConfig files, Admin only, with a warning that config files can hold passwords
 * or keys. The files can be chosen together: "Select all", or "Invert selection" to send all
 * but a few (Story 35.5, Epic 35 ADR-7).
 */

import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { formatFileSize } from '@/lib/file-size';
import { useExportModpack, useModpackExportPreview } from '@/hooks/use-mods';
import type {
  ModpackBookmarkStatus,
  ModpackExportPreview,
  ModpackExportedMod,
  ModpackLeftOutMod,
  ModpackVariant,
  ModSource,
} from '@/api/types';
import { GroupCheckbox } from './GroupCheckbox';

interface ExportModpackDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const VARIANTS: { value: ModpackVariant; label: string; hint: string }[] = [
  { value: 'all', label: 'All enabled mods', hint: 'For players: every mod the world uses.' },
  {
    value: 'server',
    label: 'Server-side mods only',
    hint: 'Leaves out the mods marked client-side only, for another server.',
  },
];

/** Why a mod of this source is left out: RiftLauncher installs only from the mod database. */
const LEFT_OUT_REASON: Record<ModSource, string> = {
  moddb: 'not from the mod database',
  upload: 'uploaded, not from the mod database',
  url: 'installed from a link, not from the mod database',
  folder: 'added to the Mods folder by hand, not from the mod database',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function ModRow({ name, slug, version }: { name: string | null; slug: string; version: string }) {
  return (
    <div className="min-w-0 break-words">
      <span className="font-medium">{name ?? slug}</span>{' '}
      <span className="break-all font-mono text-xs text-muted-foreground">{slug}</span>{' '}
      <span className="text-muted-foreground">{version}</span>
    </div>
  );
}

function ModGroup({
  testId,
  title,
  hint,
  children,
}: {
  testId: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0" data-testid={testId}>
      <h3 className="font-medium">{title}</h3>
      <p className="break-words text-muted-foreground">{hint}</p>
      <ul className="mt-1 space-y-1">{children}</ul>
    </section>
  );
}

function IncludedMods({ mods }: { mods: ModpackExportedMod[] }) {
  if (mods.length === 0) {
    return (
      <p className="text-muted-foreground" data-testid="export-modpack-no-mods">
        No mods to include: the pack will list none.
      </p>
    );
  }
  return (
    <ModGroup
      testId="export-modpack-included"
      title={`Included (${mods.length})`}
      hint="RiftLauncher installs these from the mod database."
    >
      {mods.map((mod) => (
        <li key={mod.slug} data-testid={`export-modpack-mod-${mod.slug}`}>
          <ModRow {...mod} />
        </li>
      ))}
    </ModGroup>
  );
}

function LeftOutMods({
  testId,
  title,
  hint,
  mods,
  reason,
}: {
  testId: string;
  title: string;
  hint: string;
  mods: ModpackLeftOutMod[];
  reason: (mod: ModpackLeftOutMod) => string;
}) {
  if (mods.length === 0) return null;
  return (
    <ModGroup testId={testId} title={`${title} (${mods.length})`} hint={hint}>
      {mods.map((mod) => (
        <li key={mod.slug} data-testid={`export-modpack-left-out-${mod.slug}`}>
          <ModRow {...mod} />
          <div className="break-words text-muted-foreground">{reason(mod)}</div>
        </li>
      ))}
    </ModGroup>
  );
}

/** Where an Admin sets the server's public address: VSManager settings, API Settings tab (ADR-5 decision 2). */
const PUBLIC_ADDRESS_SETTINGS = '/config?tab=api-settings';

/** The address a bookmark joins: an IPv6 host in brackets, as players type it. */
function joinAddress(host: string, port: number | null): string {
  const shown = host.includes(':') ? `[${host}]` : host;
  return port === null ? shown : `${shown}:${port}`;
}

function BookmarkOption({
  id,
  bookmark,
  checked,
  disabled,
  isAdmin,
  onChange,
}: {
  id: string;
  bookmark: ModpackBookmarkStatus;
  checked: boolean;
  disabled: boolean;
  isAdmin: boolean;
  onChange: (checked: boolean) => void;
}) {
  const hintId = `${id}-hint`;
  let hint: ReactNode;
  if (bookmark.available && bookmark.host !== null) {
    hint = `Adds “${bookmark.name ?? ''}” at ${joinAddress(bookmark.host, bookmark.port)} to the players' server list.`;
  } else if (bookmark.host === null) {
    hint = isAdmin ? (
      <>
        Set the server&apos;s public address in{' '}
        <Link
          to={PUBLIC_ADDRESS_SETTINGS}
          className="underline underline-offset-2"
          data-testid="export-modpack-settings-link"
        >
          VSManager settings
        </Link>{' '}
        first: it is what players type to join.
      </>
    ) : (
      "An Admin sets the server's public address in VSManager settings first: it is what players type to join."
    );
  } else {
    hint = bookmark.reason ?? 'This server cannot be added as a bookmark.';
  }
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <label htmlFor={id} className="flex min-w-0 items-start gap-2">
        <input
          id={id}
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0"
          checked={checked && bookmark.available}
          disabled={disabled || !bookmark.available}
          aria-describedby={hintId}
          onChange={(e) => onChange(e.target.checked)}
          data-testid="export-modpack-bookmark"
        />
        <span className="min-w-0 break-words">Add this server as a bookmark</span>
      </label>
      <p
        id={hintId}
        className="break-words pl-6 text-muted-foreground"
        data-testid="export-modpack-bookmark-hint"
      >
        {hint}
      </p>
    </div>
  );
}

/** The chosen files that the preview shown offers, in its order: what is ticked, counted and sent. */
function chosenKeysOf(data: ModpackExportPreview, chosen: ReadonlySet<string>): string[] {
  return data.configFiles.map((file) => file.key).filter((key) => chosen.has(key));
}

function ConfigFilesOption({
  id,
  data,
  isIncluded,
  chosen,
  disabled,
  onIncludedChange,
  onChosenChange,
  onChosenReplace,
}: {
  id: string;
  data: ModpackExportPreview;
  isIncluded: boolean;
  chosen: ReadonlySet<string>;
  disabled: boolean;
  onIncludedChange: (included: boolean) => void;
  onChosenChange: (key: string, chosen: boolean) => void;
  onChosenReplace: (keys: string[]) => void;
}) {
  const allId = `${id}-all`;
  const hintId = `${id}-hint`;
  const hasFiles = data.configFiles.length > 0;
  const canInclude = data.canIncludeConfigs && (hasFiles || data.configFilesSkipped.length > 0);
  let hint: string | null = null;
  if (!data.canIncludeConfigs) {
    hint = 'Only an Admin can include mod config files: they can hold passwords or keys.';
  } else if (!canInclude) {
    hint = 'The active world has no mod config files.';
  } else if (!isIncluded) {
    hint = 'Pick files from the ModConfig folder; players get them with the mods.';
  }
  const listedKeys = data.configFiles.map((file) => file.key);
  const chosenCount = chosenKeysOf(data, chosen).length;
  const selectAllLabel = `Select all (${chosenCount} of ${listedKeys.length})`;
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <label htmlFor={id} className="flex min-w-0 items-start gap-2">
        <input
          id={id}
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0"
          checked={isIncluded && canInclude}
          disabled={disabled || !canInclude}
          aria-describedby={hint ? hintId : undefined}
          onChange={(e) => onIncludedChange(e.target.checked)}
          data-testid="export-modpack-configs"
        />
        <span className="min-w-0 break-words">Include mod config files…</span>
      </label>
      {hint && (
        <p
          id={hintId}
          className="break-words pl-6 text-muted-foreground"
          data-testid="export-modpack-configs-hint"
        >
          {hint}
        </p>
      )}
      {isIncluded && canInclude && (
        <div
          role="group"
          aria-label="Mod config files"
          className="min-w-0 space-y-2 pl-6"
          data-testid="export-modpack-config-files"
        >
          {hasFiles ? (
            <>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <div className="flex min-w-0 items-start gap-2">
                  <GroupCheckbox
                    id={allId}
                    label={selectAllLabel}
                    checkedCount={chosenCount}
                    total={listedKeys.length}
                    disabled={disabled}
                    onChange={(isChecked) => onChosenReplace(isChecked ? listedKeys : [])}
                  />
                  <label htmlFor={allId} className="min-w-0 cursor-pointer break-words">
                    {selectAllLabel}
                  </label>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => onChosenReplace(listedKeys.filter((key) => !chosen.has(key)))}
                  data-testid="export-modpack-configs-invert"
                >
                  Invert selection
                </Button>
              </div>
              <ul className="max-h-48 space-y-1 overflow-y-auto">
                {data.configFiles.map((file, index) => (
                  <li key={file.key}>
                    <label className="flex min-w-0 cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 shrink-0"
                        aria-label={file.key}
                        aria-describedby={`${id}-size-${index}`}
                        checked={chosen.has(file.key)}
                        disabled={disabled}
                        onChange={(e) => onChosenChange(file.key, e.target.checked)}
                        data-testid={`export-modpack-config-${file.key}`}
                      />
                      <span className="min-w-0 break-all font-mono text-xs">{file.key}</span>
                      <span id={`${id}-size-${index}`} className="shrink-0 text-muted-foreground">
                        {formatFileSize(file.size)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-muted-foreground">No config file can be included.</p>
          )}
          {data.configFilesTruncated && (
            <p className="text-muted-foreground" data-testid="export-modpack-configs-truncated">
              Only the first {data.configFiles.length + data.configFilesSkipped.length} files are
              listed.
            </p>
          )}
          {data.configFilesSkipped.length > 0 && (
            <div data-testid="export-modpack-configs-skipped">
              <p className="text-muted-foreground">Cannot be included:</p>
              <ul className="space-y-1">
                {data.configFilesSkipped.map((skipped) => (
                  <li key={skipped.path} className="min-w-0 break-words">
                    <span className="break-all font-mono text-xs">{skipped.path}</span>:{' '}
                    <span className="text-muted-foreground">{skipped.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {chosenCount > 0 && (
            <p
              className="flex min-w-0 items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2"
              data-testid="export-modpack-config-warning"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">
                Config files can hold passwords or keys. Anyone with the modpack can read{' '}
                {chosenCount === 1 ? 'this file' : `these ${chosenCount} files`}: check them, and
                share the modpack only with people you trust.
              </span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ExportModpackContent({ onDone }: { onDone: () => void }) {
  const ids = { variant: useId(), bookmark: useId(), configs: useId() };
  const { isAdmin } = useIsAdmin();
  const [variant, setVariant] = useState<ModpackVariant>('all');
  const preview = useModpackExportPreview(variant);
  const exportModpack = useExportModpack();
  const [exportError, setExportError] = useState<string | null>(null);
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [isConfigsIncluded, setIsConfigsIncluded] = useState(false);
  const [chosenConfigs, setChosenConfigs] = useState<ReadonlySet<string>>(new Set());
  // The latest answer only: after a failed (re)read the cached one is no longer current,
  // so it is neither shown nor downloaded (TanStack Query keeps it in `data`)
  const data = preview.isError ? undefined : preview.data?.data;
  // While the preview (re)loads, the extras wait for the answer they depend on
  const isExtrasDisabled = exportModpack.isPending || preview.isFetching;

  const chooseConfig = (key: string, isChosen: boolean) => {
    setExportError(null);
    setChosenConfigs((current) => {
      const next = new Set(current);
      if (isChosen) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  /**
   * Select all, clear or invert: the whole selection is replaced, so a file chosen earlier
   * that this preview does not list cannot come back ticked with a later one.
   */
  const chooseConfigs = (keys: string[]) => {
    setExportError(null);
    setChosenConfigs(new Set(keys));
  };

  /** What the download asks for: only what the preview shown offers. */
  const requestOf = (shown: ModpackExportPreview) => ({
    variant,
    bookmark: isBookmarked && shown.bookmark.available,
    configs: isConfigsIncluded && shown.canIncludeConfigs ? chosenKeysOf(shown, chosenConfigs) : [],
  });

  const pickVariant = (next: ModpackVariant) => {
    setVariant(next);
    setExportError(null);
  };

  // The file is the one shown: nothing is downloaded while the preview (re)loads or after
  // it failed
  const canDownload =
    data !== undefined &&
    !preview.isError &&
    data.gameVersion !== null &&
    !preview.isFetching &&
    !exportModpack.isPending;

  const download = () => {
    if (!data || !canDownload) return;
    setExportError(null);
    exportModpack.mutate(
      { request: requestOf(data), fallbackName: data.fileName },
      {
        onSuccess: ({ fileName, leftOutCount }) => {
          toast.success(`Downloaded ${fileName}`, {
            description:
              leftOutCount > 0
                ? `${plural(leftOutCount, 'mod')} not from the mod database left out.`
                : undefined,
          });
          onDone();
        },
        onError: (error) => setExportError(error.message),
      }
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="px-6 leading-tight sm:pl-0">Export modpack</DialogTitle>
        <DialogDescription className="min-w-0 break-words">
          Download the active world&apos;s mods as a RiftLauncher modpack, so players install the
          same mods in one step.
        </DialogDescription>
      </DialogHeader>

      <fieldset className="min-w-0 space-y-1 text-sm" disabled={exportModpack.isPending}>
        <legend className="font-medium">Mods</legend>
        {VARIANTS.map((option) => (
          <label
            key={option.value}
            className="flex min-h-11 min-w-0 cursor-pointer items-start gap-2 py-1"
          >
            <input
              type="radio"
              name={ids.variant}
              value={option.value}
              checked={variant === option.value}
              onChange={() => pickVariant(option.value)}
              className="mt-0.5 size-4 shrink-0"
              data-testid={`export-modpack-variant-${option.value}`}
            />
            <span className="min-w-0 break-words">
              {option.label}
              <span className="block text-muted-foreground">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {preview.isFetching && (
        <p
          className="flex items-center text-sm text-muted-foreground"
          data-testid="export-modpack-loading"
        >
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          Reading the mods…
        </p>
      )}

      {preview.isError && (
        <p
          role="alert"
          className="min-w-0 break-words text-sm text-destructive"
          data-testid="export-modpack-preview-error"
        >
          {preview.error.message}
        </p>
      )}

      {data && (
        <>
          {data.gameVersion === null && (
            <p
              role="alert"
              className="min-w-0 break-words text-sm text-destructive"
              data-testid="export-modpack-no-game"
            >
              No game server is installed, so the pack would have no game version. Install the game
              server first.
            </p>
          )}
          <p className="min-w-0 break-words text-sm" data-testid="export-modpack-summary">
            <span className="font-medium">{data.name}</span>
            {data.gameVersion !== null && ` for game version ${data.gameVersion}`}
          </p>
          <div
            className="max-h-[40vh] min-w-0 space-y-4 overflow-y-auto text-sm"
            data-testid="export-modpack-mods"
          >
            <IncludedMods mods={data.mods} />
            <LeftOutMods
              testId="export-modpack-left-out"
              title="Left out"
              hint="RiftLauncher installs mods only from the mod database."
              mods={data.leftOut}
              reason={(mod) => LEFT_OUT_REASON[mod.source]}
            />
            <LeftOutMods
              testId="export-modpack-client-only"
              title="Client-side only"
              hint="Left out of a server-side pack."
              mods={data.clientOnly}
              reason={() => 'marked client-side only'}
            />
          </div>
        </>
      )}

      {data && (
        <fieldset
          className="min-w-0 space-y-3"
          disabled={isExtrasDisabled}
          data-testid="export-modpack-extras"
        >
          <legend className="text-sm font-medium">Also add</legend>
          <BookmarkOption
            id={ids.bookmark}
            bookmark={data.bookmark}
            checked={isBookmarked}
            disabled={isExtrasDisabled}
            isAdmin={isAdmin}
            onChange={(checked) => {
              setExportError(null);
              setIsBookmarked(checked);
            }}
          />
          <ConfigFilesOption
            id={ids.configs}
            data={data}
            isIncluded={isConfigsIncluded}
            chosen={chosenConfigs}
            disabled={isExtrasDisabled}
            onIncludedChange={(included) => {
              setExportError(null);
              setIsConfigsIncluded(included);
            }}
            onChosenChange={chooseConfig}
            onChosenReplace={chooseConfigs}
          />
        </fieldset>
      )}

      {exportError && (
        <p
          role="alert"
          className="min-w-0 break-words text-sm text-destructive"
          data-testid="export-modpack-error"
        >
          {exportError}
        </p>
      )}

      <DialogFooter>
        <Button onClick={download} disabled={!canDownload} data-testid="export-modpack-download">
          {exportModpack.isPending && (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          )}
          Download
        </Button>
      </DialogFooter>
    </>
  );
}

export function ExportModpackDialog({ open, onOpenChange }: ExportModpackDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="min-w-0" data-testid="export-modpack-dialog">
        {/* Mounted only while open, so each opening reads the preview again with the defaults */}
        {open && <ExportModpackContent onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
