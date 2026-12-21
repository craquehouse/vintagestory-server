/**
 * The dialog that creates a world (Story 31.4, Epic 31 ADR-7 decision 4).
 *
 * Name; Start from Blank, Mods from… or Copy of…, with the source world; Seed (Blank and
 * Mods); Copy mod settings (Mods); Copy whitelist, bans and roles from… (Blank and Mods).
 * A full copy needs a stopped source, so the running world cannot be picked for Copy.
 * Only the chosen kind's fields are sent. A refusal stays in the dialog with the form.
 *
 * Story 32.5 (Epic 32 ADR-5 decision 1): Blank and Mods from… also have a closed "World
 * generation" section, the play style and the game's options prefilled from the primary,
 * when the installed game's options are known; only what is chosen there is sent. Copy of…
 * keeps the source's, so it has none.
 *
 * Story 33.3 (Epic 33 ADR-5 decision 1): the section also has the World height, from the
 * primary's, sent only when changed; the section is shown whenever the world options
 * answered, since the height needs no game. A height the API would refuse blocks Create.
 * Mods from… also shows the settings the source world's worldgen mods recommend
 * (ADR-5 decision 3, ADR-2 decision 6); Apply fills the fields, nothing is filled without
 * it. A blank world has no mods, so it has none.
 *
 * Story 33.3 review: what Apply set belongs to the source world it came from. When the
 * source world or the kind changes, it is undone (`undoRecommendations`): the height and
 * each applied option go back to what they were before the first Apply, unless the Admin
 * edited them since. The recommendations' loading and failure are said in the section.
 * Second review: options applied under a play style chosen after an earlier Apply are
 * undone too, and while a world switch reads the world options again the height is put
 * back at once and the options once they are known (`leaveSource`).
 * Third review: a play style chosen (or its defaults used) forgets the options Apply set
 * (`forgetAppliedOptions`), so a value the Admin sets after it is never undone.
 * Fourth review: the section says when a play style or its defaults made the change; a
 * change of one option never forgets them, even one that leaves no change.
 *
 * Story 34.6 (Epic 34 ADR-5 decision 4): a fourth kind, "From a modpack…": pick a
 * RiftLauncher modpack file, see it previewed against an empty world (`ModpackPreview`,
 * every mod to add and every settings file new), choose the mods and settings, with Seed and
 * World generation as for Blank. It takes no players from another world (the API refuses
 * them). The world's progress and failure show on the Worlds page as for the other kinds.
 * Story 34.6 review: the MODS_CHANGED notice says how previewing again went; only the latest
 * file picked is read; another kind clears the last refusal.
 */

import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type { World, WorldgenRecommendation } from '@/api/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiError } from '@/api/errors';
import { ModpackFileInput } from '@/features/mods/ModpackFileInput';
import { ModpackPreview } from '@/features/mods/ModpackPreview';
import { useModpackPreview } from '@/hooks/use-modpack';
import { useServerStatus } from '@/hooks/use-server-status';
import { chosenRequest, initialChoice, type ModpackChoice } from '@/lib/modpack-choice';
import {
  previewErrorText,
  previewedAgainText,
  readModpackFile,
  type PickedModpack,
} from '@/lib/modpack-file';
import { useCreateWorld, useWorldOptions, useWorldgenRecommendations } from '@/hooks/use-worlds';
import { isServerActive } from '@/lib/server-utils';
import { createRequestFrom, worldNameProblem, type NewWorldForm } from './world-display';
import { DialogRecommendations } from './RecommendationsPanel';
import { WorldGenerationSection } from './WorldGenerationSection';
import {
  applyRecommendation,
  closedRecommendationsNote,
  forgetAppliedOptions,
  hasApplyToUndo,
  leaveSource,
  recordApply,
  restartsOptions,
  type AppliedRecommendations,
} from './world-recommendations';
import {
  NO_CHOICE,
  generationFields,
  hasWorldOptions,
  type GenerationChange,
  type GenerationChoice,
} from './world-generation';
import {
  NO_HEIGHT_CHOICE,
  heightField,
  heightProblem,
  shownHeightText,
  type HeightChoice,
} from './world-height';

/**
 * What the section starts from and writes, in the New world dialog. A chosen play style also
 * resets the game's other options to its own (Epic 32 ADR-2 decision 4), so the note says so.
 */
export const NEW_WORLD_GENERATION_NOTE =
  "Starts from the primary world's settings. Only what you change here, the height included, is written to the new world's config, except that choosing a play style, or its defaults, also sets the game's other options to that play style's. The game uses them when it makes the world at its first start.";

/** The "None" item: a value no world id can have (ids are `[a-z0-9-]`). */
const NO_WORLD = '@none';

const START_FROM: { value: NewWorldForm['startFrom']; label: string }[] = [
  { value: 'blank', label: 'Blank' },
  { value: 'mods', label: 'Mods from…' },
  { value: 'copy', label: 'Copy of…' },
  { value: 'modpack', label: 'From a modpack…' },
];

/**
 * Story 34.6: what the dialog says when the mod database answered otherwise than the
 * preview; review: by what previewing again gave.
 */
function modpackChangedText(preview: { isFetching: boolean; isError: boolean }): string {
  const changed =
    'The mod database now offers another release than the preview showed, so no world was made.';
  return `${changed} ${previewedAgainText(preview, 'check the mods and create again')}`;
}

interface NewWorldDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  worlds: World[];
}

export function NewWorldDialog({ open, onOpenChange, worlds }: NewWorldDialogProps) {
  const serverState = useServerStatus().data?.data?.state;
  const create = useCreateWorld();
  const worldOptions = useWorldOptions({ enabled: open }).data?.data;
  const ids = {
    name: useId(),
    nameProblem: useId(),
    source: useId(),
    sourceNote: useId(),
    seed: useId(),
    seedHint: useId(),
    modConfig: useId(),
    players: useId(),
    playersNote: useId(),
    modpack: useId(),
  };

  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [startFrom, setStartFrom] = useState<NewWorldForm['startFrom']>('blank');
  // null: the kind's default
  const [chosenSource, setChosenSource] = useState<string | null>(null);
  const [seed, setSeed] = useState('');
  const [copyModConfig, setCopyModConfig] = useState(true);
  const [copyPlayersFrom, setCopyPlayersFrom] = useState('');
  const [generation, setGeneration] = useState<GenerationChoice>(NO_CHOICE);
  const [height, setHeight] = useState<HeightChoice>(NO_HEIGHT_CHOICE);
  // Story 33.3 review: what Apply set, and for which source world, so it can be undone
  const [applied, setApplied] = useState<AppliedRecommendations | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Story 34.6 review: a MODS_CHANGED refusal, said by how previewing again goes
  const [modsChanged, setModsChanged] = useState(false);
  // Story 34.6: the picked modpack, its preview against an empty world, and the choice
  const [picked, setPicked] = useState<(PickedModpack & { pick: number }) | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  // Story 34.6 review: the latest pick's number, so a slower read of an earlier file never
  // replaces the file picked after it
  const latestPick = useRef(0);
  const modpackPreview = useModpackPreview(startFrom === 'modpack' ? picked : null, 'empty');
  const preview = modpackPreview.data?.data;
  const [choice, setChoice] = useState<ModpackChoice>({ mods: new Set(), settings: new Set() });
  const [choiceFor, setChoiceFor] = useState<unknown>(undefined);
  if (modpackPreview.data !== choiceFor) {
    setChoiceFor(modpackPreview.data);
    if (preview) setChoice(initialChoice(preview));
  }
  const hasModpack =
    picked !== null &&
    preview !== undefined &&
    modpackPreview.isSuccess &&
    !modpackPreview.isFetching;

  const ready = worlds.filter((w) => w.state === 'ready');
  const gameActive = isServerActive(serverState);
  /** A full copy needs a stopped world: the running one cannot be copied. */
  const canPick = (world: World) => !(startFrom === 'copy' && world.active && gameActive);
  const defaultSource =
    startFrom === 'mods'
      ? ready.find((w) => w.active)
      : startFrom === 'copy'
        ? ready.find((w) => w.primary && canPick(w))
        : undefined;
  const pickedSource = ready.find((w) => w.id === (chosenSource ?? defaultSource?.id));
  const source = pickedSource && canPick(pickedSource) ? pickedSource.id : '';
  const runningActive = startFrom === 'copy' && gameActive && ready.some((w) => w.active);

  const nameProblem = worldNameProblem(name, worlds);
  // "Enter a name" only once something was typed; the button says it otherwise
  const shownNameProblem = nameProblem && (nameTouched || name !== '') ? nameProblem : null;
  const trimmedName = name.trim();
  const busy = create.isPending;
  // Story 33.3: shown whenever the world options answered (the height needs no game); the
  // play style and options only when the game's are known. A copy keeps the source's
  const showGeneration = startFrom !== 'copy' && worldOptions !== undefined;
  const showOptions = showGeneration && hasWorldOptions(worldOptions);
  const heightBlocked =
    showGeneration && heightProblem(shownHeightText(worldOptions, height)) !== null;
  const hasSource = startFrom === 'blank' || (startFrom === 'modpack' ? hasModpack : source !== '');
  const canCreate = nameProblem === null && hasSource && !heightBlocked;
  // Story 33.3: the source world's mods' recommendations, for Mods from… only
  const recommendationsSource = startFrom === 'mods' ? source : '';
  const recommendationsQuery = useWorldgenRecommendations({
    worldId: recommendationsSource || undefined,
    enabled: open && showGeneration,
  });
  const recommendationsState = {
    data: recommendationsQuery.data?.data,
    isLoading: recommendationsQuery.isLoading,
    isError: recommendationsQuery.isError,
  };

  // Story 33.3 review: another source world (or kind) undoes what Apply set for the last,
  // however the source changed (a pick, a kind, or the active world it defaulted to). The
  // options wait for the world options when a world switch is reading them again
  if (hasApplyToUndo(applied, recommendationsSource, worldOptions)) {
    const left = leaveSource(worldOptions, { generation, height }, applied);
    setGeneration(left.fields.generation);
    setHeight(left.fields.height);
    setApplied(left.applied);
  }

  const apply = (recommendation: WorldgenRecommendation) => {
    if (!worldOptions) return;
    const current = { generation, height };
    const next = applyRecommendation(worldOptions, generation, height, recommendation);
    setApplied(recordApply(worldOptions, applied, current, recommendationsSource, recommendation));
    setGeneration(next.generation);
    setHeight(next.height);
  };

  // Story 33.3 third review: a play style replaces the applied options, so they are forgotten.
  // Fourth review: only when the section says a play style or its defaults made the change
  const changeGeneration = (next: GenerationChoice, change: GenerationChange) => {
    if (restartsOptions(change)) setApplied(forgetAppliedOptions(applied));
    setGeneration(next);
  };

  const pickModpack = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared, so picking the same file again (after editing it) reads it again
    event.target.value = '';
    if (!file) return;
    const pick = ++latestPick.current;
    setError(null);
    setModsChanged(false);
    try {
      const read = await readModpackFile(file);
      if (pick !== latestPick.current) return;
      setFileError(null);
      setPicked((last) => ({ ...read, pick: (last?.pick ?? 0) + 1 }));
    } catch (failure) {
      if (pick !== latestPick.current) return;
      setPicked(null);
      setFileError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canCreate || busy) return;
    setError(null);
    setModsChanged(false);
    const modpack =
      startFrom === 'modpack' && picked && preview
        ? { pack: picked.pack, ...chosenRequest(preview, choice) }
        : undefined;
    const body = createRequestFrom({
      name,
      startFrom,
      source,
      seed,
      copyModConfig,
      copyPlayersFrom,
      generation: showOptions ? generationFields(generation) : undefined,
      mapSizeY: showGeneration ? heightField(worldOptions, height) : undefined,
      modpack,
    });
    create.mutate(body, {
      onSuccess: () => {
        onOpenChange(false);
        toast.success(`Creating world "${body.name}"`);
      },
      onError: (failure) => {
        if (failure instanceof ApiError && failure.code === 'MODS_CHANGED') {
          // Story 34.6: the new answer resets the choice
          setModsChanged(true);
          void modpackPreview.refetch();
        } else {
          setError(previewErrorText(failure));
        }
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next || !busy) onOpenChange(next);
      }}
    >
      <DialogContent data-testid="new-world-dialog">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle className="px-6 leading-tight sm:pl-0">New world</DialogTitle>
            <DialogDescription>
              New worlds have the whitelist on, and their server name ends in &quot; -{' '}
              {trimmedName || 'its name'}&quot; so players can see which world they joined.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1">
            <label htmlFor={ids.name} className="text-sm font-medium">
              Name
            </label>
            <Input
              id={ids.name}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setNameTouched(true)}
              className="min-h-11"
              required
              autoComplete="off"
              aria-invalid={shownNameProblem ? true : undefined}
              aria-describedby={shownNameProblem ? ids.nameProblem : undefined}
              data-testid="new-world-name"
            />
            {shownNameProblem && (
              <p
                id={ids.nameProblem}
                className="text-sm text-destructive"
                data-testid="new-world-name-problem"
              >
                {shownNameProblem}
              </p>
            )}
          </div>

          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Start from</legend>
            <div className="flex flex-wrap gap-x-4">
              {START_FROM.map((kind) => (
                <label
                  key={kind.value}
                  className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
                >
                  <input
                    type="radio"
                    name="start-from"
                    value={kind.value}
                    checked={startFrom === kind.value}
                    onChange={() => {
                      setStartFrom(kind.value);
                      setChosenSource(null);
                      // Story 34.6 review: the last refusal was about the other kind's form
                      setError(null);
                      setModsChanged(false);
                    }}
                    className="size-4"
                    data-testid={`new-world-start-${kind.value}`}
                  />
                  {kind.label}
                </label>
              ))}
            </div>
          </fieldset>

          {startFrom === 'modpack' && (
            <div className="min-w-0 space-y-2" data-testid="new-world-modpack">
              <ModpackFileInput
                id={ids.modpack}
                onChange={pickModpack}
                disabled={busy}
                picked={picked?.file.name ?? null}
                error={fileError}
              />
              {picked && modpackPreview.isFetching && (
                <p
                  className="flex items-center text-sm text-muted-foreground"
                  data-testid="new-world-modpack-loading"
                >
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  Reading the pack and asking the mod database…
                </p>
              )}
              {picked && modpackPreview.isError && (
                <p
                  role="alert"
                  className="text-sm wrap-anywhere text-destructive"
                  data-testid="new-world-modpack-error"
                >
                  {previewErrorText(modpackPreview.error)}
                </p>
              )}
              {picked && preview && modpackPreview.isSuccess && (
                <div className="max-h-[40vh] min-w-0 overflow-y-auto rounded-md border p-3">
                  <ModpackPreview
                    preview={preview}
                    pack={picked.pack}
                    choice={choice}
                    onChoiceChange={setChoice}
                    canChoose
                    disabled={busy || modpackPreview.isFetching}
                  />
                </div>
              )}
            </div>
          )}

          {(startFrom === 'mods' || startFrom === 'copy') && (
            <div className="space-y-1">
              <label htmlFor={ids.source} className="text-sm font-medium">
                Source world
              </label>
              <Select value={source} onValueChange={setChosenSource}>
                <SelectTrigger
                  id={ids.source}
                  className="min-h-11 w-full"
                  aria-describedby={runningActive ? ids.sourceNote : undefined}
                  data-testid="new-world-source"
                >
                  <SelectValue placeholder="Pick a world" />
                </SelectTrigger>
                <SelectContent>
                  {ready.map((world) => (
                    <SelectItem
                      key={world.id}
                      value={world.id}
                      disabled={!canPick(world)}
                      data-testid={`new-world-source-${world.id}`}
                    >
                      {world.name}
                      {!canPick(world) ? ' (running)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {runningActive && (
                <p
                  id={ids.sourceNote}
                  className="text-sm text-muted-foreground"
                  data-testid="new-world-source-note"
                >
                  A full copy needs a stopped world.
                </p>
              )}
            </div>
          )}

          {startFrom !== 'copy' && (
            <div className="space-y-1">
              <label htmlFor={ids.seed} className="text-sm font-medium">
                Seed
              </label>
              <Input
                id={ids.seed}
                value={seed}
                onChange={(event) => setSeed(event.target.value)}
                className="min-h-11"
                autoComplete="off"
                aria-describedby={ids.seedHint}
                data-testid="new-world-seed"
              />
              <p id={ids.seedHint} className="text-sm text-muted-foreground">
                Leave empty for a random seed
              </p>
            </div>
          )}

          {startFrom === 'mods' && (
            <label
              htmlFor={ids.modConfig}
              className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
            >
              <Switch
                id={ids.modConfig}
                checked={copyModConfig}
                onCheckedChange={setCopyModConfig}
                data-testid="new-world-mod-config"
              />
              Copy mod settings (ModConfig)
            </label>
          )}

          {(startFrom === 'blank' || startFrom === 'mods') && (
            <div className="space-y-1">
              <label htmlFor={ids.players} className="text-sm font-medium">
                Copy whitelist, bans and roles from…
              </label>
              <Select
                value={copyPlayersFrom || NO_WORLD}
                onValueChange={(value) => setCopyPlayersFrom(value === NO_WORLD ? '' : value)}
              >
                <SelectTrigger
                  id={ids.players}
                  className="min-h-11 w-full"
                  aria-describedby={ids.playersNote}
                  data-testid="new-world-players"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_WORLD} data-testid="new-world-players-none">
                    None
                  </SelectItem>
                  {ready.map((world) => (
                    <SelectItem
                      key={world.id}
                      value={world.id}
                      data-testid={`new-world-players-${world.id}`}
                    >
                      {world.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p id={ids.playersNote} className="text-sm text-muted-foreground">
                Without this, the new world&apos;s whitelist is on and empty.
              </p>
            </div>
          )}

          {showGeneration && (
            <WorldGenerationSection
              data={worldOptions}
              choice={generation}
              onChange={changeGeneration}
              height={height}
              onHeightChange={setHeight}
              note={NEW_WORLD_GENERATION_NOTE}
              recommendations={
                startFrom === 'mods' && (
                  <DialogRecommendations
                    query={recommendationsState}
                    options={worldOptions}
                    onApply={apply}
                    disabled={busy}
                  />
                )
              }
              recommendedBy={recommendationsState.data?.recommendations.map((r) => r.name)}
              closedNote={
                startFrom === 'mods' ? closedRecommendationsNote(recommendationsState) : null
              }
              disabled={busy}
            />
          )}

          {(error || modsChanged) && (
            <p
              role="alert"
              className="text-sm wrap-anywhere text-destructive"
              data-testid="new-world-error"
            >
              {modsChanged ? modpackChangedText(modpackPreview) : error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => onOpenChange(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="min-h-11 aria-disabled:opacity-50"
              disabled={!canCreate}
              aria-disabled={busy}
              data-testid="new-world-create"
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {busy ? 'Creating…' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
