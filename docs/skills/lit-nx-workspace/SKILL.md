---
name: lit-nx-workspace
description: Workflow and architectural conventions for Nx + Lit + Vite monorepos managed with lit-nx-devlayer. Use when creating modules, inspecting packages, or running builds/checks.
---

# Lit + Nx Workspace Workflow

This monorepo follows the `lit-nx-devlayer` architecture:

- **Nx** coordinates builds, typecheck, and linting across workspaces (`packages/*`, `apps/*`).
- Each package keeps its own `biome.json` so focused/isolated workspaces always resolve lint/format settings.
- Each package's `tsconfig.json` extends the root `tsconfig.base.json` with minimal bundler overrides.
- Each package exposes `./src/index.ts` as `main` and `types`, re-exporting its main component.
- External concerns (web logs, OpenAPI/Orval, mocks, demo proxy) are **not** baked into module templates; add `@dev_tools_cli/*` plugins only when a module needs them.

## Useful Non-TTY `lit-nx` Commands

```bash
# Inspect workspace root, packages, and active config source
lit-nx info --json

# Scaffold a clean module
lit-nx module login --type page --description "Login screen" --json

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
