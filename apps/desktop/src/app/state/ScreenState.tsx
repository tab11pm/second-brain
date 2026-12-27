import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { SbError } from "@second-brain/plugin-sdk";
import { Alert, AlertDescription, AlertTitle, Button, Skeleton, Spinner } from "@second-brain/ui";
import { ru } from "../i18n/ru";

export type EmptyKind = "no_data" | "no_selected_projects" | "no_matches" | "source_unavailable";

const UNAVAILABLE = new Set(["core_unavailable", "source_unavailable"]);

// Loading, error and empty states for a screen's query; children render on success.
export function ScreenState({
  query,
  empty,
  children,
}: {
  query: UseQueryResult<unknown>;
  empty?: { when: boolean; kind: EmptyKind; action?: ReactNode };
  children: ReactNode;
}) {
  if (query.isPending) {
    return (
      <div className="space-y-3">
        <p role="status" className="flex items-center gap-2">
          <Spinner />
          {ru["state.loading"]}
        </p>
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (query.isError) {
    const code = query.error instanceof SbError ? query.error.code : "generic";
    const unavailable = UNAVAILABLE.has(code);
    return (
      <Alert variant="destructive" data-state={unavailable ? "unavailable" : "error"} className="max-w-xl">
        <AlertTitle>{ru[`error.${code}`] ?? ru["error.generic"]}</AlertTitle>
        <AlertDescription>
          {unavailable && <p>{ru["state.unavailable.hint"]}</p>}
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void query.refetch()}>
            {ru["state.retry"]}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (empty?.when) {
    return (
      <div>
        <p className="font-medium">{ru[`empty.${empty.kind}`]}</p>
        <p className="text-muted-foreground">{ru[`empty.${empty.kind}.hint`]}</p>
        {empty.action}
      </div>
    );
  }
  return <>{children}</>;
}
