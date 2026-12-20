/**
 * The dialog that resets a world (Story 32.5, Epic 32 ADR-5 decision 2; API: Story 32.3).
 *
 * It says what is kept and what is lost, offers the seed (keep it, a new random one, or one
 * typed in), the "World generation" section when the game's options are known, starting
 * from this world's own config (`GET /world-options?world=<id>`), and "Keep
 * the old save in BackupSaves" (checked), and enables Reset only once the world's name is
 * typed exactly. The request sends the world's id as `confirm`, and only the seed, play
 * style and options chosen. A refusal stays in the dialog with the API's reason.
 *
 * Story 33.3 (Epic 33 ADR-5 decision 1, ADR-1 decision 5): the section also has the World
 * height, from this world's own, sent only when changed (a reset starts a new save, which
 * takes it); shown whenever the world options answered, since the height needs no game.
 * It also shows the settings this world's worldgen mods recommend (ADR-5 decision 3);
 * Apply fills the fields, nothing is filled without it.
 *
 * Story 33.3 review: while the recommendations are read, or when they could not be, the
 * section says so, and a broken operator file is named under the closed toggle.
 */

import { useId, useState, type FormEvent } from 'react';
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
import { Switch } from '@/components/ui/switch';
import { useServerStatus } from '@/hooks/use-server-status';
import { useResetWorld, useWorldOptions, useWorldgenRecommendations } from '@/hooks/use-worlds';
import { isServerActive } from '@/lib/server-utils';
import { DialogRecommendations } from './RecommendationsPanel';
import { WorldGenerationSection } from './WorldGenerationSection';
import { applyRecommendation, closedRecommendationsNote } from './world-recommendations';
import { resetRequestFrom, type SeedChoice } from './world-display';
import { NO_CHOICE, hasWorldOptions, type GenerationChoice } from './world-generation';
import {
  NO_HEIGHT_CHOICE,
  heightField,
  heightProblem,
  shownHeightText,
  type HeightChoice,
} from './world-height';

const SEED_CHOICES: { value: SeedChoice; label: string }[] = [
  { value: 'keep', label: 'Keep the seed' },
  { value: 'random', label: 'New random seed' },
  { value: 'typed', label: 'This seed:' },
];

/**
 * What the section starts from and writes. A chosen play style also resets the game's other
 * options to its own (Epic 32 ADR-2 decision 4), so the note says so.
 */
export const RESET_GENERATION_NOTE =
  "Starts from this world's settings. Only what you change here, the height included, is written to its config, except that choosing a play style, or its defaults, also sets the game's other options to that play style's. The game uses them when it makes the new save.";

interface ResetWorldDialogProps {
  world: World;
  onClose: () => void;
}

export function ResetWorldDialog({ world, onClose }: ResetWorldDialogProps) {
  const reset = useResetWorld();
  // The world's own values, so the section starts from the world being reset
  const worldOptions = useWorldOptions({ worldId: world.id }).data?.data;
  const serverState = useServerStatus().data?.data?.state;
  const [seedChoice, setSeedChoice] = useState<SeedChoice>('keep');
  const [seed, setSeed] = useState('');
  const [generation, setGeneration] = useState<GenerationChoice>(NO_CHOICE);
  const [height, setHeight] = useState<HeightChoice>(NO_HEIGHT_CHOICE);
  const [keepOldSave, setKeepOldSave] = useState(true);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ids = { seed: useId(), keep: useId(), confirm: useId(), running: useId() };

  const busy = reset.isPending;
  // Story 33.3: whenever the options answered; the play style and options when known
  const showGeneration = worldOptions !== undefined;
  const showOptions = hasWorldOptions(worldOptions);
  const heightBlocked =
    showGeneration && heightProblem(shownHeightText(worldOptions, height)) !== null;
  // Story 33.3: the recommendations of the world being reset's own mods
  const recommendationsQuery = useWorldgenRecommendations({
    worldId: world.id,
    enabled: showGeneration,
  });
  const recommendationsState = {
    data: recommendationsQuery.data?.data,
    isLoading: recommendationsQuery.isLoading,
    isError: recommendationsQuery.isError,
  };
  const apply = (recommendation: WorldgenRecommendation) => {
    if (!worldOptions) return;
    const applied = applyRecommendation(worldOptions, generation, height, recommendation);
    setGeneration(applied.generation);
    setHeight(applied.height);
  };
  const seedMissing = seedChoice === 'typed' && seed.trim() === '';
  const canReset = typed === world.name && !seedMissing && !heightBlocked;
  // The API refuses the active world while its game runs; say so before it is asked
  const gameRuns = world.active && isServerActive(serverState);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canReset || busy) return;
    setError(null);
    const request = resetRequestFrom({
      seedChoice,
      seed,
      keepOldSave,
      generation: showOptions ? generation : null,
      mapSizeY: showGeneration ? heightField(worldOptions, height) : undefined,
    });
    reset.mutate(
      { id: world.id, request, active: world.active },
      {
        onSuccess: (response) => {
          onClose();
          const oldSave = response.data.oldSave;
          toast.success(
            oldSave
              ? `World "${world.name}" was reset. Its old save is in ${oldSave}.`
              : `World "${world.name}" was reset.`
          );
        },
        onError: (failure) => setError(failure.message),
      }
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent data-testid="reset-world-dialog">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle className="px-6 leading-tight wrap-anywhere sm:pl-0">
              Reset {world.name}?
            </DialogTitle>
            <DialogDescription>
              The game makes a new save for this world at its next start: new terrain, and every
              player starts over.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1 text-sm">
            <p className="font-medium">Lost</p>
            <ul className="list-disc space-y-1 pl-5" data-testid="reset-world-lost">
              <li>
                the save: the terrain, buildings and chests, and every player&apos;s inventory and
                position
              </li>
              <li>the game&apos;s cache and the Entity Spawning record of the old save</li>
            </ul>
          </div>
          <div className="space-y-1 text-sm">
            <p className="font-medium">Kept</p>
            <ul className="list-disc space-y-1 pl-5" data-testid="reset-world-kept">
              <li>
                the world&apos;s name, mods and mod settings, serverconfig.json, whitelist, bans and
                roles, logs and backups
              </li>
              <li>its config history and player history, and the player notes</li>
            </ul>
          </div>

          {gameRuns && (
            <p id={ids.running} className="text-sm text-warning" data-testid="reset-world-running">
              The game server runs this world; stop it before resetting.
            </p>
          )}

          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Seed</legend>
            <div className="flex flex-col">
              {SEED_CHOICES.map((choice) => (
                <label
                  key={choice.value}
                  className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
                >
                  <input
                    type="radio"
                    name="reset-seed"
                    value={choice.value}
                    checked={seedChoice === choice.value}
                    onChange={() => setSeedChoice(choice.value)}
                    disabled={busy}
                    className="size-4"
                    data-testid={`reset-world-seed-${choice.value}`}
                  />
                  {choice.label}
                </label>
              ))}
            </div>
            {seedChoice === 'typed' && (
              <Input
                id={ids.seed}
                aria-label="Seed"
                value={seed}
                onChange={(event) => setSeed(event.target.value)}
                className="min-h-11"
                autoComplete="off"
                disabled={busy}
                data-testid="reset-world-seed"
              />
            )}
          </fieldset>

          {showGeneration && (
            <WorldGenerationSection
              data={worldOptions}
              choice={generation}
              onChange={setGeneration}
              height={height}
              onHeightChange={setHeight}
              note={RESET_GENERATION_NOTE}
              recommendations={
                <DialogRecommendations
                  query={recommendationsState}
                  options={worldOptions}
                  onApply={apply}
                  disabled={busy}
                />
              }
              recommendedBy={recommendationsState.data?.recommendations.map((r) => r.name)}
              closedNote={closedRecommendationsNote(recommendationsState)}
              disabled={busy}
            />
          )}

          <label
            htmlFor={ids.keep}
            className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
          >
            <Switch
              id={ids.keep}
              checked={keepOldSave}
              onCheckedChange={setKeepOldSave}
              disabled={busy}
              data-testid="reset-world-keep-old-save"
            />
            Keep the old save in BackupSaves
          </label>
          {!keepOldSave && (
            <p className="text-sm text-destructive" data-testid="reset-world-delete-note">
              The old save is deleted. This cannot be undone.
            </p>
          )}

          <div className="space-y-1">
            <label htmlFor={ids.confirm} className="text-sm font-medium wrap-anywhere">
              Type {world.name} to confirm
            </label>
            <Input
              id={ids.confirm}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              className="min-h-11"
              autoComplete="off"
              spellCheck={false}
              data-testid="reset-world-confirm-name"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="text-sm wrap-anywhere text-destructive"
              data-testid="reset-world-error"
            >
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              className="min-h-11 aria-disabled:opacity-50"
              disabled={!canReset}
              aria-disabled={busy}
              aria-describedby={gameRuns ? ids.running : undefined}
              data-testid="reset-world-submit"
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {busy ? 'Resetting…' : 'Reset'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
