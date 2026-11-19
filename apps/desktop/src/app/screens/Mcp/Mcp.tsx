import { useId, useState } from "react";
import { DetailsCard, Label, Switch } from "@second-brain/ui";
import { detailsText } from "../../details-text";
import { ru } from "../../i18n/ru";
import { useRouteFocus } from "../../use-route-focus";
import { useMcp } from "../../core-context";
import { McpConfig } from "./McpConfig";
import { McpSandbox } from "./McpSandbox";

export function Mcp() {
  const ref = useRouteFocus();
  const [closed, setClosed] = useState(false);
  const mcp = useMcp();
  return (
    <section className="space-y-8">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.mcp"]}
      </h1>
      {mcp !== null && <McpStatus closed={closed} onClosedChange={setClosed} />}
      <McpConfig />
      {mcp !== null && <McpSandbox closed={closed} mcp={mcp} />}
    </section>
  );
}

function McpStatus({ closed, onClosedChange }: { closed: boolean; onClosedChange: (next: boolean) => void }) {
  const uid = useId();
  return (
    <div className="space-y-2">
      <DetailsCard
        {...detailsText}
        title={ru["mcp.status.title"]!}
        rows={[
          { label: ru["mcp.host.label"]!, value: closed ? ru["mcp.host.stopped"]! : ru["mcp.host"]! },
          { label: ru["mcp.bridge.label"]!, value: ru["mcp.bridge"]! },
        ]}
      />
      {closed && <p role="status">{ru["mcp.closed"]}</p>}
      <div className="flex items-center gap-2">
        <Switch id={`${uid}-closed`} checked={closed} onCheckedChange={onClosedChange} />
        <Label htmlFor={`${uid}-closed`}>{ru["mcp.closed.toggle"]}</Label>
      </div>
    </div>
  );
}
