import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileSortControl } from './FileSortControl';
import { FileList } from './FileList';

// Story 29.1: the file manager's sort control and the times on its rows

beforeAll(() => {
  // jsdom lacks what the Radix select uses to open
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

describe('FileSortControl', () => {
  it('picks a column and keeps the direction', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FileSortControl value={{ column: 'name', direction: 'desc' }} onChange={onChange} />);

    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Name');
    await user.click(screen.getByRole('combobox', { name: 'Sort by' }));
    await user.click(await screen.findByRole('option', { name: 'Last modified' }));

    expect(onChange).toHaveBeenCalledWith({ column: 'modified', direction: 'desc' });
  });

  it('says and flips the direction for the column in effect', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <FileSortControl value={{ column: 'name', direction: 'asc' }} onChange={onChange} />
    );

    expect(screen.getByTestId('file-sort-direction')).toHaveTextContent('A to Z');
    await user.click(screen.getByTestId('file-sort-direction'));
    expect(onChange).toHaveBeenCalledWith({ column: 'name', direction: 'desc' });

    rerender(
      <FileSortControl value={{ column: 'modified', direction: 'desc' }} onChange={onChange} />
    );
    expect(screen.getByTestId('file-sort-direction')).toHaveTextContent('Newest first');
  });
});

describe('FileList times', () => {
  it('shows a file its modification time, and not a folder', () => {
    const modified = '2026-11-20T08:30:00+00:00';
    render(
      <FileList
        items={[
          { name: 'Logs', type: 'directory', modified },
          { name: 'serverconfig.json', type: 'file', modified },
          { name: 'odd.json', type: 'file' },
          { name: 'garbled.json', type: 'file', modified: 'not a time' },
        ]}
        selectedFile={null}
        onSelectFile={vi.fn()}
      />
    );

    const time = screen.getByTestId('file-modified-serverconfig.json');
    expect(time).toHaveAttribute('dateTime', modified);
    expect(time).toHaveTextContent(new Date(modified).toLocaleString());
    expect(screen.getByTestId('file-item-serverconfig.json')).toHaveAccessibleName(
      `serverconfig.json file, changed ${new Date(modified).toLocaleString()}, press Enter to view`
    );
    expect(screen.queryByTestId('file-modified-Logs')).not.toBeInTheDocument();
    expect(screen.queryByTestId('file-modified-odd.json')).not.toBeInTheDocument();
    // Review L3: a time that does not parse is not shown, and nothing throws
    expect(screen.queryByTestId('file-modified-garbled.json')).not.toBeInTheDocument();
    expect(screen.getByTestId('file-item-garbled.json')).toHaveAccessibleName(
      'garbled.json file, press Enter to view'
    );
  });

  it('is 44px tall only below lg', () => {
    render(<FileSortControl value={{ column: 'name', direction: 'asc' }} onChange={vi.fn()} />);

    for (const id of ['file-sort-column', 'file-sort-direction']) {
      expect(screen.getByTestId(id)).toHaveClass('max-lg:min-h-11');
      expect(screen.getByTestId(id)).not.toHaveClass('min-h-11');
    }
  });
});
