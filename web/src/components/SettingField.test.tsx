import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingField, type SettingFieldProps } from './SettingField';

describe('SettingField', () => {
  const defaultProps = {
    settingKey: 'ServerName',
    label: 'Server Name',
    value: 'My Server',
    type: 'string' as const,
    onSave: vi.fn().mockResolvedValue({}),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('rendering', () => {
    it('renders label correctly', () => {
      render(<SettingField {...defaultProps} />);

      expect(screen.getByText('Server Name')).toBeInTheDocument();
    });

    it('renders input with initial value', () => {
      render(<SettingField {...defaultProps} />);

      const input = screen.getByRole('textbox');
      expect(input).toHaveValue('My Server');
    });

    it('renders description when provided', () => {
      render(<SettingField {...defaultProps} description="Enter the server name" />);

      expect(screen.getByText('Enter the server name')).toBeInTheDocument();
    });
  });

  describe('string input', () => {
    it('updates value on change', () => {
      render(<SettingField {...defaultProps} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'New Name' } });

      expect(input).toHaveValue('New Name');
    });

    it('calls onSave on blur when value changed', async () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(<SettingField {...defaultProps} onSave={onSave} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Updated Server' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({
          key: 'ServerName',
          value: 'Updated Server',
        });
      });
    });

    it('does not call onSave on blur when value unchanged', () => {
      const onSave = vi.fn();
      render(<SettingField {...defaultProps} onSave={onSave} />);

      const input = screen.getByRole('textbox');
      fireEvent.blur(input);

      expect(onSave).not.toHaveBeenCalled();
    });
  });

  describe('number input', () => {
    it('renders number input for int type', () => {
      render(
        <SettingField settingKey="Port" label="Port" value={42420} type="int" onSave={vi.fn()} />
      );

      const input = screen.getByRole('spinbutton');
      expect(input).toHaveValue(42420);
    });

    it('coerces input to number on change', () => {
      render(
        <SettingField settingKey="Port" label="Port" value={42420} type="int" onSave={vi.fn()} />
      );

      const input = screen.getByRole('spinbutton');
      fireEvent.change(input, { target: { value: '8080' } });

      expect(input).toHaveValue(8080);
    });

    it('calls onSave with number value', async () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(
        <SettingField settingKey="Port" label="Port" value={42420} type="int" onSave={onSave} />
      );

      const input = screen.getByRole('spinbutton');
      fireEvent.change(input, { target: { value: '8080' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({
          key: 'Port',
          value: 8080,
        });
      });
    });
  });

  describe('editing a number', () => {
    const numberProps = {
      settingKey: 'backup_keep_count',
      label: 'Backups kept',
      value: 7,
      type: 'int' as const,
    };

    it('can be emptied and retyped without ever showing 0', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue({});
      render(<SettingField {...numberProps} onSave={onSave} />);

      const input = screen.getByRole('spinbutton');
      await user.click(input);
      await user.keyboard('{Backspace}');
      expect(input).toHaveDisplayValue('');

      await user.type(input, '12');
      expect(input).toHaveDisplayValue('12');
      await user.tab();
      expect(onSave).toHaveBeenCalledExactlyOnceWith({ key: 'backup_keep_count', value: 12 });
    });

    it.each(['blur', 'Enter'])('refuses an empty field on %s and saves nothing', async (how) => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue({});
      render(<SettingField {...numberProps} onSave={onSave} />);

      const input = screen.getByRole('spinbutton');
      await user.clear(input);
      if (how === 'blur') await user.tab();
      else await user.keyboard('{Enter}');

      expect(screen.getByRole('alert')).toHaveTextContent('Enter a number');
      expect(input).toHaveDisplayValue('');
      expect(onSave).not.toHaveBeenCalled();
    });

    it('saves a typed 0', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue({});
      render(<SettingField {...numberProps} onSave={onSave} />);

      await user.clear(screen.getByRole('spinbutton'));
      await user.type(screen.getByRole('spinbutton'), '0');
      await user.tab();

      expect(onSave).toHaveBeenCalledExactlyOnceWith({ key: 'backup_keep_count', value: 0 });
    });

    it('does not save the same number written another way, and shows it plainly', async () => {
      const user = userEvent.setup();
      const onSave = vi.fn().mockResolvedValue({});
      render(<SettingField {...numberProps} onSave={onSave} />);

      const input = screen.getByRole('spinbutton');
      await user.clear(input);
      await user.type(input, '007');
      await user.tab();

      expect(onSave).not.toHaveBeenCalled();
      expect(input).toHaveDisplayValue('7');
    });
  });

  describe('requires restart', () => {
    it('shows a badge that describes the input', () => {
      render(<SettingField {...defaultProps} requiresRestart description="Help" />);

      expect(screen.getByTestId('setting-restart-ServerName')).toHaveTextContent(
        'Requires restart'
      );
      expect(screen.getByRole('textbox')).toHaveAccessibleDescription('Requires restart Help');
    });

    it('shows no badge by default', () => {
      render(<SettingField {...defaultProps} />);

      expect(screen.queryByText('Requires restart')).not.toBeInTheDocument();
    });
  });

  describe('input width (Story 16.6)', () => {
    it('limits an int input to a narrow width', () => {
      render(
        <SettingField settingKey="Port" label="Port" value={42420} type="int" onSave={vi.fn()} />
      );

      expect(screen.getByRole('spinbutton')).toHaveClass('max-w-xs');
    });

    it('limits a float input to a narrow width', () => {
      render(
        <SettingField settingKey="Ratio" label="Ratio" value={1.5} type="float" onSave={vi.fn()} />
      );

      expect(screen.getByRole('spinbutton')).toHaveClass('max-w-xs');
    });

    it('lets a text input fill its container', () => {
      render(<SettingField {...defaultProps} />);

      const input = screen.getByRole('textbox');
      expect(input).not.toHaveClass('max-w-xs');
      expect(input).toHaveClass('w-full');
    });

    it('keeps the error styling on a narrow number input', async () => {
      render(
        <SettingField
          settingKey="Port"
          label="Port"
          value={42420}
          type="int"
          validate={(v) => (Number(v) > 65535 ? 'Too large' : null)}
          onSave={vi.fn()}
        />
      );

      const input = screen.getByRole('spinbutton');
      fireEvent.change(input, { target: { value: '70000' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(input).toHaveClass('border-destructive');
      });
      expect(input).toHaveClass('max-w-xs');
    });
  });

  describe('boolean input', () => {
    it('renders switch for bool type', () => {
      render(
        <SettingField
          settingKey="AllowPvP"
          label="Allow PvP"
          value={true}
          type="bool"
          onSave={vi.fn()}
        />
      );

      const switchInput = screen.getByRole('switch');
      expect(switchInput).toBeInTheDocument();
      expect(switchInput).toBeChecked();
    });

    it('shows enabled/disabled text based on value', () => {
      const { rerender } = render(
        <SettingField
          settingKey="AllowPvP"
          label="Allow PvP"
          value={true}
          type="bool"
          onSave={vi.fn()}
        />
      );

      expect(screen.getByText('Enabled')).toBeInTheDocument();

      rerender(
        <SettingField
          settingKey="AllowPvP"
          label="Allow PvP"
          value={false}
          type="bool"
          onSave={vi.fn()}
        />
      );

      expect(screen.getByText('Disabled')).toBeInTheDocument();
    });

    it('calls onSave immediately on toggle (not on blur)', async () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(
        <SettingField
          settingKey="AllowPvP"
          label="Allow PvP"
          value={false}
          type="bool"
          onSave={onSave}
        />
      );

      const switchInput = screen.getByRole('switch');
      fireEvent.click(switchInput);

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({
          key: 'AllowPvP',
          value: true,
        });
      });
    });
  });

  describe('env managed state', () => {
    it('shows env badge when envManaged is true', () => {
      render(<SettingField {...defaultProps} envManaged={true} />);

      expect(screen.getByText(/Env:/)).toBeInTheDocument();
    });

    it('shows custom env var name in badge', () => {
      render(<SettingField {...defaultProps} envManaged={true} envVar="VS_CFG_SERVERNAME" />);

      expect(screen.getByText('Env: VS_CFG_SERVERNAME')).toBeInTheDocument();
    });

    it('disables input when env managed', () => {
      render(<SettingField {...defaultProps} envManaged={true} />);

      const input = screen.getByRole('textbox');
      expect(input).toBeDisabled();
    });

    it('does not call onSave when env managed', async () => {
      const onSave = vi.fn();
      render(<SettingField {...defaultProps} envManaged={true} onSave={onSave} />);

      const input = screen.getByRole('textbox');
      // Try to change value - should be disabled anyway
      fireEvent.change(input, { target: { value: 'New Value' } });
      fireEvent.blur(input);

      // Wait a bit to ensure no async call happens
      await new Promise((r) => setTimeout(r, 50));

      expect(onSave).not.toHaveBeenCalled();
    });

    it('disables switch when env managed (bool type)', () => {
      render(
        <SettingField
          settingKey="AllowPvP"
          label="Allow PvP"
          value={true}
          type="bool"
          envManaged={true}
          onSave={vi.fn()}
        />
      );

      const switchInput = screen.getByRole('switch');
      expect(switchInput).toBeDisabled();
    });
  });

  describe('validation and errors', () => {
    it('shows validation error message', async () => {
      const validate = (value: string | number | boolean) =>
        value === '' ? 'Server name is required' : null;

      render(
        <SettingField
          settingKey="ServerName"
          label="Server Name"
          value="Initial Value"
          type="string"
          validate={validate}
          onSave={vi.fn()}
        />
      );

      const input = screen.getByRole('textbox');
      // Change to empty string to make it dirty and trigger validation
      fireEvent.change(input, { target: { value: '' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(screen.getByText('Server name is required')).toBeInTheDocument();
      });
    });

    it('adds aria-invalid when error present', async () => {
      const validate = () => 'Error';
      render(<SettingField {...defaultProps} validate={validate} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'x' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(input).toHaveAttribute('aria-invalid', 'true');
      });
    });

    it('shows error styling on input when error present', async () => {
      const validate = () => 'Error';
      render(<SettingField {...defaultProps} validate={validate} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'x' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(input.className).toContain('border-destructive');
      });
    });

    it('keeps the description visible, and announced, beside the error', () => {
      render(
        <SettingField
          {...defaultProps}
          description="1 to 128, 16 by default"
          validate={() => 'Error message'}
        />
      );

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'x' } });
      fireEvent.blur(input);

      expect(screen.getByText('Error message')).toBeInTheDocument();
      expect(screen.getByText('1 to 128, 16 by default')).toBeInTheDocument();
      expect(input).toHaveAccessibleDescription('Error message 1 to 128, 16 by default');
    });
  });

  describe('loading state', () => {
    it('shows loader when saving', async () => {
      let resolveSave: () => void;
      const savePromise = new Promise<void>((resolve) => {
        resolveSave = resolve;
      });
      const onSave = vi.fn().mockReturnValue(savePromise);

      render(<SettingField {...defaultProps} onSave={onSave} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'New Value' } });
      fireEvent.blur(input);

      // Wait for the save to start
      await waitFor(() => {
        expect(onSave).toHaveBeenCalled();
      });

      // Loader should be visible while saving
      // Note: The loader appears after isPending becomes true
      expect(screen.getByRole('textbox')).toBeDisabled();

      // Complete the save and wait for state updates
      await act(async () => {
        resolveSave!();
        await savePromise;
      });
    });

    it('disables input while saving', async () => {
      let resolveSave: () => void;
      const savePromise = new Promise<void>((resolve) => {
        resolveSave = resolve;
      });
      const onSave = vi.fn().mockReturnValue(savePromise);

      render(<SettingField {...defaultProps} onSave={onSave} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'New Value' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(input).toBeDisabled();
      });

      // Complete the save and wait for state updates
      await act(async () => {
        resolveSave!();
        await savePromise;
      });

      await waitFor(() => {
        expect(input).not.toBeDisabled();
      });
    });
  });

  describe('Story 16.8: settings with no value', () => {
    it('shows a null string setting as an empty field, not "null"', () => {
      render(
        <SettingField
          {...defaultProps}
          settingKey="ServerDescription"
          label="Description"
          value={null}
        />
      );

      const input = screen.getByLabelText('Description');
      expect(input).toHaveValue('');
      expect(screen.queryByDisplayValue('null')).not.toBeInTheDocument();
    });

    it('does not save an untouched null field on blur or Enter', () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(
        <SettingField
          {...defaultProps}
          settingKey="ServerDescription"
          label="Description"
          value={null}
          onSave={onSave}
        />
      );

      const input = screen.getByLabelText('Description');
      fireEvent.focus(input);
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.blur(input);

      expect(onSave).not.toHaveBeenCalled();
    });

    it('saves a cleared field as an empty string', async () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(
        <SettingField
          {...defaultProps}
          settingKey="ServerDescription"
          label="Description"
          value="Old description"
          onSave={onSave}
        />
      );

      const input = screen.getByLabelText('Description');
      fireEvent.change(input, { target: { value: '' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({ key: 'ServerDescription', value: '' });
      });
    });

    it('saves text typed into a null field without a "null" prefix', async () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(
        <SettingField
          {...defaultProps}
          settingKey="ServerDescription"
          label="Description"
          value={null}
          onSave={onSave}
        />
      );

      const input = screen.getByLabelText('Description');
      fireEvent.change(input, { target: { value: 'Hello' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({ key: 'ServerDescription', value: 'Hello' });
      });
    });

    it('shows a null number setting as an empty field', () => {
      render(
        <SettingField {...defaultProps} settingKey="Port" label="Port" type="int" value={null} />
      );

      expect(screen.getByLabelText('Port')).toHaveValue(null);
      expect(screen.queryByDisplayValue('null')).not.toBeInTheDocument();
    });
  });

  describe('Story 16.8: masked input', () => {
    const passwordProps = {
      ...defaultProps,
      settingKey: 'Password',
      label: 'Password',
      value: 'secret',
      masked: true,
    };

    it('masks the value and asks browsers not to fill in a saved password', () => {
      render(<SettingField {...passwordProps} />);

      const input = screen.getByLabelText('Password');
      expect(input).toHaveAttribute('type', 'password');
      expect(input).toHaveAttribute('autocomplete', 'new-password');
      expect(input).toHaveValue('secret');
    });

    it('shows and hides the value with the toggle button', () => {
      render(<SettingField {...passwordProps} />);

      const input = screen.getByLabelText('Password');
      const toggle = screen.getByRole('button', { name: 'Show password' });
      expect(toggle).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(toggle);
      expect(input).toHaveAttribute('type', 'text');
      const hide = screen.getByRole('button', { name: 'Hide password' });
      expect(hide).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(hide);
      expect(input).toHaveAttribute('type', 'password');
      expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument();
    });

    it('saves edits while masked', async () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(<SettingField {...passwordProps} value={null} onSave={onSave} />);

      const input = screen.getByLabelText('Password');
      expect(input).toHaveValue('');
      fireEvent.change(input, { target: { value: 'newsecret' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({ key: 'Password', value: 'newsecret' });
      });
    });

    it.each(['click', 'Tab'])(
      'does not save a partial password when the toggle is reached by %s, only when both are left',
      async (how) => {
        const user = userEvent.setup();
        const onSave = vi.fn().mockResolvedValue({});
        render(<SettingField {...passwordProps} value={null} onSave={onSave} />);

        const input = screen.getByLabelText('Password');
        await user.type(input, 'part');
        if (how === 'click') {
          await user.click(screen.getByRole('button', { name: 'Show password' }));
        } else {
          await user.tab();
          expect(screen.getByRole('button', { name: 'Show password' })).toHaveFocus();
          await user.keyboard(' ');
        }
        expect(input).toHaveAttribute('type', 'text');
        expect(onSave).not.toHaveBeenCalled();

        await user.type(input, 'ial');
        await user.tab();
        expect(onSave).not.toHaveBeenCalled();
        await user.tab();
        expect(onSave).toHaveBeenCalledExactlyOnceWith({ key: 'Password', value: 'partial' });
      }
    );

    it('gives the toggle a 44px touch target below lg', () => {
      render(<SettingField {...passwordProps} />);

      expect(screen.getByRole('button', { name: 'Show password' })).toHaveClass(
        'max-lg:h-11',
        'max-lg:w-11'
      );
    });

    it('disables the toggle when the field is disabled (env-managed)', () => {
      render(<SettingField {...passwordProps} envManaged />);

      expect(screen.getByLabelText('Password')).toBeDisabled();
      const toggle = screen.getByRole('button', { name: 'Show password' });
      expect(toggle).toBeDisabled();

      fireEvent.click(toggle);
      expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    });

    it('does not mask or add a toggle when not masked', () => {
      render(<SettingField {...defaultProps} />);

      expect(screen.getByRole('textbox')).toHaveAttribute('type', 'text');
      expect(screen.queryByRole('button', { name: /password/i })).not.toBeInTheDocument();
    });
  });

  describe('accessibility', () => {
    it('associates label with input', () => {
      render(<SettingField {...defaultProps} />);

      const input = screen.getByRole('textbox');
      const label = screen.getByText('Server Name');

      expect(input).toHaveAttribute('id', 'ServerName');
      expect(label).toHaveAttribute('for', 'ServerName');
    });

    it('associates description with input via aria-describedby', () => {
      render(<SettingField {...defaultProps} description="Help text here" />);

      const input = screen.getByRole('textbox');
      expect(input).toHaveAttribute('aria-describedby', 'ServerName-desc');
    });

    it('error message has role=alert', async () => {
      const validate = () => 'Error message';
      render(<SettingField {...defaultProps} validate={validate} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'x' } });
      fireEvent.blur(input);

      await waitFor(() => {
        const error = screen.getByRole('alert');
        expect(error).toHaveTextContent('Error message');
      });
    });
  });

  describe('Story 17.6: booleans with no value', () => {
    function renderNullBool(props: { gameDefault?: boolean }) {
      const onSave = vi.fn<SettingFieldProps['onSave']>().mockResolvedValue({});
      render(
        <SettingField
          settingKey="EntitySpawning"
          label="Entity Spawning"
          value={null}
          type="bool"
          gameDefault={props.gameDefault}
          onSave={onSave}
        />
      );
      return onSave;
    }

    const stateLabel = () => screen.getByTestId('setting-state-EntitySpawning');

    it('shows a known default of on as checked and "Enabled (default)"', () => {
      renderNullBool({ gameDefault: true });

      expect(screen.getByRole('switch')).toBeChecked();
      expect(stateLabel()).toHaveTextContent(/^Enabled \(default\)$/);
    });

    it('shows a known default of off as unchecked and "Disabled (default)"', () => {
      renderNullBool({ gameDefault: false });

      expect(screen.getByRole('switch')).not.toBeChecked();
      expect(stateLabel()).toHaveTextContent(/^Disabled \(default\)$/);
    });

    it('shows "Not set", unchecked, when the default is unknown', () => {
      renderNullBool({});

      expect(screen.getByRole('switch')).not.toBeChecked();
      expect(stateLabel()).toHaveTextContent(/^Not set$/);
      expect(stateLabel().textContent).not.toMatch(/Enabled|Disabled/);
    });

    it('saves false from "Enabled (default)" and then reads "Disabled"', async () => {
      const onSave = renderNullBool({ gameDefault: true });

      fireEvent.click(screen.getByRole('switch'));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({ key: 'EntitySpawning', value: false });
      });
      expect(stateLabel()).toHaveTextContent(/^Disabled$/);
    });

    it('saves true from "Not set" and then reads "Enabled"', async () => {
      const onSave = renderNullBool({});

      fireEvent.click(screen.getByRole('switch'));

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({ key: 'EntitySpawning', value: true });
      });
      expect(stateLabel()).toHaveTextContent(/^Enabled$/);
    });

    it('returns to "Enabled (default)" when the save fails (review M1)', async () => {
      const onSave = vi
        .fn<SettingFieldProps['onSave']>()
        .mockRejectedValue(new Error('Save failed'));
      render(
        <SettingField
          settingKey="EntitySpawning"
          label="Entity Spawning"
          value={null}
          type="bool"
          gameDefault={true}
          onSave={onSave}
        />
      );

      fireEvent.click(screen.getByRole('switch'));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
      });
      expect(screen.getByRole('switch')).toBeChecked();
      expect(stateLabel()).toHaveTextContent(/^Enabled \(default\)$/);
    });

    it('returns to "Not set" when the save fails (review M1)', async () => {
      const onSave = vi
        .fn<SettingFieldProps['onSave']>()
        .mockRejectedValue(new Error('Save failed'));
      render(
        <SettingField
          settingKey="EntitySpawning"
          label="Entity Spawning"
          value={null}
          type="bool"
          onSave={onSave}
        />
      );

      fireEvent.click(screen.getByRole('switch'));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
      });
      expect(screen.getByRole('switch')).not.toBeChecked();
      expect(stateLabel()).toHaveTextContent(/^Not set$/);
    });

    it('announces the state label with the switch (review L1)', () => {
      render(
        <SettingField
          settingKey="EntitySpawning"
          label="Entity Spawning"
          value={null}
          type="bool"
          gameDefault={true}
          description="Whether creatures can spawn naturally"
          onSave={vi.fn()}
        />
      );

      const describedBy = screen.getByRole('switch').getAttribute('aria-describedby') ?? '';
      expect(describedBy.split(' ')).toEqual(['EntitySpawning-state', 'EntitySpawning-desc']);
      expect(screen.getByRole('switch')).toHaveAccessibleDescription(
        'Enabled (default) Whether creatures can spawn naturally'
      );
    });

    it('announces the state label when there is no description (review L1)', () => {
      renderNullBool({});

      expect(screen.getByRole('switch')).toHaveAccessibleDescription('Not set');
    });

    it('ignores the default when the setting has a value', () => {
      render(
        <SettingField
          settingKey="EntitySpawning"
          label="Entity Spawning"
          value={true}
          type="bool"
          gameDefault={false}
          onSave={vi.fn()}
        />
      );

      expect(screen.getByRole('switch')).toBeChecked();
      expect(stateLabel()).toHaveTextContent(/^Enabled$/);
    });
  });

  describe('a failed save (review M1)', () => {
    it('keeps the typed text in a text field', async () => {
      const onSave = vi
        .fn<SettingFieldProps['onSave']>()
        .mockRejectedValue(new Error('Save failed'));
      render(<SettingField {...defaultProps} onSave={onSave} />);

      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'Typed Name' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
      });
      expect(input).toHaveValue('Typed Name');
    });

    it('keeps the typed number in a number field', async () => {
      const onSave = vi
        .fn<SettingFieldProps['onSave']>()
        .mockRejectedValue(new Error('Save failed'));
      render(
        <SettingField settingKey="Port" label="Port" value={42420} type="int" onSave={onSave} />
      );

      const input = screen.getByRole('spinbutton');
      fireEvent.change(input, { target: { value: '42421' } });
      fireEvent.blur(input);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
      });
      expect(input).toHaveValue(42421);
    });
  });

  // Story 23.3 (FR313): read-only for this key, e.g. a Monitor key
  describe('disabled', () => {
    it('disables a text input and does not save on blur', () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(<SettingField {...defaultProps} onSave={onSave} disabled />);

      const input = screen.getByLabelText('Server Name');
      expect(input).toBeDisabled();
      fireEvent.change(input, { target: { value: 'Changed' } });
      fireEvent.blur(input);

      expect(onSave).not.toHaveBeenCalled();
    });

    it('disables a number input', () => {
      render(
        <SettingField
          settingKey="Port"
          label="Port"
          value={42420}
          type="int"
          onSave={vi.fn()}
          disabled
        />
      );

      expect(screen.getByLabelText('Port')).toBeDisabled();
    });

    it('disables a switch and does not save on click', () => {
      const onSave = vi.fn().mockResolvedValue({});
      render(
        <SettingField
          settingKey="AllowPvP"
          label="Allow PvP"
          value={true}
          type="bool"
          onSave={onSave}
          disabled
        />
      );

      const switchInput = screen.getByRole('switch');
      expect(switchInput).toBeDisabled();
      fireEvent.click(switchInput);

      expect(onSave).not.toHaveBeenCalled();
      expect(switchInput).toBeChecked();
    });

    it('names the reason in aria-describedby while disabled (review LOW-3)', () => {
      render(<SettingField {...defaultProps} description="d" disabled disabledReasonId="why" />);

      expect(screen.getByLabelText('Server Name')).toHaveAttribute(
        'aria-describedby',
        'ServerName-desc why'
      );
    });

    it('does not name the reason when enabled', () => {
      render(<SettingField {...defaultProps} disabledReasonId="why" />);

      expect(screen.getByLabelText('Server Name')).not.toHaveAttribute('aria-describedby');
    });

    it('shows no environment badge', () => {
      render(<SettingField {...defaultProps} disabled />);

      expect(screen.queryByText(/Env:/)).not.toBeInTheDocument();
    });
  });
});
