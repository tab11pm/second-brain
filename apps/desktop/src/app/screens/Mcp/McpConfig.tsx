import { useState } from "react";
import { Button } from "@second-brain/ui";
import { useMcp } from "../../core-context";
import { ru } from "../../i18n/ru";

export function McpConfig() {
  const mcp = useMcp();
  const [copied, setCopied] = useState<boolean | null>(null);
  if (mcp === null) {
    return (
      <section aria-labelledby="mcp-config-title" className="space-y-2 rounded-md border bg-card p-4">
        <h2 id="mcp-config-title" className="font-semibold">
          {ru["mcp.config.title"]}
        </h2>
        <p className="text-muted-foreground">{ru["mcp.later"]}</p>
      </section>
    );
  }
  const { config } = mcp;
  return (
    <section aria-labelledby="mcp-config-title" className="space-y-2 rounded-md border bg-card p-4">
      <h2 id="mcp-config-title" className="font-semibold">
        {ru["mcp.config.title"]}
      </h2>
      <p className="text-muted-foreground">{ru["mcp.config.note"]}</p>
      <pre className="overflow-x-auto rounded-md border p-3 text-sm">{config}</pre>
      <div className="flex items-center gap-2">
        <Button variant="outline" onClick={() => void copyText(config).then(setCopied)}>
          {ru["mcp.copy"]}
        </Button>
        {copied !== null && <p role="status">{copied ? ru["mcp.copy.ok"] : ru["mcp.copy.fail"]}</p>}
      </div>
    </section>
  );
}

// navigator.clipboard is missing outside secure contexts; both that and a refused write count as a failure.
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
