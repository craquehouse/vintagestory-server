/**
 * The "World generation" section of the New world and Reset dialogs (Story 32.5, Epic 32
 * ADR-5 decisions 1 and 2).
 *
 * Closed by default. Open, it shows the play style, then the options grouped by the game's
 * categories in the game's order: a select for a dropdown, a switch for a bool. It starts
 * from the world's config (the world being reset, or the primary for a new world) and
 * keeps only what the person changes (the rules are in
 * `world-generation.ts`); "Use the play style's defaults" drops every change and chooses
 * the shown play style. The dialogs render it only when the game's options are known.
 */

import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { WorldOption, WorldOptionsData, WorldOptionValue } from '@/api/types';
import { Button } from '@/components/ui/button';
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
  shownCategories,
  shownPlayStyle,
  shownValues,
  styleDefaults,
  type GenerationChoice,
} from './world-generation';

/** The play style select's value when the config names none: no play style has it. */
const NO_PLAY_STYLE = '@none';

interface WorldGenerationSectionProps {
  data: WorldOptionsData;
  choice: GenerationChoice;
  onChange: (choice: GenerationChoice) => void;
  /** What the section starts from and what it writes; said at the top when open */
  note: string;
  disabled?: boolean;
}

export function WorldGenerationSection({
  data,
  choice,
  onChange,
  note,
  disabled = false,
}: WorldGenerationSectionProps) {
  const [open, setOpen] = useState(false);
  const baseId = useId();
  const contentId = `${baseId}-content`;
  const playStyleId = `${baseId}-play-style`;
  const playStyleNoteId = `${baseId}-play-style-note`;

  const styleCode = shownPlayStyle(data, choice);
  // An empty PlayStyle is none too: Radix refuses an item whose value is ""
  const styleValue = styleCode || NO_PLAY_STYLE;
  const style = findPlayStyle(data, styleCode);
  const values = shownValues(data, choice);
  const defaults = styleDefaults(data, choice);
  // Already the play style's defaults: nothing for the button to do
  const atDefaults = choice.playStyle !== null && Object.keys(choice.changed).length === 0;

  return (
    <section className="min-w-0 rounded-md border" data-testid="world-generation">
      <h3 className="text-sm font-medium">
        <button
          type="button"
          className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left"
          aria-expanded={open}
          aria-controls={contentId}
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
      {open && (
        <div id={contentId} className="min-w-0 space-y-4 px-3 pb-3">
          <p className="text-sm text-muted-foreground" data-testid="world-generation-note">
            {note}
          </p>

          <div className="space-y-1">
            <label htmlFor={playStyleId} className="text-sm font-medium">
              Play style
            </label>
            <Select
              value={styleValue}
              onValueChange={(code) => onChange(choosePlayStyle(code))}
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
              if (defaults) onChange(defaults);
            }}
            data-testid="world-generation-defaults"
          >
            Use the play style&apos;s defaults
          </Button>

          {shownCategories(data).map((category) => (
            <fieldset key={category.code} className="min-w-0 space-y-3">
              <legend className="mb-2 text-sm font-semibold">{category.label}</legend>
              {category.options.map((option) => (
                <OptionField
                  key={option.code}
                  baseId={baseId}
                  option={option}
                  value={values[option.code]}
                  disabled={disabled}
                  onChange={(value) => onChange(changeOption(data, choice, option.code, value))}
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
