import { describe, it, expect } from 'vitest';
import { formatFileSize } from './file-size';

describe('formatFileSize', () => {
  it.each([
    [512, '512 B'],
    [1536, '1.5 KiB'],
    [5 * 1024 * 1024 + 300 * 1024, '5.3 MiB'],
  ])('formats %d bytes as %s', (bytes, text) => {
    expect(formatFileSize(bytes)).toBe(text);
  });

  it.each([
    [1024 * 1024 * 1024 - 1, '1024.0 MiB'],
    [1024 * 1024 * 1024, '1.0 GiB'],
    [Math.round(1.7 * 1024 * 1024 * 1024), '1.7 GiB'],
    [250 * 1024 * 1024 * 1024, '250.0 GiB'],
  ])('formats %d bytes as %s from 1 GiB', (bytes, text) => {
    expect(formatFileSize(bytes)).toBe(text);
  });
});
