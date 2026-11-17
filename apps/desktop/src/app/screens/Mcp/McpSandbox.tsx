import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { McpToolName } from "@second-brain/core";
import { SbError } from "@second-brain/plugin-sdk";
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@second-brain/ui";
import type { McpBoot } from "../../core-context";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { buildArgs, TOOL_FIELDS } from "./tool-fields";

// Demo sandbox: the tools are read-only (MCP-02), so a call only reads the demo core.
export function McpSandbox({ closed, mcp }: { closed: boolean; mcp: McpBoot }) {
  const uid = useId();
  const { tools, call } = mcp;
  const [tool, setTool] = useState<McpToolName>(tools[0]!);
  const [values, setValues] = useState<Record<string, string>>({});
  const args = buildArgs(TOOL_FIELDS[tool], values);
  const run = useMutation({ mutationFn: () => call(tool, args, closed) });
  const code = run.error instanceof SbError ? run.error.code : "generic";

  const pick = (next: McpToolName) => {
    setTool(next);
    setValues({});
    run.reset();
  };

  return (
    <section aria-labelledby={`${uid}-title`} className="space-y-4 rounded-md border bg-card p-4">
      <h2 id={`${uid}-title`} className="font-semibold">
        {ru["mcp.sandbox.title"]}
      </h2>
      <p className="text-muted-foreground">{ru["mcp.sandbox.readonly"]}</p>
      <div className="max-w-xl space-y-1">
        <Label htmlFor={`${uid}-tool`}>{ru["mcp.sandbox.tool"]}</Label>
        <Select value={tool} onValueChange={(v) => pick(v as McpToolName)}>
          <SelectTrigger id={`${uid}-tool`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {tools.map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">{ru[`mcp.tool.${tool}`]}</p>
      </div>
      {TOOL_FIELDS[tool].map((f) => (
        <div key={f.name} className="max-w-xl space-y-1">
          <Label htmlFor={`${uid}-${f.name}`}>{ru[`mcp.field.${f.name}`]}</Label>
          <Input
            id={`${uid}-${f.name}`}
            type={f.numeric ? "number" : "text"}
            min={f.min}
            max={f.max}
            value={values[f.name] ?? ""}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
          />
        </div>
      ))}
      <div className="max-w-xl space-y-1">
        <p className="text-sm font-medium">{ru["mcp.sandbox.args"]}</p>
        <pre className="overflow-x-auto rounded-md border p-3 text-sm">{JSON.stringify(args, null, 2)}</pre>
      </div>
      <Button disabled={run.isPending} onClick={() => run.mutate()}>
        {ru["mcp.sandbox.run"]}
      </Button>
      {run.isError && (
        <p role="alert">
          {errorText(run.error)} <code>{code}</code>
        </p>
      )}
      {run.data && (
        <div className="max-w-xl space-y-1">
          <p className="text-sm font-medium">{ru["mcp.sandbox.response"]}</p>
          <pre className="overflow-x-auto rounded-md border p-3 text-sm">{JSON.stringify(run.data, null, 2)}</pre>
        </div>
      )}
    </section>
  );
}
