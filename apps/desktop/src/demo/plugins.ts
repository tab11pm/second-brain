import claudeCode from "@second-brain/plugin-claude-code";
import codex from "@second-brain/plugin-codex";
import openaiCompatible from "@second-brain/plugin-openai-compatible";
import type { PluginModule } from "@second-brain/plugin-sdk";

// The dashboard and the installable examples join these lists once their demo pages exist.
export const bundled: PluginModule[] = [codex, claudeCode, openaiCompatible];
export const installCandidates: PluginModule[] = [];
