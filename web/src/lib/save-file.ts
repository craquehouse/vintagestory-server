import { safeFileName } from './file-name';

/**
 * Save a file the page has in memory, as the browser saves a download (Story 34.5).
 *
 * The blob gets an object URL, a hidden link with `download` set to the name is clicked,
 * and the URL is released once the click has handed the file to the browser. The name is
 * made safe first (`safeFileName`), with `download` when nothing of it is left.
 */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeFileName(fileName) ?? 'download';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Released after the click's task, so the browser has started the download
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
