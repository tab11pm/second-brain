# Working Second Brain Application

> **Execution:** Controller plans, briefs and reviews; Luna 6 implements and performs routine checks. Continue autonomously until the application actually serves the user's workflow. Do not commit, create branches, or install dependencies without an established need and authorization.

**Goal:** A packaged application that discovers real Codex/Claude Code sessions, imports explicitly selected projects, generates grounded cards with a configured provider, searches offline with SQLite FTS5, serves read-only MCP tools, supports local plugins and safely backs up/restores data.

**Requirements:** `SPEC.md`, especially §§5, 7, 11, 13–15; existing Stage 2 research. Existing S2-2a implementation is an intermediate foundation, not product completion. Preserve its uncommitted changes and user-owned untracked files.

## Runtime Deliverables

- [x] Real read-only filesystem adapter; actual default roots and manual roots; production Codex and Claude Code formats; Unicode incremental append/truncate behavior; parser diagnostics.
- [x] Discovery and onboarding list real projects; nothing imported before explicit selection; source sync repeats without duplicates and continues automatically.
- [x] Working provider configuration/test/generation, masking, evidence references, retries and queue controls over real imported content.
- [x] Persistent transactional FTS5/BM25 index, literal queries, filters, freshness, actual/superseded records, highlights, pagination and deletion consistency.
- [x] Consistent SQLite snapshots, validated restore with pre-restore safety copy, cancellation/pause, settings retention and no keys/executable plugin code in backups.
- [x] Real packaged MCP bridge sharing the running host, private local transport, read-only tools, usable client configuration and actionable unavailable errors.
- [x] Built-in dashboard enabled/disabled via normal plugin lifecycle; local connector/UI plugin installation with trust/compatibility checks and documented prebuilt module loading.
- [x] Russian UI contains functioning actions rather than unavailable placeholders; real file import completes through UI without pre-seeded database/project data.
- [x] Packaged Linux executable/AppImage tested with fixture directories, local HTTP model service and actual MCP transport; no dependence on the Vite dev server.
- [x] Types, lint, core/component/contract tests, browser demo e2e and production Electron e2e pass. Record supported platform evidence; do not claim untested Windows acceptance.

## Delivery Evidence And Limits

- Controller independently passes both final Linux artifacts through fresh Codex-file import, local HTTP card generation, FTS search, the actual MCP command, graceful process exit and restart persistence. Logs: `/tmp/sb-delivery-unpacked.log`, `/tmp/sb-delivery-appimage.log`.
- Final checks: 515 unit/component/contract tests, 18 production Electron scenarios, two browser scenarios, forced workspace types and full lint pass. The opt-in search benchmark was separately executed and documented.
- Native SQLite restore and external plugin install/update/recovery pass in built Electron; packaged ASAR runtime bytes match that tested build. Actual AppImage native save and file selection were exercised, but the native restore confirmation could not be activated by available automation and the subsequent native plugin phase was not reached. These packaged-native steps are not claimed as passed; the unfinished optional automation was removed rather than weakening checks or adding product backdoors.
- Linux x64 is the delivered target. Windows and live cloud-provider acceptance remain unverified; plugins remain explicitly trusted, unsandboxed code. No user history or real provider credentials were used for acceptance.

## Implementation Lanes

1. `/root/sqlite_integration`: real FS, production connectors, runtime builtins, host startup/sync, bundled-plugin upgrades and import integration tests.
2. `/root/sqlite_storage`: production FTS/search, migrations, snapshot/restore capabilities, core ports and Data UI.
3. `/root/sqlite_acceptance`: MCP socket/server/stdio bridge, main/preload/bridge contracts, packaged client config, dashboard UI and shell snapshot dialogs.
4. Next available Luna lane: external plugin installation and prebuilt UI loading, then packaged end-to-end acceptance and docs. Do not defer required product features merely because the first three lanes finish.

## Integration Contracts

- Keep `packages/core` independent of Electron, Node, React and SQLite; optional repository/dependency capabilities may provide production search and snapshot operations while memory/demo retain their existing implementations.
- Native dialogs and user-selected filesystem paths live in main; database operations live in core-host. Snapshot control requests are separate from read-only MCP tools.
- Main/bridge/protocol owner coordinates with host and storage owners before changing shared interfaces. Maintain one database owner per profile.
- Browser demo stays functional and clearly marked. Production UI must not import `src/demo` runtime modules.
- Real history files are read-only; tests use anonymized files/temp source directories, never print personal message contents or secrets.

## Controller Gates

- Inspect actual diffs and error paths; verify each lane against its real callers and persisted-profile upgrade behavior.
- Verify app behavior through import, search, source provenance, local model generation, restart, backup restore, plugin lifecycle and MCP using the packaged artifact.
- Test unexpected model responses, partial/malformed session lines, invalid backup files, unavailable host and unsupported plugin API.
- Run search quality/performance checks matching SPEC scope and publish measured limits rather than guesses.
- Deliver an executable artifact and concrete run command only after evidence supports functional readiness. An unrun manual test is not a passed acceptance gate.
