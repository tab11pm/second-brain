import {
  SbError,
  type ChangePage,
  type ConnectorCapability,
  type PluginContext,
} from "@second-brain/plugin-sdk";
import { sha256 } from "../prep/hash";
import { maskSecrets } from "../prep/mask";
import { CHUNKING_VERSION, chunkMessages, type ChunkRef } from "../prep/chunk";
import type { Repository } from "../repository";
import type { ChunkRow, JobRow, MessageRow, SessionRow } from "../rows";
import { hasOpenJob, newJob, stampOf } from "./schedule";

export const DEFAULT_MAX_INPUT_CHARS = 2000;

// Reads pages until hasMore is false. Each page is one write, so the cursor only moves together with its records.
export async function importSession(
  repo: Repository,
  job: JobRow,
  connector: ConnectorCapability,
  ctx: PluginContext,
  signal: AbortSignal,
  now: Date,
): Promise<void> {
  const sessionId = job.payload.sessionId;
  if (sessionId === undefined) throw new Error("import job without sessionId");
  const loaded = await repo.read(async (tx) => ({
    session: await tx.get("sessions", sessionId),
    settings: await tx.get("settings", "provider"),
  }));
  if (!loaded.session) return;
  const maxChars = maxInputChars(loaded.settings?.value);
  // The stamp known now: a file that grows during this import differs from it at the next sync and is read again.
  const startedStamp = stampOf(loaded.session);

  let session = loaded.session;
  let hasMore = true;
  while (hasMore) {
    if (signal.aborted) return;
    const page = await connector.readChanges(ctx, { locator: session.locator, cursor: session.cursor }, signal);
    if (signal.aborted) return;

    const unknown = page.issues.find((i) => i.kind === "unknown_format");
    if (unknown) {
      await repo.write(async (tx) => {
        const row = await tx.get("sessions", sessionId);
        if (row) await tx.put("sessions", { ...row, issue: unknown });
      });
      throw new SbError({ code: "unknown_format", message: "unknown_format: record format is not supported", retryable: false });
    }

    const plan = await planPage(repo, session, page, maxChars, now);
    if (signal.aborted) return;
    const at = now.toISOString();
    await repo.write(async (tx) => {
      const row = await tx.get("sessions", sessionId);
      if (!row) return;
      for (const m of plan.messages) await tx.put("messages", m);
      for (const c of plan.chunks) await tx.put("chunks", c);
      for (const chunkId of plan.chunkIds) {
        const key = `card:${chunkId}`;
        if (await hasOpenJob(tx, key)) continue;
        await tx.put("jobs", newJob("card", key, { chunkId, sessionId }, row.projectId, at));
      }
      // The last page marks the import finished, in the same write as its cursor.
      await tx.put("sessions", {
        ...row,
        cursor: page.cursor,
        processedThroughOrder: plan.processedThroughOrder,
        issue: page.issues[0] ?? null,
        ...(page.hasMore ? {} : { importedStamp: startedStamp }),
      });
    });

    session = { ...session, cursor: page.cursor, processedThroughOrder: plan.processedThroughOrder, issue: page.issues[0] ?? null };
    hasMore = page.hasMore;
  }
}

interface PagePlan {
  messages: MessageRow[];
  chunks: ChunkRow[];
  chunkIds: string[];
  processedThroughOrder: number;
}

// All masking, hashing and reads happen here, outside any write. The write that follows only puts rows.
async function planPage(
  repo: Repository,
  session: SessionRow,
  page: ChangePage,
  maxChars: number,
  now: Date,
): Promise<PagePlan> {
  const incoming: { externalId: string; order: number; role: MessageRow["role"]; eventAt: string | null; text: string; hash: string }[] = [];
  for (const m of page.messages) {
    const text = maskSecrets(m.text).text;
    incoming.push({ externalId: m.externalId, order: m.order, role: m.role, eventAt: m.eventAt, text, hash: await sha256(text) });
  }

  // Only the current revisions this page names are read, one keyed lookup each; the session is never loaded whole.
  const latest = new Map<string, MessageRow>();
  await repo.read(async (tx) => {
    for (const m of incoming) {
      if (latest.has(m.externalId)) continue;
      const [old] = await tx.all("messages", { sessionId: session.id, externalMessageId: m.externalId, current: true });
      if (old) latest.set(m.externalId, old);
    }
  });

  // Classify; a repeated externalId later in the page is compared with its earlier revision.
  const messages = new Map<string, MessageRow>();
  const fresh: { row: MessageRow; supersedes: string | null }[] = [];
  const importedAt = now.toISOString();
  for (const m of incoming) {
    const old = latest.get(m.externalId);
    if (old?.hash === m.hash) continue;
    const row: MessageRow = {
      id: crypto.randomUUID(),
      sessionId: session.id,
      externalMessageId: m.externalId,
      revision: old ? old.revision + 1 : 1,
      current: true,
      role: m.role,
      order: m.order,
      maskedText: m.text,
      hash: m.hash,
      eventAt: m.eventAt,
      importedAt,
    };
    if (old) messages.set(old.id, { ...old, current: false });
    messages.set(row.id, row);
    latest.set(m.externalId, row);
    fresh.push({ row, supersedes: old?.id ?? null });
  }

  const processed = session.processedThroughOrder;
  // Existing chunks matter only when a changed message lies inside the processed range; otherwise the session is not read.
  const needsOld = fresh.some(({ row, supersedes }) => supersedes !== null && row.order <= processed);
  const snapChunks = needsOld ? await repo.read((tx) => tx.all("chunks", { sessionId: session.id })) : [];
  const texts = new Map<string, string>(fresh.map(({ row }): [string, string] => [row.id, row.maskedText]));
  if (needsOld) {
    await repo.read(async (tx) => {
      for (const id of new Set(snapChunks.flatMap((c) => c.refs.map((r) => r.messageId)))) {
        if (texts.has(id)) continue;
        const old = await tx.get("messages", id);
        if (old?.current) texts.set(id, old.maskedText);
      }
    });
  }
  const textOf = (id: string): string => {
    const text = texts.get(id);
    if (text === undefined) throw new Error(`chunk refers to unknown message ${id}`);
    return text;
  };

  // A changed message inside the processed range keeps its chunks: refs move to the new revision, and any text
  // past what the old revision covered becomes new chunks (tails). Positions are kept, so the text may shift.
  const chunks = new Map(snapChunks.map((c) => [c.id, { ...c, refs: c.refs.map((r) => ({ ...r })) }]));
  const regenerated = new Set<string>();
  const tails: { row: MessageRow; from: number }[] = [];
  for (const { row, supersedes } of fresh) {
    if (supersedes === null || row.order > processed) continue;
    let covered = 0;
    for (const c of chunks.values()) {
      const old = c.refs.filter((r) => r.messageId === supersedes);
      if (old.length === 0) continue;
      covered = Math.max(covered, ...old.map((r) => r.end));
      c.refs = remapRefs(c.refs, supersedes, row.id, row.maskedText.length);
      if (!regenerated.has(c.id)) {
        regenerated.add(c.id);
        c.generation += 1;
      }
    }
    if (covered < row.maskedText.length) tails.push({ row, from: covered });
  }

  // New messages past the processed range, and changed messages past it, are chunked; so are the tails.
  const inputs: { id: string; text: string; order: number; offset: number }[] = [];
  for (const { row, supersedes } of fresh) {
    if (supersedes === null || row.order > processed) inputs.push({ id: row.id, text: row.maskedText, order: row.order, offset: 0 });
  }
  for (const { row, from } of tails) inputs.push({ id: row.id, text: row.maskedText.slice(from), order: row.order, offset: from });
  inputs.sort((a, b) => a.order - b.order);
  const offsets = new Map(inputs.map((i) => [i.id, i.offset]));

  const created: ChunkRow[] = [];
  for (const { refs } of chunkMessages(inputs.map(({ id, text }) => ({ id, text })), maxChars)) {
    const shifted = refs.map((r) => ({ ...r, start: r.start + (offsets.get(r.messageId) ?? 0), end: r.end + (offsets.get(r.messageId) ?? 0) }));
    created.push({
      id: crypto.randomUUID(),
      sessionId: session.id,
      refs: shifted,
      inputHash: await refsHash(shifted, textOf),
      chunkingVersion: CHUNKING_VERSION,
      generation: 1,
    });
  }

  const updated = [...chunks.values()].filter((c) => regenerated.has(c.id));
  for (const c of updated) c.inputHash = await refsHash(c.refs, textOf);

  const chunkRows = [...created, ...updated];
  return {
    messages: [...messages.values()],
    chunks: chunkRows,
    chunkIds: chunkRows.map((c) => c.id),
    processedThroughOrder: Math.max(processed, ...fresh.filter(({ row }) => row.order > processed).map(({ row }) => row.order)),
  };
}

// Keeps refs within the new text: a ref starting past its end is dropped (its text is re-chunked as a tail).
function remapRefs(refs: ChunkRef[], oldId: string, newId: string, length: number): ChunkRef[] {
  return refs.flatMap((r) => {
    if (r.messageId !== oldId) return [r];
    if (r.start >= length && length > 0) return [];
    return [{ messageId: newId, start: r.start, end: Math.min(r.end, length) }];
  });
}

export async function refsHash(refs: ChunkRef[], textOf: (id: string) => string): Promise<string> {
  return sha256(refs.map((r) => textOf(r.messageId).slice(r.start, r.end)).join(""));
}

function maxInputChars(value: unknown): number {
  const n = typeof value === "object" && value !== null ? (value as { maxInputChars?: unknown }).maxInputChars : undefined;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_INPUT_CHARS;
}
