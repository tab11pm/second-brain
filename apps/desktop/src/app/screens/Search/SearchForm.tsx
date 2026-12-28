import { useId, useState } from "react";
import { X } from "lucide-react";
import type { ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import { ACTUALITIES, KINDS, type Actuality, type Kind, type SearchParams } from "./search-params";

// Every control applies at once: a new filter restarts the result list and closes the open record.
export function SearchForm({
  params,
  projects,
  sources,
  total,
  onSubmit,
}: {
  params: SearchParams;
  projects: ProjectDto[];
  sources: SourceDto[];
  total: number | undefined;
  onSubmit: (next: SearchParams) => void;
}) {
  const uid = useId();
  const [manual, setManual] = useState<boolean | null>(null);
  const extraCount =
    Number(params.from !== "") + Number(params.to !== "") + Number(params.actuality !== "current");
  // Opened by hand, or open from the start when one of its filters is already set.
  const extraOpen = manual ?? extraCount > 0;
  const moreId = `${uid}-more`;
  const set = (patch: Partial<SearchParams>) => onSubmit({ ...params, ...patch, cursor: null, id: null });

  return (
    <form aria-label={ru["search.filters"]!} className="space-y-2" onSubmit={(e) => e.preventDefault()}>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${uid}-kind`} className="sr-only">
          {ru["search.filter.kinds"]!}
        </Label>
        {/* One kind or all of them: an empty list searches every kind. */}
        <Select
          value={params.kinds.length === 1 ? params.kinds[0] : "all"}
          onValueChange={(v) => set({ kinds: v === "all" ? [] : [v as Kind] })}
        >
          <SelectTrigger id={`${uid}-kind`} size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{ru["search.kind.all"]!}</SelectItem>
            {KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {ru[`search.kind.${k}`]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <MultiSelect
          label={ru["search.filter.projects"]!}
          allLabel={ru["search.allProjects"]!}
          options={projects.map((p) => ({ value: p.id, label: p.displayName }))}
          selected={params.projects}
          onChange={(next) => set({ projects: next })}
        />
        <MultiSelect
          label={ru["search.filter.sources"]!}
          allLabel={ru["search.allSources"]!}
          options={sources.map((s) => ({ value: s.id, label: s.name }))}
          selected={params.sources}
          onChange={(next) => set({ sources: next })}
        />
        <Label htmlFor={`${uid}-order`} className="sr-only">
          {ru["search.filter.order"]!}
        </Label>
        <Select value={params.fresh ? "fresh" : "exact"} onValueChange={(v) => set({ fresh: v === "fresh" })}>
          <SelectTrigger id={`${uid}-order`} size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="exact">{ru["search.order.exact"]!}</SelectItem>
            <SelectItem value="fresh">{ru["search.order.fresh"]!}</SelectItem>
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={extraOpen}
          aria-controls={extraOpen ? moreId : undefined}
          onClick={() => setManual(!extraOpen)}
        >
          {ru["search.moreFilters"]!}
          {extraCount > 0 && ` · ${extraCount}`}
        </Button>
        {total !== undefined && (
          <p role="status" className="ml-auto text-sm">
            {ru["search.total"]!.replace("{n}", String(total))}
          </p>
        )}
      </div>
      {extraOpen && (
        <div id={moreId} className="flex flex-wrap items-center gap-2">
          <Label htmlFor={`${uid}-from`} className="sr-only">
            {ru["search.filter.from"]!}
          </Label>
          <Input
            id={`${uid}-from`}
            type="date"
            className="h-8 w-auto"
            value={params.from}
            onChange={(e) => set({ from: e.target.value })}
          />
          <Label htmlFor={`${uid}-to`} className="sr-only">
            {ru["search.filter.to"]!}
          </Label>
          <Input
            id={`${uid}-to`}
            type="date"
            className="h-8 w-auto"
            value={params.to}
            onChange={(e) => set({ to: e.target.value })}
          />
          <Label htmlFor={`${uid}-act`} className="sr-only">
            {ru["search.filter.actuality"]!}
          </Label>
          <Select value={params.actuality} onValueChange={(v) => set({ actuality: v as Actuality })}>
            <SelectTrigger id={`${uid}-act`} size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACTUALITIES.map((a) => (
                <SelectItem key={a} value={a}>
                  {ru[`search.actuality.${a}`]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </form>
  );
}

// Picking an option adds it as a chip and the select goes back to its placeholder. The chips share the row.
function MultiSelect({
  label,
  allLabel,
  options,
  selected,
  onChange,
}: {
  label: string;
  allLabel: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const uid = useId();
  const rest = options.filter((o) => !selected.includes(o.value));
  return (
    <>
      <Label htmlFor={uid} className="sr-only">
        {label}
      </Label>
      <Select value="" disabled={rest.length === 0} onValueChange={(v) => onChange([...selected, v])}>
        <SelectTrigger id={uid} size="sm">
          <SelectValue placeholder={selected.length > 0 ? ru["search.filter.pick"]! : allLabel} />
        </SelectTrigger>
        <SelectContent>
          {rest.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selected.length > 0 && (
        <ul role="list" aria-label={label} className="contents">
          {selected.map((v) => {
            const name = options.find((o) => o.value === v)?.label ?? v;
            return (
              <li key={v}>
                <Badge variant="secondary" className="h-6 overflow-visible">
                  {name}
                  <button
                    type="button"
                    aria-label={ru["search.filter.remove"]!.replace("{value}", name)}
                    className="rounded-sm text-muted-foreground hover:text-foreground"
                    onClick={() => onChange(selected.filter((s) => s !== v))}
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
