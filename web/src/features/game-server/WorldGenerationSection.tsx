/**
 * The "World generation" section of the New world and Reset dialogs (Story 32.5, Epic 32
 * ADR-5 decisions 1 and 2).
 *
 * Closed by default. Open, it shows the play style, then the options grouped by the game's
 * categories in the game's order: a select for a dropdown, a switch for a bool. It starts
 * from the world's config (the world being reset, or the primary for a new world) and
 * keeps only what the person changes (the rules are in
 * `world-generation.ts`); "Use the play style's defaults" drops every change and chooses
 * the shown play style.
 *
 * Story 33.3 (Epic 33 ADR-5 decisions 1 and 2): a "World height" field comes first, from 32
 * to 16384 in steps of 32, with the game's warnings for the shown play style and the web's
 * outside the game client's range (`world-height.ts`). The height needs no game, so the
 * dialogs render the section whenever the world options answered; the play style and the
 * options only when the game's options are known. A height the API would refuse is shown
 * as a problem, and the section starts open when the world's own height is one. The
 * dialogs put the recommendations panel at its top; while closed, the mods that recommend
 * settings are named under the toggle, so a closed section hides none.
 *
 * Story 33.3 review: what Apply (or typing) changes under the height is announced, since
 * focus stays on the button that changed it: the problem that blocks submit is an alert,
 * the warnings and "Recommended by" a polite status; the fixed help text is outside both.
 * Under the closed toggle, the dialogs can also say that the recommendations could not be
 * read or that the operator's file is broken (`closedNote`), recommendations or not.
 *
 * Story 33.3 fourth review: `onChange` also says what changed the choice (a play style, its
 * defaults, or one option), so the New world dialog knows when the options start again.
 */

import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { WorldOption, WorldOptionsData, WorldOptionValue } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import {
  changeOption,
  choosePlayStyle,
  findPlayStyle,
  hasWorldOptions,
  shownCategories,
  shownPlayStyle,
  shownValues,
  styleDefaults,
  type GenerationChange,
  type GenerationChoice,
} from './world-generation';
import {
  MAP_SIZE_Y_MAX,
  MAP_SIZE_Y_MIN,
  MAP_SIZE_Y_STEP,
  heightProblem,
  heightWarnings,
  parseHeight,
  shownHeightText,
  typeHeight,
  type HeightChoice,
} from './world-height';

/** The play style select's value when the config names none: no play style has it. */
const NO_PLAY_STYLE = '@none';

interface WorldGenerationSectionProps {
  data: WorldOptionsData;
  choice: GenerationChoice;
  /** The new choice, and what made it (Story 33.3 fourth review) */
  onChange: (choice: GenerationChoice, change: GenerationChange) => void;
  /** Story 33.3: the height chosen, beside the play style and options */
  height: HeightChoice;
  onHeightChange: (height: HeightChoice) => void;
  /** What the section starts from and what it writes; said at the top when open */
  note: string;
  /** Story 33.3: the recommendations panel, at the top when open */
  recommendations?: ReactNode;
  /** The mods that recommend settings, named under the toggle while it is closed */
  recommendedBy?: string[];
  /** A muted line under the toggle while it is closed (the recommendations' trouble) */
  closedNote?: string | null;
  disabled?: boolean;
}

export function WorldGenerationSection({
  data,
  choice,
  onChange,
  height,
  onHeightChange,
  note,
  recommendations,
  recommendedBy = [],
  closedNote = null,
  disabled = false,
}: WorldGenerationSectionProps) {
  const heightText = shownHeightText(data, height);
  const problem = heightProblem(heightText);
  // A world whose own height the API would refuse (a hand-edited config) starts open, so
  // the reason the dialog cannot be submitted is in sight
  const [open, setOpen] = useState(() => problem !== null);
  const baseId = useId();
  const contentId = `${baseId}-content`;
  const playStyleId = `${baseId}-play-style`;
  const playStyleNoteId = `${baseId}-play-style-note`;
  const heightId = `${baseId}-height`;
  const heightNoteId = `${baseId}-height-note`;
  const closedProblemId = `${baseId}-height-problem-closed`;

  const styleCode = shownPlayStyle(data, choice);
  // An empty PlayStyle is none too: Radix refuses an item whose value is ""
  const styleValue = styleCode || NO_PLAY_STYLE;
  const style = findPlayStyle(data, styleCode);
  const values = shownValues(data, choice);
  const defaults = styleDefaults(data, choice);
  // Already the play style's defaults: nothing for the button to do
  const atDefaults = choice.playStyle !== null && Object.keys(choice.changed).length === 0;
  const showOptions = hasWorldOptions(data);
  // Read before the guard narrows `data` away when the options are not known
  const unavailableReason = data.reason;
  const parsedHeight = parseHeight(heightText);
  const warnings =
    problem === null && parsedHeight !== null ? heightWarnings(parsedHeight, styleCode) : [];

  return (
    <section className="min-w-0 rounded-md border" data-testid="world-generation">
      <h3 className="text-sm font-medium">
        <button
          type="button"
          className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left"
          aria-expanded={open}
          aria-controls={contentId}
          aria-describedby={!open && problem ? closedProblemId : undefined}
          onClick={() => setOpen((was) => !was)}
          data-testid="world-generation-toggle"
        >
          <ChevronRight
            className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-90')}
            aria-hidden="true"
          />
          World generation
        </button>
      </h3>
      {!open && recommendedBy.length > 0 && (
        <p
          className="px-3 pb-3 text-sm wrap-anywhere text-muted-foreground"
          data-testid="world-generation-recommended-hint"
        >
          Recommended settings from {recommendedBy.join(', ')}
        </p>
      )}
      {!open && closedNote && (
        <p
          className="px-3 pb-3 text-sm wrap-anywhere text-muted-foreground"
          data-testid="world-generation-closed-note"
        >
          {closedNote}
        </p>
      )}
      {!open && problem && (
        <p
          id={closedProblemId}
          className="px-3 pb-3 text-sm text-destructive"
          data-testid="world-height-problem-closed"
        >
          {problem}
        </p>
      )}
      {open && (
        <div id={contentId} className="min-w-0 space-y-4 px-3 pb-3">
          <p className="text-sm text-muted-foreground" data-testid="world-generation-note">
            {note}
          </p>

          {recommendations}

          <div className="space-y-1">
            <label htmlFor={heightId} className="text-sm font-medium">
              World height
            </label>
            <div className="flex items-center gap-2">
              <Input
                id={heightId}
                type="number"
                inputMode="numeric"
                min={MAP_SIZE_Y_MIN}
                max={MAP_SIZE_Y_MAX}
                step={MAP_SIZE_Y_STEP}
                value={heightText}
                onChange={(event) => onHeightChange(typeHeight(event.target.value))}
                disabled={disabled}
                className="min-h-11 w-32"
                aria-invalid={problem ? true : undefined}
                aria-describedby={heightNoteId}
                data-testid="world-height"
              />
              <span className="text-sm text-muted-foreground">blocks</span>
            </div>
            {/* The live region's lines carry their own margin, so an empty one takes no space */}
            <div id={heightNoteId}>
              {problem ? (
                // Inserted when it appears, which screen readers announce for an alert
                <p
                  role="alert"
                  className="text-sm text-destructive"
                  data-testid="world-height-problem"
                >
                  {problem}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  A multiple of {MAP_SIZE_Y_STEP} from {MAP_SIZE_Y_MIN} to {MAP_SIZE_Y_MAX}. A new
                  height takes effect only in a new save.
                </p>
              )}
              {/* Always there, so what changes inside it is announced */}
              <div role="status" data-testid="world-height-status">
                {warnings.map((warning) => (
                  <p
                    key={warning}
                    className="mt-1 text-sm wrap-anywhere text-warning"
                    data-testid="world-height-warning"
                  >
                    {warning}
                  </p>
                ))}
                {height.recommendedBy && problem === null && (
                  <p
                    className="mt-1 text-sm text-muted-foreground"
                    data-testid="world-height-recommended-by"
                  >
                    Recommended by {height.recommendedBy}
                  </p>
                )}
              </div>
            </div>
          </div>

          {!showOptions && (
            <p className="text-sm text-muted-foreground" data-testid="world-generation-no-options">
              The installed game&apos;s play styles and world options are not known
              {unavailableReason ? ` (${unavailableReason})` : ''}, so only the height can be set
              here.
            </p>
          )}

          {showOptions && (
            <>
              <div className="space-y-1">
                <label htmlFor={playStyleId} className="text-sm font-medium">
                  Play style
                </label>
                <Select
                  value={styleValue}
                  onValueChange={(code) => onChange(choosePlayStyle(code), 'play-style')}
                  disabled={disabled}
                >
                  <SelectTrigger
                    id={playStyleId}
                    className="min-h-11 w-full"
                    aria-describedby={style?.description ? playStyleNoteId : undefined}
                    data-testid="world-generation-play-style"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {style === undefined && (
                      <SelectItem value={styleValue} disabled>
                        {styleCode ? `${styleCode} (not offered by the game)` : 'None set'}
                      </SelectItem>
                    )}
                    {data.playStyles.map((offered) => (
                      <SelectItem
                        key={offered.code}
                        value={offered.code}
                        data-testid={`world-generation-play-style-${offered.code}`}
                      >
                        {offered.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {style?.description && (
                  <p id={playStyleNoteId} className="text-sm text-muted-foreground">
                    {style.description}
                  </p>
                )}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-auto min-h-11 whitespace-normal"
                disabled={disabled || defaults === null || atDefaults}
                onClick={() => {
                  if (defaults) onChange(defaults, 'defaults');
                }}
                data-testid="world-generation-defaults"
              >
                Use the play style&apos;s defaults
              </Button>
            </>
          )}

          {showOptions &&
            shownCategories(data).map((category) => (
              <fieldset key={category.code} className="min-w-0 space-y-3">
                <legend className="mb-2 text-sm font-semibold">{category.label}</legend>
                {category.options.map((option) => (
                  <OptionField
                    key={option.code}
                    baseId={baseId}
                    option={option}
                    value={values[option.code]}
                    disabled={disabled}
                    onChange={(value) =>
                      onChange(changeOption(data, choice, option.code, value), 'option')
                    }
                  />
                ))}
              </fieldset>
            ))}
        </div>
      )}
    </section>
  );
}

interface OptionFieldProps {
  baseId: string;
  option: WorldOption;
  value: WorldOptionValue | undefined;
  disabled: boolean;
  onChange: (value: WorldOptionValue) => void;
}

function OptionField({ baseId, option, value, disabled, onChange }: OptionFieldProps) {
  const id = `${baseId}-option-${option.code}`;
  const noteId = `${id}-note`;
  const note = option.description ? (
    <p id={noteId} className="text-sm text-muted-foreground">
      {option.description}
    </p>
  ) : null;
  const describedBy = option.description ? noteId : undefined;

  if (option.dataType === 'bool') {
    return (
      <div className="space-y-1">
        <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <Switch
            id={id}
            checked={value === true}
            onCheckedChange={onChange}
            disabled={disabled}
            aria-describedby={describedBy}
            data-testid={`world-option-${option.code}`}
          />
          <span className="min-w-0 wrap-anywhere">{option.label}</span>
        </label>
        {note}
      </div>
    );
  }

  const choices = option.values ?? [];
  const current = typeof value === 'string' ? value : '';
  // A value the config has that the game does not offer is shown as it is
  const notOffered = current !== '' && !choices.some((c) => c.value === current);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium wrap-anywhere">
        {option.label}
      </label>
      <Select value={current} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          id={id}
          className="min-h-11 w-full"
          aria-describedby={describedBy}
          data-testid={`world-option-${option.code}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {notOffered && (
            <SelectItem value={current} disabled>
              {current} (not offered by the game)
            </SelectItem>
          )}
          {choices.map((choice) => (
            <SelectItem
              key={choice.value}
              value={choice.value}
              data-testid={`world-option-${option.code}-${choice.value}`}
            >
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {note}
    </div>
  );
}
