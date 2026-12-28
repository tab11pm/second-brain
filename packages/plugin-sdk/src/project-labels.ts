import type { ProjectDto } from "./api";

// Folder labels for projects that share a name (case-insensitive): the shortest trailing part of each path that
// tells the distinct paths apart, like an editor's tabs. Used by the app and by plugin pages, so one rule holds.
const segmentsOf = (path: string) => path.split(/[\\/]+/).filter(Boolean);

// For projects that share a name (case-insensitive): the shortest trailing part of each path that tells the
// distinct paths apart, like an editor's tabs. A path that nothing tells apart keeps its full path. Projects
// with a unique name, a null path, or a folder shared by all of them get no label.
export function distinguishingLabels(projects: ProjectDto[]): Map<string, string> {
  const byName = new Map<string, ProjectDto[]>();
  for (const p of projects) {
    const key = p.displayName.trim().toLowerCase();
    const group = byName.get(key);
    if (group) group.push(p);
    else byName.set(key, [p]);
  }
  const labels = new Map<string, string>();
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    // One folder known from two sources is one path here: the source line tells the rows apart.
    const paths = [...new Set(group.flatMap((p) => (p.canonicalPath === null ? [] : [p.canonicalPath])))];
    if (paths.length < 2) continue;
    // Segments are kept last-first, so the key of level k is the first k of them.
    const rev = paths.map((path) => segmentsOf(path).reverse());
    const longest = Math.max(...rev.map((r) => r.length));
    const keyAt = (i: number, k: number) => rev[i]!.slice(0, k).reverse().join("/");
    const byIndex = new Map<number, string>();
    let pending = paths.map((_, i) => i);
    for (let k = 2; k <= longest && pending.length > 0; k++) {
      const keys = paths.map((_, i) => keyAt(i, k));
      const count = new Map<string, number>();
      for (const key of keys) count.set(key, (count.get(key) ?? 0) + 1);
      pending = pending.filter((i) => {
        if (count.get(keys[i]!) !== 1) return true;
        byIndex.set(i, keys[i]!);
        return false;
      });
    }
    for (const i of pending) byIndex.set(i, paths[i]!);
    const byPath = new Map(paths.map((path, i) => [path, byIndex.get(i)!]));
    for (const p of group) if (p.canonicalPath !== null) labels.set(p.id, byPath.get(p.canonicalPath)!);
  }
  return labels;
}
