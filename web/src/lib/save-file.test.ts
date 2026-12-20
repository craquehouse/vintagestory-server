import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveFile } from './save-file';

describe('saveFile (Story 34.5)', () => {
  let clicked: { href: string; download: string; attached: boolean }[];

  beforeEach(() => {
    vi.useFakeTimers();
    clicked = [];
    URL.createObjectURL = vi.fn(() => 'blob:modpack');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push({ href: this.href, download: this.download, attached: this.isConnected });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clicks a link to the blob with the file name, then removes it and releases the URL', () => {
    const blob = new Blob(['{}'], { type: 'application/json' });

    saveFile(blob, 'Craquehouse (Server).json');

    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([
      { href: 'blob:modpack', download: 'Craquehouse (Server).json', attached: true },
    ]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:modpack');
  });

  it('saves under a safe name: no path separators, no control characters', () => {
    saveFile(new Blob(['{}']), '../..\\evil\u0007.json');
    saveFile(new Blob(['{}']), ' .. ');
    expect(clicked.map((link) => link.download)).toEqual(['_.._evil_.json', 'download']);
  });
});
