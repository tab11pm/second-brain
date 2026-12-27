import { Fragment } from "react";
import { HOST_API_VERSION, type CompatibilityResult, type PluginManifest } from "@second-brain/plugin-sdk";
import { ru } from "../../i18n/ru";

export type Facts = Pick<PluginManifest, "id" | "version" | "apiVersionRange" | "capabilities" | "author" | "license">;

export function PluginFacts({ facts }: { facts: Facts }) {
  const rows: [string, string][] = [
    [ru["plugins.field.id"]!, facts.id],
    [ru["plugins.field.version"]!, facts.version],
    [ru["plugins.field.api"]!, facts.apiVersionRange],
    [ru["plugins.field.capabilities"]!, facts.capabilities.map((c) => ru[`plugin.capability.${c}`]).join(", ")],
    [ru["plugins.field.author"]!, facts.author],
    [ru["plugins.field.license"]!, facts.license],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

// The reason text names the required range and the host API, so the user can see why nothing starts.
export function CompatNote({ range, compatibility }: { range: string; compatibility: CompatibilityResult }) {
  const template = compatibility.ok ? ru["compat.ok"]! : ru[`compat.${compatibility.reason}`]!;
  return <p className="text-sm">{template.replace("{range}", range).replace("{host}", HOST_API_VERSION)}</p>;
}
