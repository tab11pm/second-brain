import { useId, useState } from "react";
import type { ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import {
  Button,
  Checkbox,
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
      className="space-y-4"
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
        <CheckGroup
          legend={ru["search.filter.projects"]!}
          options={projects.map((p) => ({ value: p.id, label: p.displayName }))}
          selected={draft.projects}
          onChange={(projects) => set({ projects })}
        />
        <CheckGroup
          legend={ru["search.filter.sources"]!}
          options={sources.map((s) => ({ value: s.id, label: s.name }))}
          selected={draft.sources}
          onChange={(sources) => set({ sources })}
        />
        <CheckGroup<Kind>
          legend={ru["search.filter.kinds"]!}
          options={KINDS.map((k) => ({ value: k, label: ru[`search.kind.${k}`]! }))}
          selected={draft.kinds}
          onChange={(kinds) => set({ kinds })}
        />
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

function CheckGroup<T extends string = string>({
  legend,
  options,
  selected,
  onChange,
}: {
  legend: string;
  options: { value: T; label: string }[];
  selected: T[];
  onChange: (next: T[]) => void;
}) {
  const uid = useId();
  return (
    <fieldset className="max-h-48 space-y-2 overflow-y-auto">
      <legend className="text-sm font-medium">{legend}</legend>
      {options.map((o, i) => (
        <div key={o.value} className="flex items-center gap-2">
          <Checkbox
            id={`${uid}-${i}`}
            checked={selected.includes(o.value)}
            onCheckedChange={(on) =>
              onChange(on === true ? [...selected, o.value] : selected.filter((v) => v !== o.value))
            }
          />
          <Label htmlFor={`${uid}-${i}`}>{o.label}</Label>
        </div>
      ))}
    </fieldset>
  );
}
