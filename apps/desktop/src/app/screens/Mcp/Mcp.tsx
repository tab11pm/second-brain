import { useId, useState } from "react";
import { DetailsCard, Switch } from "@second-brain/ui";
import type { McpResult, McpToolName } from "@second-brain/core";
import { detailsText } from "../../details-text";
import { ru } from "../../i18n/ru";
import { useRouteFocus } from "../../use-route-focus";
import { useMcp, useShell, useSimulator, type McpBoot } from "../../core-context";
import { SettingRow } from "../Settings/SettingRow";
import { McpConfig } from "./McpConfig";
import { McpSandbox } from "./McpSandbox";
import { TOOL_FIELDS } from "./tool-fields";

export function Mcp() {
  const ref = useRouteFocus();
  const [closed, setClosed] = useState(false);
  const mcp = useMcp();
  const shell = useShell();
  const simulator = useSimulator();
  const actual = shell?.shell.callMcpTool ? {
    tools: Object.keys(TOOL_FIELDS) as McpToolName[],
    config: "",
    call: (name: McpToolName, args: Record<string, unknown>): Promise<McpResult> => shell.shell.callMcpTool!(name, args),
  } satisfies McpBoot : null;
  const client = mcp ?? actual;
  return (
    <section className="space-y-6">
      <div className="space-y-2">
        <h1 ref={ref} tabIndex={-1}>
          {ru["nav.mcp"]}
        </h1>
        <p className="text-[15px] text-muted-foreground">{ru["mcp.lead"]}</p>
      </div>
      {mcp !== null && simulator !== null && <McpStatus closed={closed} onClosedChange={setClosed} />}
      {actual !== null && simulator === null && <McpLiveStatus />}
      <McpConfig tools={client?.tools ?? []} />
      {client !== null && <McpSandbox closed={simulator !== null && closed} mcp={client} />}
    </section>
  );
}

function McpLiveStatus() {
  return (
    <DetailsCard
      {...detailsText}
      title={ru["mcp.status.title"]!}
      rows={[
        { label: ru["mcp.host.label"]!, value: ru["mcp.host"]! },
        { label: ru["mcp.bridge.label"]!, value: "stdio · MCP read-only" },
      ]}
    />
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
      {closed && <p role="status" className="text-sm">{ru["mcp.closed"]}</p>}
      <SettingRow label={ru["mcp.closed.toggle"]} htmlFor={`${uid}-closed`}>
        <Switch id={`${uid}-closed`} checked={closed} onCheckedChange={onClosedChange} />
      </SettingRow>
    </div>
  );
}
