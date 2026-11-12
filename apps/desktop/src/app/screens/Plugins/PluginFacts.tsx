import { HOST_API_VERSION, type CompatibilityResult, type PluginManifest } from "@second-brain/plugin-sdk";
import { DetailsCard } from "@second-brain/ui";
import { detailsText } from "../../details-text";
import { ru } from "../../i18n/ru";

export type Facts = Pick<PluginManifest, "id" | "version" | "apiVersionRange" | "capabilities" | "author" | "license">;

export function PluginFacts({ facts }: { facts: Facts }) {
  return (
    <DetailsCard
      {...detailsText}
      title={ru["plugins.facts.title"]!}
      rows={[
        { label: ru["plugins.field.id"]!, value: facts.id },
        { label: ru["plugins.field.version"]!, value: facts.version },
        { label: ru["plugins.field.api"]!, value: facts.apiVersionRange },
      ]}
      extraRows={[
        { label: ru["plugins.field.capabilities"]!, value: facts.capabilities.map((c) => ru[`plugin.capability.${c}`]).join(", ") },
        { label: ru["plugins.field.author"]!, value: facts.author },
        { label: ru["plugins.field.license"]!, value: facts.license },
      ]}
    />
  );
}

// The reason text names the required range and the host API, so the user can see why nothing starts.
export function CompatNote({ range, compatibility }: { range: string; compatibility: CompatibilityResult }) {
  const template = compatibility.ok ? ru["compat.ok"]! : ru[`compat.${compatibility.reason}`]!;
  return <p className="text-sm">{template.replace("{range}", range).replace("{host}", HOST_API_VERSION)}</p>;
}
