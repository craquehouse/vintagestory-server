/**
 * GroupCheckbox tests (Story 35.5): the states assistive technology reads, and what a click asks for.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GroupCheckbox } from './GroupCheckbox';

function group(checkedCount: number, total: number, onChange = vi.fn()) {
  return (
    <GroupCheckbox
      id="group"
      label="All files"
      checkedCount={checkedCount}
      total={total}
      disabled={false}
      onChange={onChange}
    />
  );
}

const checkbox = () => screen.getByRole('checkbox', { name: 'All files' });

describe('GroupCheckbox', () => {
  it('is clear, mixed, checked and clear again as the count changes', () => {
    const { rerender } = render(group(0, 3));
    expect(checkbox()).not.toBeChecked();
    expect(checkbox()).not.toBePartiallyChecked();

    rerender(group(2, 3));
    expect(checkbox()).toBePartiallyChecked();

    rerender(group(3, 3));
    expect(checkbox()).toBeChecked();
    expect(checkbox()).not.toBePartiallyChecked();

    rerender(group(0, 3));
    expect(checkbox()).not.toBeChecked();
    expect(checkbox()).not.toBePartiallyChecked();
  });

  it('is not checked for an empty group', () => {
    render(group(0, 0));
    expect(checkbox()).not.toBeChecked();
    expect(checkbox()).not.toBePartiallyChecked();
  });

  it.each([
    { state: 'clear', checkedCount: 0, asked: true },
    { state: 'mixed', checkedCount: 1, asked: true },
    { state: 'checked', checkedCount: 3, asked: false },
  ])('asks for $asked when it is $state', async ({ checkedCount, asked }) => {
    const onChange = vi.fn();
    render(group(checkedCount, 3, onChange));
    await userEvent.setup().click(checkbox());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(asked);
  });
});
