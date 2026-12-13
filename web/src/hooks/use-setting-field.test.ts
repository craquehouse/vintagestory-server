import { describe, it, expect, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useSettingField, validators, parseNumberText } from './use-setting-field';
import * as durationUtils from '@/lib/duration-utils';

describe('useSettingField', () => {
  describe('initial state', () => {
    it('initializes with the provided value', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'test value',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      expect(result.current.value).toBe('test value');
      expect(result.current.error).toBeNull();
      expect(result.current.isPending).toBe(false);
      expect(result.current.isDirty).toBe(false);
    });

    it('initializes with number value', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 42420,
          settingKey: 'Port',
          settingType: 'int',
          onSave,
        })
      );

      expect(result.current.value).toBe(42420);
    });

    it('initializes with boolean value', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: true,
          settingKey: 'AllowPvP',
          settingType: 'bool',
          onSave,
        })
      );

      expect(result.current.value).toBe(true);
    });
  });

  describe('value changes', () => {
    it('updates value when setValue is called', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'old value' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      act(() => {
        result.current.setValue('new value');
      });

      expect(result.current.value).toBe('new value');
    });

    it('marks as dirty when value differs from initial', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      expect(result.current.isDirty).toBe(false);

      act(() => {
        result.current.setValue('changed');
      });

      expect(result.current.isDirty).toBe(true);
    });

    it('clears error when setValue is called', () => {
      const onSave = vi.fn().mockRejectedValue(new Error('Save failed'));

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'value' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          validate: validators.required(),
          onSave,
        })
      );

      // Trigger validation error
      act(() => {
        result.current.setValue('');
      });

      act(() => {
        result.current.save();
      });

      // Now type something - error should clear
      act(() => {
        result.current.setValue('new value');
      });

      expect(result.current.error).toBeNull();
    });
  });

  describe('validation', () => {
    it('validates on save and shows error', async () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: '',
          settingKey: 'ServerName',
          settingType: 'string',
          validate: validators.required('Server name is required'),
          onSave,
        })
      );

      await act(async () => {
        await result.current.save();
      });

      expect(result.current.error).toBe('Server name is required');
      expect(onSave).not.toHaveBeenCalled();
    });

    it('clears error and saves when valid', async () => {
      const onSave = vi.fn().mockResolvedValue({});

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'valid name',
          settingKey: 'ServerName',
          settingType: 'string',
          validate: validators.required(),
          onSave,
        })
      );

      await act(async () => {
        await result.current.save();
      });

      expect(result.current.error).toBeNull();
      expect(onSave).toHaveBeenCalledWith({
        key: 'ServerName',
        value: 'valid name',
      });
    });
  });

  describe('saving', () => {
    it('sets isPending during save', async () => {
      let resolvePromise: () => void;
      const savePromise = new Promise<void>((resolve) => {
        resolvePromise = resolve;
      });
      const onSave = vi.fn().mockReturnValue(savePromise);

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'value',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      expect(result.current.isPending).toBe(false);

      // Start save
      act(() => {
        result.current.save();
      });

      expect(result.current.isPending).toBe(true);

      // Complete save
      await act(async () => {
        resolvePromise!();
        await savePromise;
      });

      expect(result.current.isPending).toBe(false);
    });

    it('captures error message on save failure', async () => {
      const onSave = vi.fn().mockRejectedValue(new Error('Network error'));

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'value',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      await act(async () => {
        await result.current.save();
      });

      expect(result.current.error).toBe('Network error');
    });

    // Story 22.6: an optimistic save shows its value, and a failure rolls the value prop
    // back after the field has caught the error
    it('keeps the error of a failed save when the value prop rolls back', async () => {
      let rejectSave: (err: Error) => void = () => {};
      const onSave = vi.fn().mockImplementation(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectSave = reject;
          })
      );
      const { result, rerender } = renderHook(
        ({ initialValue }: { initialValue: number }) =>
          useSettingField({
            initialValue,
            settingKey: 'backup_keep_count',
            settingType: 'int',
            onSave,
          }),
        { initialProps: { initialValue: 7 } }
      );

      act(() => {
        result.current.setValue(5);
      });
      act(() => {
        void result.current.save();
      });
      // The optimistic value arrives while the save is pending
      rerender({ initialValue: 5 });
      await act(async () => {
        rejectSave(new Error('Refused'));
      });
      // Then the rollback
      rerender({ initialValue: 7 });

      expect(result.current.error).toBe('Refused');
      expect(result.current.value).toBe(5);
      expect(result.current.isDirty).toBe(true);

      // Leaving the field again tries again, rather than dropping the typed value
      await act(async () => {
        result.current.onBlur();
      });
      expect(onSave).toHaveBeenCalledTimes(2);
      await act(async () => {
        rejectSave(new Error('Refused'));
      });

      // A later change of the saved value clears it
      rerender({ initialValue: 9 });
      expect(result.current.error).toBeNull();
      expect(result.current.value).toBe(9);
    });

    it('clears the error of a failed save when the value prop changes to another value', async () => {
      const onSave = vi.fn().mockRejectedValue(new Error('Refused'));
      const { result, rerender } = renderHook(
        ({ initialValue }: { initialValue: number }) =>
          useSettingField({
            initialValue,
            settingKey: 'backup_keep_count',
            settingType: 'int',
            onSave,
          }),
        { initialProps: { initialValue: 7 } }
      );

      act(() => {
        result.current.setValue(5);
      });
      await act(async () => {
        await result.current.save();
      });
      expect(result.current.error).toBe('Refused');

      rerender({ initialValue: 8 });

      expect(result.current.error).toBeNull();
    });

    it('puts a switch back when its failed save rolls back', async () => {
      let rejectSave: (err: Error) => void = () => {};
      const onSave = vi.fn().mockImplementation(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectSave = reject;
          })
      );
      const { result, rerender } = renderHook(
        ({ initialValue }: { initialValue: boolean }) =>
          useSettingField({
            initialValue,
            settingKey: 'AllowPvP',
            settingType: 'bool',
            onSave,
            revertOnError: true,
          }),
        { initialProps: { initialValue: false } }
      );

      act(() => {
        result.current.setValue(true);
        void result.current.save(true);
      });
      rerender({ initialValue: true });
      await act(async () => {
        rejectSave(new Error('Refused'));
      });
      rerender({ initialValue: false });

      expect(result.current.value).toBe(false);
      expect(result.current.error).toBe('Refused');
    });

    it('does not let a background update replace text being typed', async () => {
      const onSave = vi.fn().mockResolvedValue({});
      const { result, rerender } = renderHook(
        ({ initialValue }: { initialValue: string }) =>
          useSettingField<string>({
            initialValue,
            settingKey: 'ServerName',
            settingType: 'string',
            onSave,
          }),
        { initialProps: { initialValue: 'Old' } }
      );

      act(() => result.current.setValue('Typ'));
      rerender({ initialValue: 'Changed elsewhere' });
      expect(result.current.value).toBe('Typ');

      await act(async () => {
        result.current.onBlur();
      });
      expect(onSave).toHaveBeenCalledWith({ key: 'ServerName', value: 'Typ' });

      // Saved: a later change is followed again
      rerender({ initialValue: 'Later' });
      expect(result.current.value).toBe('Later');
    });

    it('does not save when disabled', async () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'value',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
          disabled: true,
        })
      );

      await act(async () => {
        await result.current.save();
      });

      expect(onSave).not.toHaveBeenCalled();
    });

    it('uses valueOverride when provided to save', async () => {
      const onSave = vi.fn().mockResolvedValue({});

      const { result } = renderHook(() =>
        useSettingField<boolean>({
          initialValue: false,
          settingKey: 'AllowPvP',
          settingType: 'bool',
          onSave,
        })
      );

      // Save with override value (useful for boolean toggles)
      await act(async () => {
        await result.current.save(true);
      });

      expect(onSave).toHaveBeenCalledWith({
        key: 'AllowPvP',
        value: true,
      });
    });

    it('keeps the unsaved value after a failed save by default', async () => {
      const onSave = vi.fn().mockRejectedValue(new Error('Save failed'));
      const { result } = renderHook(() =>
        useSettingField<string>({
          initialValue: 'Old',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      act(() => result.current.setValue('Typed'));
      await act(async () => {
        await result.current.save();
      });

      expect(result.current.error).toBe('Save failed');
      expect(result.current.value).toBe('Typed');
    });

    it('returns to the initial value after a failed save with revertOnError (Story 17.6 review)', async () => {
      const onSave = vi.fn().mockRejectedValue(new Error('Save failed'));
      const { result } = renderHook(() =>
        useSettingField<boolean>({
          initialValue: true,
          settingKey: 'EntitySpawning',
          settingType: 'bool',
          onSave,
          revertOnError: true,
        })
      );

      act(() => result.current.setValue(false));
      await act(async () => {
        await result.current.save(false);
      });

      expect(result.current.error).toBe('Save failed');
      expect(result.current.value).toBe(true);
      expect(result.current.isDirty).toBe(false);
    });

    it('handles non-Error objects in catch block', async () => {
      const onSave = vi.fn().mockRejectedValue('String error');

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'value',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      await act(async () => {
        await result.current.save();
      });

      expect(result.current.error).toBe('Failed to save setting');
    });
  });

  describe('onBlur', () => {
    it('saves on blur when dirty', async () => {
      const onSave = vi.fn().mockResolvedValue({});

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      act(() => {
        result.current.setValue('changed');
      });

      await act(async () => {
        result.current.onBlur();
      });

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({
          key: 'ServerName',
          value: 'changed',
        });
      });
    });

    it('does not save on blur when not dirty', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'value',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      act(() => {
        result.current.onBlur();
      });

      expect(onSave).not.toHaveBeenCalled();
    });

    it('does not save on blur when disabled', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
          disabled: true,
        })
      );

      act(() => {
        result.current.setValue('changed');
      });

      act(() => {
        result.current.onBlur();
      });

      expect(onSave).not.toHaveBeenCalled();
    });
  });

  describe('onKeyDown', () => {
    it('saves on Enter key when dirty', async () => {
      const onSave = vi.fn().mockResolvedValue({});

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      act(() => {
        result.current.setValue('changed');
      });

      const enterEvent = {
        key: 'Enter',
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent;

      await act(async () => {
        result.current.onKeyDown(enterEvent);
      });

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({
          key: 'ServerName',
          value: 'changed',
        });
      });
      expect(enterEvent.preventDefault).toHaveBeenCalled();
    });

    it('does not save on Enter when not dirty', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'value',
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      const enterEvent = {
        key: 'Enter',
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent;

      act(() => {
        result.current.onKeyDown(enterEvent);
      });

      expect(onSave).not.toHaveBeenCalled();
      expect(enterEvent.preventDefault).not.toHaveBeenCalled();
    });

    it('does not save on Enter when disabled', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
          disabled: true,
        })
      );

      act(() => {
        result.current.setValue('changed');
      });

      const enterEvent = {
        key: 'Enter',
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent;

      act(() => {
        result.current.onKeyDown(enterEvent);
      });

      expect(onSave).not.toHaveBeenCalled();
      expect(enterEvent.preventDefault).not.toHaveBeenCalled();
    });

    it('does not trigger save on other keys', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      act(() => {
        result.current.setValue('changed');
      });

      const escapeEvent = {
        key: 'Escape',
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent;

      act(() => {
        result.current.onKeyDown(escapeEvent);
      });

      expect(onSave).not.toHaveBeenCalled();
      expect(escapeEvent.preventDefault).not.toHaveBeenCalled();
    });

    it('shows validation error on Enter when value is invalid', async () => {
      const onSave = vi.fn().mockResolvedValue({});

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          validate: validators.required('Server name is required'),
          onSave,
        })
      );

      // Set to empty string (invalid)
      act(() => {
        result.current.setValue('');
      });

      const enterEvent = {
        key: 'Enter',
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent;

      await act(async () => {
        result.current.onKeyDown(enterEvent);
      });

      // Should show validation error, not call onSave
      expect(result.current.error).toBe('Server name is required');
      expect(onSave).not.toHaveBeenCalled();
      // preventDefault is still called because Enter was pressed while dirty
      expect(enterEvent.preventDefault).toHaveBeenCalled();
    });
  });

  describe('reset', () => {
    it('resets value to initial', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: 'original' as string,
          settingKey: 'ServerName',
          settingType: 'string',
          onSave,
        })
      );

      act(() => {
        result.current.setValue('changed');
      });

      expect(result.current.value).toBe('changed');
      expect(result.current.isDirty).toBe(true);

      act(() => {
        result.current.reset();
      });

      expect(result.current.value).toBe('original');
      expect(result.current.isDirty).toBe(false);
    });

    it('clears error on reset', () => {
      const onSave = vi.fn();

      const { result } = renderHook(() =>
        useSettingField({
          initialValue: '',
          settingKey: 'ServerName',
          settingType: 'string',
          validate: validators.required('Required'),
          onSave,
        })
      );

      // Trigger validation error
      act(() => {
        result.current.save();
      });

      expect(result.current.error).toBe('Required');

      act(() => {
        result.current.reset();
      });

      expect(result.current.error).toBeNull();
    });
  });
});

describe('validators', () => {
  describe('required', () => {
    it('returns error for empty string', () => {
      const validate = validators.required();
      expect(validate('')).toBe('This field is required');
    });

    it('returns error for whitespace-only string', () => {
      const validate = validators.required();
      expect(validate('   ')).toBe('This field is required');
    });

    it('returns null for non-empty string', () => {
      const validate = validators.required();
      expect(validate('value')).toBeNull();
    });

    it('uses custom error message', () => {
      const validate = validators.required('Custom message');
      expect(validate('')).toBe('Custom message');
    });
  });

  describe('range', () => {
    it('returns error for value below min', () => {
      const validate = validators.range(1, 100);
      expect(validate(0)).toBe('Value must be between 1 and 100');
    });

    it('returns error for value above max', () => {
      const validate = validators.range(1, 100);
      expect(validate(101)).toBe('Value must be between 1 and 100');
    });

    it('returns null for value within range', () => {
      const validate = validators.range(1, 100);
      expect(validate(50)).toBeNull();
    });

    it('uses custom error message', () => {
      const validate = validators.range(1, 100, 'Out of range');
      expect(validate(0)).toBe('Out of range');
    });
  });

  describe('positiveInt', () => {
    it('returns error for negative number', () => {
      const validate = validators.positiveInt();
      expect(validate(-1)).toBe('Must be a positive integer');
    });

    it('returns error for float', () => {
      const validate = validators.positiveInt();
      expect(validate(1.5)).toBe('Must be a positive integer');
    });

    it('returns null for zero', () => {
      const validate = validators.positiveInt();
      expect(validate(0)).toBeNull();
    });

    it('returns null for positive integer', () => {
      const validate = validators.positiveInt();
      expect(validate(42)).toBeNull();
    });
  });

  describe('port', () => {
    it('returns error for port below 1', () => {
      const validate = validators.port();
      expect(validate(0)).toBe('Port must be between 1 and 65535');
    });

    it('returns error for port above 65535', () => {
      const validate = validators.port();
      expect(validate(65536)).toBe('Port must be between 1 and 65535');
    });

    it('returns null for valid port', () => {
      const validate = validators.port();
      expect(validate(42420)).toBeNull();
    });
  });

  describe('compose', () => {
    it('returns first error from composed validators', () => {
      const validate = validators.compose(validators.positiveInt(), validators.range(1, 100));
      expect(validate(-1)).toBe('Must be a positive integer');
    });

    it('checks all validators and returns first error', () => {
      const validate = validators.compose(validators.positiveInt(), validators.range(1, 100));
      expect(validate(200)).toBe('Value must be between 1 and 100');
    });

    it('returns null when all validators pass', () => {
      const validate = validators.compose(validators.positiveInt(), validators.range(1, 100));
      expect(validate(50)).toBeNull();
    });
  });

  describe('duration', () => {
    it('returns error for non-string value', () => {
      const validate = validators.duration();
      expect(validate(123)).toBe('Duration must be a string');
    });

    it('returns error for invalid duration format', () => {
      const validate = validators.duration();
      const result = validate('invalid');
      // parseDuration treats 'invalid' as having an unknown unit
      expect(result).toBe('Invalid duration format: unexpected "invalid"');
    });

    it('returns specific error from parseDuration for unknown unit', () => {
      const validate = validators.duration();
      expect(validate('5xyz')).toBe('Unknown unit "xyz". Use s, m, h, or d');
    });

    it('returns specific error for duration with unexpected characters', () => {
      const validate = validators.duration();
      expect(validate('4h!!!30m')).toBe('Invalid duration format: unexpected "!!!"');
    });

    it('returns error for empty duration string', () => {
      const validate = validators.duration();
      expect(validate('')).toBe('Duration cannot be empty');
    });

    it('returns null for valid duration string', () => {
      const validate = validators.duration();
      expect(validate('4h')).toBeNull();
      expect(validate('30m')).toBeNull();
      expect(validate('1d')).toBeNull();
    });

    it('returns error when duration is below minimum', () => {
      const validate = validators.duration({ min: 3600 }); // 1 hour minimum
      expect(validate('30m')).toBe('Duration must be at least 3600 seconds');
    });

    it('uses custom minMessage when provided', () => {
      const validate = validators.duration({
        min: 3600,
        minMessage: 'Must be at least 1 hour',
      });
      expect(validate('30m')).toBe('Must be at least 1 hour');
    });

    it('returns error when duration is above maximum', () => {
      const validate = validators.duration({ max: 3600 }); // 1 hour maximum
      expect(validate('2h')).toBe('Duration must be at most 3600 seconds');
    });

    it('uses custom maxMessage when provided', () => {
      const validate = validators.duration({
        max: 3600,
        maxMessage: 'Must be at most 1 hour',
      });
      expect(validate('2h')).toBe('Must be at most 1 hour');
    });

    it('returns null when duration is within min and max range', () => {
      const validate = validators.duration({ min: 1800, max: 7200 });
      expect(validate('1h')).toBeNull(); // 3600 seconds
    });

    it('accepts duration at exact minimum', () => {
      const validate = validators.duration({ min: 3600 });
      expect(validate('1h')).toBeNull();
    });

    it('accepts duration at exact maximum', () => {
      const validate = validators.duration({ max: 3600 });
      expect(validate('1h')).toBeNull();
    });

    it('validates compound durations', () => {
      const validate = validators.duration({ min: 3600, max: 10800 });
      expect(validate('1h30m')).toBeNull(); // 5400 seconds
    });

    it('uses fallback error message when parseDuration returns no error', () => {
      // Mock parseDuration to return failure without error property
      const parseDurationSpy = vi.spyOn(durationUtils, 'parseDuration');
      parseDurationSpy.mockReturnValueOnce({
        success: false,
        seconds: 0,
        // Intentionally omit error property to test fallback
      } as any);

      const validate = validators.duration();
      expect(validate('test')).toBe('Invalid duration format');

      parseDurationSpy.mockRestore();
    });
  });
});

describe('parseNumberText', () => {
  it('parses numbers', () => {
    expect(parseNumberText('42', 'int')).toEqual({ value: 42, error: null });
    expect(parseNumberText('3.14', 'float')).toEqual({ value: 3.14, error: null });
    expect(parseNumberText('0', 'int')).toEqual({ value: 0, error: null });
  });

  it('refuses empty and half-typed text instead of reading it as 0', () => {
    for (const text of ['', ' ', '-', 'abc', '12abc']) {
      expect(parseNumberText(text, 'int')).toEqual({ value: null, error: 'Enter a number' });
      expect(parseNumberText(text, 'float')).toEqual({ value: null, error: 'Enter a number' });
    }
  });

  it('refuses a fraction for an int', () => {
    expect(parseNumberText('1.5', 'int')).toEqual({ value: null, error: 'Enter a whole number' });
  });

  it('leaves other types and numbers as they are', () => {
    expect(parseNumberText('', 'string')).toEqual({ value: '', error: null });
    expect(parseNumberText(7, 'int')).toEqual({ value: 7, error: null });
    expect(parseNumberText(false, 'bool')).toEqual({ value: false, error: null });
  });
});
