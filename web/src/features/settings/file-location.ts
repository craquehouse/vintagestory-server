/**
 * The file manager's place, a folder and the file open in it, as URL search params
 * (`?dir=ModConfig/sub&file=x.json`).
 *
 * The last place is also kept for the browser session, so the Config Files link, which has
 * no params, returns to it after a visit to the server controls.
 */

export interface FileLocation {
  /** Directory names from the root; `[]` is the root. */
  directory: string[];
  /** The open file's name in that directory. */
  file: string | null;
}

const LAST_LOCATION_KEY = 'config-files-last-location';

// The separator and the escape character; no file system name holds a slash, but the API's
// list is not trusted to (Story 23.2), and such a name must not turn into two folders
const escapeName = (name: string) => name.replace(/[%/]/g, encodeURIComponent);
const unescapeName = (name: string) => name.replace(/%(?:25|2F)/gi, decodeURIComponent);

export function parseFileLocation(params: URLSearchParams): FileLocation {
  return {
    // The names are not checked here: the API client refuses a bad one with a message
    directory: (params.get('dir') ?? '')
      .split('/')
      .filter((name) => name !== '')
      .map(unescapeName),
    file: params.get('file') || null,
  };
}

export function fileLocationParams({ directory, file }: FileLocation): URLSearchParams {
  const params = new URLSearchParams();
  if (directory.length > 0) params.set('dir', directory.map(escapeName).join('/'));
  if (file !== null) params.set('file', file);
  return params;
}

export function rememberFileLocation(location: FileLocation): void {
  try {
    sessionStorage.setItem(LAST_LOCATION_KEY, fileLocationParams(location).toString());
  } catch {
    // sessionStorage may be unavailable (e.g. private browsing)
  }
}

/** The last place as search params; empty for the root or when nothing is kept. */
export function rememberedFileLocation(): URLSearchParams {
  try {
    return new URLSearchParams(sessionStorage.getItem(LAST_LOCATION_KEY) ?? '');
  } catch {
    return new URLSearchParams();
  }
}
