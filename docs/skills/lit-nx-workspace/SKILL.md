---
name: lit-nx-workspace
description: Workflow and architectural conventions for Nx + Lit + Vite monorepos managed with lit-nx-devlayer. Use when creating modules, inspecting packages, or running builds/checks.
---

# Lit + Nx Workspace Workflow

This monorepo follows the `lit-nx-devlayer` architecture:

- **Nx** coordinates builds, typecheck, and linting across workspaces (`packages/*`, `apps/*`).
- Each package keeps its own `biome.json` so focused/isolated workspaces always resolve lint/format settings.
- `tsconfig.base.json` provides the shared **Lit component base** (decorators, `useDefineForClassFields: false`, `moduleResolution: "bundler"`, DOM lib, `customConditions: ["<scope>/source"]`) without forcing global emit/project-reference flags.
- Each package defines its own usage mode via configuration:
  - **Internal (`--mode internal`)**: `private: true`, `main`/`types` -> `./src/index.ts`, `tsconfig.json` with `noEmit: true` and defensive emit overrides.
  - **External / publishable (`--mode external`)**: `private: false`, Vite Library Mode (`dist/index.js`), `tsconfig.lib.json` (`dist/*.d.ts`), and `exports["."]["<scope>/source"]` so internal monorepo imports resolve from source.
- External concerns (web logs, OpenAPI/Orval, mocks, demo proxy) are **not** baked into module templates; add `@dev_tools_cli/*` plugins only when a module needs them.

## Useful Non-TTY `lit-nx` Commands

```bash
# Inspect workspace root, packages, and active config source
lit-nx info --json

# Scaffold a clean module (internal or compilable external library)
lit-nx module login --type page --mode internal --description "Login screen" --json
lit-nx module ui-kit --type component --mode external --description "Publishable Lit library" --json

# Convert an existing module between internal and external later
lit-nx mode page-login --to external --json

# Diagnose and fix tsconfig.base.json / package incongruences
lit-nx doctor --json
lit-nx doctor --fix --strategy standardize-base --json

# Scaffold a Lit component triplet
lit-nx component ui-header --dir packages/page-login/src --json

# List or install workspace skills
lit-nx skills list --json
lit-nx skills install lit-component-triplet --json
```

## Module Prefix Conventions

- `page-<name>` — Full page / route view
- `module-<name>` — Reusable domain module
- `api-<name>` — API integration layer
- `component-<name>` — Standalone UI component
- `<custom>` — Free naming without enforced prefix
