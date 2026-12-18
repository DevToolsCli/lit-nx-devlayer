import React, { useEffect, useMemo, useState } from 'react';
import { Box, useApp, useInput } from 'ink';
import { checkForUpdates } from '../../core/selfUpdate.ts';
import { diagnoseWorkspace } from '../../core/tsconfigDoctor.ts';
import { inspectViteTemplateSync } from '../../core/viteTemplate.ts';
import type { WorkspaceContext } from '../../core/types.ts';
import { FooterBar, HeaderBar, SelectList, type SelectOption } from '../components.tsx';

export type MainMenuAction =
  | 'component'
  | 'migrate'
  | 'module'
  | 'rename-module'
  | 'mode'
  | 'vite-template'
  | 'doctor'
  | 'project'
  | 'skills'
  | 'vscode'
  | 'config'
  | 'info'
  | 'update'
  | 'exit';

export const MainMenu: React.FC<{
  ctx: WorkspaceContext;
  currentVersion: string;
  statusMessage?: string;
  onSelect: (action: MainMenuAction) => void;
}> = ({ ctx, currentVersion, statusMessage, onSelect }) => {
  const { exit } = useApp();
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    checkForUpdates({ currentVersion })
      .then((res) => {
        if (active && res.updateAvailable && res.latestVersion) {
          setAvailableVersion(res.latestVersion);
        }
      })
      .catch(() => {
        // silent offline failure
      });
    return () => {
      active = false;
    };
  }, [currentVersion]);

  const doctorSummary = useMemo(() => {
    if (!ctx.inWorkspace) return null;
    try {
      const diag = diagnoseWorkspace(ctx);
      return { errors: diag.errorCount, warnings: diag.warningCount };
    } catch {
      return null;
    }
  }, [ctx]);

  const viteTemplateBadge = useMemo(() => {
    if (!ctx.inWorkspace) return undefined;
    try {
      const rep = inspectViteTemplateSync(ctx);
      if (!rep.templateExists) return 'sin plantilla';
      const pending = rep.outdatedCount + rep.missingCount;
      return pending > 0 ? `${pending} desact.` : 'OK';
    } catch {
      return undefined;
    }
  }, [ctx]);

  useInput((input) => {
    if (input === 'q' || input === 'Q') {
      onSelect('exit');
      exit();
    }
  });

  const doctorBadge =
    doctorSummary && doctorSummary.errors > 0
      ? `${doctorSummary.errors} err`
      : doctorSummary && doctorSummary.warnings > 0
        ? `${doctorSummary.warnings} avisos`
        : doctorSummary
          ? 'OK'
          : undefined;

  const options: SelectOption<MainMenuAction>[] = [
    {
      value: 'component',
      label: 'Crear componente Lit',
      hint: 'Terna <prefijo-nombre>.ts / <prefijo.nombre>.ts / .css',
      badge: ctx.currentPackage ? ctx.currentPackage.folderName : undefined,
    },
    {
      value: 'migrate',
      label: 'Migrar componentes a ID jerárquico',
      hint: 'Renombra tags a <tag>-<id> y actualiza referencias en todo el proyecto',
      badge: ctx.config.component.idMode,
    },
    {
      value: 'module',
      label: 'Crear módulo (package)',
      hint: `Interno o librería externa compilable en ${ctx.config.packagesDir}/`,
    },
    {
      value: 'rename-module',
      label: 'Renombrar módulo',
      hint: 'Renombra carpeta, package.json, imports, referencias y componente principal',
      badge: ctx.currentPackage ? ctx.currentPackage.folderName : undefined,
    },
    {
      value: 'mode',
      label: 'Modo de módulo (interno ↔ externo)',
      hint: 'Convertir cualquier paquete entre consumo interno y librería compilable',
      badge: ctx.currentPackage ? ctx.currentPackage.mode : undefined,
    },
    {
      value: 'vite-template',
      label: 'Plantilla vite.template.ts',
      hint: 'Crear o auto-actualizar vite.config.ts en los módulos desde la raíz',
      badge: viteTemplateBadge,
    },
    {
      value: 'doctor',
      label: 'Diagnosticar / reparar tsconfig',
      hint: 'Detecta incongruencias entre tsconfig.base.json y paquetes con opciones de solución',
      badge: doctorBadge,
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
      value: 'update',
      label: 'Actualizar lit-nx',
      hint: availableVersion
        ? `Nueva versión v${availableVersion} disponible (actual v${currentVersion})`
        : `Comprobar actualizaciones (actual v${currentVersion})`,
      badge: availableVersion ? `v${availableVersion}` : undefined,
    },
    {
      value: 'exit',
      label: 'Salir',
    },
  ];

  const effectiveStatus =
    statusMessage ??
    (availableVersion
      ? `⬆ Nueva versión v${availableVersion} disponible (actual v${currentVersion}) · elige "Actualizar lit-nx"`
      : undefined);
  const statusColor = statusMessage?.startsWith('✖')
    ? 'red'
    : !statusMessage && availableVersion
      ? 'yellow'
      : 'green';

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
        status={effectiveStatus}
        statusColor={statusColor}
        hint="↑/↓ mover · Enter seleccionar · 1-9 atajo · q/Esc salir"
      />
    </Box>
  );
};
