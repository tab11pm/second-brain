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
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { CompatNote, PluginFacts } from "./PluginFacts";
import { refreshPlugins } from "./refresh";

// Demo stand-in for a folder picker: the choices are the bundled examples, and the trust notice comes before confirm (PLG-12).
export function InstallFromFolder() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">{ru["plugins.install"]}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{ru["plugins.install.title"]}</DialogTitle>
          <DialogDescription>{ru["plugins.install.demo"]}</DialogDescription>
        </DialogHeader>
        <Candidates onInstalled={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Candidates({ onInstalled }: { onInstalled: () => void }) {
  const core = useCore();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<InstallCandidateDto | null>(null);
  const candidates = useQuery({ queryKey: qk.candidates, queryFn: () => core.listInstallCandidates() });
  const install = useMutation({
    mutationFn: (id: string) => core.installPlugin(id),
    onSuccess: () => {
      toast(ru["plugins.install.done"]);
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
        onClick={() => install.mutate(picked.id)}
      >
        {ru["plugins.install.confirm"]}
      </Button>
      {install.isError && <p role="alert">{errorText(install.error)}</p>}
    </div>
  );
}
