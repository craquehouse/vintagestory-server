import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingField, choiceLabel } from './SettingField';
import type { SettingChoice } from '@/api/types';

// Story 27.3: a choice setting (WhitelistMode) is a select that saves on change
const CHOICES: SettingChoice[] = [
  { value: 'default', description: 'The game default: only whitelisted players can join' },
  { value: 'off', description: 'Anyone with the address can join' },
  { value: 'on', description: 'Only whitelisted players can join' },
];

function renderChoice(props: Partial<Parameters<typeof SettingField>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue({});
  render(
    <SettingField
      settingKey="WhitelistMode"
      label="Whitelist Mode"
      value="off"
      type="choice"
      choices={CHOICES}
      choiceDefault="default"
      onSave={onSave}
      {...props}
    />
  );
  return onSave;
}

describe('SettingField choice (Story 27.3)', () => {
  beforeAll(() => {
    // jsdom lacks what the Radix select uses to open (as in ModDetailPage.test.tsx)
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => {};
    Element.prototype.scrollIntoView ??= () => {};
  });

  it('shows the value and what it means', () => {
    renderChoice();

    expect(screen.getByLabelText('Whitelist Mode')).toHaveTextContent('Off');
    expect(screen.getByTestId('setting-state-WhitelistMode')).toHaveTextContent(
      'Anyone with the address can join'
    );
  });

  it('saves a picked value at once', async () => {
    const user = userEvent.setup();
    const onSave = renderChoice();

    await user.click(screen.getByLabelText('Whitelist Mode'));
    await user.click(await screen.findByRole('option', { name: 'On' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ key: 'WhitelistMode', value: 'on' }));
    expect(screen.getByTestId('setting-state-WhitelistMode')).toHaveTextContent(
      'Only whitelisted players can join'
    );
  });

  it('shows the default when there is no value', () => {
    renderChoice({ value: null });

    expect(screen.getByLabelText('Whitelist Mode')).toHaveTextContent('Default');
    expect(screen.getByTestId('setting-state-WhitelistMode')).toHaveTextContent('The game default');
  });

  it('goes back to the stored value when the save fails', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValue(new Error('no reply'));
    renderChoice({ onSave });

    await user.click(screen.getByLabelText('Whitelist Mode'));
    await user.click(await screen.findByRole('option', { name: 'On' }));

    await waitFor(() => expect(screen.getByLabelText('Whitelist Mode')).toHaveTextContent('Off'));
  });

  it('is disabled when the env var manages it', () => {
    renderChoice({ envManaged: true, envVar: 'VS_CFG_WHITELIST_MODE' });

    expect(screen.getByLabelText('Whitelist Mode')).toBeDisabled();
    expect(screen.getByText('Env: VS_CFG_WHITELIST_MODE')).toBeInTheDocument();
  });

  it('labels the default value', () => {
    expect(choiceLabel('default', true)).toBe('Default');
    expect(choiceLabel('on', true)).toBe('On (default)');
    expect(choiceLabel('off', false)).toBe('Off');
  });
});
