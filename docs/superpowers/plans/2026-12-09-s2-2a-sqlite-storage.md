# S2-2a SQLite Storage Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development. The controller reviews and briefs; Luna 6 implements and runs routine checks. Do not commit or create branches.

**Goal:** Persist core data across Electron restarts and leave a runnable build for user testing.

**Architecture:** Keep `Repository` unchanged and implement it with `node:sqlite` inside core-host. Main supplies the profile data directory and forwards sanitized startup failures to the existing renderer dialog. Browser demo stays on IndexedDB.

**Tech Stack:** Existing TypeScript, node:sqlite, Vitest, Electron 45.3.1, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-27-s2-2a-sqlite-storage-design.md` is authoritative. The older untracked S2-2 design includes deferred work and is not the scope.

## Global Constraints

- No dependencies, FTS5, SQL search, new backup format, or changes to core business logic.
- Database: `<userData>/data/second-brain.db`; create `data` with mode 0700, database/backups private to the user.
- WAL and synchronous FULL. Serialize reads, writes, dumps and replacements on one connection; rollback failed callbacks.
- Reject corrupt/newer schemas without modifying their files; back up existing databases before migration.
- Keep user changes and existing untracked files. Work on the existing feature branch in the shared checkout.
- User authorized autonomous implementation choices. Stop at a verified runnable build; the user performs interactive packaged-app acceptance.

## Review Focus

- Preserve bytes when refusing newer/corrupt databases; validate before mutating journal configuration.
- Match strict equality for boolean, number, string, null and missing JSON fields; reject unsafe field identifiers.
- A failed queued transaction must not poison later operations; read snapshots must not expose uncommitted writes.
- Close SQLite after core disposal and also on failed initialization; propagate fatal messages before host exit.
- Persistence e2e must really restart the process and complete onboarding through UI without helper pre-seeding.

## Task 1: Repository and migrations

**Files:** `apps/core-host/src/storage/{sqlite-repository,migrations}.ts` and tests; `packages/core/src/testing/repository-contract.ts`; optionally expose existing `fileStamp` from `packages/core/src/index.ts`.

**Interfaces:** `openDatabase(path: string, options?: { migrations?: readonly string[]; now?: () => Date }): DatabaseSync`; `createSqliteRepository(database: DatabaseSync): Repository`. Export `MIGRATIONS` and use `SbError` codes `db_corrupt`, `db_schema_newer`, `db_backup_failed`, `db_open_failed`.

- [x] Add storage/contract tests for CRUD, copies, equality, rollback, queue recovery, read isolation and replacement atomicity.
- [x] Implement 13 JSON tables and expression indexes from design §2, with parameterized values and whitelisted identifiers.
- [x] Test fresh/reopened databases, migration backups, failed backup, rollback, unknown versions and corruption with byte preservation.
- [x] Implement open/validate/migrate and version-only logging; preserve original errors safely and close failed opens.
- [x] Run focused Vitest storage and repository-contract tests and report results.

## Task 2: Host, shell and fatal errors

**Files:** `apps/core-host/src/{host,protocol,bridge}.ts`, host tests; `apps/desktop/electron/main.ts`; `apps/desktop/src/app/layout/HostStopped.tsx` and tests; `apps/desktop/src/app/i18n/ru.ts`; necessary protocol fixtures.

**Interfaces:** Consume Task 1 functions. Add required `dataDir` to init; extend the injected `makeCore` signature to receive it. Fatal host message carries only a stable database code. Main adds the locally constructed database path when forwarding state to renderer.

- [x] Test default host persistence across reopen and sanitized failure delivery; update existing injected-host fixtures.
- [x] Open SQLite in default host, dispose core before closing connection, close on initialization failure/shutdown races.
- [x] Forward database fatal state without overwriting it on exit; show Russian recovery text and path in an accessible dialog.
- [x] Remove stale claims that restarting loses all data; keep generic crash restart working.
- [x] Run focused host/dialog tests and typecheck.

## Task 3: Persistence acceptance and launch instructions

**Files:** `e2e-electron/electron-app.ts`, new persistence/failure specs, `scripts/outside/s2-2a-check.sh`, `README.md`, `SPEC.md`.

- [x] Add optional fresh-onboarding launch mode to test helper without changing existing defaults.
- [x] Test saving provider settings, quitting, restarting same profile, retained fields, completed wizard, private data directory, and fatal errors for corrupt/newer files.
- [x] Add a short isolated-profile packaged-app check: no keyring access, no real profile writes, wait for version-only database log on both launches, ask user to inspect retained settings.
- [x] Update SPEC per design §8 and README with actual stage, Electron commands and manual check.
- [x] Run relevant e2e and shell syntax checks.

## Task 4: Controller review and release gate

- [x] Inspect each task's actual diff against the design and review focus; ask Luna to correct findings.
- [x] Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run e2e`, `npm run e2e:electron`, `npm run package:linux`.
- [x] Read the complete outside-check script before handoff; inspect packaged runtime where environment permits.
- [x] Prepare runnable artifact/commands and explicitly identify remaining interactive acceptance. Do not claim the design's user-run manual gate passed.

## Verified Handoff

2026-12-09: typecheck and lint pass; 456 Vitest tests, 2 browser e2e and 16 Electron e2e pass. Linux unpacked executable and AppImage built successfully. Packaged headless smoke with a temporary profile logged `database: opened v1` and created data mode 0700 / database mode 0600. This smoke used test-only `--no-sandbox`; interactive packaged acceptance with the normal sandbox remains user-run via `scripts/outside/s2-2a-check.sh`. The user's requested stopping point is a runnable, testable project; the full design's interactive acceptance gate is not claimed complete.
