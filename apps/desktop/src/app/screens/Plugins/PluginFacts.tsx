import { HOST_API_VERSION, type CompatibilityResult, type PluginManifest } from "@second-brain/plugin-sdk";
import { ru } from "../../i18n/ru";

export type Facts = Pick<PluginManifest, "id" | "version" | "apiVersionRange" | "capabilities" | "author" | "license">;

export function PluginFacts({ facts }: { facts: Facts }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">{ru["plugins.field.id"]}</dt>
      <dd>
        <code>{facts.id}</code>
      </dd>
      <dt className="text-muted-foreground">{ru["plugins.field.version"]}</dt>
      <dd>{facts.version}</dd>
      <dt className="text-muted-foreground">{ru["plugins.field.api"]}</dt>
      <dd>{facts.apiVersionRange}</dd>
      <dt className="text-muted-foreground">{ru["plugins.field.capabilities"]}</dt>
      <dd>{facts.capabilities.map((c) => ru[`plugin.capability.${c}`]).join(", ")}</dd>
      <dt className="text-muted-foreground">{ru["plugins.field.author"]}</dt>
      <dd>{facts.author}</dd>
      <dt className="text-muted-foreground">{ru["plugins.field.license"]}</dt>
      <dd>{facts.license}</dd>
    </dl>
  );
}

// The reason text names the required range and the host API, so the user can see why nothing starts.
export function CompatNote({ range, compatibility }: { range: string; compatibility: CompatibilityResult }) {
  const template = compatibility.ok ? ru["compat.ok"]! : ru[`compat.${compatibility.reason}`]!;
  return <p className="text-sm">{template.replace("{range}", range).replace("{host}", HOST_API_VERSION)}</p>;
}
