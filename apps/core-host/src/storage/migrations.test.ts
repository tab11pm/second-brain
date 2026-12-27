import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { MIGRATIONS, openDatabase } from "./migrations";

const dirs: string[] = [];
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "second-brain-migrations-"));
  dirs.push(dir);
  return { dir, path: join(dir, "data", "second-brain.db") };
}
afterEach(async () => Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));

describe("SQLite migrations", () => {
  test("creates schema, records version, and backs up data before upgrading", async () => {
    const { path } = await setup();
    const db = openDatabase(path, { migrations: ["CREATE TABLE sample (id TEXT PRIMARY KEY);", "ALTER TABLE sample ADD COLUMN value TEXT;"] });
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(db.prepare("PRAGMA synchronous").get()).toEqual({ synchronous: 2 });
    db.prepare("INSERT INTO sample (id, value) VALUES ('before', 'kept')").run();
    db.close();
    const upgraded = openDatabase(path, {
      migrations: ["CREATE TABLE sample (id TEXT PRIMARY KEY);", "ALTER TABLE sample ADD COLUMN value TEXT;", "CREATE INDEX sample_value ON sample(value);"],
      now: () => new Date("2026-12-09T01:02:03.000Z"),
    });
    expect((upgraded.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(3);
    upgraded.close();
    const reopened = openDatabase(path, { migrations: ["CREATE TABLE sample (id TEXT PRIMARY KEY);", "ALTER TABLE sample ADD COLUMN value TEXT;", "CREATE INDEX sample_value ON sample(value);"] });
    reopened.close();
    const backups = await readdir(join(path, "..", "backups"));
    expect(backups).toHaveLength(1);
    const backup = new DatabaseSync(join(path, "..", "backups", backups[0]!));
    expect(backup.prepare("SELECT * FROM sample").get()).toEqual({ id: "before", value: "kept" });
    backup.close();
  });

  test.each([
    ["newer", "db_schema_newer", async (path: string) => {
      const db = new DatabaseSync(path); db.exec("PRAGMA user_version=99"); db.close();
    }],
    ["corrupt", "db_corrupt", async (path: string) => writeFile(path, "not sqlite")],
  ])("preserves bytes when rejecting %s database", async (kind, code, prepare) => {
    const { path } = await setup();
    await import("node:fs/promises").then(({ mkdir }) => mkdir(join(path, ".."), { recursive: true }));
    await prepare(path);
    const original = await readFile(path);
    expect(() => openDatabase(path)).toThrow(expect.objectContaining({ code }));
    expect(await readFile(path)).toEqual(original);
  });

  test("failed backup leaves the source schema version unchanged", async () => {
    const { path } = await setup();
    const db = openDatabase(path, { migrations: ["CREATE TABLE sample (id TEXT PRIMARY KEY);"] });
    db.close();
    await writeFile(join(path, "..", "backups"), "blocked");
    expect(() => openDatabase(path, {
      migrations: ["CREATE TABLE sample (id TEXT PRIMARY KEY);", "CREATE TABLE later (id TEXT PRIMARY KEY);"],
      now: () => new Date("2026-12-09T01:02:03.000Z"),
    })).toThrow(expect.objectContaining({ code: "db_backup_failed" }));
    const check = new DatabaseSync(path, { readOnly: true });
    expect((check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(1);
    check.close();
  });

  test("rolls back a failed migration without changing user_version", async () => {
    const { path } = await setup();
    const first = openDatabase(path, { migrations: ["CREATE TABLE sample (id TEXT PRIMARY KEY);"] });
    first.close();
    expect(() => openDatabase(path, { migrations: [
      "CREATE TABLE sample (id TEXT PRIMARY KEY);",
      "CREATE TABLE incomplete (id TEXT PRIMARY KEY); INVALID SQL;",
    ] })).toThrow();
    const check = new DatabaseSync(path, { readOnly: true });
    expect((check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(1);
    expect(check.prepare("SELECT name FROM sqlite_master WHERE name='incomplete'").get()).toBeUndefined();
    check.close();
  });

  test("upgrading a v2 database adds the indexes that counts use and keeps its rows", async () => {
    const { path } = await setup();
    const v2 = openDatabase(path, { migrations: MIGRATIONS.slice(0, 2) });
    v2.prepare("INSERT INTO messages (id, data) VALUES ('m1', ?)").run(JSON.stringify({ id: "m1", sessionId: "s1", externalMessageId: "e1", current: true }));
    v2.close();
    const upgraded = openDatabase(path, { now: () => new Date("2026-12-09T01:02:03.000Z") });
    expect((upgraded.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
    const plan = upgraded.prepare("EXPLAIN QUERY PLAN SELECT COUNT(*) AS n FROM messages WHERE json_type(data, '$.current') = 'true' AND json_extract(data, '$.current') = ?").all(1) as { detail: string }[];
    expect(plan.map((row) => row.detail).join(" ")).toContain("COVERING INDEX messages_current_typed");
    expect(upgraded.prepare("SELECT id FROM messages").all()).toEqual([{ id: "m1" }]);
    upgraded.close();
  });

  test("creates private data and database files", async () => {
    const { path } = await setup();
    const db = openDatabase(path);
    db.close();
    expect((await stat(join(path, ".."))).mode & 0o777).toBe(0o700);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });
});
