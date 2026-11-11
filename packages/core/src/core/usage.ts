import type { ImportEstimate, Money, Tariff, UsageSummary } from "@second-brain/plugin-sdk";
import { estimateTokens } from "../cards/estimate";
import { eligibleSessions } from "../import/schedule";
import type { ReadTx } from "../repository";
import type { UsageRow } from "../rows";

// LLM-04: the cost is shown only when every row has one, in the same currency. Otherwise it is unknown (null).
export function summarizeUsage(rows: UsageRow[]): UsageSummary {
  const first: Money | null = rows[0]?.cost ?? null;
  const costs = rows.map((r) => r.cost);
  return {
    inputTokens: rows.reduce((sum, r) => sum + r.inputTokens, 0),
    outputTokens: rows.reduce((sum, r) => sum + r.outputTokens, 0),
    cost:
      first !== null && costs.every((c) => c !== null && c.currency === first.currency)
        ? { amount: costs.reduce((sum, c) => sum + (c?.amount ?? 0), 0), currency: first.currency }
        : null,
  };
}

// LLM-05: the volume before the first run. The money figure needs a tariff; the UI labels it approximate.
export async function readImportEstimate(tx: ReadTx, tariff: Tariff | null): Promise<ImportEstimate> {
  const sessions = (await eligibleSessions(tx)).filter((s) => s.cursor === null);
  const ids = new Set(sessions.map((s) => s.id));
  const messages = (await tx.all("messages", { current: true })).filter((m) => ids.has(m.sessionId)).length;
  const approxTokens = estimateTokens(sessions.reduce((sum, s) => sum + s.sizeBytes, 0));
  return {
    sessions: sessions.length,
    messages,
    approxTokens,
    approxCost: tariff ? { amount: (approxTokens / 1e6) * tariff.inputPer1M, currency: tariff.currency } : null,
  };
}
