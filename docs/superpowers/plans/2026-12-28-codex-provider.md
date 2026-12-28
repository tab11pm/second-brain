# Codex Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cards are created by the installed Codex CLI on the user's ChatGPT subscription, selectable next to the existing API-key provider.

**Architecture:** A new bundled plugin `plugins/codex-provider` implements `LlmProviderCapability` by running `codex exec` as an isolated child process. Core learns to select a provider by id, to hold the card lane when the subscription limit is hit, and to merge pending small chunks. The model form gets a provider choice.

**Tech Stack:** TypeScript, zod, React, TanStack Query, vitest, `node:child_process`. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-28-codex-provider-design.md`

## Global Constraints

- Branch `feature/codex-provider`. Haiku implements and leaves changes uncommitted; Opus reviews the diff and commits by file name, never `git add -A`. Never commit `.claude/`, `.vitest/`, `.superpowers/`.
- Tests and agents never read or run anything against the real `~/.codex`, `~/.claude`, `~/.config/second-brain*`, and never run the real `codex`. Use a fake executable and a temporary `HOME`/`CODEX_HOME`.
- Before the first source search in a task run `graphify query "<question>"`; after changing code run `graphify update .`.
- Session text, prompts, stderr, keys and executable paths never go to argv (the path is only the executable itself), logs or error messages. Error messages are fixed Russian strings.
- Codex defaults: `maxInputChars` 40 000, `timeoutMs` 300 000. Quota hold: 30 minutes.
- UI text is Russian, from `apps/desktop/src/app/i18n/ru.ts`. Existing `@second-brain/ui` components only.
- `HOST_API_VERSION` becomes `1.2.0`; everything added to the SDK is optional for existing plugins.
- Each task ends with `npm run typecheck && npm run lint && npm test` passing.

## Review Focus

1. The app starts from the desktop menu with a short `PATH`: Codex installed through mise or npm is still found and its own `node` is too (Task 5).
2. A restored backup carries another machine's executable path: it must not be run (Task 1).
3. Codex is logged in with an API key, not ChatGPT: refuse with a clear error instead of spending money (Task 5).
4. An older or newer Codex rejects one of our flags: say "update Codex", not "provider unavailable" (Task 5).
5. The user switches to Codex and back: URL, model, prices and key are still there, and the key never goes to another provider (Task 1).

## File Structure

| File | Responsibility |
|---|---|
| `packages/plugin-sdk/src/{capabilities,api,compat}.ts` | `auth`, `defaults`, `executablePath`, provider options, `quota_exhausted` |
| `packages/core/src/core/provider.ts` | which provider is active, its stored settings, who owns the key |
| `packages/core/src/jobs/{machine,runner}.ts` | quota hold |
| `packages/core/src/import/merge-chunks.ts` (new) | merging pending chunks |
| `plugins/codex-provider/src/schema.ts` (new) | strict schema and `null` removal |
| `plugins/codex-provider/src/events.ts` (new) | reading the `--json` stream |
| `plugins/codex-provider/src/find.ts` (new) | locating the executable, child environment |
| `plugins/codex-provider/src/run.ts` (new) | one child process: stdin, limits, abort, kill |
| `plugins/codex-provider/src/index.ts` (new) | manifest and capability |
| `apps/desktop/src/app/screens/Model/ProviderForm.tsx` | provider choice and fields |

---

### Task 1: Provider selection in SDK and core

**Files:**
- Modify: `packages/plugin-sdk/src/capabilities.ts`, `api.ts`, `compat.ts`, `docs/sdk.md`; `packages/core/src/core/provider.ts`, `create-core.ts`, `cards/process-card.ts`, `data/backup.ts`; `apps/core-host/src/schemas.ts`; every fixture typed `ProviderSettingsDto`
- Test: `packages/core/src/create-core.test.ts`, `packages/core/src/data/backup.test.ts`, `apps/core-host/src/contract.test.ts`

**Interfaces — Produces:**
```ts
// capabilities.ts
interface LlmProviderCapability { auth?: "api-key" | "none"; defaults?: { timeoutMs: number; maxInputChars: number } /* + existing */ }
interface ProviderConfig { executablePath?: string /* + existing; apiKey is "" when auth is "none" */ }
// api.ts
interface ProviderSettingsInput { pluginId?: string; executablePath?: string /* + existing */ }
interface ProviderOptionDto {
  id: string; name: string; auth: "api-key" | "none"; hasKey: boolean;
  settings: { baseUrl: string; model: string; executablePath: string; timeoutMs: number; maxInputChars: number; tokenLimit: number | null; tariff: Tariff | null };
}
interface ProviderSettingsDto { executablePath: string; providers: ProviderOptionDto[] /* + existing */ }
```

**Rules:**
- Stored rows: `settings/provider` is the active one (import and cards keep reading it); `settings/provider:<id>` is each provider's last saved row; `settings/providerKeyOwner` is the plugin id whose key is in `secrets`.
- Active provider: the enabled plugin named by the stored `pluginId`. A stored `""` or no row means the first enabled provider, as today. A stored id that is not enabled means no active provider: text is never silently sent to a different one.
- `auth: "none"` needs a stored row naming that plugin, and no key, URL or model. `auth: "api-key"` keeps today's requirements, and the key counts only when the owner is that plugin or no owner is stored.
- `saveProviderSettings`: omitted `pluginId` means the current active provider. An id that is not an enabled provider throws `invalid_settings`. A saved non-empty `apiKey` sets the owner; Codex saves never touch the key.
- `providers[].settings`: the remembered row, else the active row if it is this plugin's, else `PROVIDER_DEFAULTS` overlaid with the capability's `defaults`.
- `modelId` of cards and `model` of usage rows are `config.model || ctx.pluginId`.
- Both restore paths (`restoreSnapshot` fixup and `restoreBackup`) set `executablePath` to `""` in every `provider` and `provider:*` row.

- [ ] **Step 1: Write the failing tests.** Extend `setup()` in `core-fixtures.ts` with `extraProviders?: PluginModule[]`, appended to `bundled`. `LOCAL` is a module `llm.local` with `auth: "none"` and `defaults: { timeoutMs: 300_000, maxInputChars: 40_000 }`.
```ts
test("a provider without a key is configured once it is chosen", async () => {
  const { deps } = setup({ extraProviders: [LOCAL] });
  const core = await createCore(deps);
  expect((await core.getProviderSettings()).configured).toBe(false);
  await core.saveProviderSettings({ ...SETTINGS, pluginId: "llm.local", baseUrl: "", model: "" });
  expect(await core.getProviderSettings()).toMatchObject({ pluginId: "llm.local", configured: true });
});
test("switching away and back keeps each provider's settings and key", async () => {
  const { deps } = setup({ extraProviders: [LOCAL] });
  const core = await createCore(deps);
  await core.saveProviderSettings({ ...SETTINGS, pluginId: "llm.fake", apiKey: KEY });
  await core.saveProviderSettings({ ...SETTINGS, pluginId: "llm.local", baseUrl: "", model: "" });
  const back = (await core.getProviderSettings()).providers.find((p) => p.id === "llm.fake")!;
  expect(back).toMatchObject({ hasKey: true, settings: { baseUrl: SETTINGS.baseUrl, model: SETTINGS.model } });
});
test("new provider starts from its own defaults", async () => {
  const core = await createCore(setup({ extraProviders: [LOCAL] }).deps);
  const option = (await core.getProviderSettings()).providers.find((p) => p.id === "llm.local")!;
  expect(option.settings).toMatchObject({ timeoutMs: 300_000, maxInputChars: 40_000 });
});
```
Also, in the same style:
  - `"a key is not offered to another api-key provider"`: save `llm.fake` with `KEY`, then `llm.other` without a key; `configured` is `false`, its `hasKey` is `false`.
  - `"disabling the chosen provider leaves none active"`: `llm.local` chosen, then `disablePlugin("llm.local")`; `configured` is `false` although `llm.fake` has a key.
  - `"unknown provider id is rejected"`: `saveProviderSettings({ ...SETTINGS, pluginId: "nope" })` rejects with code `invalid_settings`.
  - `"restore drops the executable path"`: once per restore path; after restore every `provider*` row has `executablePath: ""`.
  - `"card without a model name is labelled by its provider"`: `modelId` is `"llm.local"`.
  - `contract.test.ts`: `saveProviderSettings` accepts `pluginId` and `executablePath`, still rejects an unknown property.
- [ ] **Step 2:** `npx vitest run --project packages/core --project apps/core-host`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the types, then `provider.ts`, `create-core.ts`, `backup.ts`, `schemas.ts` by the rules above. `validateProviderSettings(s, auth)` requires `baseUrl` and `model` only for `"api-key"`. `executablePath` must be `""` or an absolute path whose file name is `codex` or `codex.exe`, else `invalid_settings`. Document `auth`, `defaults`, `executablePath` in `docs/sdk.md` and update its API version.
- [ ] **Step 4:** the full check from Global Constraints. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): choose the model provider and keep settings for each`.

### Task 2: Hold the card lane on a subscription limit

**Files:**
- Modify: `packages/core/src/jobs/machine.ts`, `runner.ts`, `rows.ts`, `create-core.ts`, `packages/plugin-sdk/src/api.ts`
- Test: `machine.test.ts`, `runner.test.ts`, `create-core.test.ts`

**Interfaces — Produces:** `JobEvent` gains `{ type: "quotaHold" }`; `blockedReason` gains `"quota_exhausted"` in `JobRow` and `JobDto`; `export const QUOTA_HOLD_MS = 30 * 60_000` in `machine.ts`; `Runner.clearQuotaHold(): void`. Providers signal the limit with `SbError` code `quota_exceeded`.

**Rules:** the hold lives in the runner's memory (a restart allows one new attempt). `startBlockedReason` order: not configured, budget, quota. `retryFailed` and `saveProviderSettings` call `clearQuotaHold()`. When the card lane has no block reason, queued card jobs with a stale `blockedReason` get `null` in the same write, otherwise the screen keeps saying "limit" while cards are being made.

- [ ] **Step 1: Write the failing tests.**
```ts
test("quotaHold returns a running job to the queue without spending an attempt", () => {
  const running = transition(newJob("card", "card:c", {}, "p1", NOW_ISO), { type: "start", leaseMs: 1000 }, NOW);
  expect(transition(running, { type: "quotaHold" }, NOW)).toMatchObject({
    state: "queued", attempts: 0, leaseUntil: null, error: null, blockedReason: "quota_exhausted",
  });
});
test("a quota error holds cards for 30 minutes while imports go on", async () => {
  let at = NOW;
  const card = vi.fn(async () => { throw new SbError({ code: "quota_exceeded", message: "", retryable: true }); });
  const importJob = vi.fn(async () => {});
  const repo = await setup([job("c1", "card"), job("c2", "card")]);
  const r = runner(repo, { now: () => at, handlers: { import: importJob, card } });
  await r.tick("card"); await r.tick("card");
  expect(card).toHaveBeenCalledTimes(1);
  expect((await repo.dump()).jobs.map((j) => j.blockedReason)).toEqual(["quota_exhausted", "quota_exhausted"]);
  await repo.write((tx) => tx.put("jobs", job("i1", "import")));
  await r.tick("import");
  expect(importJob).toHaveBeenCalledTimes(1);
  at = new Date(NOW.getTime() + QUOTA_HOLD_MS);
  await r.tick("card");
  expect(card).toHaveBeenCalledTimes(2);
});
```
Also: `"clearQuotaHold lets the next tick start a card"`; `"stale blocked reasons are cleared when cards can run"` (two queued jobs with `quota_exhausted`, one tick, none keeps it); in `create-core.test.ts`, `"retryFailed ends the quota hold"` (provider call count goes from 1 to 2).
- [ ] **Step 2:** `npx vitest run --project packages/core`. Expected: FAIL.
- [ ] **Step 3: Implement** by the rules above.
- [ ] **Step 4:** full check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): wait out a subscription limit without losing card jobs`.

### Task 3: Merge pending chunks

**Files:**
- Create: `packages/core/src/import/merge-chunks.ts`, `merge-chunks.test.ts`
- Modify: `packages/core/src/import/import-session.ts` (export `refsHash`), `create-core.ts`

**Interfaces — Produces:** `mergePendingChunks(repo: Repository, maxChars: number, now: Date): Promise<string[]>` returns the ids of the created jobs.

**Rules:**
- A chunk is pending when it has no cards, all its refs point to current messages, and it has at least one card job, all of them in `queued`, `retry_wait` or `failed`. Jobs are matched by `payload.chunkId`, so rebuild jobs count. A finished chunk that produced no cards and a cancelled one are left alone.
- Order a session's chunks by first ref (message `order`, then `start`). Merge greedily only chunks adjacent in that full list, while the total of `end - start` is at most `maxChars`. A non-pending chunk ends the run. A run of one is untouched.
- The merged chunk has a new id, `generation: 1`, `CHUNKING_VERSION`, concatenated refs (touching ranges of one message become one ref) and `refsHash`. Old chunks and their jobs are deleted; one job `newJob("card", "card:<newId>", { chunkId, sessionId }, …)` replaces them, with the earliest old `createdAt`, so the queue order holds.
- Load the job index once, then one write per session that re-reads that session's chunks, cards and jobs: a job that started meanwhile makes its chunk non-pending.
- `saveProviderSettings` calls it when the new `maxInputChars` is larger than the previous active one, after storing the settings, and emits `job.changed` for each id. It is safe to run twice.

- [ ] **Step 1: Write the failing tests** with rows from `core-fixtures.ts`:
```ts
test("adjacent pending chunks become one chunk with one job", async () => {
  // session s1: messages m1..m3 of 10 chars, chunks c1..c3 one message each, a queued job for each
  const created = await mergePendingChunks(repo, 100, NOW);
  const { chunks, jobs } = await repo.dump();
  expect(chunks).toHaveLength(1);
  expect(chunks[0]!.refs.map((r) => r.messageId)).toEqual(["m1", "m2", "m3"]);
  expect(jobs).toEqual([expect.objectContaining({ id: created[0], state: "queued", payload: { chunkId: chunks[0]!.id, sessionId: "s1" } })]);
  expect(await mergePendingChunks(repo, 100, NOW)).toEqual([]);
});
```
Also: `"chunks with cards stay and split the run"` (c2 has a card: nothing merges, card unchanged); `"a running job's chunk is not touched"`; `"finished and cancelled chunks are not queued again"`; `"the size limit is respected"` (`maxChars` 20 gives chunks of 20 and 10); `"pieces of one long message join into one ref"` (`0-10`, `10-20` give `0-20`); `"sessions are not mixed"`; in `create-core.test.ts`, `"a larger request size merges pending chunks on save, a smaller one does not"`.
- [ ] **Step 2:** `npx vitest run --project packages/core`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** full check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): merge pending chunks when the request size grows`.

### Task 4: Codex schema and event stream

**Files:**
- Create: `plugins/codex-provider/{package.json,tsconfig.json}` (copy `openai-compatible`; name `@second-brain/plugin-codex-provider`; add `"types": ["node"]`), `src/schema.ts`, `src/events.ts`, `src/schema.test.ts`, `src/events.test.ts`
- Modify: root `tsconfig.json`, `vitest.config.ts`, `package-lock.json`

**Interfaces — Produces:**
```ts
toStrictSchema(schema: object): object
dropNulls(value: unknown, schema: object): unknown // removes null only where the original schema has the property optional
interface CodexResult { text: string; usage: { inputTokens: number; outputTokens: number } | null }
createEventReader(): { push(line: string): void; finish(): CodexResult }
codexError(code: CodexErrorCode): SbError
classifyFailure(text: string): SbError
type CodexErrorCode = "codex_not_found" | "codex_not_logged_in" | "codex_api_key_login" | "codex_outdated" | "unsafe_output" | "quota_exceeded" | "timeout" | "provider_unavailable" | "invalid_output";
```

**Rules:** retryable: `quota_exceeded`, `timeout`, `provider_unavailable`, `invalid_output`; the rest are not. Item events (`item.*`) may only have type `agent_message`, `reasoning` or `error`; any other type throws `unsafe_output` at once. Unknown top-level event types are ignored. The result is the last `agent_message` of `item.completed`. `turn.failed` and top-level `error` go to `classifyFailure`: `/usage limit|rate limit|quota/i` is `quota_exceeded`; `/not logged in|unauthorized|401/i` is `codex_not_logged_in`; `/unexpected argument|unknown feature/i` is `codex_outdated`; otherwise `provider_unavailable`.

- [ ] **Step 1: Write the failing tests.**
```ts
const optional = { type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, required: ["a"] };
test("strict schema requires every field and lets optional ones be null", () => {
  expect(toStrictSchema(optional)).toEqual({
    type: "object", additionalProperties: false, required: ["a", "b"],
    properties: { a: { type: "string" }, b: { anyOf: [{ type: "string" }, { type: "null" }] } },
  });
});
test("dropNulls removes only optional nulls", () => {
  expect(dropNulls({ a: "x", b: null }, optional)).toEqual({ a: "x" });
  expect(dropNulls({ a: null, b: "y" }, optional)).toEqual({ a: null, b: "y" });
});
test("a tool call in the stream is rejected", () => {
  const reader = createEventReader();
  expect(() => reader.push('{"type":"item.started","item":{"id":"1","type":"command_execution","command":"ls"}}'))
    .toThrow(expect.objectContaining({ code: "unsafe_output", retryable: false }));
});
```
Also: nested arrays of objects are made strict and `$schema` is removed; the happy path with `usage` `{ input_tokens: 13031, output_tokens: 192 }`; a stream with no message or a broken JSON line gives `invalid_output`; one test per `classifyFailure` branch; the raw text never appears in the error's `message`.
- [ ] **Step 2:** link the workspace with `npm_config_cache=$TMPDIR/npm-cache npm install --offline --ignore-scripts`, confirm `git diff package-lock.json` shows only the new workspace, then `npx vitest run --project plugins/codex-provider`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** full check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(codex-provider): strict schema and event stream reader`.

### Task 5: Run Codex and register the plugin

**Files:**
- Create: `plugins/codex-provider/src/find.ts`, `run.ts`, `index.ts`, `testing/fake-codex.mjs`, `find.test.ts`, `provider.test.ts`
- Modify: `apps/core-host/src/host.ts` (`bundled = [openaiCompatible, codexProvider, …]`), `external-plugin-registry.ts` (`RESERVED`), `apps/core-host/{package.json,tsconfig.json}`, `package-lock.json`. The browser demo does not get the plugin.
- Test: also `apps/core-host/src/host.test.ts`

**Interfaces:**
- Consumes: Task 1 `auth`, `defaults`, `executablePath`; everything Task 4 produces.
- Produces:
```ts
searchDirs(env: NodeJS.ProcessEnv, home: string): string[]
findCodex(o: { executablePath?: string; env: NodeJS.ProcessEnv; home: string; platform: NodeJS.Platform }): Promise<string> // throws codex_not_found
childEnv(env: NodeJS.ProcessEnv, dirs: string[]): NodeJS.ProcessEnv
runCodex(o: { file: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; stdin?: string; signal: AbortSignal; timeoutMs: number; onLine?: (line: string) => void }): Promise<{ code: number | null; stdout: string; stderrTail: string }>
createCodexProvider(o?: { env?: NodeJS.ProcessEnv; home?: string; platform?: NodeJS.Platform }): PluginModule // default export is createCodexProvider()
```
Manifest: `id: "codex-provider"`, `name: "Codex (подписка ChatGPT)"`, `capabilities: ["llm-provider"]`, `apiVersionRange: "^1.2.0"`.

**Rules:**
- `searchDirs`: `PATH` entries, then under home `.local/bin`, `.local/share/mise/shims`, `.local/share/mise/command-wrappers/bin`, `.npm-global/bin`, then `/usr/local/bin`, `/opt/homebrew/bin`. Relative entries are skipped. A given `executablePath` is used as is or fails; there is no fallback. On Windows only `codex.exe` is looked for, because a `.cmd` file cannot run without a shell.
- `childEnv` passes only `HOME`, `USER`, `LOGNAME`, `CODEX_HOME`, `LANG`, `LC_ALL`, `TMPDIR`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` (and lower case), `SSL_CERT_FILE`, `SSL_CERT_DIR`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, and on Windows `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `SystemRoot`, `TEMP`, `TMP`; `PATH` is `dirs` joined.
- Arguments of `generate`, exactly: `exec --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check -s read-only -C <empty dir> --output-schema <file> --json`, then `--disable` for each of `shell_tool unified_exec apps plugins hooks browser_use computer_use image_generation multi_agent`, then `-m <model>` if set, then `-`. Stdin is `req.system + "\n\n" + req.user`.
- One `mkdtemp` directory (mode 0700) per call holds `schema.json` and the empty `work/`; it is removed in `finally`.
- `spawn` with `shell: false`, `detached` on POSIX. Abort, timeout, stdout over 8 MiB (`invalid_output`) or a throw from `onLine` kills the group: `SIGTERM`, then `SIGKILL` after 2 s; on Windows `taskkill /T /F`. Wait for the exit before returning. Keep the last 4 KiB of stderr, only for `classifyFailure`. Handle `EPIPE` on stdin. The caller's abort is rethrown as in `openai-compatible`.
- `login status` output is read from stdout and stderr: `/ChatGPT/` is fine, `/API key/i` is `codex_api_key_login`, a nonzero exit is `codex_not_logged_in`. `generate` runs this check before the first request and again after any failure. `testConnection` runs `--version` and `login status` and never `exec`.

- [ ] **Step 1: Write the fake and the failing tests.** `fake-codex.mjs` is copied into a temp directory as an executable `codex` with a `#!/usr/bin/env node` line. It appends `{ argv, env, cwd, cwdEntries, stdin, schema }` to `calls.jsonl` beside itself and acts by `mode.txt` beside itself: `ok`, `tool`, `quota`, `logged-out`, `api-key`, `old-cli`, `hang` (starts a child that also hangs and writes both pids). Skip these tests on Windows.
```ts
test("generate runs isolated and returns cards and usage", async () => {
  const { provider, calls, ctx } = await fakeCodex("ok", { OPENAI_API_KEY: "sk-x", CODEX_API_KEY: "sk-y", SECRET: "z" });
  const result = await provider.generate(ctx, CFG, REQ, new AbortController().signal);
  expect(result).toEqual({ output: { cards: [] }, usage: { inputTokens: 13031, outputTokens: 192 } });
  const call = (await calls()).find((c) => c.argv[0] === "exec")!;
  expect(call.argv).toEqual(expect.arrayContaining(["--ephemeral", "--ignore-user-config", "--ignore-rules", "read-only", "shell_tool", "unified_exec"]));
  expect(call.argv.join(" ")).not.toContain(REQ.user);
  expect(call.stdin).toBe(`${REQ.system}\n\n${REQ.user}`);
  expect(call.cwdEntries).toEqual([]);
  expect(call.env).not.toHaveProperty("OPENAI_API_KEY");
  expect(call.env).not.toHaveProperty("CODEX_API_KEY");
  expect(call.env).not.toHaveProperty("SECRET");
  expect(existsSync(call.cwd)).toBe(false);
});
```
Also: `-m` only when a model is set; `tool` gives `unsafe_output`, `quota` `quota_exceeded`, `logged-out` `codex_not_logged_in`, `old-cli` `codex_outdated`; `api-key` gives `codex_api_key_login` and `exec` was never called; `hang` with an abort and with a 200 ms timeout leaves neither pid alive and no temp directory; `testConnection` never calls `exec`; `findCodex` finds a Codex only in `.local/share/mise/shims` when `PATH` is `/usr/bin`, throws `codex_not_found` for a missing `executablePath` even if `PATH` has one, and skips a non-executable file; `host.test.ts`: a new and an existing profile both list `codex-provider` enabled, and the existing profile's active provider is unchanged.
- [ ] **Step 2:** `npx vitest run --project plugins/codex-provider --project apps/core-host`. Expected: FAIL.
- [ ] **Step 3: Implement** by the rules above.
- [ ] **Step 4:** full check plus `npm run build:electron`. Expected: PASS, build exits 0.
- [ ] **Step 5: Commit** `feat(codex-provider): make cards with the installed Codex CLI`.

### Task 6: Provider choice in the UI

**Files:**
- Modify: `apps/desktop/src/app/screens/Model/ProviderForm.tsx`, `Model.tsx`, `Welcome/Welcome.tsx`, `Status/stages.ts`, `Status/Status.tsx`, `i18n/ru.ts`
- Test: `Model.test.tsx`, `Welcome.test.tsx`, `Status.test.tsx`

**Interfaces — Consumes:** `ProviderSettingsDto.providers`, `ProviderSettingsInput.pluginId` and `executablePath` (Task 1); `blockedReason: "quota_exhausted"` (Task 2).

**Rules:**
- With two or more providers the form starts with a radio group "Кто создаёт карточки", Codex first; with one (the demo) there is no group and the form is unchanged. Selected at first: `settings.pluginId`, else `codex-provider` if listed, else the first.
- Switching loads that provider's `settings` into the form and clears a typed key; unsaved edits of the other one are dropped. Nothing is saved until the button is pressed.
- For `auth: "none"` hide the key, URL and tariff; show the model (optional), token limit, and under the details the path, timeout and request size. Save sends `tariff: null`, `baseUrl: ""` and no `apiKey`.
- The cloud warning is accepted per provider: the existing storage key stays for `openai-compatible`; others use `sb-cloud-warning-accepted:<id>`.
- `Model.tsx` shows the provider's name instead of its id. `Welcome` shows the name when the model is empty.
- Status: a quota block shows its text and a button "Повторить сейчас" that calls `retryFailed()`. Text priority: not configured, budget, quota.

**Copy (`ru.ts`):**
```ts
"provider.choice": "Кто создаёт карточки",
"provider.choice.codex": "Codex: подписка ChatGPT, без ключа",
"provider.choice.openai": "API-ключ",
"provider.model.optional": "Необязательно. Пусто — модель выберет Codex.",
"provider.path": "Путь к Codex",
"provider.path.hint": "Необязательно. Укажите, если приложение не нашло Codex само.",
"provider.warning.body.codex": "Подготовленный (замаскированный) текст сессий будет отправлен в OpenAI через Codex и потратит лимит вашей подписки ChatGPT.",
"welcome.model.connectHint": "Подойдёт Codex с подпиской ChatGPT или ключ OpenAI-совместимого провайдера. Модели уйдёт текст выбранных сессий без секретов.",
"status.blocked.quota_exhausted": "Лимит подписки ChatGPT исчерпан. Следующая попытка в течение 30 минут.",
"status.lead.quota": "Карточки ждут лимит подписки",
"status.quota.retry": "Повторить сейчас",
"error.codex_not_found": "Codex не найден. Установите его или укажите путь в настройках модели.",
"error.codex_not_logged_in": "Codex не вошёл в аккаунт. Выполните в терминале: codex login",
"error.codex_api_key_login": "Codex вошёл по API-ключу. Войдите через ChatGPT: codex login",
"error.codex_outdated": "Эта версия Codex не подходит. Обновите Codex.",
"error.unsafe_output": "Codex попытался выполнить действие вместо ответа. Запрос остановлен.",
"error.quota_exceeded": "Лимит подписки ChatGPT исчерпан.",
```

- [ ] **Step 1: Write the failing tests.** `TWO` is `SETTINGS` with both providers and `pluginId: ""`.
```ts
it("codex is preselected and asks for no key", async () => {
  const saveProviderSettings = vi.fn(async () => {});
  renderWithApp(<Model />, { core: createFakeCore({ getProviderSettings: async () => TWO, getUsage: async () => USAGE, saveProviderSettings }) });
  expect(await screen.findByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" })).toHaveProperty("checked", true);
  expect(screen.queryByLabelText("API-ключ", { selector: "input[type=password]" })).toBeNull();
  expect(screen.queryByLabelText("Базовый URL")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Сохранить настройки" }));
  fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
  await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledWith(
    expect.objectContaining({ pluginId: "codex-provider", baseUrl: "", tariff: null, maxInputChars: 40000, timeoutMs: 300000 })));
  expect(saveProviderSettings.mock.calls[0]).not.toEqual([expect.objectContaining({ apiKey: expect.anything() })]);
});
```
Also: `"switching providers restores saved values and drops a typed key"`; `"one provider shows no choice"`; `"the warning accepted for the API is asked again for Codex"`; `"radio group works from the keyboard"`; `Welcome`: saving Codex without a model enables the start button; `Status`: a quota-blocked queue shows the text, and "Повторить сейчас" calls `retryFailed` once.
- [ ] **Step 2:** `npx vitest run --project apps/desktop`. Expected: FAIL.
- [ ] **Step 3: Implement** by the rules above. Use the radio markup of `ModelChoice` in `Welcome.tsx`, moved to `screens/shared/ModelChoice.tsx` with a `name` prop.
- [ ] **Step 4:** full check plus `npm run e2e`. Expected: PASS, demo scenario unchanged.
- [ ] **Step 5: Commit** `feat(desktop): choose Codex or an API key for cards`.

### Task 7: Whole-branch check

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test && npm run e2e && npm run build:electron`. Expected: all pass. If the sandbox blocks a check, record which one and hand it to the user.
- [ ] **Step 2:** `graphify update .`
- [ ] **Step 3:** Opus reviews `git diff 3d073e5..HEAD` against the spec and Review Focus; fixes go back to Haiku.
- [ ] **Step 4:** give the user the manual check, warning that it spends subscription quota and that saving Codex starts the whole card queue. To keep the first run small, press "Пауза" first and set a token limit of 100 000 above current usage. Then: choose Codex, press "Проверить подключение", resume, watch one card appear, and confirm after "Синхронизировать сейчас" that no new Codex session with our prompt was imported.
- [ ] **Step 5:** ask before merging to `main`: it needs the user's explicit yes (`--no-ff`). `graphify-out` is git-ignored, so there is nothing to commit for it.
