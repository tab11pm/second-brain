import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SbError } from "@second-brain/plugin-sdk";
import { STORE_NAMES, fileStamp } from "@second-brain/core";

export const MIGRATIONS = [
  `${STORE_NAMES.map((store) => `CREATE TABLE ${store} (id TEXT PRIMARY KEY, data TEXT NOT NULL);`).join("\n")}
CREATE INDEX jobs_state ON jobs(json_extract(data, '$.state'));
CREATE INDEX jobs_type ON jobs(json_extract(data, '$.type'));
CREATE INDEX jobs_projectId ON jobs(json_extract(data, '$.projectId'));
CREATE INDEX atoms_cardId ON atoms(json_extract(data, '$.cardId'));
CREATE INDEX messages_sessionId ON messages(json_extract(data, '$.sessionId'));
CREATE INDEX messages_current ON messages(json_extract(data, '$.current'));
CREATE INDEX chunks_sessionId ON chunks(json_extract(data, '$.sessionId'));
CREATE INDEX sessions_sourceId ON sessions(json_extract(data, '$.sourceId'));
CREATE INDEX sessions_projectId ON sessions(json_extract(data, '$.projectId'));
CREATE INDEX cards_status ON cards(json_extract(data, '$.status'));
CREATE INDEX cards_projectId ON cards(json_extract(data, '$.projectId'));
CREATE INDEX cards_sessionId ON cards(json_extract(data, '$.sessionId'));
CREATE INDEX cards_chunkId ON cards(json_extract(data, '$.chunkId'));
CREATE INDEX sources_pluginId ON sources(json_extract(data, '$.pluginId'));
CREATE INDEX tombstones_sourceId ON tombstones(json_extract(data, '$.sourceId'));
CREATE INDEX pluginData_pluginId ON pluginData(json_extract(data, '$.pluginId'));
CREATE INDEX projects_selected ON projects(json_extract(data, '$.selected'));`,
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO meta (key, value) VALUES ('format', 'second-brain');
INSERT INTO meta (key, value) VALUES ('search_index_version', 'pending');
CREATE INDEX atoms_supersedesAtomId ON atoms(json_extract(data, '$.supersedesAtomId'));
CREATE TABLE search_docs (
  rowid INTEGER PRIMARY KEY,
  doc_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  session_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  event_at TEXT,
  ai_generated INTEGER NOT NULL,
  superseded INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  raw_title TEXT NOT NULL,
  raw_body TEXT NOT NULL
);
CREATE VIRTUAL TABLE search_fts USING fts5(title, body, tokenize='unicode61 remove_diacritics 2 tokenchars ''_''');
CREATE TRIGGER search_docs_insert AFTER INSERT ON search_docs BEGIN
  INSERT INTO search_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;
CREATE TRIGGER search_docs_delete AFTER DELETE ON search_docs BEGIN
  DELETE FROM search_fts WHERE rowid=old.rowid;
END;
CREATE TRIGGER search_docs_update AFTER UPDATE ON search_docs BEGIN
  DELETE FROM search_fts WHERE rowid=old.rowid;
  INSERT INTO search_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;`,
  // Equality filters are json_type + json_extract (sqlite-repository.ts whereClause). These indexes match that shape,
  // so counts are answered from the index, and the message lookups read one row instead of a session.
  `CREATE INDEX messages_current_typed ON messages(json_type(data, '$.current'), json_extract(data, '$.current'));
CREATE INDEX messages_session_external ON messages(json_extract(data, '$.sessionId'), json_extract(data, '$.externalMessageId'));
CREATE INDEX cards_status_typed ON cards(json_type(data, '$.status'), json_extract(data, '$.status'));
CREATE INDEX jobs_state_typed ON jobs(json_type(data, '$.state'), json_extract(data, '$.state'));
CREATE INDEX jobs_deduplicationKey ON jobs(json_extract(data, '$.deduplicationKey'));`,
  // Recent cards read search_docs ordered by kind and eventAt; replacements read atoms by typed confirmationStatus.
  `CREATE INDEX search_docs_kind_event ON search_docs(kind, event_at DESC, doc_id);
CREATE INDEX atoms_confirmation_typed ON atoms(json_type(data, '$.confirmationStatus'), json_extract(data, '$.confirmationStatus'));
CREATE INDEX atoms_card_type ON atoms(json_extract(data, '$.cardId'), json_extract(data, '$.type'));`,
] as const;

export interface OpenDatabaseOptions {
  migrations?: readonly string[];
  now?: () => Date;
}

const openedDatabases = new WeakMap<DatabaseSync, { path: string; migrations: readonly string[]; now: () => Date }>();

export function databaseDetails(db: DatabaseSync) {
  return openedDatabases.get(db);
}

const databaseError = (code: string, message: string) => new SbError({ code, message, retryable: false });
const isCorrupt = (error: unknown) => /SQLITE_NOTADB|not a database|malformed|SQLITE_CORRUPT/i.test(String(error));

export function openDatabase(path: string, options: OpenDatabaseOptions = {}): DatabaseSync {
  const migrations = options.migrations ?? MIGRATIONS;
  const now = options.now ?? (() => new Date());
  let db: DatabaseSync | undefined;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    chmodSync(dirname(path), 0o700);
    let version: number;
    if (existsSync(path)) {
      const validation = new DatabaseSync(path, { readOnly: true });
      try {
        const check = validation.prepare("PRAGMA quick_check").get() as { quick_check: string };
        if (check.quick_check !== "ok") throw databaseError("db_corrupt", "Database integrity check failed");
        version = Number((validation.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
        if (version > migrations.length) throw databaseError("db_schema_newer", "Database schema is newer than this application");
        if (version > 0 && version < migrations.length) {
          try {
            const backupDir = join(dirname(path), "backups");
            mkdirSync(backupDir, { recursive: true, mode: 0o700 });
            chmodSync(backupDir, 0o700);
            const backup = join(backupDir, `pre-migration-v${version}-${fileStamp(now())}.db`);
            validation.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
            chmodSync(backup, 0o600);
          } catch {
            throw databaseError("db_backup_failed", "Database backup failed");
          }
        }
      } catch (error) {
        if (error instanceof SbError) throw error;
        if (isCorrupt(error)) throw databaseError("db_corrupt", "Database is corrupt");
        throw error;
      } finally {
        validation.close();
      }
    } else {
      version = 0;
    }
    if (version > migrations.length) throw databaseError("db_schema_newer", "Database schema is newer than this application");
    db = new DatabaseSync(path);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;");
    for (let index = version; index < migrations.length; index += 1) {
      const next = index + 1;
      db.exec("BEGIN IMMEDIATE");
      try {
        const current = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
        if (current < next) {
          db.exec(migrations[index]!);
          db.exec(`PRAGMA user_version=${next}`);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    chmodSync(path, 0o600);
    const finalVersion = migrations.length;
    console.info(version > 0 && version < finalVersion ? `database: migrated v${version}→v${finalVersion}` : `database: opened v${finalVersion}`);
    openedDatabases.set(db, { path, migrations, now });
    return db;
  } catch (error) {
    try { db?.close(); } catch { throw error; }
    if (error instanceof SbError) throw error;
    if (isCorrupt(error)) throw databaseError("db_corrupt", "Database is corrupt");
    throw databaseError("db_open_failed", "Could not open database");
  }
}
