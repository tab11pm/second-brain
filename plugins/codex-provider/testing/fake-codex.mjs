// Stand-in for the codex CLI. A test copies it into a temp dir as `codex` (with a shebang line)
// and writes mode.txt beside it. Every run appends one record to calls.jsonl beside it.
import { spawn } from "node:child_process";
import { appendFile, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const here = dirname(fileURLToPath(import.meta.url));
const mode = (await readFile(join(here, "mode.txt"), "utf8")).trim();
const argv = process.argv.slice(2);
const cwd = process.cwd();
const record = { argv, env: process.env, cwd, cwdEntries: await readdir(cwd) };

const out = (line) => process.stdout.write(`${line}\n`);
const event = (o) => JSON.stringify(o);
const message = (text) => event({ type: "item.completed", item: { id: "0", type: "agent_message", text } });
// Real output has many more fields; hidden, malformed and unsorted entries are here on purpose.
const MODELS = {
  models: [
    { slug: "gpt-b", display_name: "GPT B", visibility: "list", priority: 2, base_instructions: "long text" },
    { slug: "hidden-model", display_name: "Hidden", visibility: "hide", priority: 0 },
    { slug: "gpt-a", display_name: "", visibility: "list", priority: 1 },
    { display_name: "No slug", visibility: "list", priority: 3 },
    { slug: "no-priority", visibility: "list" },
    "not an object",
  ],
};
const usage = event({ type: "turn.completed", usage: { input_tokens: 13031, cached_input_tokens: 0, output_tokens: 192 } });

if (argv[0] === "exec") {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  const schemaPath = argv[argv.indexOf("--output-schema") + 1];
  Object.assign(record, { stdin, schema: JSON.parse(await readFile(schemaPath, "utf8")) });
}
await appendFile(join(here, "calls.jsonl"), `${JSON.stringify(record)}\n`);

if (argv[0] === "--version") {
  out("codex-cli 0.178.0");
} else if (argv[0] === "login") {
  if (mode === "logged-out") {
    process.stderr.write("Not logged in\n");
    process.exitCode = 1;
  } else if (mode === "api-key") {
    out("Logged in using an API key");
  } else if (mode === "login-unknown") {
    out("Session state: unclear");
  } else {
    out("Logged in using ChatGPT");
  }
} else if (argv[0] === "debug") {
  // `codex debug models`: the plain list is broken in some modes, the bundled one (--bundled) is not.
  const bundled = argv.includes("--bundled");
  if (mode === "models-hang") setInterval(() => {}, 1000);
  else if (mode === "models-flood") process.stdout.write("x".repeat(9 * 1024 * 1024));
  else if (mode === "models-invalid") out("not json");
  else if (mode === "models-exit" || (mode === "models-plain-fails" && !bundled)) {
    process.stderr.write("You've hit your usage limit\n");
    process.exitCode = 1;
  } else out(JSON.stringify(MODELS));
} else if (argv[0] === "exec") {
  switch (mode) {
    case "tool":
      out(event({ type: "item.started", item: { id: "1", type: "command_execution", command: "ls" } }));
      out(message(JSON.stringify({ cards: [] })));
      out(usage);
      break;
    case "quota":
      out(event({ type: "turn.failed", error: { message: "You've hit your usage limit" } }));
      process.exitCode = 1;
      break;
    case "old-cli":
      process.stderr.write("error: unexpected argument '--ephemeral' found\n");
      process.exitCode = 2;
      break;
    case "error-exit":
      out(event({ type: "error", message: "You've hit your usage limit" }));
      process.exitCode = 1;
      break;
    case "nulls":
      out(message(JSON.stringify({ cards: [], note: null })));
      out(usage);
      break;
    case "badjson":
      out(message("not json"));
      out(usage);
      break;
    case "flood":
      process.stdout.write("x".repeat(9 * 1024 * 1024));
      break;
    case "noise":
      // A wrapper script's lines around the events, and a fenced final answer.
      out("mise WARN loading tools");
      out(message("```json\n{\"cards\": []}\n```"));
      out("npm notice update available");
      out(usage);
      break;
    case "silent":
      out(usage);
      break;
    case "split": {
      // Cut inside the first two-byte Cyrillic character so the reader sees a partial UTF-8 sequence.
      const line = Buffer.from(`${message(JSON.stringify({ cards: [], note: "Кириллица" }))}\n`);
      const cut = line.indexOf(0xd0) + 1;
      process.stdout.write(line.subarray(0, cut));
      await delay(50);
      process.stdout.write(line.subarray(cut));
      out(usage);
      break;
    }
    case "hang": {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
      await writeFile(join(here, "pids.json"), JSON.stringify({ parent: process.pid, child: child.pid }));
      setInterval(() => {}, 1000);
      break;
    }
    default:
      out(event({ type: "thread.started", thread_id: "t" }));
      out(message(JSON.stringify({ cards: [] })));
      out(usage);
  }
}
