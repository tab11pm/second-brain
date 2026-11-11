import type { CoreClient } from "@second-brain/plugin-sdk";

// Discovery enqueues imports for selected projects, so the saved selection is cleared first:
// nothing may be read before the user confirms the import (J-01).
export async function discover(core: CoreClient): Promise<void> {
  const projects = await core.listProjects();
  await Promise.all(
    projects
      .filter((p) => p.selected)
      .map((p) => core.updateProjectSelection(p.id, { selected: false, importFrom: p.importFrom, exclusions: p.exclusions })),
  );
  await core.runSync();
}
