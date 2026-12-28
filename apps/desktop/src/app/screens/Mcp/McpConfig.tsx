import { useEffect, useRef, useState } from "react";
import { Button } from "@second-brain/ui";
import { useMcp, useShell } from "../../core-context";
import { ru } from "../../i18n/ru";

export function McpConfig({ tools }: { tools: readonly string[] }) {
  const mcp = useMcp();
  const shell = useShell();
  const [copied, setCopied] = useState<boolean | null>(null);
  const [shellConfig, setShellConfig] = useState<string | null>(null);
  const block = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!mcp && shell?.shell.getMcpConfig) void shell.shell.getMcpConfig().then(setShellConfig).catch(() => setShellConfig(null));
  }, [mcp, shell]);
  const config = mcp?.config ?? shellConfig;
  return (
    <section aria-labelledby="mcp-config-title" className="space-y-3 border-t border-border py-5">
      <h2 id="mcp-config-title" className="text-[15px] font-bold">
        {ru["mcp.config.title"]}
      </h2>
      {config === null || config === undefined ? (
        <p className="text-sm text-muted-foreground">{ru["mcp.later"]}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{ru["mcp.config.note"]}</p>
          <div className="space-y-3 rounded-[14px] bg-background p-4">
            {/* Long paths wrap: the block scrolls nowhere, and the copied text is still the exact config. */}
            <pre ref={block} className="whitespace-pre-wrap break-all font-mono text-[13px] leading-relaxed">
              {config}
            </pre>
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void copyText(config).then((ok) => {
                    // A refused copy leaves the text selected, so Ctrl+C works at once.
                    if (!ok && block.current) selectText(block.current);
                    setCopied(ok);
                  })
                }
              >
                {ru["mcp.copy"]}
              </Button>
              {copied !== null && <p role="status" className="text-sm">{copied ? ru["mcp.copy.ok"] : ru["mcp.copy.fail"]}</p>}
            </div>
          </div>
        </>
      )}
      {tools.length > 0 && (
        <div className="text-sm">
          <p className="font-semibold">{ru["mcp.tools.title"]}</p>
          <p className="font-mono text-[13px] text-muted-foreground">{tools.join(", ")}</p>
        </div>
      )}
    </section>
  );
}

function selectText(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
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
