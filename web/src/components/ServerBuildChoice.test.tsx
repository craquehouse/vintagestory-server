/**
 * Story 33.6: the choice of Vintage Story or Stratum (Epic 33 ADR-5 decision 4).
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ServerBuildChoice } from './ServerBuildChoice';

describe('ServerBuildChoice', () => {
  it('offers both builds with the chosen one checked', () => {
    render(<ServerBuildChoice value="vanilla" onChange={vi.fn()} testIdPrefix="build" />);

    expect(screen.getByRole('group', { name: 'Server' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Vintage Story' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Stratum' })).not.toBeChecked();
  });

  it('describes Stratum and links its site in a new tab', () => {
    render(<ServerBuildChoice value="vanilla" onChange={vi.fn()} testIdPrefix="build" />);

    expect(screen.getByTestId('build-stratum-description')).toHaveTextContent(
      'A server-side fork of Vintage Story'
    );
    const link = screen.getByTestId('build-stratum-link');
    expect(link).toHaveAttribute('href', 'https://stratumvs.dev');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAccessibleName(/stratumvs\.dev.*opens in a new tab/);
    expect(screen.getByRole('radio', { name: 'Stratum' })).toHaveAccessibleDescription(
      /A server-side fork of Vintage Story/
    );
  });

  it('reports a change', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ServerBuildChoice value="vanilla" onChange={onChange} testIdPrefix="build" />);

    await user.click(screen.getByTestId('build-stratum'));

    expect(onChange).toHaveBeenCalledWith('stratum');
  });

  it('can be disabled', () => {
    render(<ServerBuildChoice value="stratum" onChange={vi.fn()} testIdPrefix="build" disabled />);

    expect(screen.getByTestId('build-vanilla')).toBeDisabled();
    expect(screen.getByTestId('build-stratum')).toBeDisabled();
  });
});
