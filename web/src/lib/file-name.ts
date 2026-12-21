/**
 * A file name from elsewhere (a server's `Content-Disposition`), made safe to save under
 * (Story 34.5 review): path separators and control characters become `_`, and leading and
 * trailing dots and spaces go, so the name cannot climb out of the download folder (`..`)
 * or hide what it is. Null when nothing is left, so the caller uses its own name.
 *
 * The server sanitizes the names it sends; this is the browser side's own guard.
 */
export function safeFileName(name: string): string | null {
  const safe = name
    .replace(/[/\\\u0000-\u001f\u007f-\u009f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return safe === '' ? null : safe;
}
