/**
 * ImportModpackDialog - import a RiftLauncher modpack into the active world (Story 34.6).
 *
 * Epic 34 ADR-5 decision 3: pick a file; the preview shows what the pack would change,
 * grouped as the copy dialog groups its list (`ModpackPreview`), with additions, version
 * changes and enabling checked and removals and settings unchecked. Import applies the
 * checked ones and shows what it did, what failed and what was not tried (FR444).
 * `MODS_CHANGED` says the list changed and previews again. A file RiftLauncher would refuse
 * shows why (FR443). Any role previews; only an Admin imports (ADR-5 decision 5).
 */

import { useId, useState, type ChangeEvent } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/api/errors';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import type { ModpackImportResultData, ModpackImportStep } from '@/api/types';
import { useImportModpack, useModpackPreview } from '@/hooks/use-modpack';
import {
  chosenCount,
  chosenRequest,
  initialChoice,
  type ModpackChoice,
} from '@/lib/modpack-choice';
import { previewErrorText, readModpackFile, type PickedModpack } from '@/lib/modpack-file';
import { ModpackPreview } from './ModpackPreview';
import { ModpackFileInput } from './ModpackFileInput';

interface ImportModpackDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A change an import made, as the result lists it. */
function stepText(step: ModpackImportStep): string {
  switch (step.change) {
    case 'added':
      return `added ${step.version ?? ''}`.trim();
    case 'version':
      return `changed to ${step.version ?? ''}`.trim();
    case 'enabled':
      return 'enabled';
    case 'removed':
      return 'deleted';
    case 'same':
      return 'unchanged';
  }
}

function StepList({ steps, testId }: { steps: ModpackImportStep[]; testId: string }) {
  return (
    <ul className="mt-1 space-y-1" data-testid={testId}>
      {steps.map((step) => (
        <li key={`${step.modid}-${step.change}`} className="break-words">
          <span className="font-mono text-xs break-all">{step.modid}</span> {stepText(step)}
        </li>
      ))}
    </ul>
  );
}

/** What an import did (Epic 34 ADR-3 decision 5, FR444). */
export function ImportResult({ result }: { result: ModpackImportResultData }) {
  const { done, failed, notTried, settings, pendingRestart, missingDependencies } = result;
  const isFailure = failed !== null || settings.failed !== null;
  return (
    <div
      className={`min-w-0 space-y-2 text-sm ${isFailure ? 'rounded-md border border-destructive/50 p-3' : ''}`}
      role={isFailure ? 'alert' : 'status'}
      data-testid="modpack-import-result"
    >
      {failed && (
        <p className="font-medium break-words text-destructive" data-testid="modpack-import-failed">
          The import stopped at {failed.modid}: {failed.message}
        </p>
      )}
      <div>
        <p className="font-medium">
          {done.length === 0 ? 'No mod was changed.' : `Changed ${plural(done.length, 'mod')}:`}
        </p>
        {done.length > 0 && <StepList steps={done} testId="modpack-import-done" />}
      </div>
      {notTried.length > 0 && (
        <div>
          <p>Not tried, since the import stopped:</p>
          <StepList steps={notTried} testId="modpack-import-not-tried" />
        </div>
      )}
      <SettingsResult settings={settings} />
      {missingDependencies.length > 0 && (
        <div data-testid="modpack-import-dependencies">
          <p>
            Dependencies are not installed by an import. Some mods need mods the world does not have
            enabled:
          </p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {missingDependencies.map((d) => (
              <li key={`${d.modid}-${d.requiredBy}`} className="break-words">
                {d.requiredBy} needs {d.modid}
                {d.version && d.version !== '*' ? ` ${d.version}` : ''}, which is{' '}
                {d.status === 'disabled' ? 'disabled' : 'not installed'}.
              </li>
            ))}
          </ul>
        </div>
      )}
      {pendingRestart && (
        <p data-testid="modpack-import-restart">
          A server restart is required for changes to take effect.
        </p>
      )}
    </div>
  );
}

function SettingsResult({ settings }: { settings: ModpackImportResultData['settings'] }) {
  const { written, unchanged, failed, notTried, backupFolder } = settings;
  if (written.length + unchanged.length + notTried.length === 0 && failed === null) return null;
  return (
    <div className="space-y-1" data-testid="modpack-import-settings">
      {written.length > 0 && (
        <p className="break-words">
          Wrote {plural(written.length, 'settings file')}: {written.join(', ')}.
        </p>
      )}
      {unchanged.length > 0 && (
        <p className="break-words">Already as in the pack, left alone: {unchanged.join(', ')}.</p>
      )}
      {failed && (
        <p className="break-words text-destructive">
          Writing {failed.key} failed: {failed.message}
        </p>
      )}
      {notTried.length > 0 && (
        <p className="break-words">Settings files not written: {notTried.join(', ')}.</p>
      )}
      {backupFolder && (
        <p className="break-words" data-testid="modpack-import-backup">
          The files it overwrote were copied first to{' '}
          <span className="font-mono text-xs break-all">{backupFolder}</span>.
        </p>
      )}
    </div>
  );
}

/** What the MODS_CHANGED notice says, by what previewing again gave. */
function modsChangedText(preview: { isFetching: boolean; isError: boolean }) {
  const changed = 'The world’s mods changed since the preview, so nothing was imported.';
  if (preview.isFetching) return `${changed} Previewing again…`;
  if (preview.isError) return `${changed} Previewing again failed.`;
  return `${changed} It was previewed again: check the changes and import again.`;
}

function ImportModpackContent() {
  const { isAdmin } = useIsAdmin();
  const fileId = useId();
  const [picked, setPicked] = useState<(PickedModpack & { pick: number }) | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const preview = useModpackPreview(picked, 'active');
  const importing = useImportModpack();
  const data = preview.data?.data;

  // Every new answer starts from the preview's own choice, also after previewing again
  const [choice, setChoice] = useState<ModpackChoice>({ mods: new Set(), settings: new Set() });
  const [choiceFor, setChoiceFor] = useState<unknown>(undefined);
  if (preview.data !== choiceFor) {
    setChoiceFor(preview.data);
    if (data) setChoice(initialChoice(data));
  }
  const [modsChanged, setModsChanged] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const pickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared, so picking the same file again (after editing it) reads it again
    event.target.value = '';
    if (!file) return;
    setModsChanged(false);
    setImportError(null);
    importing.reset();
    try {
      const read = await readModpackFile(file);
      setFileError(null);
      setPicked((last) => ({ ...read, pick: (last?.pick ?? 0) + 1 }));
    } catch (error) {
      setPicked(null);
      setFileError(error instanceof Error ? error.message : String(error));
    }
  };

  // Nothing is chosen while an import runs or the preview (re)loads: a new answer resets
  // the choice, so a choice made meanwhile would be lost
  const isPaused = importing.isPending || preview.isFetching;
  const count = data ? chosenCount(data, choice) : 0;

  const submit = () => {
    if (!data || !picked || count === 0) return;
    setModsChanged(false);
    setImportError(null);
    const { mods, settings } = chosenRequest(data, choice);
    importing.mutate(
      { pack: picked.pack, fingerprint: data.fingerprint, mods, settings },
      {
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'MODS_CHANGED') {
            // The hook previews again as it settles; the new answer resets the choice
            setModsChanged(true);
          } else {
            setImportError(error.message);
          }
        },
      }
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="px-6 leading-tight sm:pl-0">
          {isAdmin ? 'Import a modpack' : 'Preview a modpack'}
        </DialogTitle>
        <DialogDescription className="min-w-0 break-words">
          {isAdmin
            ? 'Pick a RiftLauncher modpack file and choose what it changes in the active world.'
            : 'Pick a RiftLauncher modpack file to see what it would change in the active world.'}{' '}
          Mods are matched by mod ID; their dependencies are not added.
        </DialogDescription>
      </DialogHeader>

      <ModpackFileInput
        id={fileId}
        onChange={pickFile}
        disabled={importing.isPending}
        picked={picked?.file.name ?? null}
        error={fileError}
      />

      {modsChanged && (
        <p
          role="alert"
          className="min-w-0 text-sm break-words"
          data-testid="modpack-import-changed"
        >
          {modsChangedText(preview)}
        </p>
      )}
      {importError && (
        <p
          role="alert"
          className="min-w-0 text-sm break-words text-destructive"
          data-testid="modpack-import-error"
        >
          {importError}
        </p>
      )}
      {importing.data && <ImportResult result={importing.data.data} />}

      {picked && preview.isFetching && (
        <p
          className="flex items-center text-sm text-muted-foreground"
          data-testid="modpack-preview-loading"
        >
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          Reading the pack and asking the mod database…
        </p>
      )}
      {preview.isError && (
        <p
          role="alert"
          className="min-w-0 text-sm break-words text-destructive"
          data-testid="modpack-preview-error"
        >
          {previewErrorText(preview.error)}
        </p>
      )}

      {picked && data && preview.isSuccess && (
        <div className="max-h-[50vh] min-w-0 overflow-y-auto">
          <ModpackPreview
            preview={data}
            pack={picked.pack}
            choice={choice}
            onChoiceChange={setChoice}
            canChoose={isAdmin}
            disabled={isPaused}
          />
        </div>
      )}

      {picked && data && preview.isSuccess && !isAdmin && (
        <p className="text-sm text-muted-foreground" data-testid="modpack-import-monitor-note">
          Only an Admin can import a modpack.
        </p>
      )}
      {picked && data && preview.isSuccess && isAdmin && (
        <DialogFooter>
          <Button
            onClick={submit}
            disabled={count === 0 || isPaused}
            data-testid="modpack-import-submit"
          >
            {importing.isPending && (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            Import {plural(count, 'change')}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

export function ImportModpackDialog({ open, onOpenChange }: ImportModpackDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="min-w-0" data-testid="modpack-import-dialog">
        {/* Mounted only while open, so each opening starts with no file picked */}
        {open && <ImportModpackContent />}
      </DialogContent>
    </Dialog>
  );
}
