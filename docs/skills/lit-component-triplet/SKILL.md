---
name: lit-component-triplet
description: Creates and maintains Lit web components following the lit-nx-devlayer triplet convention (view, decoupled logic, and ?inline CSS). Use whenever adding or refactoring Lit components in this monorepo.
---

# Lit Component Triplet Convention

Every Lit component in this workspace follows a 3-file separation:

1. **`<prefix-name>.ts`** — View & Custom Element definition:
   - Uses `@customElement("<prefix-name>")` extending `lit.LitElement`.
   - Uses `override render(): lit.TemplateResult`.
   - Imports decoupled logic from `./<prefix.name>`.
   - Imports CSS via `?inline` and binds `static override styles = lit.unsafeCSS(style)`.
   - Declares `HTMLElementTagNameMap` globally.
2. **`<prefix.name>.ts`** — Decoupled logic helper class (no DOM/Lit template markup).
3. **`<prefix-name>.css`** — Component-scoped stylesheet imported with `?inline`.

## Scaffolding via CLI (Non-TTY)

Prefer scaffolding with `lit-nx` instead of creating files manually:

```bash
lit-nx component ui-login-card --dir packages/page-login/src --json
```

Or with explicit prefix:

```bash
lit-nx component login-card --prefix ui --dir packages/page-login/src --json
```

## Rules

- Custom element tags **must** be lowercase kebab-case and contain at least one hyphen.
- Keep `src/index.ts` as the package entry point re-exporting public components.
- Never inline large CSS strings inside `.ts` files; place them in `<prefix-name>.css`.
