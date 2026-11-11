import claudeCode from "@second-brain/plugin-claude-code";
import codex from "@second-brain/plugin-codex";
import dashboard from "@second-brain/plugin-dashboard";
import openaiCompatible from "@second-brain/plugin-openai-compatible";
import incompatiblePlugin from "@second-brain/example-incompatible-plugin";
import pluginTemplate from "@second-brain/example-plugin-template";
import type { PluginModule } from "@second-brain/plugin-sdk";

export const bundled: PluginModule[] = [codex, claudeCode, openaiCompatible, dashboard];
export const installCandidates: PluginModule[] = [pluginTemplate, incompatiblePlugin];
