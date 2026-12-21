/**
 * The modpack file picker of the Import modpack and New world dialogs (Story 34.6): a file
 * input for `.json` files, the file picked, and why a file was refused.
 */

import type { ChangeEvent } from 'react';

interface ModpackFileInputProps {
  id: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  disabled: boolean;
  /** The picked file's name, or null */
  picked: string | null;
  /** Why the last file picked was refused, or null */
  error: string | null;
}

export function ModpackFileInput({ id, onChange, disabled, picked, error }: ModpackFileInputProps) {
  const errorId = `${id}-error`;
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        Modpack file
      </label>
      <input
        id={id}
        type="file"
        accept=".json,application/json"
        onChange={onChange}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="block w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:bg-background file:px-3 file:text-sm file:font-medium"
        data-testid="modpack-file"
      />
      {picked && !error && (
        <p className="text-sm break-all text-muted-foreground" data-testid="modpack-file-name">
          {picked}
        </p>
      )}
      {error && (
        <p
          id={errorId}
          role="alert"
          className="text-sm break-words text-destructive"
          data-testid="modpack-file-error"
        >
          {error}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        The .json file RiftLauncher&apos;s Export modpack writes.
      </p>
    </div>
  );
}
