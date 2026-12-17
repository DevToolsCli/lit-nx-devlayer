# Lit Nx DevLayer — VS Code Extension

Extensión compañera de `@dev_tools_cli/lit-nx-devlayer` (`lit-nx`) para monorepos **Nx + Lit + Vite**:

1. **Autocompletado contextual de componentes Lit (`@<scope>` y `@lit`) + imports entre paquetes**: al escribir el scope configurado en la raíz (ej. `@org`) o `@lit`, despliega los componentes Lit de otros paquetes e inserta según el contexto (`<tag></tag>` dentro de `lit.html\`...\``, propiedad instanciada en el cuerpo de una clase, o `document.createElement(...)` dentro de funciones/métodos), añade el `import` sin duplicar y, solo al confirmar, verifica de forma discreta `src/index.ts`, `package.json`, `workspaces` y enlaces en `node_modules`, ejecutando `install` en la raíz Nx y refrescando el servidor TS cuando hace falta (más QuickFix para imports manuales).
2. **Diagnóstico en vivo de `tsconfig` y modos de módulo + QuickFixes**: detecta incongruencias entre `tsconfig.base.json` y cada paquete (`TS5069`, `TS5053`, paquetes sin `tsconfig.json`, librerías externas incompletas) y ofrece opciones de solución (`Estandarizar tsconfig.base.json (base Lit) y alinear paquetes`, `Corregir solo paquetes sin tocar tsconfig.base.json`, o convertir un módulo concreto entre **interno** y **externo compilable**).
3. **Panel lateral "Lit Nx" (Activity Bar) con 2 secciones:**
   - **Componentes del módulo:** muestra los componentes del módulo activo con botón de 1 clic para **Exponer / Ocultar** en `src/index.ts` (los módulos `page-*` mantienen sus subcomponentes privados por defecto y solo exponen su componente de entrada; el autocompletado `@<scope>`/`@lit` entre paquetes solo sugiere componentes expuestos).
   - **Proyecto (módulos y componentes):** catálogo de solo consulta de todos los módulos y componentes del monorepo con estado público/privado y apertura directa de archivos.
4. **Grafo visual de dependencias**: abre un panel interactivo (`lit-nx: Abrir grafo de dependencias`) con el grafo topológico de paquetes, modo de cada módulo (`int`/`ext`/`⚠`), detección de ciclos y accesos rápidos a `package.json`, `src/index.ts`, cambio de modo y creación de componentes.
4. **Plantilla `vite.template.ts`**: si existe en la raíz, los módulos nuevos la copian automáticamente; puedes sincronizar cambios en los módulos existentes desde el menú contextual (sobre `vite.template.ts` o la raíz), desde la barra del grafo (`lit-nx: Sincronizar vite.template.ts en módulos...`) o automáticamente al guardar activando `litNx.autoSyncViteTemplateOnSave`.
5. **Menú contextual jerárquico y auto-scaffolding**:
   - `lit-nx: Nuevo módulo...` (elige prefijo + modo interno/externo) en la raíz o `packages/` (`apps/`).
   - `lit-nx: Cambiar modo del módulo (interno / externo)...` sobre cualquier módulo existente.
   - `lit-nx: Nuevo componente Lit...` dentro de un módulo delegando en `lit-nx component --json` (más auto-scaffolding al crear una carpeta vacía con guion dentro de `<módulo>/src/`).
