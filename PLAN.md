# Plan y Decisiones de Arquitectura — `lit-nx-devlayer`

> Documento vivo de Fase 1 (planeación / contemplación). Se actualiza sección por sección conforme se acuerdan las decisiones antes de iniciar implementación.

## Objetivo general
Construir una capa de herramientas y convenciones (`lit-nx-devlayer`) sobre monorepos Nx + Lit + Vite que:
1. Simplifique la creación y mantenimiento de proyectos, módulos (`packages/*`) y componentes Lit sin acoplarse a plugins internos de Nx.
2. Elimine duplicación de scripts, infraestructura y flujos de ejecución entre módulos.
3. Ofrezca una experiencia fluida tanto en terminal (TUI interactiva y modo sin TTY) como en VS Code.

---

## Estado de las secciones

- [x] **Sección 1:** Herramienta de scaffolding (componentes, módulos y proyectos Nx + Lit) y extensión de VS Code
- [x] **Sección 2:** Alcance y límites respecto a herramientas externas (`vite-web-log`, `auto-openapi`, `vite-mock-api`, `demo-api-vite`)
- [x] **Sección 3:** Configuración compartida y esqueleto limpio del módulo (`vite.config.ts`, `tsconfig.json`, `biome.json`, `package.json`)
- [x] **Sección 4:** Estrategia de adopción / orden de construcción

---

## Sección 1: Herramienta de scaffolding y extensión de VS Code

### Decisión 1.1 — Arquitectura general: CLI propia (TUI + sin TTY), sin plugin de Nx
- **Decisión:** Construir una CLI propia con interfaz TUI interactiva que conserve ejecución completa sin TTY (flags/subcomandos aptos para scripts y agentes IA), actuando como capa por encima de Nx en lugar de un plugin `@nx/devkit`.
- **Porqué:** Nx no tiene plugin oficial `@nx/lit`; crear un plugin acoplado a `@nx/devkit` es complejo, delicado ante cambios entre versiones de Nx y ata la herramienta al ciclo interno de Nx.
- **Límite explícito:** La herramienta **no toca** `.code-workspace`, repos ni gestión de ramas (eso ya lo cubre la herramienta dedicada del ecosistema).

### Decisión 1.2 — Archivo de configuración en la raíz
- **Decisión:** La CLI lee un archivo de configuración en la raíz del proyecto (nombre por definir, ej. `lit-nx.config.json`). Si no existe, se crea automáticamente con los valores por defecto.
- **Porqué:** Permite adaptar convenciones por proyecto sin hardcodear reglas en la CLI y sirve como fuente de verdad compartida también para la extensión de VS Code.
- **Contenido principal:** convenciones del proyecto (prefijos de módulos, estructura de componentes, carpeta por defecto `"packages"`, scope del monorepo, etc.).

### Decisión 1.3 — Capacidades de scaffolding de la CLI
- **Decisión:** La CLI ofrece flujos simples para crear:
  1. **Proyecto completo** (monorepo Nx + Lit base).
  2. **Módulo (`package`)**: pregunta interactivamente **nombre**, **descripción**, **carpeta destino** (por defecto `"packages"`, libre a cambios) y **tipo/prefijo** según las convenciones configuradas por defecto:
     - `page-<nombre>`
     - `module-<nombre>`
     - `api-<nombre>`
     - `component-<nombre>`
     - `<nombre libre>`
  3. **Componente Lit**: genera la terna siguiendo la separación vista / lógica / estilos:
     - `<prefijo-nombre>.ts` (custom element Lit con `@customElement`, `render()`, `unsafeCSS` y `HTMLElementTagNameMap`).
     - `<prefijo.nombre>.ts` (clase/script de lógica desacoplada).
     - `<prefijo-nombre>.css` (estilos importados con `?inline`).
- **Porqué:** Mantiene consistencia entre todos los módulos y componentes reduciendo boilerplate repetitivo.

### Decisión 1.4 — Catálogo remoto de skills (`request-skills/`)
- **Decisión:** Durante el flujo de creación (proyecto/módulo), la CLI pregunta si se desea instalar alguna skill. El catálogo vive en el mismo repositorio donde se aloja la CLI, dentro de la carpeta `request-skills/`, con un archivo JSON índice y las carpetas de las skills en esa misma carpeta.
- **Porqué:** Permite que la CLI consulte, instale y actualice skills de forma centralizada sin hardcodear su contenido dentro del binario/paquete.
- **Nota abierta:** Definir fallback offline/caché si no hay conexión y qué rutas destino de agente soporta (ej. `.agents/skills/` y/o configurable).

### Decisión 1.5 — Extensión de VS Code distribuida por la propia CLI
- **Decisión:** La extensión de VS Code se distribuye precompilada (`.vsix`) junto con la CLI, y la propia CLI ofrece instalarla/actualizarla hasta que se publique en el Marketplace.
- **Responsabilidades:**
  1. **Autocompletado inteligente de imports entre paquetes:** al importar otro paquete del monorepo desde un archivo dentro de un paquete, sugerirlo y, al aceptar, agregar la dependencia automáticamente al `package.json` del paquete consumidor y ejecutar el enlace/instalación en la raíz del monorepo Nx.
  2. **Panel visual de grafo de dependencias** entre paquetes/módulos del proyecto.
  3. **Opción en el menú contextual del explorador** para crear un componente generando `[<prefijo-nombre>.ts, <prefijo.nombre>.ts, <prefijo-nombre>.css]` con su estructura base (delegando a la misma CLI en modo sin TTY para mantener una sola fuente de verdad).
- **Porqué:** Cubre exactamente las tareas de productividad que dependen del editor y no se resuelven bien desde la terminal, evitando duplicar lógica de templates.
- **Nota técnica:** El auto-install en autocompletado debe ejecutarse solo al confirmar el item (`CompletionItem.command` o `QuickFix`) con progreso en la barra de estado, nunca al navegar el menú de sugerencias.

---

## Sección 2: Límites respecto a herramientas externas
- **Decisión:** `lit-nx-devlayer` **no incluye** lógica de logs, OpenAPI/Orval, mocks ni ApiHub; cada una vive en su propio proyecto independiente (`viteWebLog`, `auto-openapi`, `vite-mock-api` y `demo-api-vite`).
- **Impacto en los templates de `lit-nx-devlayer`:** Los módulos generados quedan limpios sin `openapi/`, `orval.config.ts`, `src/api/`, `config/`, `mprocs.yaml` ni `vite-plugins/`.

## Sección 3: Configuración compartida y esqueleto limpio del módulo

### Decisión 3.1 — `biome.json` por paquete
- **Decisión:** Mantener `biome.json` dentro de cada paquete (sin moverlo únicamente a la raíz).
- **Porqué:** El flujo de trabajo con `.code-workspace` / `focus` puede abrir un paquete de forma aislada, y limitar la visibilidad de archivos fuera de la carpeta del paquete impediría que Biome encuentre una configuración única en la raíz.

### Decisión 3.2 — `tsconfig.json` heredando de la raíz
- **Decisión:** Cada módulo extiende `../../tsconfig.base.json` y declara únicamente sus overrides locales mínimos (`include`, `lib`, etc.).
- **Porqué:** Reduce duplicación de opciones del compilador y mantiene consistencia entre paquetes.

### Decisión 3.3 — Punto de entrada `src/index.ts` y limpieza del esqueleto
- **Decisión:** Eliminar el `index.ts` vacío de la raíz del paquete, archivos de ejemplo/residuales (`public/.../archivo.txt`, `src/assets/delete-me`) y hacer que `src/index.ts` sea el punto de entrada real alineado con `package.json` (`main`/`types`), re-exportando el componente principal para facilitar imports entre paquetes.
- **Scripts base esperados del módulo:** `dev` (`vite`), `build` (`tsc && vite build`), `preview` (`vite preview --mode mock`), `demo` (`vite build && vite preview --mode demo --host` o sin build según uso).

## Sección 4: Estrategia de adopción y orden de construcción
- **Decisión:** Primero construir y publicar el stack completo de herramientas independientes bajo `@dev_tools_cli/*`, y **después** ejecutar la reorganización/limpieza de los módulos de `frontend-web` (empezando por `page-login` y el template base).
- **Orden sugerido:**
  1. `@dev_tools_cli/vite-web-log` *(ya publicado — `0.1.0`)*
  2. `@dev_tools_cli/auto-openapi`
  3. `@dev_tools_cli/vite-mock-api`
  4. `@dev_tools_cli/demo-api-vite` (+ ajuste wake-on-request en servidor ApiHub)
  5. `@dev_tools_cli/lit-nx-devlayer` (CLI TUI + sin TTY + `request-skills/` + extensión VS Code)
  6. Limpieza y migración de `frontend-web` (`page-login`, template y demás módulos).
