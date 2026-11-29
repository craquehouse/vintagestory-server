# Story 27.3: The Whitelist Mode Can Be Read and Set

Status: review

<!-- Implements FR374, Epic 27 ADR-6. Bead: VSS-msrt.2 (API-104), closes with this story after merge. Branch story/27-3-the-whitelist-mode-can-be-read-and-set from main; the PR targets main. API and web. -->

## Story

As an **administrator**,
I want **to see and set whether the whitelist is enforced**,
so that **the list I manage actually applies**.

## Acceptance Criteria

1. **Given** `GET /config/game`, **then** `WhitelistMode` is a choice setting `default`, `off` or `on`, read from the file's `0`, `1`, `2`, with what each means for joining *(FR374; ADR-6)*
2. **Given** an Admin and a running game, **when** it is set, **then** `/serverconfig whitelistmode <value>` is sent and the reply is awaited; **given** the game is stopped, **then** the file is written and applies at the next start
3. **Given** `VS_CFG_WHITELIST_MODE` (a number or `default`, `off`, `on`), **then** the setting is env-managed and an update is 400 `SETTING_ENV_MANAGED`
4. **Given** the Game Server Settings page, **then** the mode shows with the other live settings as a choice
5. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: The API (AC: 1-3)
  - [x] 1.1: `ValueType` `choice`, `ServerSetting.choices` (word to stored number, with a description) and `reply` (the game's confirmation); `WhitelistMode` in `LIVE_SETTINGS`
  - [x] 1.2: Reading maps the stored number to the word (an unknown number reads as no value); the response lists the choices with their meaning
  - [x] 1.3: Validation takes a listed word (any letter case); the console path sends the word and waits for `WhitelistMode set to …` through the shared watcher (after the command's echo); the file path writes the number
  - [x] 1.4: `VS_CFG_WHITELIST_MODE` accepts `default`, `off`, `on` or `0`, `1`, `2`
  - [x] 1.5: Tests
  - [x] 1.6: Commit `feat(story-27.3/task-1): read and set the whitelist mode`
- [x] Task 2: The web (AC: 4)
  - [x] 2.1: `SettingType` `choice`, `GameSetting.choices`; `SettingField` renders a choice as a select that saves on change, with the chosen value's meaning
  - [x] 2.2: Whitelist Mode in the Player Settings group
  - [x] 2.3: Tests
  - [x] 2.4: Commit `feat(story-27.3/task-2): set the whitelist mode on the settings page`
- [x] Task 3: Validate and review (AC: 5)

## Dev Notes

- Replies recorded on 1.22.7 (ADR-2): `WhitelistMode set to Off` (`On`, `Default`); the game refuses numbers (`Invalid word, not in word range [on, off, default]`); the file then holds `1`, `2`, `0`. `/whitelist on|off` typed in the console also changes it.
- Live settings other than Entity Spawning are sent without waiting for a reply today (`_execute_console_command`, `services/game_config.py`); this one waits, through `ServerService.console_replies` (Story 27.1).
- Meaning (ADR-6 decision 4): `default` is on for a dedicated server.

### References

- `epics.md` "Story 27.3"; `architecture/epic-27-player-whitelist.md` ADR-2, ADR-6

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-11-29): exit 0; API 4518 passed, web 4008 passed; Pyright 0/0; lints green.

### Implementation decisions

- `ServerSetting` gains `choices` (`SettingChoice`: the word, the stored number, the meaning) and `reply` (the game's confirmation, with a `value` group). Only a setting with `reply` waits; the other live settings are still sent without waiting.
- A change with a `reply` needs the game ready (`ServerService.game_ready`): while it is still starting, 409 `SETTING_NEEDS_RUNNING_SERVER`, since an unready game may not answer. The result's value is the one the game confirmed.
- Reading maps the stored number to its word; a missing or unknown value is null, with `default` "default" (the setting's default, as Story 17.6's are for booleans). The meaning is in `choices` on the response (ADR-6 decision 4).
- `VS_CFG_WHITELIST_MODE` has its own env type `whitelist_mode` (words or numbers to the stored number).
- Web: `SettingField` renders `choice` as the Radix select, saving on change and going back on a failed save (as a switch does), with the chosen value's meaning below it.

### Completion Notes List

- Throwaway container `vss-273-mode` (image from this branch, the dev stack's 1.22.7 install copied into a fresh data dir, 2026-11-29; removed with its image): running, `off` answered `console_command` and the game wrote `1`; `bogus` 422; `/whitelist on` typed in the console read back as `on`; stopped, `default` wrote `0` (`file_update`). With `VS_CFG_WHITELIST_MODE=on` and an existing `serverconfig.json`, the setting was env-managed (400 on change) and the file kept its value: env vars apply when the file is first created (existing behaviour, `ConfigInitService.needs_initialization`); a unit test covers a first start.

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **approve**, low findings only. What was done:

- **L1** With no value in the file the select shows Default, and picking Default again writes nothing. Kept: the game treats a missing value as default, so the shown state is what applies.
- **L2** A change while the game is stopping is written to the file and can be lost to the game's exit save. Kept: the same window exists for every live setting (pre-existing); not filed, since stopping takes about a second and the Players page refreshes the value.
- **L3** Untested reply branches. Added: the game stopping mid-wait (502), a send that fails (500), and the confirmed value differing from the one sent.
- **L4** The update route's docstring named only Entity Spawning for 409 and 502. Fixed.
- **L5** The settings description names the Players page, which Story 27.6 adds. Kept: the stories merge in a row, before the next release.

### File List

- `api/src/vintagestory_api/services/game_config.py`
- `api/src/vintagestory_api/services/config_init.py`
- `api/src/vintagestory_api/services/config_init_service.py`
- `api/tests/test_whitelist_mode_setting.py` (new)
- `api/tests/test_game_config.py`, `api/tests/test_routers_config.py`, `api/tests/test_config_init.py`
- `web/src/api/types.ts`
- `web/src/components/SettingField.tsx`
- `web/src/components/SettingField.choice.test.tsx` (new)
- `web/src/features/game-server/GameConfigPanel.tsx`
- `web/src/features/game-server/GameConfigPanel.test.tsx`
- `README.md`
