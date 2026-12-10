# Lit Nx DevLayer — VS Code Extension

Extensión compañera de `@dev_tools_cli/lit-nx-devlayer` (`lit-nx`) para monorepos **Nx + Lit + Vite**:

1. **Autocompletado inteligente entre paquetes**: sugiere otros paquetes del monorepo en `import ... from "..."` / `import "..."` y, solo al confirmar la sugerencia (o vía QuickFix), agrega la dependencia en el `package.json` del paquete consumidor y ejecuta el enlace en la raíz Nx con progreso en la barra de estado.
2. **Grafo visual de dependencias**: abre un panel interactivo (`lit-nx: Abrir grafo de dependencias`) con el grafo topológico de paquetes, dependencias directas/inversas, detección de ciclos y accesos rápidos a `package.json`, `src/index.ts` y creación de componentes.
3. **Menú contextual en el explorador**: `lit-nx: Nuevo componente Lit...` genera la terna `<prefijo-nombre>.ts`, `<prefijo.nombre>.ts` y `<prefijo-nombre>.css` delegando en `lit-nx component --json` (una sola fuente de verdad).
