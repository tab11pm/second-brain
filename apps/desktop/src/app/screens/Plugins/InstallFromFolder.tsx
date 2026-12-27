import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InstallCandidateDto } from "@second-brain/plugin-sdk";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  toast,
} from "@second-brain/ui";
import { useCore, useShell } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { CompatNote, PluginFacts } from "./PluginFacts";
import { refreshPlugins } from "./refresh";

export function InstallFromFolder({ demo }: { demo: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">{demo ? ru["plugins.install.demoButton"] : ru["plugins.install"]}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{ru["plugins.install.title"]}</DialogTitle>
          <DialogDescription>{demo ? ru["plugins.install.demo"] : ru["plugins.install.description"]}</DialogDescription>
        </DialogHeader>
        {demo ? <Candidates onInstalled={() => setOpen(false)} /> : <NativeFolderInstall onInstalled={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function NativeFolderInstall({ onInstalled }: { onInstalled: () => void }) {
  const shell = useShell();
  const qc = useQueryClient();
  const [inspection, setInspection] = useState<{ inspectionId: string; manifest: { id: string; name: string; version: string; description?: string; declaredAccess?: string[] }; compatibility: "compatible" | "incompatible"; issues: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inspect = async () => {
    setError(null);
    setBusy(true);
    try {
      const result = await shell?.shell.inspectPluginFolder?.();
      if (!result) { setError(ru["plugins.install.unavailable"] ?? "Недоступно"); return; }
      if ("canceled" in result) return;
      if (!result.ok) { setError(result.message ?? ru["plugins.install.failed"]); return; }
      setInspection(result);
    } catch { setError(ru["plugins.install.failed"] ?? "Ошибка"); }
    finally { setBusy(false); }
  };
  const install = async () => {
    if (!inspection) return;
    setError(null);
    setBusy(true);
    try {
      const result = await shell?.shell.installPlugin?.(inspection.inspectionId);
      if (!result) { setError(ru["plugins.install.unavailable"] ?? "Недоступно"); return; }
      if (!result.ok) { setError(result.message ?? ru["plugins.install.failed"]); return; }
      toast(ru["plugins.install.done"]);
      await refreshPlugins(qc);
      onInstalled();
      if (window.location.protocol === "app:") window.location.reload();
    } catch { setError(ru["plugins.install.failed"] ?? "Ошибка"); }
    finally { setBusy(false); }
  };
  if (!inspection) return <div className="space-y-3">
    <p className="text-sm">{ru["plugins.install.nativeHint"]}</p>
    <Button onClick={() => void inspect()} disabled={busy} loading={busy}>{busy ? ru["plugins.install.checking"] : ru["plugins.install.choose"]}</Button>
    {error && <p role="alert">{error}</p>}
  </div>;
  return <div className="space-y-4">
    <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setInspection(null); setError(null); }}>{ru["plugins.install.back"]}</Button>
    <h3 className="font-semibold">{inspection.manifest.name}</h3>
    <p className="text-sm">{inspection.manifest.description}</p>
    <p className="text-sm">{inspection.manifest.id} · {inspection.manifest.version}</p>
    <p className="text-sm">{ru["plugins.declaredAccess"]}: {inspection.manifest.declaredAccess?.join(", ") || ru["plugins.declaredAccess.none"]}</p>
    {inspection.compatibility === "incompatible" && <p role="alert">{ru["plugins.install.incompatible"]}</p>}
    {inspection.issues.map((issue) => <p role="alert" key={issue}>{issue}</p>)}
    <p className="rounded-md border p-3 text-sm">{ru["plugins.trust"]}</p>
    <Button
      disabled={busy || inspection.compatibility !== "compatible" || inspection.issues.length > 0}
      loading={busy}
      onClick={() => void install()}
    >
      {busy ? ru["plugins.install.checking"] : ru["plugins.install.trustConfirm"]}
    </Button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

function Candidates({ onInstalled }: { onInstalled: () => void }) {
  const core = useCore();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<InstallCandidateDto | null>(null);
  const candidates = useQuery({ queryKey: qk.candidates, queryFn: () => core.listInstallCandidates() });
  const install = useMutation({
    meta: { sound: 'done' },
    mutationFn: (id: string) => core.installPlugin(id),
    onSuccess: () => {
      toast(ru["plugins.install.demoDone"]);
      onInstalled();
    },
    onSettled: () => refreshPlugins(qc),
  });

  if (picked === null) {
    return (
      <ScreenState query={candidates}>
        {candidates.data?.length === 0 ? (
          <p>{ru["plugins.install.none"]}</p>
        ) : (
          <ul className="space-y-2">
            {candidates.data?.map((c) => (
              <li key={c.id}>
                <Button variant="outline" className="w-full justify-start" onClick={() => setPicked(c)}>
                  {c.manifest.name}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </ScreenState>
    );
  }

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={() => setPicked(null)}>
        {ru["plugins.install.back"]}
      </Button>
      <h3 className="font-semibold">{picked.manifest.name}</h3>
      <p className="text-sm">{picked.manifest.description}</p>
      <PluginFacts facts={picked.manifest} />
      <p className="text-sm">
        {ru["plugins.declaredAccess"]}{" "}
        {picked.manifest.declaredAccess?.join(", ") || ru["plugins.declaredAccess.none"]}
      </p>
      <CompatNote range={picked.manifest.apiVersionRange} compatibility={picked.compatibility} />
      <p className="rounded-md border p-3 text-sm">{ru["plugins.trust"]}</p>
      {picked.installed && <p className="text-sm">{ru["plugins.install.installed"]}</p>}
      <Button
        disabled={!picked.compatibility.ok || picked.installed || install.isPending}
        loading={install.isPending}
        onClick={() => install.mutate(picked.id)}
      >
      {ru["plugins.install.confirm"]}
      </Button>
      {install.isError && <p role="alert">{errorText(install.error)}</p>}
    </div>
  );
}
