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

**Windows (PowerShell):**

```powershell
irm https://devtoolscli.github.io/lit-nx-devlayer/install.ps1 | iex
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

# Crear un módulo limpio (prefijos: page, module, api, component, custom)
lit-nx module login --type page --description "Pantalla de acceso" --json

# Crear un componente Lit en terna (.ts, .logic.ts, .css) y re-exportarlo en src/index.ts
lit-nx component ui-login-card --dir packages/page-login/src --json
# o con --prefix:
lit-nx component login-card --prefix ui

# Listar e instalar skills desde GitHub Pages (docs/skills/skills.json)
lit-nx skills list
lit-nx skills install ui-design-basics lit-component-triplet lit-nx-workspace

# Inspeccionar workspace detectado, paquetes y dependencias internas
lit-nx info --json
```

### 3. Qué genera cada comando

**Módulo limpio (`lit-nx module login --type page`):**

```text
packages/page-login/
├── biome.json            # Propio del paquete (funciona en workspaces aislados)
├── index.html            # Monta <page-login></page-login>
├── package.json          # main/types -> ./src/index.ts, scripts dev/build/preview/demo
├── tsconfig.json         # extends: ../../tsconfig.base.json
├── vite.config.ts        # Limpio, sin plugins acoplados
└── src/
    ├── index.ts          # export * from "./page-login";
    ├── index.css
    ├── vite-env.d.ts
    ├── page-login.ts     # Custom element Lit (@customElement, unsafeCSS, HTMLElementTagNameMap)
    ├── page.login.ts     # Lógica desacoplada
    └── page-login.css    # Estilos importados con ?inline
```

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

- **Instalación automática:** al ejecutar `lit-nx`, si detecta `code` (o `cursor`, `windsurf`, `agy`, `codium`) y la extensión no está instalada o hay una nueva versión, la instala automáticamente (puedes omitirlo con `--no-auto-vscode` o `LIT_NX_NO_AUTO_VSCODE=1`).
- **Gestión manual:**
  ```bash
  lit-nx vscode status
  lit-nx vscode install                 # usa el .vsix embebido (con fallback a Pages)
  lit-nx vscode install --remote        # descarga directamente desde GitHub Pages
  lit-nx vscode install --editor cursor
  lit-nx vscode uninstall
  ```
- **Funciones en el editor:**
  1. Autocompletado inteligente de imports entre paquetes con auto-enlace en `package.json` + `install` en la raíz Nx solo al confirmar (y QuickFix para imports escritos a mano).
  2. Panel visual de grafo de dependencias (`lit-nx: Abrir grafo de dependencias`) con detección de ciclos y barra de estado.
  3. **Menú contextual jerárquico en el explorador:**
     - En la raíz o en `packages/` (`apps/`): muestra **`lit-nx: Nuevo módulo...`** (delegando en `lit-nx module --json`).
     - Dentro de un módulo (`packages/<módulo>/...`): muestra **`lit-nx: Nuevo componente Lit...`** (delegando en `lit-nx component --json`, redirigiendo automáticamente a `src/` si haces clic en la raíz del módulo).
  4. **Auto-scaffolding al crear carpeta:** al crear una carpeta vacía con guion (ej. `ui-card` o `login-form`) dentro de `packages/<módulo>/src/`, genera automáticamente la terna `<nombre>.ts`, `<prefijo.nombre>.ts` y `<nombre>.css` dentro de esa carpeta y la re-exporta en `src/index.ts` (configurable con `litNx.autoScaffoldComponentOnFolderCreate`).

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
