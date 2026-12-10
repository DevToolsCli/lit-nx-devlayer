import React from 'react';
import { Box, useApp, useInput } from 'ink';
import type { WorkspaceContext } from '../../core/types.ts';
import { FooterBar, HeaderBar, SelectList, type SelectOption } from '../components.tsx';

export type MainMenuAction =
  | 'component'
  | 'module'
  | 'project'
  | 'skills'
  | 'vscode'
  | 'config'
  | 'info'
  | 'exit';

export const MainMenu: React.FC<{
  ctx: WorkspaceContext;
  statusMessage?: string;
  onSelect: (action: MainMenuAction) => void;
}> = ({ ctx, statusMessage, onSelect }) => {
  const { exit } = useApp();

  useInput((input) => {
    if (input === 'q' || input === 'Q') {
      onSelect('exit');
      exit();
    }
  });

  const options: SelectOption<MainMenuAction>[] = [
    {
      value: 'component',
      label: 'Crear componente Lit',
      hint: 'Terna <prefijo-nombre>.ts / <prefijo.nombre>.ts / .css',
      badge: ctx.currentPackage ? ctx.currentPackage.folderName : undefined,
    },
    {
      value: 'module',
      label: 'Crear módulo (package)',
      hint: `Esqueleto limpio en ${ctx.config.packagesDir}/ (page, module, api, component, libre)`,
    },
    {
      value: 'project',
      label: 'Crear proyecto Nx + Lit',
      hint: 'Nuevo monorepo base con Nx, Lit, Vite y Biome',
    },
    {
      value: 'skills',
      label: 'Instalar / explorar skills',
      hint: `Catálogo docs/skills/skills.json → ${ctx.config.skills.targetDir}`,
    },
    {
      value: 'vscode',
      label: 'Extensión VS Code',
      hint: 'Instalar o actualizar extensión .vsix (autocompletado, grafo, menú)',
    },
    {
      value: 'config',
      label: 'Configuración',
      hint: `Fuente activa: ${ctx.configSource} (nx-lit.json o package.json)`,
    },
    {
      value: 'info',
      label: 'Estado del workspace',
      hint: ctx.inWorkspace
        ? `${ctx.packages.length} paquete(s) detectado(s)`
        : 'Sin workspace Nx en este directorio',
    },
    {
      value: 'exit',
      label: 'Salir',
    },
  ];

  const contextMeta = ctx.inWorkspace
    ? `${ctx.workspaceName} (${ctx.config.scope})`
    : 'fuera de workspace Nx';

  return (
    <Box flexDirection="column" paddingX={1} paddingY={1}>
      <HeaderBar title="lit-nx · Menú principal" meta={contextMeta} />

      <SelectList
        options={options}
        onSelect={(val) => {
          onSelect(val);
          exit();
        }}
        onCancel={() => {
          onSelect('exit');
          exit();
        }}
        reservedRows={6}
      />

      <FooterBar
        status={statusMessage}
        statusColor={statusMessage?.startsWith('✖') ? 'red' : 'green'}
        hint="↑/↓ mover · Enter seleccionar · 1-8 atajo · q/Esc salir"
      />
    </Box>
  );
};
