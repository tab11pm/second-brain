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
  Switch,
} from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import { ACTUALITIES, KINDS, formKey, type Actuality, type Kind, type SearchParams } from "./search-params";

// The draft is edited locally and applied on submit. A new applied search replaces the draft.
export function SearchForm({
  params,
  projects,
  sources,
  onSubmit,
}: {
  params: SearchParams;
  projects: ProjectDto[];
  sources: SourceDto[];
  onSubmit: (next: SearchParams) => void;
}) {
  const uid = useId();
  const key = formKey(params);
  const [draft, setDraft] = useState(params);
  const [shown, setShown] = useState(key);
  if (key !== shown) {
    setShown(key);
    setDraft(params);
  }
  const set = (patch: Partial<SearchParams>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <form
      role="search"
      aria-label={ru["search.form"]}
      className="space-y-4 rounded-md border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...draft, cursor: null, id: null });
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={`${uid}-q`}>{ru["search.query"]}</Label>
        <div className="flex max-w-xl gap-2">
          <Input id={`${uid}-q`} type="search" value={draft.q} onChange={(e) => set({ q: e.target.value })} />
          <Button type="submit">{ru["search.submit"]}</Button>
        </div>
      </div>
      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
        <MultiSelect
          label={ru["search.filter.projects"]!}
          options={projects.map((p) => ({ value: p.id, label: p.displayName }))}
          selected={draft.projects}
          onChange={(projects) => set({ projects })}
        />
        <MultiSelect
          label={ru["search.filter.sources"]!}
          options={sources.map((s) => ({ value: s.id, label: s.name }))}
          selected={draft.sources}
          onChange={(sources) => set({ sources })}
        />
        <div className="space-y-1">
          <Label htmlFor={`${uid}-kind`}>{ru["search.filter.kinds"]}</Label>
          {/* One kind or all of them: an empty list searches every kind. */}
          <Select
            value={draft.kinds.length === 1 ? draft.kinds[0] : "all"}
            onValueChange={(v) => set({ kinds: v === "all" ? [] : [v as Kind] })}
          >
            <SelectTrigger id={`${uid}-kind`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ru["search.kind.all"]}</SelectItem>
              {KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {ru[`search.kind.${k}`]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-from`}>{ru["search.filter.from"]}</Label>
          <Input id={`${uid}-from`} type="date" value={draft.from} onChange={(e) => set({ from: e.target.value })} />
          <Label htmlFor={`${uid}-to`} className="pt-2">
            {ru["search.filter.to"]}
          </Label>
          <Input id={`${uid}-to`} type="date" value={draft.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${uid}-act`}>{ru["search.filter.actuality"]}</Label>
          <Select value={draft.actuality} onValueChange={(v) => set({ actuality: v as Actuality })}>
            <SelectTrigger id={`${uid}-act`} className="w-full">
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
        <div className="flex items-center gap-2 self-end">
          <Switch id={`${uid}-fresh`} checked={draft.fresh} onCheckedChange={(fresh) => set({ fresh })} />
          <Label htmlFor={`${uid}-fresh`}>{ru["search.fresh"]}</Label>
        </div>
      </div>
    </form>
  );
}

// Picking an option adds it as a chip and the select goes back to its placeholder.
function MultiSelect({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const uid = useId();
  const rest = options.filter((o) => !selected.includes(o.value));
  return (
    <div className="space-y-1">
      <Label htmlFor={uid}>{label}</Label>
      <Select value="" disabled={rest.length === 0} onValueChange={(v) => onChange([...selected, v])}>
        <SelectTrigger id={uid} className="w-full">
          <SelectValue placeholder={ru["search.filter.pick"]} />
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
        <ul aria-label={label} className="flex flex-wrap gap-1 pt-1">
          {selected.map((v) => {
            const name = options.find((o) => o.value === v)?.label ?? v;
            return (
              <li key={v}>
                <Badge variant="secondary" className="overflow-visible">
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
    </div>
  );
}
