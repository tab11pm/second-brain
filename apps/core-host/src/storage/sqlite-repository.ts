import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { SbError } from "@second-brain/plugin-sdk";
import type { ReadTx, Repository, WriteTx } from "@second-brain/core";
import { STORE_NAMES, type StoreName, type Stores, type SearchDocument } from "@second-brain/core";
import { buildSearchDocumentsFor, toSearchHit } from "@second-brain/core";
import { ATOM_TYPES, encodeRecentCursor, listReplacementsFrom, parseRecentQuery } from "@second-brain/core";
import { tokenize, foldSearchText, toFtsQuery } from "@second-brain/core";
import type { AtomType, SearchQuery } from "@second-brain/plugin-sdk";
import type { AtomRow } from "@second-brain/core";
import { databaseDetails, openDatabase } from "./migrations";
import { fileStamp } from "@second-brain/core";

type Dump = { [S in StoreName]: Stores[S][] };
const canonicalPath = (path: string) => {
  const absolute = resolve(path);
  try { return realpathSync(absolute); }
  catch { return join(realpathSync(dirname(absolute)), absolute.slice(dirname(absolute).length + 1)); }
};
const isLiveDatabasePath = (candidate: string, database: string) => {
  const canonicalDatabase = canonicalPath(database);
  const canonicalCandidate = canonicalPath(candidate);
  if (canonicalCandidate === canonicalDatabase || canonicalCandidate === `${canonicalDatabase}-wal` || canonicalCandidate === `${canonicalDatabase}-shm`) return true;
  try {
    const candidateStat = statSync(candidate);
    const databaseStat = statSync(database);
    return candidateStat.dev === databaseStat.dev && candidateStat.ino === databaseStat.ino;
  } catch { return false; }
};
function validateSnapshotFile(path: string, supportedVersion: number): number {
  const candidate = new DatabaseSync(path, { readOnly: true });
  try {
    if ((candidate.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check !== "ok") throw new Error("integrity");
    const version = Number((candidate.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
    if (version > supportedVersion) throw new SbError({ code: "backup_schema_unsupported", message: "Backup schema is not supported", retryable: false });
    const tables = new Set((candidate.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(({ name }) => name));
    for (const store of STORE_NAMES) {
      if (!tables.has(store)) throw new Error("missing store");
      const columns = candidate.prepare(`PRAGMA table_info(${store})`).all() as { name: string }[];
      if (!columns.some((column) => column.name === "id") || !columns.some((column) => column.name === "data")) throw new Error("store shape");
      for (const row of candidate.prepare(`SELECT id, data FROM ${store}`).all() as { id: string; data: string }[]) {
        const value: unknown = JSON.parse(row.data);
        if (typeof value !== "object" || value === null || Array.isArray(value) || (value as { id?: unknown }).id !== row.id) throw new Error("store row");
      }
    }
    if (version > 0) {
      if (!tables.has("meta")) throw new Error("missing marker");
      const format = candidate.prepare("SELECT value FROM meta WHERE key='format'").get() as { value: string } | undefined;
      if (format?.value !== "second-brain") throw new Error("format");
    }
    if (tables.has("search_fts")) candidate.prepare("SELECT count(*) AS count FROM search_fts").get();
    return version;
  } finally { candidate.close(); }
}
const validStore = (store: string): store is StoreName => STORE_NAMES.includes(store as StoreName);
// Equality filters as json_type + json_extract: the shape the expression indexes in migrations.ts are built for.
function whereClause(where: Record<string, unknown>): { sql: string; values: SQLInputValue[] } {
  const terms: string[] = [];
  const values: SQLInputValue[] = [];
  for (const [field, value] of Object.entries(where)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field)) throw new Error("Invalid repository field");
    if (value !== null && !["string", "number", "boolean", "undefined"].includes(typeof value)) {
      throw new Error("Repository equality filters support scalar values only");
    }
    const path = `$.${field}`;
    if (value === undefined) terms.push(`json_type(data, '${path}') IS NULL`);
    else if (value === null) terms.push(`json_type(data, '${path}') = 'null'`);
    else if (typeof value === "boolean") {
      terms.push(`json_type(data, '${path}') = '${value ? "true" : "false"}' AND json_extract(data, '${path}') = ?`);
      values.push(value ? 1 : 0);
    } else {
      terms.push(typeof value === "number"
        ? `json_type(data, '${path}') IN ('integer', 'real') AND json_extract(data, '${path}') = ?`
        : `json_type(data, '${path}') = 'text' AND json_extract(data, '${path}') = ?`);
      values.push(value as string | number);
    }
  }
  return { sql: terms.length ? ` WHERE ${terms.join(" AND ")}` : "", values };
}
export function createSqliteRepository(db: DatabaseSync): Repository {
  const details = databaseDetails(db);
  let documentBuilder: ((tx: ReadTx) => Promise<SearchDocument[]>) | undefined;
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
  function checkStore(store: string): asserts store is StoreName {
    if (!validStore(store)) throw new Error("Unknown repository store");
  }
  const readTx = (): ReadTx => ({
    async get(store, id) {
      checkStore(store);
      const row = db.prepare(`SELECT data FROM ${store} WHERE id = ?`).get(id) as { data: string } | undefined;
      return row ? JSON.parse(row.data) as Stores[typeof store] : undefined;
    },
    async all(store, where = {}) {
      checkStore(store);
      const { sql, values } = whereClause(where);
      const rows = db.prepare(`SELECT data FROM ${store}${sql}`).all(...values) as { data: string }[];
      return rows.map(({ data }) => JSON.parse(data) as Stores[typeof store]);
    },
    async count(store, where = {}) {
      checkStore(store);
      const { sql, values } = whereClause(where);
      return Number((db.prepare(`SELECT COUNT(*) AS n FROM ${store}${sql}`).get(...values) as { n: number }).n);
    },
  });
  const writeTx = (): WriteTx => ({
    ...readTx(),
    async put(store, row) {
      checkStore(store);
      db.prepare(`INSERT INTO ${store} (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`).run(row.id, JSON.stringify(row));
    },
    async delete(store, id) {
      checkStore(store);
      db.prepare(`DELETE FROM ${store} WHERE id = ?`).run(id);
    },
  });
  const transaction = async <T>(mode: "read" | "write", fn: () => Promise<T>): Promise<T> => serial(async () => {
    db.exec(mode === "write" ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = await fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  });

  const persistDocs = (docs: SearchDocument[]) => {
    const upsert = db.prepare(`INSERT INTO search_docs (doc_id, kind, session_id, project_id, source_id, event_at,
      ai_generated, superseded, title, body, raw_title, raw_body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(doc_id) DO UPDATE SET kind=excluded.kind, session_id=excluded.session_id,
      project_id=excluded.project_id, source_id=excluded.source_id, event_at=excluded.event_at,
      ai_generated=excluded.ai_generated, superseded=excluded.superseded, title=excluded.title,
      body=excluded.body, raw_title=excluded.raw_title, raw_body=excluded.raw_body`);
    for (const doc of docs) {
      const sessionId = doc.kind === "message"
        ? (db.prepare("SELECT json_extract(data, '$.sessionId') AS id FROM messages WHERE id=?").get(doc.id) as { id: string }).id
        : (db.prepare("SELECT json_extract(data, '$.sessionId') AS id FROM cards WHERE id=?").get(doc.id) as { id: string }).id;
      upsert.run(`${doc.kind}:${doc.id}`, doc.kind, sessionId, doc.projectId, doc.sourceId, doc.eventAt,
        doc.aiGenerated ? 1 : 0, doc.superseded ? 1 : 0, foldSearchText(doc.title), foldSearchText(doc.text), doc.title, doc.text);
    }
  };

  const refreshDocs = async (target: { sessionIds: Set<string>; messageIds: Set<string>; cardIds: Set<string> }) => {
    const sessionIds = [...target.sessionIds];
    for (const id of sessionIds) {
      db.prepare("DELETE FROM search_docs WHERE session_id=?").run(id);
    }
    for (const id of target.messageIds) db.prepare("DELETE FROM search_docs WHERE doc_id=?").run(`message:${id}`);
    for (const id of target.cardIds) db.prepare("DELETE FROM search_docs WHERE doc_id=?").run(`card:${id}`);
    persistDocs(await buildSearchDocumentsFor(readTx(), { sessionIds, messageIds: [...target.messageIds], cardIds: [...target.cardIds] }));
  };

  const findCardIdsForChunks = (ids: Set<string>) => {
    for (const id of ids) {
      const rows = db.prepare("SELECT id FROM cards WHERE json_extract(data, '$.chunkId')=?").all(id) as { id: string }[];
      rows.forEach((row) => target.cardIds.add(row.id));
    }
  };
  let target = { sessionIds: new Set<string>(), messageIds: new Set<string>(), cardIds: new Set<string>() };
  const track = async (store: StoreName, id: string, before?: Stores[StoreName], after?: Stores[StoreName]) => {
    const collect = (row?: Stores[StoreName]) => {
      if (!row) return;
      if (store === "messages") {
        target.messageIds.add(id);
      } else if (store === "sessions") {
        const session = row as Stores["sessions"];
        const other = (session === before ? after : before) as Stores["sessions"] | undefined;
        if (!other || session.title !== other.title || session.projectId !== other.projectId || session.sourceId !== other.sourceId) target.sessionIds.add(id);
      }
      else if (store === "cards") {
        target.cardIds.add(id);
      } else if (store === "chunks") {
        const chunk = row as Stores["chunks"];
        for (const card of db.prepare("SELECT id FROM cards WHERE json_extract(data, '$.chunkId')=?").all(chunk.id) as { id: string }[]) target.cardIds.add(card.id);
      } else if (store === "atoms") {
        const atom = row as Stores["atoms"];
        target.cardIds.add(atom.cardId);
        if (atom.supersedesAtomId) {
          const replaced = db.prepare("SELECT json_extract(data, '$.cardId') AS cardId FROM atoms WHERE id=?").get(atom.supersedesAtomId) as { cardId: string } | undefined;
          if (replaced) target.cardIds.add(replaced.cardId);
        }
        for (const replaced of db.prepare("SELECT data FROM atoms WHERE json_extract(data, '$.supersedesAtomId')=?").all(id) as { data: string }[]) target.cardIds.add((JSON.parse(replaced.data) as Stores["atoms"]).cardId);
      }
    };
    collect(before);
    collect(after);
    // Only an existing message can be referenced by a chunk; a new message (no `before`) needs no scan of the session's chunks.
    if (store === "messages" && before) {
      const oldSession = (before as Stores["messages"]).sessionId;
      const newSession = (after as Stores["messages"] | undefined)?.sessionId;
      for (const sessionId of new Set([oldSession, newSession])) if (sessionId) {
        for (const row of db.prepare("SELECT data FROM chunks WHERE json_extract(data, '$.sessionId')=?").all(sessionId) as { data: string }[]) {
          const chunk = JSON.parse(row.data) as Stores["chunks"];
          if (chunk.refs.some((ref) => ref.messageId === id)) findCardIdsForChunks(new Set([chunk.id]));
        }
      }
    }
  };

  // shortcut: one queue serializes reads behind writes; revisit if S2-2b search shows measurable delay.
  return {
    read: (fn) => transaction("read", () => fn(readTx())),
    write: (fn) => transaction("write", async () => {
      target = { sessionIds: new Set(), messageIds: new Set(), cardIds: new Set() };
      const tx = writeTx();
      const tracked: WriteTx = {
        ...tx,
        async put(store, row) {
          const before = await tx.get(store, row.id) as Stores[StoreName] | undefined;
          await tx.put(store, row);
          await track(store, row.id, before, row as Stores[StoreName]);
        },
        async delete(store, id) {
          const before = await tx.get(store, id) as Stores[StoreName] | undefined;
          await tx.delete(store, id);
          await track(store, id, before);
        },
      };
      const result = await fn(tracked);
      if (target.sessionIds.size || target.messageIds.size || target.cardIds.size) await refreshDocs(target);
      return result;
    }),
    dump: () => transaction("read", async () => {
      const dump = Object.fromEntries(STORE_NAMES.map((store) => [store,
        (db.prepare(`SELECT data FROM ${store}`).all() as { data: string }[]).map(({ data }) => JSON.parse(data)),
      ]));
      return dump as Dump;
    }),
    replaceAll(data) {
      return transaction("write", async () => {
        for (const store of STORE_NAMES) {
          db.exec(`DELETE FROM ${store}`);
          const insert = db.prepare(`INSERT INTO ${store} (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`);
          for (const row of data[store] ?? []) insert.run(row.id, JSON.stringify(row));
        }
        db.exec("DELETE FROM search_docs");
        if (documentBuilder) {
          persistDocs(await documentBuilder(readTx()));
          db.prepare("UPDATE meta SET value='1' WHERE key='search_index_version'").run();
        } else db.prepare("UPDATE meta SET value='pending' WHERE key='search_index_version'").run();
      });
    },
    async rebuildSearchIndex(builder) {
      documentBuilder = builder;
      await transaction("write", async () => {
        const index = db.prepare("SELECT value FROM meta WHERE key='search_index_version'").get() as { value: string } | undefined;
        if (index?.value !== "1") {
          db.exec("DELETE FROM search_docs");
          persistDocs(await builder(readTx()));
          db.prepare("UPDATE meta SET value='1' WHERE key='search_index_version'").run();
        }
      });
    },
    snapshotTo(path) {
      if (!details) return Promise.reject(new SbError({ code: "backup_failed", message: "Резервная копия базы недоступна.", retryable: false }));
      return serial(async () => {
        const destination = resolve(path);
        const parent = dirname(destination);
        const temporary = `${destination}.tmp-${randomUUID()}`;
        try {
          mkdirSync(parent, { recursive: true, mode: 0o700 });
          if (isLiveDatabasePath(destination, details.path)) throw new Error("live database destination");
          const quoted = temporary.replaceAll("'", "''");
          db.exec(`VACUUM INTO '${quoted}'`);
          const check = new DatabaseSync(temporary, { readOnly: true });
          try {
            if ((check.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check !== "ok") throw new Error("integrity");
            const format = check.prepare("SELECT value FROM meta WHERE key='format'").get() as { value: string } | undefined;
            if (format?.value !== "second-brain") throw new Error("format");
          } finally { check.close(); }
          chmodSync(temporary, 0o600);
          renameSync(temporary, destination);
          return { sizeBytes: statSync(destination).size, createdAt: details.now().toISOString() };
        } catch {
          rmSync(temporary, { force: true });
          throw new SbError({ code: "backup_failed", message: "Не удалось создать резервную копию базы.", retryable: false });
        }
      });
    },
    swapFrom(path, fixup, afterValidated) {
      if (!details) return Promise.reject(new SbError({ code: "backup_invalid", message: "Восстановление базы недоступно.", retryable: false }));
      const source = resolve(path);
      const staged = join(dirname(details.path), `.restore-${randomUUID()}.db`);
      const validate = serial(async () => {
        if (isLiveDatabasePath(source, details.path) || existsSync(`${source}-wal`) || existsSync(`${source}-shm`)) throw new SbError({ code: "backup_invalid", message: "Cannot restore the live database file", retryable: false });
        try {
          if (!existsSync(source)) throw new Error("missing");
          copyFileSync(source, staged);
          chmodSync(staged, 0o600);
          const version = validateSnapshotFile(staged, details.migrations.length);
          if (version < details.migrations.length) {
            const upgraded = openDatabase(staged, { migrations: details.migrations, now: details.now });
            upgraded.close();
          }
          validateSnapshotFile(staged, details.migrations.length);
          return staged;
        } catch (error) {
          rmSync(staged, { force: true });
          if (error instanceof SbError) throw error;
          throw new SbError({ code: "backup_invalid", message: "Could not validate database snapshot", retryable: false });
        }
      });
      return validate.then(async () => {
        try {
          await afterValidated?.();
          return await serial(async () => {
            let attached = false;
            try {
              const backupDir = join(dirname(details.path), "backups");
              mkdirSync(backupDir, { recursive: true, mode: 0o700 });
              chmodSync(backupDir, 0o700);
              const safetyPath = join(backupDir, `pre-restore-${fileStamp(details.now())}-${randomUUID()}.db`);
              db.exec(`VACUUM INTO '${safetyPath.replaceAll("'", "''")}'`);
              chmodSync(safetyPath, 0o600);
              db.prepare("ATTACH DATABASE ? AS restore_db").run(staged);
              attached = true;
              db.exec("BEGIN IMMEDIATE");
              try {
                for (const store of STORE_NAMES) {
                  db.exec(`DELETE FROM main.${store}; INSERT INTO main.${store} SELECT * FROM restore_db.${store};`);
                }
                db.exec("DELETE FROM main.search_docs");
                if (documentBuilder) {
                  persistDocs(await documentBuilder(readTx()));
                  db.prepare("UPDATE meta SET value='1' WHERE key='search_index_version'").run();
                } else db.prepare("UPDATE meta SET value='pending' WHERE key='search_index_version'").run();
                await fixup(writeTx());
                db.exec("COMMIT");
              } catch (error) { db.exec("ROLLBACK"); throw error; }
              db.exec("DETACH DATABASE restore_db");
              attached = false;
              return { safetyPath };
            } finally {
              if (attached) db.exec("DETACH DATABASE restore_db");
            }
          });
        } finally {
          rmSync(staged, { force: true });
        }
      }).catch((error: unknown) => {
        rmSync(staged, { force: true });
        if (error instanceof SbError) throw error;
        throw new SbError({ code: "backup_invalid", message: "Не удалось восстановить резервную копию базы.", retryable: false });
      });
    },
    search(query: SearchQuery, now) {
      return transaction("read", async () => {
        const terms = tokenize(query.text);
        const match = toFtsQuery(query.text);
        if (!terms.length || !match) return { items: [], total: 0, cursor: null, hasMore: false };
        const conditions = ["search_fts MATCH ?"];
        const values: SQLInputValue[] = [match];
        const addIn = (column: string, list?: string[]) => {
          if (list?.length) { conditions.push(`${column} IN (${list.map(() => "?").join(",")})`); values.push(...list); }
        };
        addIn("d.project_id", query.projectIds);
        addIn("d.source_id", query.sourceIds);
        addIn("d.kind", query.kinds);
        if (query.from) { conditions.push("d.event_at >= ?"); values.push(query.from); }
        if (query.to) { conditions.push("d.event_at <= ?"); values.push(query.to); }
        if (query.from || query.to) conditions.push("d.event_at IS NOT NULL");
        if ((query.actuality ?? "current") === "current") conditions.push("d.superseded=0");
        if (query.actuality === "superseded") conditions.push("d.superseded=1");
        const where = conditions.join(" AND ");
        const requested = query.limit ?? 20;
        const limit = Number.isFinite(requested) ? Math.min(50, Math.max(1, Math.floor(requested))) : 20;
        const parsed = Number(query.cursor);
        const offset = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
        const total = Number((db.prepare(`SELECT COUNT(*) AS count FROM search_fts JOIN search_docs d ON d.rowid=search_fts.rowid WHERE ${where}`).get(...values) as { count: number }).count);
        const rank = `bm25(search_fts, 10.0, 1.0)`;
        const score = query.preferFresh
          ? `-${rank} * CASE WHEN d.event_at IS NULL THEN 1.0 ELSE exp(-max(0.0, julianday(?) - julianday(d.event_at)) / 120.0 * ln(2.0)) END`
          : `-${rank}`;
        const pageValues = query.preferFresh ? [now.toISOString(), ...values] : [...values];
        pageValues.push(limit, offset);
        const rows = db.prepare(`SELECT d.doc_id, d.kind, d.project_id, d.source_id, d.event_at, d.ai_generated,
          d.superseded, d.raw_title, d.raw_body, ${score} AS score
          FROM search_fts JOIN search_docs d ON d.rowid=search_fts.rowid WHERE ${where}
          ORDER BY score DESC, d.event_at IS NULL ASC, d.event_at DESC, d.doc_id ASC LIMIT ? OFFSET ?`).all(...pageValues) as { doc_id: string; kind: "card" | "message"; project_id: string; source_id: string; event_at: string | null; ai_generated: number; superseded: number; raw_title: string; raw_body: string }[];
        const items = rows.map((row) => toSearchHit({ kind: row.kind, id: row.doc_id.slice(row.kind.length + 1), projectId: row.project_id,
          sourceId: row.source_id, title: row.raw_title, text: row.raw_body, eventAt: row.event_at,
          aiGenerated: row.ai_generated === 1, superseded: row.superseded === 1 }, terms));
        const end = offset + items.length;
        return { items, total, cursor: end < total ? String(end) : null, hasMore: end < total };
      });
    },
    listRecentCards(query) {
      return transaction("read", async () => {
        const p = parseRecentQuery(query);
        // The period (kind and since) also feeds the counts; the types filter only narrows the listed cards.
        const period = ["d.kind = 'card'"];
        const periodValues: SQLInputValue[] = [];
        if (p.since !== null) { period.push("d.event_at >= ?"); periodValues.push(p.since); }
        const matching = [...period];
        const matchingValues = [...periodValues];
        if (p.types) {
          matching.push(`EXISTS (SELECT 1 FROM atoms a WHERE json_extract(a.data, '$.cardId') = substr(d.doc_id, 6) AND json_extract(a.data, '$.type') IN (${p.types.map(() => "?").join(",")}))`);
          matchingValues.push(...p.types);
        }
        const total = Number((db.prepare(`SELECT COUNT(*) AS n FROM search_docs d WHERE ${matching.join(" AND ")}`).get(...matchingValues) as { n: number }).n);
        const counts = Object.fromEntries(ATOM_TYPES.map((type) => [type, 0])) as Record<AtomType, number>;
        const countRows = db.prepare(`SELECT json_extract(a.data, '$.type') AS type, COUNT(*) AS n FROM search_docs d
          JOIN atoms a ON json_extract(a.data, '$.cardId') = substr(d.doc_id, 6) WHERE ${period.join(" AND ")} GROUP BY type`).all(...periodValues) as { type: AtomType; n: number }[];
        for (const row of countRows) counts[row.type] = Number(row.n);

        // Keyset cursor: rows strictly after the last card of the previous page, so a card that appears in between cannot repeat or hide one.
        const page = [...matching];
        const pageValues = [...matchingValues];
        if (p.after) {
          const key = `card:${p.after.id}`;
          if (p.after.eventAt === null) { page.push("(d.event_at IS NULL AND d.doc_id > ?)"); pageValues.push(key); }
          else { page.push("(d.event_at < ? OR d.event_at IS NULL OR (d.event_at = ? AND d.doc_id > ?))"); pageValues.push(p.after.eventAt, p.after.eventAt, key); }
        }
        const rows = db.prepare(`SELECT d.doc_id, d.project_id, d.source_id, d.event_at, d.superseded, d.raw_title FROM search_docs d
          WHERE ${page.join(" AND ")} ORDER BY d.event_at DESC, d.doc_id ASC LIMIT ?`).all(...pageValues, p.limit + 1) as
          { doc_id: string; project_id: string; source_id: string; event_at: string | null; superseded: number; raw_title: string }[];
        const hasMore = rows.length > p.limit;
        const pageRows = rows.slice(0, p.limit);
        const types = p.types ? new Set(p.types) : null;
        const atomsOf = db.prepare("SELECT data FROM atoms WHERE json_extract(data, '$.cardId') = ?");
        const items = pageRows.map((row) => {
          const id = row.doc_id.slice("card:".length);
          const atoms = (atomsOf.all(id) as { data: string }[])
            .map(({ data }) => JSON.parse(data) as AtomRow)
            .filter((atom) => !types || types.has(atom.type))
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
            .map((atom) => ({ id: atom.id, type: atom.type, text: atom.text }));
          return { id, title: row.raw_title, projectId: row.project_id, sourceId: row.source_id, eventAt: row.event_at, superseded: row.superseded === 1, atoms };
        });
        const last = pageRows[pageRows.length - 1];
        return { items, total, counts, cursor: hasMore && last ? encodeRecentCursor(last.event_at, last.doc_id.slice("card:".length)) : null, hasMore };
      });
    },
    listReplacements() {
      return transaction("read", () => listReplacementsFrom(readTx()));
    },
  };
}
