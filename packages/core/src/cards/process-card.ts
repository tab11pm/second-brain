import type { LlmProviderCapability, PluginContext, ProviderConfig, Tariff } from "@second-brain/plugin-sdk";
import type { Repository } from "../repository";
import type { AtomRow, CardRow, JobRow, UsageRow } from "../rows";
import { parseCardOutput, type CardOutput } from "./output";
import { buildCardPrompt, PROCESSOR_VERSION, PROMPT_VERSION } from "./prompt";

export interface CardDeps {
  repo: Repository;
  provider: LlmProviderCapability;
  ctx: PluginContext;
  config: ProviderConfig;
  now: () => Date;
}

// Matches supersedes texts across case, Unicode form and spacing (AI-07).
function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

// Reads, calls the provider and validates outside any write; only the final publish is a write (AI-05).
export async function processCardJob(deps: CardDeps, job: JobRow, signal: AbortSignal): Promise<void> {
  const chunkId = job.payload.chunkId;
  if (chunkId === undefined) throw new Error("card job without chunkId");

  const input = await deps.repo.read(async (tx) => {
    const chunk = await tx.get("chunks", chunkId);
    if (!chunk) return null;
    const session = await tx.get("sessions", chunk.sessionId);
    if (!session) return null;
    const project = await tx.get("projects", session.projectId);
    if (!project) return null;
    const msgs: { id: string; role: string; text: string }[] = [];
    for (const r of chunk.refs) {
      const m = await tx.get("messages", r.messageId);
      if (!m?.current) return null;
      msgs.push({ id: m.id, role: m.role, text: m.maskedText.slice(r.start, r.end) });
    }
    const settings = await tx.get("settings", "provider");
    const tariff = (settings?.value as { tariff?: Tariff | null } | null | undefined)?.tariff ?? null;
    return { chunk, session, projectName: project.displayName, msgs, tariff };
  });
  if (!input) return;
  const { chunk, session, projectName, msgs, tariff } = input;

  const result = await deps.provider.generate(
    deps.ctx,
    deps.config,
    buildCardPrompt(session, projectName, msgs),
    signal,
  );
  // Usage is recorded whenever the provider reported it, including rejected or dropped results (LLM-04, LLM-06).
  const at = deps.now().toISOString();
  const usage = result.usage;
  const usageRow: UsageRow | null =
    usage === null
      ? null
      : {
          id: crypto.randomUUID(),
          jobId: job.id,
          providerId: deps.ctx.pluginId,
          model: deps.config.model || deps.ctx.pluginId,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cost: tariff
            ? {
                amount: (usage.inputTokens / 1e6) * tariff.inputPer1M + (usage.outputTokens / 1e6) * tariff.outputPer1M,
                currency: tariff.currency,
              }
            : null,
          priceSource: tariff ? "tariff" : null,
          at,
        };
  const recordUsage = async (): Promise<void> => {
    if (usageRow) await deps.repo.write((tx) => tx.put("usage", usageRow));
  };

  if (signal.aborted) {
    await recordUsage();
    return;
  }
  let output: CardOutput;
  try {
    output = parseCardOutput(result.output, new Set(chunk.refs.map((r) => r.messageId)));
  } catch (e) {
    await recordUsage();
    throw e;
  }

  // The project's other atoms are read only when an answer supersedes something: reading them per card is O(cards) per job.
  const priorAtomIds = new Map<string, string>();
  if (output.cards.some((card) => card.atoms.some((atom) => atom.supersedes !== undefined))) {
    const atoms = await deps.repo.read(async (tx) => {
      const out: AtomRow[] = [];
      for (const card of (await tx.all("cards", { projectId: session.projectId })).filter((c) => c.chunkId !== chunk.id)) {
        out.push(...(await tx.all("atoms", { cardId: card.id })));
      }
      return out;
    });
    for (const a of atoms) {
      const key = normalizeText(a.text);
      if (!priorAtomIds.has(key)) priorAtomIds.set(key, a.id);
    }
  }

  const cards: CardRow[] = [];
  const newAtoms: AtomRow[] = [];
  for (const card of output.cards) {
    const cardId = crypto.randomUUID();
    cards.push({
      id: cardId,
      projectId: session.projectId,
      sessionId: session.id,
      chunkId: chunk.id,
      title: card.title,
      summary: card.summary,
      keywords: card.keywords,
      searchQuestions: card.searchQuestions,
      revision: 0, // set in the publish write, from the chunk's previous cards
      status: "ready",
      schemaVersion: 1,
      processorVersion: PROCESSOR_VERSION,
      promptVersion: PROMPT_VERSION,
      modelId: deps.config.model || deps.ctx.pluginId,
      inputHash: chunk.inputHash,
      createdAt: at,
    });
    for (const atom of card.atoms) {
      const target = atom.supersedes === undefined ? undefined : priorAtomIds.get(normalizeText(atom.supersedes));
      newAtoms.push({
        id: crypto.randomUUID(),
        cardId,
        type: atom.type,
        text: atom.text,
        evidenceRefs: atom.refs,
        supersedesAtomId: target ?? null,
        confirmationStatus: target ? "suggested" : null,
      });
    }
  }

  // A late answer is dropped unless the chunk, its session and its messages are still the ones it was made for.
  await deps.repo.write(async (tx) => {
    if (usageRow) await tx.put("usage", usageRow);
    const current = await tx.get("chunks", chunk.id);
    if (!current || current.generation !== chunk.generation || current.inputHash !== chunk.inputHash) return;
    if (!(await tx.get("sessions", session.id))) return;
    for (const r of current.refs) {
      const m = await tx.get("messages", r.messageId);
      if (!m?.current) return;
    }

    const previous = await tx.all("cards", { chunkId: chunk.id });
    for (const c of previous) {
      for (const a of await tx.all("atoms", { cardId: c.id })) await tx.delete("atoms", a.id);
      await tx.delete("cards", c.id);
    }
    const revision = previous.reduce((max, c) => Math.max(max, c.revision), 0) + 1;
    for (const c of cards) await tx.put("cards", { ...c, revision });
    for (const a of newAtoms) await tx.put("atoms", a);
    if (usageRow) await tx.put("usage", usageRow);
  });
}
