import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

const CORE = ["@second-brain/core", "@second-brain/core/**"];
const UI = ["@second-brain/ui", "@second-brain/ui/**"];
const DESKTOP = ["@second-brain/desktop", "@second-brain/desktop/**"];
const REACT_IDB = ["react", "react/**", "react-dom", "react-dom/**", "idb", "idb/**"];
// Other plugins by package name; plugin-sdk is the one shared package plugins may import.
const OTHER_PLUGINS = [
  "@second-brain/plugin-*",
  "@second-brain/plugin-*/**",
  "@second-brain/example-*",
  "@second-brain/example-*/**",
  "!@second-brain/plugin-sdk",
  "!@second-brain/plugin-sdk/**",
];

const restrict = (group, message) => [
  "error",
  { patterns: [{ group, message }] },
];

export default tseslint.config(
  {
    ignores: [
      "packages/ui/src/sl/**",
      "**/.tsbuild/**",
      "**/node_modules/**",
      "**/dist/**",
      ".superpowers/**",
      ".bashrc",
      ".bash_profile",
      ".profile",
      ".zshrc",
      ".zprofile",
      ".gitconfig",
      ".gitmodules",
      ".idea/**",
      ".vscode/**",
      ".mcp.json",
      ".ripgreprc",
      ".claude/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["packages/plugin-sdk/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restrict(
        [...CORE, ...UI, ...DESKTOP],
        "plugin-sdk must not import core, ui or desktop",
      ),
    },
  },
  {
    files: ["packages/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restrict(
        [...REACT_IDB, ...UI, ...DESKTOP],
        "core must not import React, IndexedDB, ui or desktop",
      ),
    },
  },
  {
    files: ["apps/core-host/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restrict(
        ["react", "react/**", "react-dom", "react-dom/**", ...UI, ...DESKTOP],
        "core-host must not import React, ui or desktop",
      ),
    },
  },
  {
    files: ["apps/desktop/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restrict(
        ["electron", "electron/**", "node:*"],
        "the renderer runs in a sandboxed page: reach the shell through window.sb, not electron or node:*",
      ),
    },
  },
  {
    files: ["plugins/**/*.{ts,tsx}", "examples/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restrict(
        [...CORE, ...DESKTOP, ...OTHER_PLUGINS],
        "plugins may import only plugin-sdk and ui; import itself relatively",
      ),
    },
  },
  {
    files: ["personal-plugins/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restrict(
        [...CORE, ...DESKTOP, ...OTHER_PLUGINS],
        "personal plugins may import only plugin-sdk and ui; reuse a plugin's code by its relative path",
      ),
    },
  },
  {
    files: ["apps/desktop/src/app/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: CORE,
              allowTypeImports: true,
              message: "The app shell may import only types from core; use CoreClient via demo/",
            },
          ],
        },
      ],
    },
  },
);
