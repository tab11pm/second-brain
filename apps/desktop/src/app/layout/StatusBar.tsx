import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { useCore, useSimulator } from "../core-context";
import { ru } from "../i18n/ru";
import { qk } from "../queries";

export function StatusBar() {
  const core = useCore();
  const simulator = useSimulator();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus(), refetchInterval: 2000 });
  const s = status.data;
  const state =
    s === undefined
      ? null
      : s.paused
        ? ru["statusbar.paused"]
        : s.jobCounts.running + s.jobCounts.queued > 0
          ? ru["statusbar.busy"]
          : ru["statusbar.idle"];

  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2 text-sm">
      <span className="font-medium">{simulator === null ? ru["statusbar.title.app"] : ru["statusbar.title"]}</span>
      {s !== undefined && (
        <>
          <span>{state}</span>
          <span>
            {ru["statusbar.errors"]} {s.jobCounts.failed}
          </span>
        </>
      )}
      <Link to="/status" className="underline underline-offset-4">
        {ru["statusbar.details"]}
      </Link>
    </div>
  );
}
