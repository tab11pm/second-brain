import { useId, useState } from "react";
import { Label, Switch } from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import { useRouteFocus } from "../../use-route-focus";
import { McpConfig } from "./McpConfig";
import { McpSandbox } from "./McpSandbox";

export function Mcp() {
  const ref = useRouteFocus();
  const [closed, setClosed] = useState(false);
  return (
    <section className="space-y-8">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.mcp"]}
      </h1>
      <McpStatus closed={closed} onClosedChange={setClosed} />
      <McpConfig />
      <McpSandbox closed={closed} />
    </section>
  );
}

function McpStatus({ closed, onClosedChange }: { closed: boolean; onClosedChange: (next: boolean) => void }) {
  const uid = useId();
  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-2 rounded-md border bg-card p-4">
      <h2 id={`${uid}-title`} className="font-semibold">
        {ru["mcp.status.title"]}
      </h2>
      <p>{closed ? ru["mcp.host.stopped"] : ru["mcp.host"]}</p>
      <p>{ru["mcp.bridge"]}</p>
      {closed && <p role="status">{ru["mcp.closed"]}</p>}
      <div className="flex items-center gap-2">
        <Switch id={`${uid}-closed`} checked={closed} onCheckedChange={onClosedChange} />
        <Label htmlFor={`${uid}-closed`}>{ru["mcp.closed.toggle"]}</Label>
      </div>
    </section>
  );
}
