/**
 * Custom hook for managing individual setting field state.
 *
 * Provides value, error, and pending states with auto-save on blur.
 * Includes validation support and optimistic updates.
 *
 * Story 6.4: Settings UI
 */

import type { KeyboardEvent } from 'react';
import { useState, useCallback, useRef, useEffect } from 'react';
import type { SettingType } from '@/api/types';
import { ApiError } from '@/api/errors';
import { parseDuration } from '@/lib/duration-utils';

/**
 * Union type for all possible setting values.
 */
export type SettingValue = string | number | boolean;

/**
 * Validation function type.
 * Returns null if valid, or error message string if invalid.
 */
export type Validator<T> = (value: T) => string | null;

/**
 * Built-in validators for common setting types.
 * All validators accept SettingValue to work with the generic SettingField.
 */
export const validators = {
  /**
   * Validates that a string is not empty.
   */
  required:
    (message = 'This field is required'): Validator<SettingValue> =>
    (value) =>
      typeof value === 'string' && value.trim() === '' ? message : null,

  /**
   * Validates that a number is within a range.
   */
  range:
    (min: number, max: number, message?: string): Validator<SettingValue> =>
    (value) =>
      typeof value === 'number' && (value < min || value > max)
        ? (message ?? `Value must be between ${min} and ${max}`)
        : null,

  /**
   * Validates that a number is a positive integer.
   */
  positiveInt:
    (message = 'Must be a positive integer'): Validator<SettingValue> =>
    (value) =>
      typeof value === 'number' && (!Number.isInteger(value) || value < 0) ? message : null,

  /**
   * Validates that a port number is valid.
   */
  port:
    (message = 'Port must be between 1 and 65535'): Validator<SettingValue> =>
    (value) =>
      typeof value === 'number' && (!Number.isInteger(value) || value < 1 || value > 65535)
        ? message
        : null,

  /**
   * Combines multiple validators, returning first error or null.
   */
  compose:
    (...fns: Validator<SettingValue>[]): Validator<SettingValue> =>
    (value) => {
      for (const fn of fns) {
        const error = fn(value);
        if (error) return error;
      }
      return null;
    },

  /**
   * Validates a duration string and optionally checks range in seconds.
   * Accepts human-readable formats like "4h", "30m", "1d".
   */
  duration:
    (options?: {
      min?: number;
      max?: number;
      minMessage?: string;
      maxMessage?: string;
    }): Validator<SettingValue> =>
    (value) => {
      if (typeof value !== 'string') {
        return 'Duration must be a string';
      }

      const result = parseDuration(value);
      if (!result.success) {
        return result.error ?? 'Invalid duration format';
      }

      if (options?.min !== undefined && result.seconds < options.min) {
        return options.minMessage ?? `Duration must be at least ${options.min} seconds`;
      }

      if (options?.max !== undefined && result.seconds > options.max) {
        return options.maxMessage ?? `Duration must be at most ${options.max} seconds`;
      }

      return null;
    },
};

/**
 * Options for the useSettingField hook.
 */
export interface UseSettingFieldOptions<T> {
  /**
   * Initial value of the field.
   */
  initialValue: T;

  /**
   * Setting key for the API update.
   */
  settingKey: string;

  /**
   * Setting type: an `int` or `float` field's text is parsed to a number when it is saved.
   */
  settingType: SettingType;

  /**
   * Optional validation function.
   */
  validate?: Validator<T>;

  /**
   * Mutation function to save the value.
   */
  onSave: (params: { key: string; value: T }) => Promise<unknown>;

  /**
   * Whether the field is disabled (e.g., env-managed).
   */
  disabled?: boolean;

  /**
   * Return to the initial value when a save fails (Story 17.6 review). For a switch,
   * whose position is the value: a failed save must not leave it showing a state that
   * was never saved. Text and number fields leave it off and keep the typed input.
   */
  revertOnError?: boolean;
}

/**
 * Return type for the useSettingField hook.
 */
export interface UseSettingFieldReturn<T> {
  /**
   * Current value of the field. For a number field being edited this is the raw text, so
   * an empty or half-typed number stays as typed; it becomes a number when saved.
   */
  value: T;

  /**
   * Set the field value.
   */
  setValue: (value: T) => void;

  /**
   * Current error message, or null if valid.
   */
  error: string | null;

  /**
   * Whether the field is currently saving.
   */
  isPending: boolean;

  /**
   * Whether the field value differs from initial.
   */
  isDirty: boolean;

  /**
   * Save the current value (called on blur).
   * Optionally accepts a value override for immediate saves (e.g., boolean toggles).
   */
  save: (valueOverride?: T) => Promise<void>;

  /**
   * Reset to initial value.
   */
  reset: () => void;

  /**
   * Handler for blur events (triggers save if dirty and valid).
   */
  onBlur: () => void;

  /**
   * Handler for keydown events (triggers save on Enter if dirty and valid).
   */
  onKeyDown: (e: KeyboardEvent) => void;
}

/**
 * Hook for managing individual setting field state.
 *
 * Provides value management, validation, and auto-save on blur.
 *
 * @example
 * function ServerNameField({ setting }: { setting: GameSetting }) {
 *   const { mutateAsync } = useUpdateGameSetting();
 *
 *   const field = useSettingField({
 *     initialValue: String(setting.value),
 *     settingKey: setting.key,
 *     settingType: setting.type,
 *     validate: validators.required(),
 *     onSave: mutateAsync,
 *     disabled: setting.envManaged,
 *   });
 *
 *   return (
 *     <div>
 *       <input
 *         value={field.value}
 *         onChange={(e) => field.setValue(e.target.value)}
 *         onBlur={field.onBlur}
 *         disabled={field.isPending || setting.envManaged}
 *       />
 *       {field.error && <span className="text-destructive">{field.error}</span>}
 *     </div>
 *   );
 * }
 */
export function useSettingField<T extends string | number | boolean>(
  options: UseSettingFieldOptions<T>
): UseSettingFieldReturn<T> {
  const {
    initialValue,
    settingKey,
    settingType,
    validate,
    onSave,
    disabled,
    revertOnError = false,
  } = options;

  // The saved value, to detect changes: a ref for a save in flight, and state so that the
  // field renders again (and `isDirty` is right) when only the saved value changes
  const initialRef = useRef(initialValue);
  const [savedValue, setSavedValueState] = useState<T>(initialValue);
  const setSavedValue = useCallback((newValue: T) => {
    initialRef.current = newValue;
    setSavedValueState(newValue);
  }, []);

  const [value, setValueState] = useState<T>(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  // True from the first keystroke until the field is left or saved
  const editingRef = useRef(false);
  // True while a save runs: the value prop then moves with the optimistic update
  const savingRef = useRef(false);
  // The saved value before a save that failed: a value prop that then returns to it is the
  // optimistic update's rollback, which arrives after the error is caught (Story 22.6)
  const rollbackValueRef = useRef<{ value: T } | null>(null);

  // Keep value in sync with initial when it changes externally (e.g. a background poll)
  useEffect(() => {
    if (initialRef.current === initialValue) return;
    setSavedValue(initialValue);
    // The save decides what the field shows once it settles
    if (savingRef.current) return;

    const rollback = rollbackValueRef.current;
    rollbackValueRef.current = null;
    if (rollback && rollback.value === initialValue) {
      // A failed save's rollback keeps its message and the typed text; a switch goes back
      if (revertOnError) setValueState(initialValue);
      return;
    }
    // Text being typed is never replaced; the blur compares it with the new saved value
    if (editingRef.current) return;
    setValueState(initialValue);
    setError(null);
  }, [initialValue, revertOnError, setSavedValue]);

  const isDirty = !isSameValue(value, savedValue, settingType);

  const setValue = useCallback((newValue: T) => {
    editingRef.current = true;
    setValueState(newValue);
    // Clear error when user starts typing
    setError(null);
  }, []);

  const save = useCallback(
    async (valueOverride?: T) => {
      if (disabled || savingRef.current) return;

      editingRef.current = false;

      // Use override if provided (for immediate saves like boolean toggles)
      const rawValue = valueOverride !== undefined ? valueOverride : value;

      // A number field holds text until here, so an empty field is an error and never 0
      const parsed = parseNumberText(rawValue, settingType);
      if (parsed.error !== null) {
        setError(parsed.error);
        return;
      }
      const valueToSave = parsed.value as T;

      // Validate before saving
      if (validate) {
        const validationError = validate(valueToSave);
        if (validationError) {
          setError(validationError);
          return;
        }
      }

      setError(null);
      setIsPending(true);
      savingRef.current = true;
      rollbackValueRef.current = null;
      const savedBefore = initialRef.current;

      try {
        await onSave({ key: settingKey, value: valueToSave });
        setSavedValue(valueToSave);
        // Show the saved number, not the text it was typed as ("007")
        if (rawValue !== valueToSave) setValueState(valueToSave);
      } catch (err) {
        // Extract error message from API error
        const message = err instanceof Error ? err.message : 'Failed to save setting';
        setError(message);
        // A value that was saved but not applied is kept, so no rollback follows
        const isSaved = err instanceof ApiError && err.code === 'API_SETTING_NOT_APPLIED';
        if (initialRef.current !== savedBefore && !isSaved) {
          // The value prop moved to the optimistic value; its rollback keeps the message
          rollbackValueRef.current = { value: savedBefore };
        }
        if (revertOnError) {
          setValueState(initialRef.current);
        }
      } finally {
        savingRef.current = false;
        setIsPending(false);
      }
    },
    [disabled, validate, value, onSave, settingKey, settingType, revertOnError, setSavedValue]
  );

  const reset = useCallback(() => {
    editingRef.current = false;
    setValueState(initialRef.current);
    setError(null);
  }, []);

  const onBlur = useCallback(() => {
    editingRef.current = false;
    // Only save if dirty, not disabled, and not already pending
    if (isDirty && !disabled && !isPending) {
      save();
    } else if (!isDirty) {
      // Unchanged, perhaps written another way ("007" for 7)
      setValueState(initialRef.current);
    }
  }, [isDirty, disabled, isPending, save]);

  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      // Save on Enter key if dirty, not disabled, and not already pending
      if (e.key === 'Enter' && isDirty && !disabled && !isPending) {
        e.preventDefault();
        save();
      }
    },
    [isDirty, disabled, isPending, save]
  );

  return {
    value,
    setValue,
    error,
    isPending,
    isDirty,
    save,
    reset,
    onBlur,
    onKeyDown,
  };
}

/**
 * Parse a number field's text. Other types, and values that are already numbers, are
 * returned as they are.
 */
export function parseNumberText(
  value: SettingValue,
  type: SettingType
): { value: SettingValue; error: null } | { value: null; error: string } {
  if ((type !== 'int' && type !== 'float') || typeof value !== 'string') {
    return { value, error: null };
  }
  const number = value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(number)) {
    return { value: null, error: 'Enter a number' };
  }
  if (type === 'int' && !Number.isInteger(number)) {
    return { value: null, error: 'Enter a whole number' };
  }
  return { value: number, error: null };
}

/** Whether a field's value, perhaps still text, is the saved value. */
function isSameValue(value: SettingValue, saved: SettingValue, type: SettingType): boolean {
  if (value === saved) return true;
  const parsed = parseNumberText(value, type);
  return parsed.error === null && parsed.value === saved;
}
