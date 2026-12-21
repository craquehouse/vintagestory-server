/**
 * Type definitions for API responses.
 *
 * These types match the backend API response envelope pattern:
 * - Success: { status: "ok", data: {...} }
 * - Error: { detail: { code: "...", message: "..." } }
 */

/**
 * Standard success response envelope from the API.
 */
export interface ApiResponse<T> {
  status: 'ok';
  data: T;
}

/**
 * Error detail structure from FastAPI HTTPException.
 */
export interface ApiErrorDetail {
  code?: string;
  message?: string;
  /** Structured context for some errors, e.g. confirmation reasons. */
  details?: Record<string, unknown>;
  /** Other keys some errors carry directly, e.g. a config save's `parse_error` (Story 23.5). */
  [key: string]: unknown;
}

/**
 * Error response envelope from the API.
 */
export interface ApiErrorResponse {
  detail?: ApiErrorDetail | string;
}

/**
 * Server state values from the backend API.
 */
export type ServerState =
  | 'not_installed'
  | 'installing'
  | 'installed' // This means stopped
  | 'starting'
  | 'running'
  | 'stopping'
  | 'error';

/**
 * Disk space data from /server/status endpoint.
 */
export interface DiskSpaceData {
  totalGb: number;
  usedGb: number;
  availableGb: number;
  usagePercent: number;
  warning: boolean;
}

/**
 * Server status response from GET /api/v1alpha1/server/status.
 * Note: API returns snake_case, but apiClient transforms to camelCase.
 */
export interface ServerStatus {
  state: ServerState;
  /** The base game version, with Stratum installed too */
  version: string | null;
  /** Story 33.5: the installed build; null when nothing is installed */
  build: ServerBuild | null;
  /** Story 33.5: the build's own version (Stratum's `1.22.7-stratum.3`, else the game's) */
  buildVersion: string | null;
  /**
   * Story 33.5 (Epic 33 ADR-4 decision 3): the installed build's newer release an update
   * installs. Stratum: a newer release on the installed channel. Vanilla: the latest stable
   * version when newer than `version`.
   */
  updateVersion: string | null;
  /** Story 33.5: with Stratum, a stable Vintage Story newer than Stratum's newest base */
  newerGameVersion: string | null;
  uptimeSeconds: number | null;
  lastExitCode: number | null;
  // Story 8.2: Version cache fields
  availableStableVersion: string | null;
  availableUnstableVersion: string | null;
  versionLastChecked: string | null;
  // API-008: Disk space monitoring
  diskSpace: DiskSpaceData | null;
}

/**
 * Installation states: the part of `ServerState` that describes an installation.
 */
export type InstallState = Extract<
  ServerState,
  'not_installed' | 'installing' | 'installed' | 'error'
>;

/**
 * Stage of a running installation.
 */
export type InstallStage = 'downloading' | 'extracting' | 'preparing' | 'configuring';

/**
 * Installation status response from GET /api/v1alpha1/server/install/status.
 *
 * A failed upgrade is `error` here while the server status stays `installed`, because
 * the earlier version is kept.
 */
export interface InstallStatus {
  state: InstallState;
  /** null unless `state` is 'installing' */
  stage: InstallStage | null;
  /** 0-100 while downloading a file of known size, otherwise null */
  percentage: number | null;
  version: string | null;
  error: string | null;
  /** e.g. INSTALLATION_FAILED, CHECKSUM_MISMATCH, VERSION_NOT_FOUND */
  errorCode: string | null;
  message: string | null;
}

/**
 * Generic message response from server action endpoints.
 */
export interface ActionMessage {
  message: string;
}

// ===== Mod Types =====

/**
 * Compatibility status values from the mod API.
 */
export type CompatibilityStatus = 'compatible' | 'not_verified' | 'incompatible';

/**
 * Mod side values (where the mod runs).
 */
export type ModSide = 'Both' | 'Client' | 'Server';

/**
 * Where an installed mod's file came from (Story 28.1, Epic 28 ADR-1): the mod database,
 * the mods folder (start-up sync or rescan), an upload, or a link.
 */
export type ModSource = 'moddb' | 'folder' | 'upload' | 'url';

/**
 * Installed mod information from GET /api/v1alpha1/mods.
 */
export interface ModInfo {
  filename: string;
  slug: string;
  version: string;
  enabled: boolean;
  installedAt: string; // ISO 8601
  assetId: number;
  name: string | null;
  authors: string[] | null;
  description: string | null;
  side: ModSide | null;
  /** Story 28.1: where the file came from */
  source: ModSource;
  /** Story 28.1: for source `url`, the link without its query string */
  sourceUrl: string | null;
}

/**
 * Response from POST /mods/upload and POST /mods/install-from-url (Stories 28.2, 28.3).
 */
export interface ModFileInstallData {
  slug: string;
  version: string;
  filename: string;
  compatibility: CompatibilityStatus;
  pendingRestart: boolean;
  source: ModSource;
  /** Whether an installed mod with the same mod ID was replaced */
  replaced: boolean;
  previousVersion: string | null;
}

/**
 * Story 32.6: how a mod differs between another world and the active world (Epic 32 ADR-4
 * decision 2): only in the other world, only in the active world, another version, or the
 * same version enabled in one and disabled in the other.
 */
export type ModCopyChangeKind = 'added' | 'removed' | 'version' | 'enabled';

/** One world's copy of a mod in a comparison (Story 32.4). */
export interface ModCopySide {
  filename: string;
  version: string;
  enabled: boolean;
  source: string;
  sourceUrl: string | null;
  assetId: number;
}

/** One mod that differs between another world and the active world (Story 32.4). */
export interface ModDifference {
  /** The mod ID, as the other world spells it (the active world's for `removed`) */
  slug: string;
  /** The mod's name; the mod ID when none is known */
  name: string;
  change: ModCopyChangeKind;
  /** The other world's copy; null for `removed` */
  fromMod: ModCopySide | null;
  /** The active world's copy; null for `added` */
  activeMod: ModCopySide | null;
}

/** GET /mods/compare?from=<id> (Story 32.4): the differences, sorted by mod ID. */
export interface ModComparisonData {
  from: string;
  active: string;
  differences: ModDifference[];
  /** What a copy must send, so nothing changes if either list changed meanwhile */
  fingerprint: string;
  /** Whether the other world has mod settings (ModConfig) to copy */
  hasModConfig: boolean;
}

/** POST /mods/copy-from (Story 32.4): the comparison's world and fingerprint, and the choice. */
export interface ModCopyRequest {
  from: string;
  fingerprint: string;
  /** The mods whose differences to copy; the others are left as they are */
  slugs: string[];
  /** Also copy the other world's mod settings (ModConfig) */
  copyModConfig: boolean;
}

/** A change a mod list copy made (Story 32.4). */
export interface ModCopyChange {
  slug: string;
  change: ModCopyChangeKind;
}

/** The change a mod list copy stopped at (Epic 32 ADR-4 decision 5). */
export interface ModCopyFailure {
  /** Null when copying the mod settings failed */
  slug: string | null;
  change: ModCopyChangeKind | null;
  code: string;
  message: string;
}

/** The answer of POST /mods/copy-from once the copy started (Story 32.4). */
export interface ModCopyResultData {
  /** The changes made, in order */
  copied: ModCopyChange[];
  /** The change that failed, after which nothing more was done; null when all succeeded */
  failed: ModCopyFailure | null;
  /** How many mod settings files were copied */
  modConfigFiles: number;
  pendingRestart: boolean;
}

// ===== Modpack Export Types (Story 34.5, on Story 34.1's API; Epic 34 ADR-2) =====

/** Which enabled mods a modpack lists: all, or those whose side is not Client. */
export type ModpackVariant = 'all' | 'server';

/** A mod as the pack lists it; `name` is the one written, or null without metadata. */
export interface ModpackExportedMod {
  slug: string;
  version: string;
  name: string | null;
}

/** An enabled mod the pack does not list, with its display name and source. */
export interface ModpackLeftOutMod {
  slug: string;
  version: string;
  name: string;
  source: ModSource;
}

/** A ModConfig file the export can include: `key` is its path relative to ModConfig. */
export interface ModpackConfigFile {
  key: string;
  /** Size in bytes */
  size: number;
}

/** A ModConfig `.json` file (or symlinked folder) the export cannot include, and why. */
export interface ModpackConfigFileSkipped {
  path: string;
  reason: string;
}

/** What `bookmark=true` would add, or why it cannot. */
export interface ModpackBookmarkStatus {
  available: boolean;
  /** The public_host setting; null while it is empty */
  host: string | null;
  name: string | null;
  port: number | null;
  reason: string | null;
}

/** GET /mods/modpack/preview-export?variant= (Story 34.1): what the export would hold. */
export interface ModpackExportPreview {
  variant: ModpackVariant;
  name: string;
  fileName: string;
  /** The installed base game version; null with no game server (the export answers 409) */
  gameVersion: string | null;
  mods: ModpackExportedMod[];
  /** The variant's mods that are not from the mod database: left out */
  leftOut: ModpackLeftOutMod[];
  /** Enabled mods the server variant does not take (side Client); empty for `all` */
  clientOnly: ModpackLeftOutMod[];
  configFiles: ModpackConfigFile[];
  configFilesSkipped: ModpackConfigFileSkipped[];
  configFilesTruncated: boolean;
  /** True for Admin only: config files can hold passwords or keys */
  canIncludeConfigs: boolean;
  bookmark: ModpackBookmarkStatus;
}

/** GET /mods/modpack's choices. */
export interface ModpackExportRequest {
  variant: ModpackVariant;
  /** ModConfig files to include, by key; Admin only */
  configs: string[];
  bookmark: boolean;
}

/** A downloaded modpack file. */
export interface ModpackDownload {
  blob: Blob;
  /** The name the server gives the file (Content-Disposition) */
  fileName: string;
  /** X-Modpack-Left-Out-Count: the variant's mods left out as not from the mod database */
  leftOutCount: number;
}

/**
 * Response from GET /api/v1alpha1/mods (list installed mods).
 */
export interface ModsListData {
  mods: ModInfo[];
  pendingRestart: boolean;
}

/**
 * Compatibility details for a mod version.
 */
export interface ModCompatibility {
  status: CompatibilityStatus;
  gameVersion: string | null;
  modVersion: string | null;
  message: string;
  /**
   * Most recent game version the evaluated mod ID's releases are tagged for, or null
   * when none of its tags is a version (Story 16.3, Epic 16 ADR-2).
   */
  latestSupportedGameVersion: string | null;
}

/** Compatibility of one release with the server's game version, as the API judged it. */
export interface ReleaseCompatibility {
  status: CompatibilityStatus;
  /** Why the release is not compatible; null when it is. */
  message: string | null;
}

/**
 * Individual release/version of a mod.
 * Story 10.6: Added for mod detail view.
 */
export interface ModRelease {
  version: string;
  filename: string;
  /** File ID for the download endpoint; null when the release has no downloadable file (Story 17.1). */
  fileId: number | null;
  downloads: number;
  gameVersions: string[];
  created: string;
  changelog: string | null;
  /** Mod ID inside this release; one database entry can ship several mod IDs. */
  modidstr: string;
  /** This release's own compatibility; `ModLookupData.compatibility` can be another release's. */
  compatibility: ReleaseCompatibility;
}

/**
 * One screenshot of a mod database entry (Story 18.1, Epic 18 ADR-1).
 */
export interface ModScreenshot {
  /** Full-size image on the mod database CDN. */
  imageUrl: string;
  /** The 55x60 thumbnail, or the image URL when the mod database gave no usable thumbnail. */
  thumbnailUrl: string;
  /** The uploaded file name; may be `''`. */
  filename: string;
}

/**
 * Mod lookup response from GET /api/v1alpha1/mods/lookup/{slug}.
 * Story 10.6: Extended to include full release data for detail views.
 *
 * VSS-brs: slug is always from modidstrs[0] (for API lookups), urlalias is
 * separate (for website URLs). These may differ for some mods.
 */
export interface ModLookupData {
  /** Mod identifier from modidstrs[0] - use this for API calls like /mods/lookup/{slug} */
  slug: string;
  /** URL alias for website links (mods.vintagestory.at/{urlalias}). May differ from slug. */
  urlalias: string | null;
  assetId: number;
  name: string;
  author: string;
  description: string | null;
  /**
   * The version an install without a named version picks for `installModId`: its
   * newest stable release with a downloadable file (Story 17.2, Epic 17 ADR-2).
   * Null when none of its releases has a file.
   */
  latestVersion: string | null;
  /**
   * The mod ID an install of the looked-up slug installs (Story 17.2): the slug when
   * a release carries it, otherwise the newest release's mod ID. May differ from `slug`.
   */
  installModId: string;
  downloads: number;
  follows: number;
  side: ModSide;
  /** Compatibility of one release, `modVersion`; not always the one an install picks. */
  compatibility: ModCompatibility;
  logoUrl: string | null;
  releases: ModRelease[];
  tags: string[];
  homepageUrl: string | null;
  sourceUrl: string | null;
  created: string | null;
  lastReleased: string | null;
  /** The entry's screenshots in mod database order; only https URLs on the mod database CDN. */
  screenshots: ModScreenshot[];
  /** `https://www.youtube-nocookie.com/embed/<id>` when the entry names a YouTube trailer, else null. */
  trailerUrl: string | null;
}

/**
 * Response from POST /api/v1alpha1/mods (install mod).
 */
export interface ModInstallData {
  slug: string;
  version: string;
  filename: string;
  compatibility: CompatibilityStatus;
  pendingRestart: boolean;
}

/**
 * Response from POST /api/v1alpha1/mods/{slug}/enable or disable.
 */
export interface ModEnableDisableData {
  slug: string;
  enabled: boolean;
  pendingRestart: boolean;
}

/**
 * Response from DELETE /api/v1alpha1/mods/{slug}.
 */
export interface ModRemoveData {
  slug: string;
  pendingRestart: boolean;
}

/** Why the manager does not use a file in the mods folder (Story 24.5, Epic 24 ADR-3). */
export type UnusedFileReason = 'leftover' | 'unreadable' | 'duplicate_mod_id';

/** A file in the mods folder the manager does not use (GET /mods/unused-files). */
export interface UnusedFile {
  name: string;
  sizeBytes: number;
  modifiedAt: string; // ISO 8601
  reason: UnusedFileReason;
  /** For `duplicate_mod_id`: the file the same mod is installed as */
  installedAs: string | null;
}

export interface UnusedFilesData {
  files: UnusedFile[];
}

export interface UnusedFileDeleteData {
  name: string;
  pendingRestart: boolean;
}

/** Result of POST /mods/rescan (Story 24.5, Epic 24 ADR-4). */
export interface ModRescanData {
  added: number;
  removed: number;
  skipped: number;
  pendingRestart: boolean;
}

// ===== Game Config Types =====

/**
 * Setting type values for game configuration.
 */
export type SettingType = 'string' | 'int' | 'bool' | 'float' | 'choice';

/**
 * Story 27.3: one value of a choice setting (WhitelistMode), with what it means.
 */
export interface SettingChoice {
  value: string;
  description: string;
}

/**
 * Individual game setting with metadata.
 */
export interface GameSetting {
  key: string;
  /**
   * Story 16.8: null when the setting has no value. Story 17.5: null also when the
   * value is a secret withheld from this key (`configured` is then present).
   */
  value: string | number | boolean | null;
  type: SettingType;
  liveUpdate: boolean;
  envManaged: boolean;
  requiresRestart?: boolean;
  /** Story 17.5: the value is a secret; only an Admin key receives it */
  secret?: boolean;
  /**
   * Story 17.5: present only when the value was withheld: whether the secret is set;
   * `value` is then null
   */
  configured?: boolean;
  /**
   * Story 17.6: the game's value when `value` is null; absent when unknown. Story 27.3:
   * a choice setting's default is one of its values.
   */
  default?: boolean | string;
  /** Story 27.3: a choice setting's values, with what each means */
  choices?: SettingChoice[];
  /** The VS_CFG_* variable that manages the setting, when `envManaged` */
  envVar?: string;
  /**
   * Story 25.3: for a setting the game keeps (EntitySpawning), where `value` came from:
   * reported since this start, the last value reported, or none yet
   */
  source?: 'game' | 'last_seen' | 'unknown';
  /** Story 25.3: when the game reported `value` (ISO 8601) */
  observedAt?: string;
}

/**
 * Response from GET /api/v1alpha1/config/game.
 */
export interface GameConfigData {
  settings: GameSetting[];
  sourceFile: string;
  lastModified: string; // ISO 8601
}

/**
 * How a path in serverconfig.json stands (Story 25.1, Epic 25 ADR-2 decision 2).
 * `not_installed` and `not_created_yet` are normal on a fresh install (values are not
 * camel-cased; only keys are).
 */
export type ServerConfigPathStatus =
  | 'ok'
  | 'missing'
  | 'not_a_directory'
  | 'not_a_file'
  | 'not_readable'
  | 'not_writable'
  | 'not_installed'
  | 'not_created_yet'
  | 'invalid';

/** One `ModPaths` entry, or the save file (Story 25.1). */
export interface ServerConfigPathEntry {
  /** As written in serverconfig.json; null for a null save location or invalid ModPaths */
  given: string | null;
  /** The path the game uses; null when it cannot be resolved */
  resolved: string | null;
  status: ServerConfigPathStatus;
  problem: boolean;
}

/** Response from GET /api/v1alpha1/config/game/paths (Story 25.1, FR346, FR347). */
export interface ServerConfigPathCheck {
  modPaths: ServerConfigPathEntry[];
  saveFile: ServerConfigPathEntry;
  /** The folder the manager installs mods into (Story 25.2) */
  managerModsFolder: string;
  managerModsFolderListed: boolean;
}

/**
 * Response from POST /api/v1alpha1/config/game/settings/{key}.
 */
export interface GameSettingUpdateData {
  key: string;
  /** Story 16.8: null when the setting has no value */
  value: string | number | boolean | null;
  method: 'console_command' | 'file_update';
  pendingRestart: boolean;
}

// ===== API Settings Types =====

/**
 * The value of an API setting. A list only for `scheduled_restart_times` (Story 22.6).
 */
export type ApiSettingValue = string | number | boolean | string[];

/**
 * API operational settings from GET /api/v1alpha1/config/api.
 */
export interface ApiSettingsData {
  settings: {
    autoStartServer: boolean;
    blockEnvManagedSettings: boolean;
    enforceEnvOnRestart: boolean;
    modListRefreshInterval: number;
    serverVersionsRefreshInterval: number;
    /** Story 22.5: seconds between metrics collections (0: off) */
    metricsCollectionInterval: number;
    /** Story 14.6: whether a mod update webhook is set; the URL is never returned */
    modUpdateWebhookConfigured: boolean;
    /** Story 22.6: daily `HH:MM` restart times in server time, sorted; `[]`: none */
    scheduledRestartTimes: string[];
    /** Story 22.6: newest backup files kept; 0: keep all */
    backupKeepCount: number;
    /** Story 23.7: earlier versions kept per config file (1 to 200) */
    configHistoryKeepCount: number;
    /** Story 23.7: days an earlier version is kept; 0: any age */
    configHistoryMaxAgeDays: number;
    /**
     * Story 34.1: the address players type to join, without a port; '' while not set. Used
     * only for the bookmark of an exported modpack (Story 34.5)
     */
    publicHost: string;
  };
}

/**
 * Response from setting the mod update webhook (Story 14.6). Reports only whether one
 * is configured; the URL is never returned.
 */
export interface ModUpdateWebhookUpdateData {
  key: string;
  configured: boolean;
}

/**
 * Response from POST /api/v1alpha1/config/api/settings/{key}.
 */
export interface ApiSettingUpdateData {
  key: string;
  value: ApiSettingValue;
}

// ===== Config File Types (Story 6.6, Story 9.7) =====

/**
 * Response from GET /api/v1alpha1/config/directories (list directories).
 * Story 9.7: Dynamic File Browser
 */
export interface ConfigDirectoryListData {
  directories: string[];
  /** Story 29.1: each name's modification time (ISO 8601); missing when unreadable */
  modified?: Record<string, string>;
}

/**
 * Response from GET /api/v1alpha1/config/files (list config files).
 */
export interface ConfigFileListData {
  files: string[];
  /** Story 29.1: each name's modification time (ISO 8601); missing when unreadable */
  modified?: Record<string, string>;
}

/**
 * Response from GET /api/v1alpha1/config/files/{filename} (read config file).
 */
/**
 * Why a config file did not parse, and where (Story 23.1).
 * `line` and `column` are 1-based, null when unknown.
 */
export interface ConfigParseError {
  message: string;
  line: number | null;
  column: number | null;
}

/** An earlier version of a config file (Story 23.7; API: Story 23.6). */
export interface ConfigRevision {
  id: string;
  /** ISO 8601, UTC */
  savedAt: string;
  savedBy: string;
  /** Bytes */
  size: number;
  sha256: string;
}

/** A config file's earlier versions, newest first (Story 23.7). */
export interface ConfigHistoryData {
  filename: string;
  revisions: ConfigRevision[];
}

/** One earlier version and its text (Story 23.7). */
export interface ConfigRevisionData {
  filename: string;
  revision: ConfigRevision;
  text: string;
}

/** A config file save's answer (Story 23.5). */
export interface ConfigFileSaveData {
  filename: string;
  /** The SHA-256 of the bytes written */
  version: string;
}

/** The answer of a text check (Story 23.5). */
export interface ConfigTextCheck {
  valid: boolean;
  parseError: ConfigParseError | null;
}

export interface ConfigFileContentData {
  filename: string;
  /** The parsed content, keys as in the file; `_raw`/`_parse_error` when it does not parse */
  content: unknown;
  /** Null when the file parsed (Story 23.1) */
  parseError: ConfigParseError | null;
  /** The file's text, with comments: Admin keys only (Story 23.1) */
  text?: string;
  /** The SHA-256 of the file's bytes: Admin keys only (Story 23.1) */
  version?: string;
}

// ===== Log Types =====

/**
 * Information about a single log file.
 */
export interface LogFileInfo {
  name: string;
  sizeBytes: number;
  modifiedAt: string; // ISO 8601
}

/**
 * Response from GET /api/v1alpha1/console/logs.
 */
export interface LogFilesData {
  files: LogFileInfo[];
  logsDir: string;
}

// ===== Mod Browse Types (Story 10.3) =====

/**
 * Sort options for the mod browse API.
 * Note: 'name' is client-side only (API doesn't support it yet - see polish backlog API-029)
 */
export type BrowseSortOption = 'downloads' | 'trending' | 'recent' | 'name';

/**
 * Mod type from the browse API.
 */
export type ModType = 'mod' | 'externaltool' | 'other';

/**
 * Mod side values from the browse API (lowercase version).
 * Note: Different from ModSide used for installed mods which uses capitalized values.
 */
export type BrowseModSide = 'client' | 'server' | 'both';

/**
 * Single mod from the browse API.
 * Note: API returns snake_case, apiClient transforms to camelCase.
 *
 * VSS-brs: slug is always from modidstrs[0] (for API lookups), urlalias is
 * separate (for website URLs). These may differ for some mods.
 */
export interface ModBrowseItem {
  /** Mod identifier from modidstrs[0] - use this for API calls like /mods/lookup/{slug} */
  slug: string;
  /**
   * Every mod ID of the mod database entry (the listing's modidstrs), in listing
   * order, each once; `slug` is the first when the entry has mod IDs (an entry with
   * none has `[]`, and `slug` falls back to its numeric ID). Used to recognize an
   * installed mod by any of them (Story 17.4).
   */
  modIds: string[];
  /** URL alias for website links (mods.vintagestory.at/{urlalias}). May differ from slug. */
  urlalias: string | null;
  assetId: number;
  name: string;
  author: string;
  summary: string | null;
  downloads: number;
  follows: number;
  trendingPoints: number;
  side: BrowseModSide;
  modType: ModType;
  logoUrl: string | null;
  tags: string[];
  lastReleased: string | null;
  /**
   * Whether at least one release of this entry is tagged for exactly the installed game
   * version (`ModBrowseData.gameVersion`); per entry, not per mod ID (Story 18.3). Not the
   * detail page's compatibility verdict, which judges the one release an install would
   * pick, so the two can differ. `null` when not known: no server installed, the version
   * has no tag in the mod database, the mod database failed with no earlier copy, or the
   * item has no numeric mod ID.
   */
  hasReleaseForGameVersion: boolean | null;
}

/**
 * Pagination metadata from browse API.
 */
export interface BrowsePaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

/**
 * Response data from GET /api/v1alpha1/mods/browse.
 */
export interface ModBrowseData {
  mods: ModBrowseItem[];
  pagination: BrowsePaginationMeta;
  /**
   * The installed game version the items' `hasReleaseForGameVersion` flags refer to,
   * without a "v" prefix (Story 18.3); a release tagged for it, not a compatibility
   * verdict. `null` exactly when the flags are `null`.
   */
  gameVersion: string | null;
}

/**
 * Response data from GET /api/v1alpha1/mods/gameversions.
 * Story VSS-vth: Game version filter for mod browser.
 */
export interface GameVersionsData {
  versions: string[];
}

/**
 * Response data from GET /api/v1alpha1/mods/tags.
 * VSS-y7u: Server-side filtering for mod browser.
 */
export interface ModTagsData {
  tags: string[];
}

/**
 * Filter criteria for client-side filtering.
 */
export interface ModFilters {
  side?: BrowseModSide;
  tags?: string[]; // Filter by any of these tags (OR logic)
  modType?: ModType;
  gameVersion?: string; // Filter by compatibility
}

/**
 * Parameters for browse API request.
 * VSS-y7u: All filters are now server-side for accurate pagination.
 */
export interface BrowseParams {
  page?: number;
  pageSize?: number;
  sort?: BrowseSortOption;
  search?: string; // Server-side search
  version?: string; // Server-side game version filter (VSS-vth)
  // VSS-y7u: Server-side filters (previously client-side)
  side?: BrowseModSide;
  modType?: ModType;
  tags?: string[]; // OR logic - mod must have at least one matching tag
  filters?: ModFilters; // Deprecated: kept for backwards compatibility
}

// ===== Version Types (Story 13.2) =====

/**
 * Channel options for VintageStory versions.
 */
export type VersionChannel = 'stable' | 'unstable';

/**
 * Version information from GET /api/v1alpha1/versions.
 * Story 13.2: Version Card Component
 *
 * Note: API returns snake_case, apiClient transforms to camelCase.
 */
export interface VersionInfo {
  version: string;
  filename: string;
  filesize: string; // Human-readable, e.g., "40.2 MB"
  md5: string;
  cdnUrl: string;
  localUrl: string;
  isLatest: boolean;
  channel: VersionChannel;
}

/**
 * Response from GET /api/v1alpha1/versions.
 */
export interface VersionListResponse {
  /** Story 33.5: always 'vanilla' here; `?build=stratum` answers StratumVersionListResponse */
  build: 'vanilla';
  versions: VersionInfo[];
  total: number;
  cached: boolean;
  cachedAt: string | null; // ISO 8601
}

/**
 * The server build: Vintage Story itself, or Stratum, its server-side fork (Epic 33).
 */
export type ServerBuild = 'vanilla' | 'stratum';

/**
 * One Stratum release from GET /api/v1alpha1/versions?build=stratum (Story 33.5).
 * `version` is Stratum's (`1.22.7-stratum.3`), `baseVersion` the Vintage Story version it
 * runs. A prerelease is on the unstable channel.
 */
export interface StratumVersionInfo {
  version: string;
  baseVersion: string;
  prerelease: boolean;
  publishedAt: string | null; // ISO 8601
  channel: VersionChannel;
  isLatest: boolean;
}

/**
 * Response from GET /api/v1alpha1/versions?build=stratum (Story 33.5): always from the
 * API's cache, so `cached` is true and `cachedAt` is when GitHub was last read.
 */
export interface StratumVersionListResponse {
  build: 'stratum';
  versions: StratumVersionInfo[];
  total: number;
  cached: boolean;
  cachedAt: string | null; // ISO 8601
}

/**
 * Response from GET /api/v1alpha1/versions/{version}.
 */
export interface VersionDetailResponse {
  version: VersionInfo;
  cached: boolean;
  cachedAt: string | null; // ISO 8601
}

// ===== Metrics Types (Story 12.4) =====

/**
 * Single metrics snapshot from GET /api/v1alpha1/metrics/current.
 * Story 12.4: Dashboard Stats Cards
 *
 * Note: API returns snake_case with serialization aliases, apiClient transforms to camelCase.
 * Game metrics and the players online are null if the game server is not running
 * (playersOnline: Story 22.1).
 */
export interface MetricsSnapshot {
  timestamp: string; // ISO 8601
  apiMemoryMb: number;
  apiCpuPercent: number;
  gameMemoryMb: number | null;
  gameCpuPercent: number | null;
  /** Players online while the game server runs; null otherwise (Story 22.1) */
  playersOnline: number | null;
}

/**
 * Response from GET /api/v1alpha1/metrics/history.
 */
export interface MetricsHistoryResponse {
  metrics: MetricsSnapshot[];
  count: number;
}

// ===== Debug Types (VSS-c9o) =====

/**
 * Response from GET /api/v1alpha1/debug.
 * VSS-c9o: Debug logging toggle
 */
export interface DebugStatusData {
  debugEnabled: boolean;
}

/**
 * Response from POST /api/v1alpha1/debug/enable or disable.
 */
export interface DebugToggleData {
  debugEnabled: boolean;
  changed: boolean;
}

// ============================================
// Mod updates and version changes (Epic 14)
// ============================================

/** Update state of an installed mod (Story 14.1). */
export type ModUpdateState = 'update_available' | 'up_to_date' | 'blocked' | 'unknown';

/** Why an installed mod's update state is unknown. */
export type ModUpdateUnknownReason =
  | 'not_checked'
  | 'not_in_database'
  | 'manual_install'
  | 'release_asset_not_matched'
  | 'installed_release_not_listed'
  | 'version_unparsable';

/** Update status of one installed mod from GET /mods/updates. */
export interface ModUpdateStatus {
  slug: string;
  name: string;
  installedVersion: string;
  status: ModUpdateState;
  offeredVersion: string | null;
  offeredCompatibility: CompatibilityStatus | null;
  offeredPrerelease: boolean | null;
  reason: ModUpdateUnknownReason | null;
  checkedAt: string | null;
  error: string | null;
}

/** Response data from GET /api/v1alpha1/mods/updates. */
export interface ModUpdatesData {
  gameVersion: string | null;
  /** When the last full check finished without failures. */
  checkedAt: string | null;
  updateCount: number;
  mods: ModUpdateStatus[];
}

/** Outcome of one update check. */
export interface ModUpdateCheckSummary {
  checked: number;
  failed: number;
  failedSlugs: string[];
}

/** Response data from POST /api/v1alpha1/mods/updates/check. */
export interface ModUpdateCheckData extends ModUpdatesData {
  check: ModUpdateCheckSummary;
}

/** Why a version change needs confirmation (409 MOD_CONFIRMATION_REQUIRED). */
export type VersionChangeReason = 'not_verified' | 'incompatible' | 'prerelease' | 'older';

/** Response data from PUT /api/v1alpha1/mods/{slug}/version. */
export interface ModVersionChangeData {
  slug: string;
  previousVersion: string;
  version: string;
  filename: string;
  /** Compatibility of the new version; null when nothing changed. */
  compatibility: CompatibilityStatus | null;
  changed: boolean;
  pendingRestart: boolean;
}

/** Outcome of update all for one mod (Story 14.4). */
export type ModUpdateAllOutcome = 'updated' | 'skipped' | 'failed';

/** One mod's result from POST /mods/updates/apply-all. */
export interface ModUpdateAllItem {
  slug: string;
  name: string;
  fromVersion: string;
  toVersion: string;
  outcome: ModUpdateAllOutcome;
  /** Why it was skipped, e.g. 'not_verified' */
  reasons: string[];
  error: string | null;
}

/** Response data from POST /api/v1alpha1/mods/updates/apply-all. */
export interface ModUpdateAllData {
  results: ModUpdateAllItem[];
  updated: number;
  skipped: number;
  failed: number;
  pendingRestart: boolean;
}

// ===== Player Access Types (Epic 27) =====

/** Story 27.2: a whitelist entry, as the game stored it. */
export interface WhitelistEntry {
  name: string;
  uid: string;
  /** The entry no longer lets the player join */
  expired: boolean;
}

/** Story 27.4: a ban. */
export interface BanEntry {
  name: string;
  uid: string;
  /** ISO 8601; null for a permanent ban */
  until: string | null;
  reason: string | null;
  /** The ban no longer applies */
  expired: boolean;
}

/** Story 27.5: a player who has joined the server. */
export interface KnownPlayer {
  name: string;
  uid: string;
  /** As the game writes it, `MM/dd/yyyy HH:mm` in the server's time */
  lastJoined: string;
  online: boolean;
  whitelisted: boolean;
  banned: boolean;
}

export interface PlayerListData<T> {
  entries: T[];
}

export interface KnownPlayersData {
  players: KnownPlayer[];
}

/** The answer to a whitelist or ban change. */
export interface PlayerChangeData<T> {
  name: string;
  /** False when the player was already in that state */
  changed: boolean;
  /** The entry the game's file shows afterwards; null once removed or while it lags */
  entry: T | null;
}

// ===== Player Records Types (Epic 30) =====

/** Story 30.1: one recorded session. Times are ISO 8601 UTC. */
export interface PlayerSession {
  joinedAt: string;
  /** Null while the player is online */
  leftAt: string | null;
}

/** Story 30.1: what the manager recorded about a player. */
export interface PlayerHistoryEntry {
  /** Null until the game lists the player in `playerdata.json` */
  uid: string | null;
  name: string;
  online: boolean;
  onlineSince: string | null;
  firstSeen: string;
  lastSeen: string;
  sessionCount: number;
  /** An open session counts up to the time of the answer */
  totalSeconds: number;
  /** The newest 20, newest first; single sessions are kept for a year */
  sessions: PlayerSession[];
}

export interface PlayerHistoryData {
  /** Null before anything was recorded */
  recordingSince: string | null;
  players: PlayerHistoryEntry[];
}

/** Story 30.2: an Admin's private note on a player. Plain text, several lines. */
export interface PlayerNote {
  uid: string;
  /** The player's name when the note was saved */
  name: string;
  text: string;
  updatedAt: string;
}

export interface PlayerNotesData {
  notes: PlayerNote[];
}

/** The answer to saving a note; null once removed. */
export interface PlayerNoteData {
  note: PlayerNote | null;
}

// ===== World Types (Epic 31) =====

/** Story 31.2: a world is `creating` in the background, then `ready` or `failed`. */
export type WorldState = 'creating' | 'ready' | 'failed';

/** How a world was made: the one found at the first start, or a new one (Story 31.3). */
export type WorldStartFrom = 'existing' | 'blank' | 'mods' | 'copy' | 'modpack';

/**
 * Story 34.4: a mod a world made from a modpack lacks: what one of its installed mods
 * declares in its modinfo.json `dependencies` and the world does not have enabled, as a
 * modpack import reports it (information only).
 */
export interface WorldMissingDependency {
  modid: string;
  /** As declared; '' or '*' is any version */
  version: string;
  /** The installed mod that declares it */
  requiredBy: string;
  status: 'missing' | 'disabled';
}

/** Story 31.2: one world, as `GET /worlds` lists it. Times are ISO 8601 UTC. */
export interface World {
  /** Never changes; `[a-z0-9][a-z0-9-]{0,31}` */
  id: string;
  /** 1 to 64 characters, unique ignoring case */
  name: string;
  active: boolean;
  primary: boolean;
  state: WorldState;
  /** A code when `failed` (`copy_failed`, `no_space`, ...), else null */
  error: string | null;
  /** Story 34.4: what failed, in a sentence naming the mod (a world from a modpack), or null */
  errorMessage: string | null;
  createdAt: string;
  /**
   * `worldId` is the source world for `mods` and `copy`, else null; `name` (Story 34.4) is
   * the modpack's name for `modpack`, else null
   */
  source: { startFrom: WorldStartFrom; worldId: string | null; name: string | null };
  /** Measured in the background; null until then */
  sizeBytes: number | null;
  sizeAt: string | null;
  /** Story 32.3: when the world was last reset; null if never */
  resetAt: string | null;
  /** Story 34.4: for a world made from a modpack, what its mods lack; null for other worlds */
  missingDependencies: WorldMissingDependency[] | null;
}

/** Story 31.2: the worlds; every change answers with this too. */
export interface WorldsData {
  /** The active world's id */
  active: string;
  /** The primary world's id */
  primary: string;
  worlds: World[];
}

/** Story 31.3: the answer to a create, with the new world's id. */
export interface WorldCreatedData extends WorldsData {
  worldId: string;
}

/**
 * Story 31.3: a new world. Each option belongs to some kinds only; the API refuses a
 * field of another kind, so send only the chosen kind's fields.
 */
export interface CreateWorldRequest {
  name: string;
  startFrom: 'blank' | 'mods' | 'copy' | 'modpack';
  /** mods and copy: the world to take the mods from or to copy */
  source?: string;
  /** blank, mods and modpack */
  seed?: string;
  /** mods only; the API defaults it to true */
  copyModConfig?: boolean;
  /** blank and mods: copy this world's whitelist, bans and roles */
  copyPlayersFrom?: string;
  /** blank and mods (Story 32.2): a play style code from the world options */
  playStyle?: string;
  /** blank and mods (Story 32.2): option code to value, keys as the game writes them */
  worldOptions?: WorldOptionValues;
  /** blank and mods (Story 33.1): the height, a multiple of 32 from 32 to 16384 */
  mapSizeY?: number;
  /**
   * modpack (Story 34.4): `JSON.parse` of the modpack file, sent as it is; `seed`,
   * `playStyle`, `worldOptions` and `mapSizeY` as for blank, never `copyPlayersFrom`
   */
  modpack?: Record<string, unknown>;
  /** modpack: the chosen mods of a preview against an empty world */
  mods?: ModpackChosenMod[];
  /** modpack: the chosen settings keys */
  settings?: string[];
}

/** Story 31.2: why a switch was refused (`WORLD_SWITCH_BLOCKED`, `details.reason`). */
export type WorldSwitchReason =
  | 'game_running'
  | 'lifecycle_busy'
  | 'install_running'
  | 'mod_operation'
  | 'world_creating'
  | 'world_not_ready'
  // Story 32.3: the world is being reset
  | 'world_resetting';

/** Story 32.3: the answer to a reset: the list, the world's id and where the old save went. */
export interface WorldResetData extends WorldsData {
  worldId: string;
  /** The old save's path in the world's data folder; null when deleted or there was none */
  oldSave: string | null;
}

/**
 * Story 32.3: a reset (`POST /worlds/{id}/reset`). `seed` left out keeps the world's seed,
 * null lets the game choose one, a string sets it.
 */
export interface ResetWorldRequest {
  seed?: string | null;
  playStyle?: string;
  worldOptions?: WorldOptionValues;
  /** Story 33.1: the new save's height, a multiple of 32 from 32 to 16384 */
  mapSizeY?: number;
  /** Default true: the old save moves into BackupSaves */
  keepOldSave?: boolean;
}

/** Story 32.3: why a reset was refused (`WORLD_RESET_BLOCKED`, `details.reason`). */
export type WorldResetReason =
  | 'game_running'
  | 'lifecycle_busy'
  | 'install_running'
  | 'world_creating'
  | 'world_not_ready'
  | 'creation_source'
  | 'mod_operation'
  | 'reset_running'
  | 'config_unreadable'
  | 'save_not_a_file'
  | 'backup_saves_not_a_folder'
  | 'config_not_savable';

// ===== World options (Epic 32, Story 32.1) =====

/** A value of a world option: a dropdown's as a string, a bool's as a boolean. */
export type WorldOptionValue = string | boolean;

/** Option code to value, keyed as the game writes them (not camelCased). */
export type WorldOptionValues = Record<string, WorldOptionValue>;

/** One play style of the installed game. */
export interface WorldPlayStyle {
  code: string;
  label: string;
  description: string | null;
  langCode: string | null;
  worldType: string | null;
  playListCode: string | null;
  mods: string[];
  listOrder: number;
  /** The play style's own option values, keyed as the game writes them */
  worldConfig: Record<string, unknown>;
}

/** One choice of a dropdown option. */
export interface WorldOptionChoice {
  value: string;
  label: string;
}

/** One world option. Only `dropdown` and `bool` exist in game 1.22.7. */
export interface WorldOption {
  code: string;
  label: string;
  description: string | null;
  category: string;
  dataType: string;
  /** As the game lists it: a string, `"true"`/`"false"` for a bool */
  default: string | null;
  values: WorldOptionChoice[] | null;
  onlyDuringWorldCreate: boolean;
}

/** One of the game's categories, with its options in the game's order. */
export interface WorldOptionCategory {
  code: string;
  label: string;
  options: WorldOption[];
}

/** What a world's serverconfig.json says now, for the forms to start from. */
export interface WorldValues {
  worldId: string;
  playStyle: string | null;
  playStyleLangCode: string | null;
  worldType: string | null;
  /** Keyed as the game writes them */
  worldConfiguration: Record<string, unknown> | null;
  /**
   * The height the world's next new save takes: `WorldConfig.MapSizeY` when set, else the
   * top-level `MapSizeY`; null when neither is (Story 33.1).
   */
  mapSizeY: number | null;
}

/**
 * `GET /world-options` (Story 32.1). `available` false comes with a `reason`. `world` is the
 * values of the world asked for with `?world=<id>`, null without it (Story 32.5).
 */
export interface WorldOptionsData {
  available: boolean;
  reason: string | null;
  gameVersion: string | null;
  playStyles: WorldPlayStyle[];
  categories: WorldOptionCategory[];
  primary: WorldValues;
  world: WorldValues | null;
}

// ===== Worldgen mods' recommended settings (Epic 33, Story 33.2) =====

/** A recommended setting the installed game would not take, left out of its entry. */
export interface IgnoredRecommendationSetting {
  /** `map_size_y` for the height, otherwise the option code */
  code: string;
  reason: string;
}

/** One worldgen mod's recommended world settings, checked against the installed game. */
export interface WorldgenRecommendation {
  modid: string;
  name: string;
  /** The mod page the recommendation was read from (http or https) */
  sourceUrl: string;
  /** The mod version the recommendation was checked against */
  checkedVersion: string;
  /** The recommended height; null when the mod recommends none, or it was ignored */
  mapSizeY: number | null;
  /** Option code to value, keyed as the game writes them (not camelCased) */
  worldOptions: WorldOptionValues;
  note: string | null;
  /** The manager's own file, or the operator's `worldgen-recommendations.json` */
  origin: 'shipped' | 'operator';
  /** The world's installed version of the mod; null without `?world` */
  installedVersion: string | null;
  /** Whether the mod is enabled in the world; null without `?world` */
  enabled: boolean | null;
  ignored: IgnoredRecommendationSetting[];
}

/** One mod's value for a setting on which a world's mods disagree. */
export interface RecommendationConflictValue {
  modid: string;
  name: string;
  /** A height, or an option value as the game writes it */
  value: number | WorldOptionValue;
}

/** A setting on which two or more of a world's mods disagree; the API picks none. */
export interface RecommendationConflict {
  /** `map_size_y` for the height, otherwise the option code */
  code: string;
  values: RecommendationConflictValue[];
}

/**
 * `GET /worldgen-recommendations` (Story 33.2). With `?world=<id>`, only that world's
 * installed mods' recommendations and their `conflicts`; without it, every recommendation
 * and no conflicts. `overrideError` says what is wrong with the operator's file.
 */
export interface WorldgenRecommendationsData {
  world: string | null;
  /** The installed game the entries were checked against */
  gameVersion: string | null;
  recommendations: WorldgenRecommendation[];
  conflicts: RecommendationConflict[];
  overrideError: string | null;
}

// ===== Modpack Import Types (Story 34.6, on Stories 34.2 to 34.4's API; Epic 34 ADR-3, ADR-4) =====

/** What a modpack is previewed against: the active world, or an empty one (a new world). */
export type ModpackPreviewTarget = 'active' | 'empty';

/**
 * What importing a pack's mod would do (Story 34.2): `added` (not installed), `version`
 * (installed at another version), `enabled` (installed at the pack's version, disabled),
 * `same` (nothing to do), `removed` (installed, not in the pack).
 */
export type ModpackModChange = 'added' | 'version' | 'enabled' | 'same' | 'removed';

/** `available`, `unavailable` (a substitute may be offered), `not-on-moddb`, `lookup-failed`. */
export type ModpackModdbStatus = 'available' | 'unavailable' | 'not-on-moddb' | 'lookup-failed';

/** The release offered when the pack's version is not published. */
export interface ModpackSubstitute {
  version: string;
  compatibility: CompatibilityStatus;
  direction: 'upgrade' | 'downgrade' | null;
}

/** The mod database's answer for an `added` or `version` row. */
export interface ModpackModdbLookup {
  status: ModpackModdbStatus;
  name: string | null;
  assetId: number | null;
  modId: string | null;
  /** The pack's release against the installed game version, when available */
  compatibility: CompatibilityStatus | null;
  substitute: ModpackSubstitute | null;
  message: string | null;
}

/** One mod of the preview: a pack mod, or an installed mod the pack does not list. */
export interface ModpackPreviewMod {
  /** The pack's spelling; the world's for `removed` */
  modid: string;
  name: string;
  change: ModpackModChange;
  /** Null for `removed` */
  packVersion: string | null;
  /** The installed copy; null for `added` */
  installed: ModCopySide | null;
  /** `version` only: upgrade, downgrade, or null when the versions cannot be ordered */
  direction: 'upgrade' | 'downgrade' | null;
  /** `added` and `version` only */
  moddb: ModpackModdbLookup | null;
  /** Whether the import can make this change */
  choosable: boolean;
  /** The starting choice (Epic 34 ADR-3 decision 3) */
  chosen: boolean;
  /** Why it cannot be chosen */
  blockedReason: string | null;
}

/** A later entry of a mod ID the pack lists twice: the first is used. */
export interface ModpackDuplicateMod {
  index: number;
  modid: string;
  version: string;
}

/** The file on disk a pack's settings file would overwrite. */
export interface ModpackDiskFile {
  sha256: string;
  size: number;
  /** Its text: for an Admin key only, a UTF-8 file of at most 2 MiB */
  text: string | null;
  textOmitted: 'monitor' | 'same' | 'too-large' | 'not-utf8' | null;
}

/** One of the pack's mod settings files (a ModConfig file). */
export interface ModpackPreviewSetting {
  /** The path under ModConfig, with `/` separators */
  key: string;
  status: 'new' | 'differs' | 'same' | 'blocked';
  sha256: string;
  /** False: the import refuses it */
  digestMatches: boolean;
  /** The pack text's UTF-8 bytes */
  size: number;
  /** Null for new, blocked or empty */
  disk: ModpackDiskFile | null;
  choosable: boolean;
  chosen: boolean;
  blockedReason: string | null;
}

/** A server bookmark of the pack: shown only. */
export interface ModpackServer {
  id: string;
  name: string;
  host: string;
  port: number;
  lastLaunched: number;
}

/** What RiftLauncher's reader dropped from the pack (Epic 34 ADR-1 decision 2). */
export interface ModpackReadReport {
  /** The pack's `servers` is not a list, so none was read */
  serversIgnored: boolean;
  droppedServers: { index: number; id: string | null; reason: string; message: string }[];
  droppedServerCount: number;
  /** Rows not read because 50 were already kept */
  serversPastLimit: number;
  /** Why the whole settings block was dropped, or null */
  settingsRefused: { reason: string; key: string | null; message: string } | null;
}

/** POST /mods/modpack/preview (Story 34.2; any role). */
export interface ModpackPreviewData {
  against: ModpackPreviewTarget;
  /** The active world's id; null against an empty world */
  world: string | null;
  pack: {
    name: string;
    gameVersion: string;
    modCount: number;
    serverCount: number;
    settingCount: number;
  };
  gameVersion: {
    pack: string;
    installed: string | null;
    comparison: 'same' | 'older' | 'newer' | 'unknown';
  };
  /** Sorted by mod ID ignoring case, the import's order */
  mods: ModpackPreviewMod[];
  duplicateMods: ModpackDuplicateMod[];
  /** Sorted by key; all start unchosen */
  settings: ModpackPreviewSetting[];
  servers: ModpackServer[];
  dropped: ModpackReadReport;
  /** What an import into the active world sends, so nothing changes if the list changed */
  fingerprint: string;
}

/** A chosen mod: `version` only when the preview offered a substitute. */
export interface ModpackChosenMod {
  modid: string;
  version?: string;
}

/**
 * POST /mods/modpack/import (Story 34.3; Admin). `pack` is `JSON.parse` of the file, sent as
 * it is (its keys are the file's, not the API's).
 */
export interface ModpackImportRequest {
  pack: Record<string, unknown>;
  fingerprint: string;
  mods: ModpackChosenMod[];
  settings: string[];
}

/** A change an import made, or the one it stopped at. */
export interface ModpackImportStep {
  modid: string;
  change: ModpackModChange;
  /** The release installed; null for enabling and removing */
  version: string | null;
}

/**
 * A mod a release the import installed or changed declares in its modinfo.json and the
 * world does not have enabled (information only; nothing is resolved).
 */
export interface ModpackMissingDependency {
  modid: string;
  /** As declared; '' or '*' is any version */
  version: string;
  requiredBy: string;
  status: 'missing' | 'disabled';
}

/** The answer of POST /mods/modpack/import once changes started (Story 34.3). */
export interface ModpackImportResultData {
  done: ModpackImportStep[];
  failed: (ModpackImportStep & { code: string; message: string }) | null;
  notTried: ModpackImportStep[];
  settings: {
    written: string[];
    unchanged: string[];
    failed: { key: string; message: string } | null;
    notTried: string[];
    /** Where overwritten files were copied first, e.g. ModConfig/.modpack-backup-…; null if none */
    backupFolder: string | null;
  };
  pendingRestart: boolean;
  missingDependencies: ModpackMissingDependency[];
}
