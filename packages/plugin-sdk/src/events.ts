export type CoreEvent =
  | { type: "source.statusChanged"; sourceId: string }
  | { type: "import.completed"; sourceId: string; projectId: string }
  | { type: "record.changed"; recordId: string }
  | { type: "card.updated"; cardId: string }
  | { type: "job.changed"; jobId: string }
  | { type: "plugin.stateChanged"; pluginId: string };
