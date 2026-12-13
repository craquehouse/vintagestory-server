# VintageStory Server Installation

_Reference documentation for AI agents implementing server installation (Epic 3, Story 3.1)._

**Source:** Patterns extracted from [quartzar/vintage-story-server](https://github.com/quartzar/vintage-story-server)

---

## Version API

VintageStory provides JSON APIs to discover available versions:

### Endpoints

| Channel | URL |
|---------|-----|
| Stable | `https://api.vintagestory.at/stable.json` |
| Unstable | `https://api.vintagestory.at/unstable.json` |

### Response Structure

```json
{
  "1.21.6": {
    "linuxserver": {
      "filename": "vs_server_linux-x64_1.21.6.tar.gz",
      "filesize": "40.2 MB",
      "md5": "checksum_here",
      "urls": {
        "cdn": "https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.21.6.tar.gz",
        "local": "https://vintagestory.at/api/gamefiles/stable/vs_server_linux-x64_1.21.6.tar.gz"
      },
      "latest": true
    },
    "windowsserver": { ... },
    "windows": { ... },
    "linux": { ... },
    "mac": { ... }
  },
  "1.21.5": { ... }
}
```

### Key Fields

| Field | Description |
|-------|-------------|
| `filename` | Archive filename |
| `filesize` | Human-readable size (e.g., "40.2 MB") |
| `md5` | MD5 checksum for verification |
| `urls.cdn` | Primary CDN download URL |
| `urls.local` | Fallback download URL |
| `latest` | Boolean flag on newest version |

### Getting Latest Version

```python
import httpx

async def get_latest_stable_version() -> str:
    """Fetch latest stable server version."""
    async with httpx.AsyncClient() as client:
        resp = await client.get("https://api.vintagestory.at/stable.json")
        versions = resp.json()
        # Keys are version strings, first key is latest
        return next(iter(versions.keys()))
```

**Note:** Version keys are ordered newest-first, so `keys()[0]` is the latest.

---

## Download URLs

### URL Pattern

```
https://cdn.vintagestory.at/gamefiles/{channel}/vs_server_linux-x64_{version}.tar.gz
```

| Channel | Base URL |
|---------|----------|
| Stable | `https://cdn.vintagestory.at/gamefiles/stable/` |
| Unstable | `https://cdn.vintagestory.at/gamefiles/unstable/` |

### Platform Variants

| Platform | Filename Pattern |
|----------|------------------|
| Linux Server | `vs_server_linux-x64_{version}.tar.gz` |
| Windows Server | `vs_server_win-x64_{version}.zip` |

### Example URLs

```
# Stable server v1.21.6
https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.21.6.tar.gz

# Unstable server v1.22.0-pre.1
https://cdn.vintagestory.at/gamefiles/unstable/vs_server_linux-x64_1.22.0-pre.1.tar.gz
```

---

## Installation Process

### 1. Check URL Availability

Before downloading, verify the version exists in the channel:

```python
async def check_version_available(version: str, channel: str = "stable") -> bool:
    """Check if version exists in channel without downloading."""
    url = f"https://cdn.vintagestory.at/gamefiles/{channel}/vs_server_linux-x64_{version}.tar.gz"
    async with httpx.AsyncClient() as client:
        resp = await client.head(url)
        return resp.status_code == 200
```

### 2. Download with Fallback

Try stable channel first, fall back to unstable:

```python
async def download_server(version: str, dest_dir: Path) -> Path:
    """Download server tarball with channel fallback."""
    channels = ["stable", "unstable"]

    for channel in channels:
        url = f"https://cdn.vintagestory.at/gamefiles/{channel}/vs_server_linux-x64_{version}.tar.gz"
        async with httpx.AsyncClient() as client:
            resp = await client.head(url)
            if resp.status_code == 200:
                # Download the file
                resp = await client.get(url)
                tarball = dest_dir / f"vs_server_linux-x64_{version}.tar.gz"
                tarball.write_bytes(resp.content)
                return tarball

    raise ValueError(f"Version {version} not found in any channel")
```

### 3. Extract Tarball

```python
import tarfile

def extract_server(tarball: Path, dest_dir: Path) -> None:
    """Extract server tarball."""
    with tarfile.open(tarball, "r:gz") as tar:
        tar.extractall(dest_dir)
    tarball.unlink()  # Remove tarball after extraction
```

### 4. Verify Installation

Check for key files after extraction:

```python
def verify_installation(server_dir: Path) -> bool:
    """Verify server files exist."""
    required_files = [
        "VintagestoryServer.dll",
        "VintagestoryLib.dll",
    ]
    return all((server_dir / f).exists() for f in required_files)
```

---

## Server Execution

### Command Line

```bash
dotnet VintagestoryServer.dll --dataPath /path/to/data
```

### Key Arguments

| Argument | Description |
|----------|-------------|
| `--dataPath` | Directory for world data, configs, mods |
| `--port` | Server port (default: 42420) |
| `--ip` | Bind IP address |

### Default Port

- **Game port:** 42420 (UDP/TCP)

---

## Version Tracking

Track installed version for update detection:

```python
def save_installed_version(server_dir: Path, version: str) -> None:
    """Record installed version for future comparison."""
    (server_dir / "current_version").write_text(version)

def get_installed_version(server_dir: Path) -> str | None:
    """Get currently installed version, if any."""
    version_file = server_dir / "current_version"
    if version_file.exists():
        return version_file.read_text().strip()
    return None
```

---

## Implementation Notes for Epic 3

### Story 3.1: Server Installation Service

**Key implementation points:**

1. **Version Discovery**
   - Fetch from `api.vintagestory.at/stable.json`
   - Parse JSON to get version list and metadata
   - Cache version list with reasonable TTL

2. **Download Logic**
   - Try stable channel first, fallback to unstable
   - Verify MD5 checksum after download
   - Use streaming download for large files (~40MB)
   - Report progress during download

3. **Installation State**
   - Track: `not_installed`, `downloading`, `extracting`, `installed`, `error`
   - Persist installed version in `current_version` file
   - Store installation path in config

4. **Error Handling**
   - Network timeouts during download
   - Invalid/corrupted tarball (MD5 mismatch)
   - Disk space issues during extraction
   - Missing .NET runtime

5. **Security Considerations**
   - Verify MD5 checksum matches API metadata
   - Don't expose download URLs in logs (contains version info)
   - Run server as non-root user (per Docker best practices)

---

## Reference Implementation

See [quartzar/vintage-story-server](https://github.com/quartzar/vintage-story-server) for working Docker implementation:

- `scripts/download_server.sh` - Download with channel fallback
- `scripts/check_and_start.sh` - Version check and server launch
- `Dockerfile` - Container configuration with .NET runtime

---

---

## Additional Implementation Notes (Epic 13)

_These notes were added based on learnings from Story 13.1 implementation._

### Metadata Limitations

The VintageStory version API is purely for download discovery. It does **not** provide:

- ❌ **Release date** - No timestamp of when version was released
- ❌ **Changelog/release notes** - No description of changes
- ❌ **Release title/description** - No human-readable summary
- ❌ **Dependencies/requirements** - No .NET version or system requirements

**UI Implication:** The version browser cannot show "Released X days ago" or changelog content. Display should focus on version numbers, channel (stable/unstable), and installed status.

### Version Ordering

> **Important:** Version keys in the JSON response are **not guaranteed** to be in any particular order.

To find the latest version:

1. Look for the version with `"latest": true` flag
2. Do NOT rely on dictionary iteration order

```python
# CORRECT: Use latest flag
def find_latest(versions: dict) -> str:
    for version, data in versions.items():
        if data.get("linuxserver", {}).get("latest"):
            return version
    return next(iter(versions.keys()))  # fallback

# WRONG: Assume first key is latest
latest = next(iter(versions.keys()))  # Order not guaranteed!
```

### Cache Architecture Pattern

From Story 13.1, the recommended caching pattern for version data:

```text
LatestVersionsCache (singleton)
├── _versions: LatestVersions
│   ├── stable_version: str | None (latest only)
│   └── unstable_version: str | None (latest only)
├── _version_lists: dict[channel, list[VersionInfo]]
│   ├── "stable": [...all stable versions...]
│   └── "unstable": [...all unstable versions...]
└── _cached_at: datetime | None
```

**Why dual storage:**

- `_versions` → Quick access for status page ("update available" check)
- `_version_lists` → Full data for version browser UI

**Cache population:** Background job fetches periodically (versions change infrequently).

### Cache TTL Strategy

Version data is cached via background job refresh, not explicit TTL expiration:

| Setting | Default | Description |
|---------|---------|-------------|
| `server_versions_refresh_interval` | 86400 (24h) | Seconds between version checks |

**Why background refresh (not explicit TTL):**

- VintageStory releases are infrequent (weeks/months between versions)
- 24-hour refresh is sufficient for update detection
- Background job isolates API failures from user requests
- Cache persists across API outages

**24-hour default justification:**

- VintageStory stable releases occur ~4-8 weeks apart
- Unstable/pre-releases are more frequent but still days apart
- 24h provides timely update detection without excessive API calls
- Setting is configurable via `VS_SERVER_VERSIONS_REFRESH_INTERVAL` env var
- Set to 0 to disable automatic refresh (manual refresh only)
- For development/testing: reduce to 300 (5 min) for faster feedback

### Cache Fallback Behavior

When the VintageStory API is unavailable:

1. **API returns cached data** with `cached: true` indicator
2. **Frontend knows data freshness** via `cached_at` timestamp
3. **Stale cache preserved** - job failures don't wipe existing data
4. **503 only when no cache** - If API fails AND cache is empty, return 503

```python
# Fallback logic in versions router
try:
    versions = await fetch_from_api()
    is_cached = False
except httpx.HTTPError:
    if cache.has_cached_versions():
        versions = cache.get_all_versions()
        is_cached = True  # Signal stale data to frontend
    else:
        raise HTTPException(503, "API unavailable and no cached data")
```

## How the manager installs, and recovers an interrupted install

`ServerService.install_server` works in `<data>/.server-staging-XXXX/`:

1. download the archive, check its MD5, unpack it to `server/` and check the required files
2. write the version into `server/.vsmanager-version` (the marker): from here on the files are known to be complete, and which version they are
3. rename `<data>/server` to `backup/`, then `server/` to `<data>/server`
4. write `vsmanager/current_version`
5. rename the staging directory to `.server-discard-XXXX` and delete it

`install_recovery.recover_interrupted_install` runs first in the API's lifespan. It does nothing unless a staging directory is left over. Then:

| Found | Result |
|-------|--------|
| The live server is complete and has a marker | It stays; `current_version` is corrected to the marker |
| The live server is complete, without a marker, and no server was moved to a `backup/` after `current_version` was written | It stays |
| Otherwise, a complete `backup/` whose version is certain | It is put back |
| Otherwise, a complete `server/` with a marker | It is put in place |
| None of these | Nothing is moved or deleted; `install_recovery_incomplete` is logged |

A `backup/` without a marker comes from a manager up to 0.3.0-rc.1. `current_version` is its version only if it was written before the staging directory last changed, and only for the first server moved away after that.

Leftovers are deleted only with a working server in place: by the recovery, or after the next successful install. A failed install deletes its own staging directory, unless the previous server is still in `backup/`.

A download may take any time while data arrives; it fails after `DOWNLOAD_STALL_SECONDS` without any. `install_errors.install_failure_reason` turns an exception into the text shown to users, without paths.

---

_Last updated: 2026-01-12 (Epic 13 Technical Preparation - Story 13.0)_
