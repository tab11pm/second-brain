// Stand-in for the claude CLI. A test copies it into a temp dir as `claude` (with a shebang line) and writes
// mode.txt (for `-p` and `--version`) and auth.txt (for `auth status`) beside it. Every run appends one record to calls.jsonl.
import { spawn } from "node:child_process";
import { appendFile, readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const readMode = async (name) => (await readFile(join(here, name), "utf8").catch(() => "ok")).trim();
const argv = process.argv.slice(2);
const cwd = process.cwd();
const record = { argv, env: process.env, cwd, cwdEntries: await readdir(cwd) };
const out = (o) => process.stdout.write(`${typeof o === "string" ? o : JSON.stringify(o)}\n`);

let stdin = "";
if (argv.includes("-p")) {
  for await (const chunk of process.stdin) stdin += chunk;
  const arg = (flag) => argv[argv.indexOf(flag) + 1];
  Object.assign(record, {
    stdin,
    schema: JSON.parse(arg("--json-schema")),
    system: await readFile(arg("--system-prompt-file"), "utf8"),
  });
}
await appendFile(join(here, "calls.jsonl"), `${JSON.stringify(record)}\n`);

const INIT = { type: "system", subtype: "init", tools: ["StructuredOutput"], mcp_servers: [], model: "claude-sonnet", apiKeySource: "none" };
const USAGE = { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 5 };
const RESULT = { type: "result", subtype: "success", is_error: false, result: "", structured_output: { cards: [] }, usage: USAGE, permission_denials: [] };
const TEXT = { type: "assistant", message: { content: [{ type: "thinking", thinking: "..." }, { type: "text", text: "Готово" }] } };
const ASSISTANT_ERROR = (error, text) => ({ type: "assistant", message: { content: [{ type: "text", text }] }, error });

if (argv[0] === "--version") {
  out("2.1.354 (Claude Code)");
} else if (argv[0] === "auth") {
  const mode = await readMode("auth.txt");
  const status = {
    ok: { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" },
    "logged-out": { loggedIn: false },
    "api-key": { loggedIn: true, authMethod: "console", apiProvider: "firstParty" },
    bedrock: { loggedIn: true, authMethod: "claude.ai", apiProvider: "bedrock" },
  };
  if (mode === "garbage") out("not json");
  else if (mode === "logged-out") {
    out(status[mode]);
    process.exitCode = 1;
  } else out(status[mode] ?? status.ok);
} else if (argv.includes("-p")) {
  const mode = await readMode("mode.txt");
  const init = (patch = {}) => out({ ...INIT, ...patch });
  const result = (patch = {}) => out({ ...RESULT, ...patch });
  switch (mode) {
    case "ok":
      init();
      out(TEXT);
      result({ result: "Готово" });
      break;
    case "structured-tool":
      init();
      out({ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "StructuredOutput", input: { cards: [] } }] } });
      result({ result: "" });
      break;
    case "result-json":
      init();
      result({ result: '```json\n{"cards": []}\n```', structured_output: undefined });
      break;
    case "not-json":
      init();
      result({ result: "просто текст", structured_output: undefined });
      break;
    case "empty":
      init();
      result({ result: "", structured_output: undefined });
      break;
    case "silent":
      init();
      break;
    case "no-init":
      result({ result: "" });
      break;
    case "extra-tool":
      init({ tools: ["StructuredOutput", "Bash"] });
      result();
      break;
    case "mcp":
      init({ mcp_servers: [{ name: "docs", status: "connected" }] });
      result();
      break;
    case "foreign-tool":
      init();
      out({ type: "assistant", message: { content: [{ type: "tool_use", id: "2", name: "Bash", input: { command: "ls" } }] } });
      break;
    case "api-key-init":
      init({ apiKeySource: "ANTHROPIC_API_KEY" });
      result();
      break;
    case "auth-error":
      init();
      out(ASSISTANT_ERROR("authentication_failed", "Please run /login"));
      break;
    case "rate-limit":
      init();
      out(ASSISTANT_ERROR("rate_limit", "Rate limited"));
      break;
    case "limit-text":
      init();
      result({ subtype: "error_during_execution", is_error: true, result: "You've hit your session limit" });
      break;
    case "success-with-error":
      init();
      result({ is_error: true, result: "Claude AI usage limit reached" });
      break;
    case "model-not-found":
      init();
      out(ASSISTANT_ERROR("model_not_found", "There's an issue with the selected model"));
      break;
    case "overloaded":
      init();
      result({ subtype: "error_during_execution", is_error: true, result: "Overloaded" });
      break;
    case "unknown-option":
      process.stderr.write("error: unknown option '--safe-mode'\n");
      process.exitCode = 1;
      break;
    case "noise":
      process.stdout.write("mise WARN loading tools\n");
      init();
      process.stdout.write("npm notice update available\n");
      out(TEXT);
      result({ result: "Готово" });
      break;
    case "broken-json":
      init();
      process.stdout.write("{\"type\": \"assistant\", \n");
      break;
    case "flood":
      process.stdout.write("x".repeat(9 * 1024 * 1024));
      break;
    case "hang": {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
      await appendFile(join(here, "pids.jsonl"), `${JSON.stringify({ parent: process.pid, child: child.pid })}\n`);
      init();
      setInterval(() => {}, 1000);
      break;
    }
    default:
      init();
      result();
  }
}
