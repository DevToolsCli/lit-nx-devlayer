# `@dev_tools_cli/lit-nx-devlayer` (`lit-nx`)

**Capa ligera de productividad para monorepos Nx + Lit + Vite + Biome**, con menú interactivo TUI (Ink), modo sin TTY (`--json`), catálogo de skills en GitHub Pages y extensión de VS Code integrada.

> Parte de [**DevToolsCli**](https://github.com/DevToolsCli) · [Documentación y descargas](https://devtoolscli.github.io/lit-nx-devlayer/) · [Catálogo de herramientas](https://devtoolscli.github.io/.github/)

---

## El dolor que resuelve

Trabajar con **Nx + Lit + Vite** en un monorepo real suele generar los mismos problemas una y otra vez:

1. **Nx no tiene plugin oficial `@nx/lit`:** crear y mantener un plugin propio acoplado a `@nx/devkit` es costoso y frágil ante actualizaciones de Nx.
2. **Boilerplate y duplicación entre módulos (`packages/*`):** al clonar paquetes anteriores terminan colándose carpetas heredadas (`openapi/`, `orval.config.ts`, `mprocs.yaml`, `config/`, `vite-plugins/`, `index.ts` vacíos en raíz) y `tsconfig.json` repetidos.
3. **Configuración rota al trabajar en paquetes aislados:** si abres un paquete individual (por ejemplo con workspaces enfocados), mover `biome.json` solo a la raíz hace que el editor deje de detectarlo.
4. **Fricción repetitiva al crear componentes Lit:** crear manualmente la terna separada de vista, lógica y estilos (`<prefijo-nombre>.ts`, `<prefijo.nombre>.ts`, `<prefijo-nombre>.css` con `?inline` y `HTMLElementTagNameMap`) y acordarse de re-exportarla en `src/index.ts`.
5. **Imports entre paquetes rotos en VS Code:** importar `@org/module-auth` desde `@org/page-login` sin agregarlo al `package.json` del paquete consumidor ni enlazar el workspace Nx en la raíz.
6. **Skills de agentes IA dispersas:** copiar guías manualmente en cada repo nuevo en lugar de consultar un catálogo centralizado.

### Cómo lo resuelve `lit-nx`

- Actúa **por encima de Nx** sin acoplarse a `@nx/devkit`, respetando la carpeta desde donde se ejecuta (`process.cwd()` o `-C/--cwd`).
- Genera **módulos limpios** con `biome.json` propio por paquete, `tsconfig.json` heredando de `../../tsconfig.base.json`, `src/index.ts` alineado con `main`/`types` y cero acoplamiento a logs/OpenAPI/mocks.
- Crea **ternas Lit consistentes** desde la terminal (TUI o flags) o desde el **menú contextual de VS Code** delegando en la misma CLI.
- Incluye una **extensión de VS Code (`.vsix`)** que sugiere imports entre paquetes y agrega la dependencia + enlaza el workspace **solo al confirmar** (además de QuickFix y un **grafo visual de dependencias**).
- Consulta e instala **skills desde GitHub Pages** (`docs/skills/skills.json`) con caché local y fallback offline.

---

## Instalación

### Opción 1 — npm (recomendada)

```bash
npm install -g @dev_tools_cli/lit-nx-devlayer
```

También puedes ejecutarlo sin instalar globalmente:

```bash
npx @dev_tools_cli/lit-nx-devlayer
```

### Opción 2 — Binario autocontenido vía `curl` / PowerShell (sin Node ni Bun)

Los scripts descargan automáticamente el **último GitHub Release** y, si `lit-nx` ya estaba instalado, detectan tu versión y lo **actualizan** limpiamente:

**Linux / WSL:**

```bash
curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.sh | bash
```

**Windows (PowerShell, sin `| iex`):**

```powershell
curl.exe -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.ps1 -o "$env:TEMP\install.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\install.ps1"
```

**Windows (CMD):**

```cmd
curl.exe -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.ps1 -o "%TEMP%\install.ps1" && powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\install.ps1"
```

### Opción 3 — Solo extensión de VS Code (sin npm, con selector interactivo de perfiles)

```bash
# Linux / macOS
curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh | bash
```

```powershell
# Windows (PowerShell)
curl.exe -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.ps1 -o "$env:TEMP\install-vscode.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\install-vscode.ps1"
```

```cmd
:: Windows (CMD)
curl.exe -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.ps1 -o "%TEMP%\install-vscode.ps1" && powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\install-vscode.ps1"
```

---

## Cómo se usa

### 1. Menú interactivo (TUI)

Ejecuta `lit-nx` en cualquier carpeta (dentro o fuera de un monorepo Nx):

```bash
lit-nx
```

El menú detecta automáticamente si estás en la raíz de Nx, dentro de un paquete concreto o en una carpeta nueva, y ofrece flujos guiados compactos (diseñados para caber incluso en la terminal integrada de VS Code).

### 2. Comandos sin TTY (scripts, CI, agentes IA y VS Code)

Todos los comandos aceptan `--json`, `-C/--cwd <ruta>` y `--no-tui`:

```bash
# Crear un nuevo monorepo Nx + Lit base
lit-nx project frontend-web --scope @org --config-in package --json

# Crear un módulo limpio (prefijos: page, module, api, component, custom; modo: internal | external)
lit-nx module login --type page --mode internal --description "Pantalla de acceso" --json
lit-nx module ui-kit --type component --mode external --description "Librería compilable para npm" --json

# Renombrar un módulo (carpeta, package.json, imports, dependencias, hierarchyIds y componente principal)
lit-nx rename-module page-login auth --type page --dry-run --json
lit-nx rename-module page-login auth --type page --json

# Convertir más adelante cualquier módulo entre interno y librería externa compilable
lit-nx mode page-login --to external --json
lit-nx mode page-login --to internal --json

# Diagnosticar incongruencias de tsconfig.base.json / paquetes y reparar según estrategia
lit-nx doctor --json
lit-nx doctor --fix --strategy standardize-base --json
lit-nx doctor --fix --strategy override-packages --json

# Plantilla compartida vite.template.ts (se copia al crear módulos y se puede sincronizar)
lit-nx vite-template init --from page-login --json
lit-nx vite-template status --json
lit-nx vite-template sync --json

# Crear un componente Lit en terna (.ts, .logic.ts, .css) y re-exportarlo en src/index.ts
lit-nx component ui-login-card --dir packages/page-login/src --json
# con ID jerárquico corto (<tag>-<id>), auto-renombrado en colisión y renombramiento de carpeta destino:
lit-nx component target-card --dir packages/page-login/src/target-card --with-id --auto-rename --rename-dir --json

# Migrar componentes existentes a IDs jerárquicos cortos actualizando referencias en todo el proyecto
lit-nx migrate motor-modal --dry-run --json
lit-nx migrate motor-modal --rename-files --json
lit-nx migrate --all --json

# Configurar política de IDs cortos para todos los componentes nuevos
lit-nx config init --in package --id-mode always

# Listar e instalar skills desde GitHub Pages (docs/skills/skills.json)
lit-nx skills list
lit-nx skills install ui-design-basics lit-component-triplet lit-nx-workspace

# Inspeccionar workspace detectado, paquetes y dependencias internas
lit-nx info --json

# Comprobar o actualizar lit-nx (binario o npm/bun) + extensión de VS Code
lit-nx update --check
lit-nx update
```

### 3. Qué genera cada comando

**Base TypeScript compartida (`tsconfig.base.json`):** configuración base limpia para componentes Lit (`experimentalDecorators`, `useDefineForClassFields: false`, `moduleResolution: "bundler"`, `lib: DOM`, `customConditions: ["<scope>/source"]`) sin forzar flags de emit/compilación globales.

**Módulo interno (`lit-nx module login --type page --mode internal`):**

```text
packages/page-login/
├── biome.json            # Propio del paquete (funciona en workspaces aislados)
├── index.html            # Monta <page-login></page-login>
├── package.json          # private: true, main/types -> ./src/index.ts, scripts dev/build/preview/demo
├── tsconfig.json         # extends: ../../tsconfig.base.json, noEmit: true + overrides defensivos
├── vite.config.ts        # Limpio, sin plugins acoplados
└── src/
    ├── index.ts          # export * from "./page-login";
    ├── index.css
    ├── vite-env.d.ts
    ├── page-login.ts     # Custom element Lit (@customElement, unsafeCSS, HTMLElementTagNameMap)
    ├── page.login.ts     # Lógica desacoplada
    └── page-login.css    # Estilos importados con ?inline
```

**Módulo externo / librería compilable (`lit-nx module ui-kit --type component --mode external` o convertido luego con `lit-nx mode`):**

- `package.json`: `private: false`, `main`/`module` -> `./dist/index.js`, `types` -> `./dist/index.d.ts`, `exports["."]["<scope>/source"]` -> `./src/index.ts` (consumo interno sin build previo), `files: ["dist"]`, `peerDependencies.lit`, y `build: "vite build && tsc -p tsconfig.lib.json"`.
- `tsconfig.lib.json`: extiende `./tsconfig.json` y emite declaraciones (`declaration: true`, `declarationMap: true`, `emitDeclarationOnly: true`, `outDir: "./dist"`).
- `vite.config.ts`: agrega `build.lib` (ESM `dist/index.js`, externalizando `lit`) preservando plugins existentes al convertir módulos ya creados.

**Plantilla opcional `vite.template.ts` en la raíz:** si creas `vite.template.ts` en la raíz del workspace (manualmente o con `lit-nx vite-template init [--from <módulo>]`), todo módulo nuevo la copiará automáticamente como su `vite.config.ts` (inyectando `build.lib` si es `external`); si no existe, usa el `vite.config.ts` estándar. Puedes propagar cambios a los módulos existentes desde el menú TUI, con `lit-nx vite-template sync`, desde VS Code o activando `litNx.autoSyncViteTemplateOnSave`.

### 4. Configuración opcional (`nx-lit.json` o `package.json`)

No necesitas ningún archivo extra para empezar: `lit-nx` infiere el `scope` desde el `package.json` raíz. Si deseas personalizar convenciones, lee en orden:

1. `nx-lit.json` en la raíz del workspace.
2. Campo `"nx-lit"` dentro del `package.json` raíz.
3. Valores por defecto.

```bash
lit-nx config show
lit-nx config init --in file      # crea nx-lit.json
lit-nx config init --in package   # guarda bajo "nx-lit" en package.json
```

```json
{
  "scope": "@org",
  "packagesDir": "packages",
  "appsDir": "apps",
  "skills": {
    "baseUrl": "https://devtoolscli.github.io/lit-nx-devlayer/skills",
    "targetDir": ".agents/skills"
  }
}
```

### 5. Extensión de VS Code (`.vsix`)

`lit-nx` incluye la extensión **`devtoolscli.lit-nx-devlayer`** precompilada (embebida en la CLI y también publicada en `https://devtoolscli.github.io/lit-nx-devlayer/lit-nx-vscode.vsix` como respaldo remoto):

- **Instalación automática:** al ejecutar `lit-nx`, si detecta `code` (o `code-insiders`, `cursor`, `windsurf`, `agy`, `codium`) y la extensión no está instalada o hay una nueva versión, la instala automáticamente (puedes omitirlo con `--no-auto-vscode` o `LIT_NX_NO_AUTO_VSCODE=1`, o definir un perfil con `--vscode-profile <nombre>` o `LIT_NX_VSCODE_PROFILE`).
- **Gestión manual y perfiles de VS Code (`--profile`):**
  Si trabajas dentro de un perfil personalizado de VS Code (por ejemplo `mi-perfil`), sin `--profile` la extensión se instala en *Default* y no aparece en tu ventana actual. Pasa `--profile <nombre>` en la CLI o en los instaladores:
  ```bash
  lit-nx vscode select-profile                     # detecta perfiles de VS Code y pregunta en cuál instalar
  lit-nx vscode status
  lit-nx vscode status --profile "mi-perfil"
  lit-nx vscode install                            # usa el .vsix embebido (con fallback a Pages)
  lit-nx vscode install --all-profiles             # instala en Default y todos los perfiles detectados
  lit-nx vscode install --remote --profile "mi-perfil"
  lit-nx vscode install --editor cursor --profile "mi-perfil"
  lit-nx vscode uninstall --profile "mi-perfil"

  # Instaladores directos de la extensión (detectan editor y perfiles interactivamente):
  curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh | bash
  curl -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.sh | bash -s -- --profile "mi-perfil"
  # Windows PowerShell (sin | iex):
  curl.exe -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install-vscode.ps1 -o "$env:TEMP\install-vscode.ps1"; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP\install-vscode.ps1" -Profile "mi-perfil"
  ```
  También puedes generar el comando exacto para tu perfil y editor en la documentación web: [`#extension-perfil`](https://devtoolscli.github.io/lit-nx-devlayer/#extension-perfil).
- **Funciones en el editor:**
  1. **Autocompletado contextual de componentes Lit (locales del mismo paquete + `@<scope>` / `@lit` entre paquetes + guía de parámetros):**
     - **Componentes locales del mismo paquete:** dentro de `lit.html\`...\``, escribir parte del nombre (estilo HTML natural) o `<` sugiere exclusivamente los componentes del mismo módulo (privados o públicos), inserta `<tag></tag>` y agrega automáticamente el `import "./..."` relativo sin duplicarlo ni tocar `package.json`.
     - **Parámetros y eventos guiados para Lit + Hover:** al pulsar **Espacio** dentro de `<mi-componente |>`, sugiere cada `@property` y `CustomEvent` con el prefijo exacto de Lit (`attr="..."` para texto, `?bool=${...}` para booleanos, `.prop=${...}` para números/objetos/arrays, `@evento=${...}` para eventos) y explicación clara, además de mostrar una tabla completa de parámetros al pasar el cursor sobre `<tag>`.
     - **Componentes de otros paquetes (`@<scope>` y `@lit`):** despliega los componentes expuestos de otros paquetes, adapta la inserción al contexto (`<tag></tag>` en `lit.html`, propiedad en clase o `document.createElement(...)` en métodos), agrega el `import` y, al confirmar, verifica discretamente `src/index.ts`, `package.json`, `workspaces` y enlaces en `node_modules` ejecutando `install` en la raíz Nx solo cuando hace falta (más QuickFix para imports manuales).
  2. **Panel lateral "Lit Nx" en la Activity Bar (2 secciones):**
     - **Componentes del módulo:** lista los componentes del módulo activo con botón de 1 clic para **Exponer / Ocultar** en `src/index.ts` y botón inline para **Renombrar módulo** (en módulos `page-*` los subcomponentes nuevos se crean privados por defecto para exponer solo el componente de entrada; el autocompletado `@<scope>`/`@lit` respeta esta encapsulación).
     - **Proyecto (módulos y componentes):** catálogo de todos los módulos y componentes del monorepo con accesos directos a `src/index.ts`, `package.json` y **Renombrar módulo**.
  3. **Panel visual de grafo de dependencias** (`lit-nx: Abrir grafo de dependencias`) con detección de ciclos, indicador de modo (`int`/`ext`/`⚠`), renombrado de módulo desde el inspector, acceso directo al diagnóstico y barra de estado.
  4. **Diagnóstico en vivo de `tsconfig` y modos + QuickFixes:** detecta incongruencias (`TS5069` de `declarationMap`, conflictos con `composite`/`noEmit`, `tsconfig.base.json` sin base Lit, librerías externas incompletas) y ofrece opciones de solución en el editor (`lit-nx: Diagnosticar y reparar configuración`) y mediante QuickFix.
  5. **Menú contextual jerárquico en el explorador:**
     - En la raíz o en `packages/` (`apps/`): muestra **`lit-nx: Nuevo módulo...`** (elige tipo + modo interno/externo, delegando en `lit-nx module --json`).
     - En la carpeta raíz de un módulo: muestra **`lit-nx: Renombrar módulo...`** (renombra carpeta, `package.json`, imports/dependencias, `hierarchyIds` y componente principal con vista previa), **`lit-nx: Cambiar modo del módulo (interno / externo)...`** y **`lit-nx: Nuevo componente Lit...`**.
     - Dentro de un módulo (`packages/<módulo>/src/...`): muestra **`lit-nx: Nuevo componente Lit...`** (delegando en `lit-nx component --json`, redirigiendo automáticamente a `src/` si haces clic en la raíz del módulo).
  6. **Auto-scaffolding al crear carpeta con ID jerárquico:** al crear una carpeta vacía con guion (ej. `target-card` o `ui-card`) dentro de `packages/<módulo>/src/`, aplica automáticamente el ID jerárquico corto del módulo, renombra la carpeta (`target-card-<id>/`), genera dentro la terna (`<tag>-<id>.ts`, `<prefijo.nombre>-<id>.ts`, `<tag>-<id>.css`) y la re-exporta en `src/index.ts` cuando aplica (configurable con `litNx.autoScaffoldComponentOnFolderCreate`).

---

## Desarrollo local

```bash
bun install
bun run dev          # ejecuta la CLI en desarrollo
bun run typecheck    # verifica tipos de CLI y extensión VS Code
bun test             # ejecuta pruebas unitarias y E2E
bun run build        # compila .vsix + dist/lit-nx + dist/lit-nx.exe + dist/npm/cli.mjs
bun run install:bin  # instala el binario globalmente y la extensión en VS Code
```

## Licencia

[MIT](./LICENSE)
