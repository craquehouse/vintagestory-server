import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import RevisionCompare from './RevisionCompare';

let mockResolvedTheme: 'light' | 'dark' = 'light';

vi.mock('@/hooks/use-theme', () => ({
  useTheme: () => ({ resolvedTheme: mockResolvedTheme }),
}));

beforeEach(() => {
  mockResolvedTheme = 'light';
});

const ORIGINAL = '{\n  "a": 1\n}\n';
const CURRENT = '{\n  "a": 2\n}\n';

function views(container: HTMLElement): EditorView[] {
  return Array.from(container.querySelectorAll('.cm-editor')).map((dom) => {
    const view = EditorView.findFromDOM(dom as HTMLElement);
    if (!view) throw new Error('no view');
    return view;
  });
}

describe('RevisionCompare (Story 23.7)', () => {
  it('shows both versions side by side, read-only', () => {
    const { container } = render(
      <RevisionCompare original={ORIGINAL} current={CURRENT} split data-testid="cmp" />
    );

    expect(container.querySelector('.cm-mergeView')).not.toBeNull();
    const [a, b] = views(container);
    expect(a.state.doc.toString()).toBe(ORIGINAL);
    expect(b.state.doc.toString()).toBe(CURRENT);
    expect(a.state.readOnly && b.state.readOnly).toBe(true);
    expect(screen.getByTestId('cmp')).toHaveAttribute('data-split', 'true');
  });

  it('shows one unified view of the current text with the deletions', () => {
    const { container } = render(
      <RevisionCompare original={ORIGINAL} current={CURRENT} split={false} />
    );

    const all = views(container);
    expect(all).toHaveLength(1);
    expect(all[0].state.doc.toString()).toBe(CURRENT);
    expect(container.querySelector('.cm-deletedChunk')).not.toBeNull();
  });

  it('wraps lines when asked (review L-2)', () => {
    const { container, rerender } = render(
      <RevisionCompare original={ORIGINAL} current={CURRENT} split={false} />
    );
    expect(container.querySelector('.cm-lineWrapping')).toBeNull();

    rerender(<RevisionCompare original={ORIGINAL} current={CURRENT} split={false} wordWrap />);

    expect(container.querySelector('.cm-lineWrapping')).not.toBeNull();
  });

  it('shows a new current text (a refetch) and destroys the views on unmount', () => {
    const { container, rerender, unmount } = render(
      <RevisionCompare original={ORIGINAL} current={CURRENT} split />
    );

    rerender(<RevisionCompare original={ORIGINAL} current={'{"a": 9}'} split />);
    expect(views(container)[1].state.doc.toString()).toBe('{"a": 9}');
    expect(views(container)).toHaveLength(2);

    unmount();
    expect(container.querySelector('.cm-editor')).toBeNull();
  });

  it('switches between the layouts', () => {
    const { container, rerender } = render(
      <RevisionCompare original={ORIGINAL} current={CURRENT} split />
    );
    expect(views(container)).toHaveLength(2);

    rerender(<RevisionCompare original={ORIGINAL} current={CURRENT} split={false} />);

    expect(views(container)).toHaveLength(1);
  });

  it.each([true, false])('follows the theme in every view (split: %s)', (split) => {
    const darkViews = (root: HTMLElement) =>
      views(root).map((view) => view.state.facet(EditorView.darkTheme));
    const compare = (wordWrap = false) => (
      <RevisionCompare original={ORIGINAL} current={CURRENT} split={split} wordWrap={wordWrap} />
    );
    mockResolvedTheme = 'dark';
    const { container, rerender } = render(compare());
    const created = views(container);
    expect(created).toHaveLength(split ? 2 : 1);
    expect(darkViews(container)).toEqual(created.map(() => true));

    mockResolvedTheme = 'light';
    rerender(compare());

    expect(views(container)).toEqual(created);
    expect(darkViews(container)).toEqual(created.map(() => false));

    mockResolvedTheme = 'dark';
    rerender(compare());
    rerender(compare(true));

    // Recreated for word wrap, in the theme of the moment
    expect(darkViews(container)).toEqual(created.map(() => true));
  });
});
