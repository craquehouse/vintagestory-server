/**
 * ExportModpackDialog - download the active world's mods as a RiftLauncher modpack
 * (Story 34.5, on Story 34.1's API).
 *
 * Epic 34 ADR-5 decision 1: the dialog reads the export's preview first and offers all
 * enabled mods (the default) or the server-side ones only, reading the preview again on a
 * change. It shows the mods the pack lists and the mods left out, with why, before
 * anything is downloaded, then saves the file under the name the server gives. A refusal's
 * message shows in the dialog. Any role can export (ADR-5 decision 5).
 */

import { useId, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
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
import { useExportModpack, useModpackExportPreview } from '@/hooks/use-mods';
import type { ModpackExportedMod, ModpackLeftOutMod, ModpackVariant, ModSource } from '@/api/types';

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

function ExportModpackContent({ onDone }: { onDone: () => void }) {
  const ids = { variant: useId() };
  const [variant, setVariant] = useState<ModpackVariant>('all');
  const preview = useModpackExportPreview(variant);
  const exportModpack = useExportModpack();
  const [exportError, setExportError] = useState<string | null>(null);
  const data = preview.data?.data;

  const pickVariant = (next: ModpackVariant) => {
    setVariant(next);
    setExportError(null);
  };

  // The file is the one shown: nothing is downloaded while the preview (re)loads
  const canDownload =
    data !== undefined &&
    data.gameVersion !== null &&
    !preview.isFetching &&
    !exportModpack.isPending;

  const download = () => {
    if (!data || !canDownload) return;
    setExportError(null);
    exportModpack.mutate(
      { request: { variant, configs: [], bookmark: false }, fallbackName: data.fileName },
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
