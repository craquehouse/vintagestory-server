/**
 * API Client with authentication and key transformation.
 *
 * This module provides:
 * - Automatic X-API-Key header injection
 * - snake_case to camelCase transformation for responses
 * - camelCase to snake_case transformation for request bodies
 * - Typed error handling for auth errors (401, 403)
 */

import { safeFileName } from '@/lib/file-name';
import { ApiError, UnauthorizedError, ForbiddenError } from './errors';
import type { ApiErrorResponse } from './types';

/**
 * API client configuration.
 */
interface ApiConfig {
  baseUrl: string;
  apiKey: string;
}

/**
 * The web UI's API key, or '' when it has none.
 *
 * The key comes from the runtime configuration the server serves at /config.js
 * (the published image), falling back to the VITE_API_KEY build variable (the dev server).
 */
export function getApiKey(): string {
  return window.__VSM_CONFIG__?.apiKey || import.meta.env.VITE_API_KEY || '';
}

/**
 * Get API configuration.
 */
function getConfig(): ApiConfig {
  return {
    baseUrl: import.meta.env.VITE_API_BASE_URL || '',
    apiKey: getApiKey(),
  };
}

const NO_KEYS: ReadonlySet<string> = new Set();

/**
 * Recursively transforms object keys from snake_case to camelCase.
 * Handles nested objects and arrays.
 *
 * @param obj - The object to transform
 * @param opaqueKeys - snake_case names whose own key is transformed and whose value is
 *   passed on as it is (see `ApiClientOptions.opaqueKeys`)
 * @returns A new object with camelCase keys
 *
 * @example
 * snakeToCamel({ user_name: "test", is_active: true })
 * // => { userName: "test", isActive: true }
 */
export function snakeToCamel(obj: unknown, opaqueKeys: ReadonlySet<string> = NO_KEYS): unknown {
  if (Array.isArray(obj)) {
    return obj.map((item) => snakeToCamel(item, opaqueKeys));
  }
  if (obj !== null && typeof obj === 'object') {
    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>).map(([key, value]) => [
        key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()),
        opaqueKeys.has(key) ? value : snakeToCamel(value, opaqueKeys),
      ])
    );
  }
  return obj;
}

/**
 * Recursively transforms object keys from camelCase to snake_case.
 * Used for request bodies sent to the API.
 *
 * @param obj - The object to transform
 * @param opaqueKeys - snake_case names whose own key is transformed and whose value is
 *   passed on as it is
 * @returns A new object with snake_case keys
 *
 * @example
 * camelToSnake({ userName: "test", isActive: true })
 * // => { user_name: "test", is_active: true }
 */
export function camelToSnake(obj: unknown, opaqueKeys: ReadonlySet<string> = NO_KEYS): unknown {
  if (Array.isArray(obj)) {
    return obj.map((item) => camelToSnake(item, opaqueKeys));
  }
  if (obj !== null && typeof obj === 'object') {
    return Object.fromEntries(
      Object.entries(obj as Record<string, unknown>).map(([key, value]) => {
        const snake = key.replace(/([A-Z])/g, '_$1').toLowerCase();
        return [snake, opaqueKeys.has(snake) ? value : camelToSnake(value, opaqueKeys)];
      })
    );
  }
  return obj;
}

/**
 * Parse API error response and throw appropriate error type.
 *
 * @param response - The failed fetch Response
 * @throws UnauthorizedError for 401 responses
 * @throws ForbiddenError for 403 responses
 * @throws ApiError for other error responses
 */
async function handleApiError(response: Response): Promise<never> {
  let errorData: ApiErrorResponse = {};

  try {
    errorData = await response.json();
  } catch {
    // Response wasn't JSON, use defaults
  }

  // Extract error details from FastAPI's standard format
  let code = 'UNKNOWN';
  let message = response.statusText;
  let details: Record<string, unknown> | undefined;

  if (errorData.detail) {
    if (typeof errorData.detail === 'string') {
      message = errorData.detail;
    } else {
      const {
        code: detailCode,
        message: detailMessage,
        details: detailDetails,
        ...rest
      } = errorData.detail;
      code = detailCode || 'UNKNOWN';
      message = detailMessage || response.statusText;
      // An explicit `details` object, else the detail's other keys (Story 23.5: a config
      // save's 422 puts `parse_error` directly in the detail)
      details = detailDetails ?? (Object.keys(rest).length > 0 ? rest : undefined);
    }
  }

  if (response.status === 401) {
    throw new UnauthorizedError(message);
  }
  if (response.status === 403) {
    throw new ForbiddenError(message);
  }

  throw new ApiError(code, message, response.status, details);
}

/**
 * Request options for the API client.
 */
export interface ApiClientOptions extends Omit<RequestInit, 'body'> {
  /** Request body - will be transformed to snake_case and stringified */
  body?: unknown;
  /**
   * A body sent as is, with its own content type and no JSON transform: a mod file
   * upload (Story 28.4, Epic 28 ADR-6). Takes the place of `body`.
   */
  rawBody?: Blob;
  /**
   * Whether to turn the response's snake_case keys into camelCase (default true).
   * False returns the response as sent: for data whose keys are not the API's own,
   * such as a config file's content (Story 23.1).
   */
  transformResponse?: boolean;
  /**
   * Fields, by their snake_case name, whose own key is transformed but whose value is
   * passed on as it is, in the request body and the response. For maps keyed by the game's
   * names, such as world option codes (`worldClimate`, a mod's `some_option`; Story 32.5),
   * which neither transform may change.
   */
  opaqueKeys?: readonly string[];
}

/**
 * Make an authenticated API request with automatic key transformation.
 *
 * - Automatically adds X-API-Key header from configuration
 * - Transforms request body keys from camelCase to snake_case
 * - Transforms response keys from snake_case to camelCase
 * - Throws typed errors for 401/403 responses
 *
 * @param path - API endpoint path (e.g., "/api/v1alpha1/auth/me")
 * @param options - Fetch options (method, headers, body)
 * @returns Transformed response data
 *
 * @example
 * const response = await apiClient<AuthMeResponse>("/api/v1alpha1/auth/me");
 * console.log(response.data.role); // camelCase keys
 */
export async function apiClient<T>(path: string, options: ApiClientOptions = {}): Promise<T> {
  const config = getConfig();
  const url = `${config.baseUrl}${path}`;

  const headers = new Headers(options.headers);
  headers.set('X-API-Key', config.apiKey);

  const opaque: ReadonlySet<string> = new Set(options.opaqueKeys);

  // Transform request body to snake_case if present; a raw body goes as it is
  let body: string | Blob | undefined;
  if (options.rawBody !== undefined) {
    headers.set('Content-Type', options.rawBody.type || 'application/octet-stream');
    body = options.rawBody;
  } else {
    headers.set('Content-Type', 'application/json');
    if (options.body !== undefined) {
      body = JSON.stringify(camelToSnake(options.body, opaque));
    }
  }

  const { transformResponse = true, rawBody: _rawBody, opaqueKeys: _opaqueKeys, ...init } = options;
  const response = await fetch(url, {
    ...init,
    headers,
    body,
  });

  if (!response.ok) {
    await handleApiError(response);
  }

  const data = await response.json();

  // Transform snake_case to camelCase, unless the caller maps the keys itself
  return (transformResponse ? snakeToCamel(data, opaque) : data) as T;
}

/** A file the API answered: its body and the response's headers. */
export interface ApiFile {
  blob: Blob;
  headers: Headers;
}

/**
 * Fetch a file from the API (Story 34.5: the first download in the web): an authenticated GET
 * whose body is returned as it is, with the response's headers (`Content-Disposition` and any
 * the API exposes). Errors are thrown as `apiClient` throws them.
 *
 * @param path - API endpoint path with its query string
 */
export async function apiFetchFile(path: string): Promise<ApiFile> {
  const config = getConfig();
  const headers = new Headers();
  headers.set('X-API-Key', config.apiKey);
  const response = await fetch(`${config.baseUrl}${path}`, { headers });
  if (!response.ok) {
    await handleApiError(response);
  }
  return { blob: await response.blob(), headers: response.headers };
}

/**
 * The file name a `Content-Disposition` header gives, made safe to save under
 * (`safeFileName`), or null without one.
 *
 * The UTF-8 name (`filename*=UTF-8''<percent-encoded>`, RFC 6266) wins over the plain
 * `filename="..."`, which may hold only an ASCII stand-in. Each parameter is matched only
 * at a parameter's start, so `x-filename=` is not read as `filename=`.
 */
export function fileNameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  const extended = /(?:^|;)\s*filename\*\s*=\s*UTF-8''([^;]*)/i.exec(header);
  if (extended) {
    try {
      const name = safeFileName(decodeURIComponent(extended[1].trim()));
      if (name) return name;
    } catch {
      // A malformed percent-encoding: fall back to the plain name
    }
  }
  const quoted = /(?:^|;)\s*filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header);
  if (quoted) return safeFileName(quoted[1].replace(/\\(.)/g, '$1'));
  const bare = /(?:^|;)\s*filename\s*=\s*([^;]*)/i.exec(header);
  return bare ? safeFileName(bare[1].trim()) : null;
}
