## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

## SL UI Library (`use-sl-ui` skill)

- `packages/ui` (shadcn/Radix + Tailwind) stays the design system. Use SL UI only for a widget the kit lacks or when the user names an SL component; never swap out an existing `@second-brain/ui` component (Button, Dialog, AlertDialog, Select, Switch, Checkbox, Table, ...).
- Install into `packages/ui/src/sl/<component-id>/` (create `packages/ui/src/sl/` first: the CLI needs the parent to exist). Never into `packages/core`, `packages/plugin-sdk`, `apps/desktop` or a plugin directly.
- Keep the installed source unmodified and add `packages/ui/src/sl/**` to the `ignores` in `eslint.config.js`; it is vendored browser code, not ours.
- Wrap the React export (`Component.jsx`, not `NextClient.jsx`) in a typed `packages/ui/src/components/<name>.tsx` and re-export it from `packages/ui/src/index.ts`. The desktop app and plugins import it from `@second-brain/ui` (plugins may import only plugin-sdk and ui). The repo has no `allowJs`: type the `.jsx` import in the wrapper instead of enabling it repo-wide.
- Dark theme only: bind the exported CSS variables to the tokens in `packages/ui/src/styles.css` (`--background`, `--card`, `--primary`, `--ring`, `--destructive`, ...), or map literal colors to those values with `--palette`. Check contrast against `--background` and `--card`.
- UI text is Russian and comes from `apps/desktop/src/app/i18n/ru.ts` (or the plugin's `strings.ts`) through props; no demo text from the export.
- Done means `npm run typecheck`, `npm run lint`, `npm test` and `npm run e2e` pass; e2e walks some steps keyboard-only, so keep the widget's focus behavior.
