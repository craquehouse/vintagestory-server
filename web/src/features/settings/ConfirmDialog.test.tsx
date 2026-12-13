import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConfirmDialog } from './ConfirmDialog';

function setup() {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      open
      title="Discard?"
      description="Discard your changes?"
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
  return { onConfirm, onCancel };
}

describe('ConfirmDialog (Story 23.5 review L-5)', () => {
  it('calls onConfirm once and not onCancel', () => {
    const { onConfirm, onCancel } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('calls onCancel once from the cancel button', () => {
    const { onConfirm, onCancel } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('calls onCancel once on Escape', () => {
    const { onCancel } = setup();

    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  // The caller clears the text's subject as it closes the dialog
  it('keeps its text while the closing animation runs', () => {
    // jsdom runs no animations: give each state one, so Radix waits for its end
    const real = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = real(element, pseudo);
      return new Proxy(style, {
        get: (target, key) =>
          key === 'animationName'
            ? `${element.getAttribute('data-state')}`
            : Reflect.get(target, key, target),
      });
    });
    const dialog = (player: string | null) => (
      <ConfirmDialog
        open={player !== null}
        title="Remove?"
        description={`${player ?? ''} can no longer join.`}
        confirmLabel="Remove"
        cancelLabel="Cancel"
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    );
    try {
      const { rerender } = render(dialog('oldfriend'));
      rerender(dialog(null));

      const closing = screen.getByRole('alertdialog', { hidden: true });
      expect(closing).toHaveAttribute('data-state', 'closed');
      expect(closing).toHaveTextContent('oldfriend can no longer join.');

      rerender(dialog('griefer'));
      expect(screen.getByRole('alertdialog')).toHaveTextContent('griefer can no longer join.');
    } finally {
      spy.mockRestore();
    }
  });
});
