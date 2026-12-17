import React, { useMemo, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { resolveWorkspaceContext } from '../../core/config.ts';
import {
  initViteTemplate,
  inspectViteTemplateSync,
  syncViteTemplate,
  type InitViteTemplateResult,
  type SyncViteTemplateResult,
} from '../../core/viteTemplate.ts';
import type { WorkspaceContext, WorkspacePackage } from '../../core/types.ts';
import {
  Divider,
  FooterBar,
  HeaderBar,
  MultiSelectList,
  SelectList,
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

type Step = 'menu' | 'pick-sync-pkgs' | 'pick-source-pkg' | 'done';
type Action = 'sync-all' | 'sync-select' | 'init-default' | 'init-from-pkg' | 'back';

export const ViteTemplateView: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<Step>('menu');
  const [syncResult, setSyncResult] = useState<SyncViteTemplateResult | null>(null);
  const [initResult, setInitResult] = useState<InitViteTemplateResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | undefined>();

  const report = useMemo(() => {
    if (!ctx.inWorkspace) return null;
    try {
      return inspectViteTemplateSync(ctx);
    } catch {
      return null;
    }
  }, [ctx]);

  useInput((input, key) => {
    if (!ctx.inWorkspace || !report) {
      if (key.return || key.escape || input === 'q' || input === 'Q') {
        onDone();
        exit();
      }
      return;
    }

    if (step === 'done' && (key.return || key.escape || input === 'q' || input === 'Q')) {
      if (syncResult) {
        const changed = syncResult.createdCount + syncResult.updatedCount;
        onDone(
          changed > 0
            ? `✓ vite.template.ts aplicado en ${changed} módulo(s)`
            : '✓ Todos los módulos ya estaban al día con vite.template.ts'
        );
      } else if (initResult) {
        onDone(
          `✓ ${initResult.relativePath} ${initResult.action === 'created' ? 'creado' : 'actualizado'}${
            initResult.sourcePackage ? ` desde ${initResult.sourcePackage}` : ''
          }`
        );
      } else {
        onDone();
      }
      exit();
    }
  });

  if (!ctx.inWorkspace || !report) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <HeaderBar title="lit-nx · vite.template.ts" meta="sin workspace" />
        <Divider />
        <Text color="yellow">No se detectó un workspace Nx en este directorio.</Text>
        <FooterBar compact hint="Enter/Esc volver" />
      </Box>
    );
  }

  const pendingCount = report.outdatedCount + report.missingCount;

  const menuOptions: SelectOption<Action>[] = report.templateExists
    ? [
        {
          value: 'sync-all',
          label: `Sincronizar todos los módulos (${ctx.config.packagesDir}/*)`,
          hint: 'Propaga vite.template.ts preservando build.lib en librerías externas',
          badge: pendingCount > 0 ? `${pendingCount} pend.` : 'al día',
        },
        {
          value: 'sync-select',
          label: 'Elegir módulos específicos a actualizar',
          hint: 'Selección múltiple de módulos destino',
        },
        {
          value: 'init-from-pkg',
          label: 'Actualizar vite.template.ts desde un módulo existente',
          hint: 'Copia el vite.config.ts de un módulo hacia la raíz',
        },
        {
          value: 'back',
          label: 'Volver',
        },
      ]
    : [
        {
          value: 'init-default',
          label: `Crear ${report.templateRelativePath} base`,
          hint: 'Crea la plantilla en la raíz del workspace',
        },
        ...(ctx.packages.length > 0
          ? [
              {
                value: 'init-from-pkg' as const,
                label: `Crear ${report.templateRelativePath} copiando desde un módulo`,
                hint: 'Reutiliza los plugins de un vite.config.ts ya configurado',
                badge: 'Recomendado',
              },
            ]
          : []),
        {
          value: 'back',
          label: 'Volver',
        },
      ];

  const runSync = (packageSelectors?: string[]) => {
    try {
      const freshCtx = resolveWorkspaceContext(ctx.cwd);
      const res = syncViteTemplate({ ctx: freshCtx, packageSelectors });
      setSyncResult(res);
      setInitResult(null);
      setErrorMsg(undefined);
      setStep('done');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
      setStep('menu');
    }
  };

  const runInit = (fromPackage?: string) => {
    try {
      const freshCtx = resolveWorkspaceContext(ctx.cwd);
      const res = initViteTemplate({ ctx: freshCtx, fromPackage, force: true });
      setInitResult(res);
      setSyncResult(null);
      setErrorMsg(undefined);
      setStep('done');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
      setStep('menu');
    }
  };

  const sourcePkgOptions: SelectOption<WorkspacePackage>[] = ctx.packages.map((p) => ({
    value: p,
    label: p.name,
    hint: `${p.relativePath}/vite.config.ts`,
    badge: p.mode,
  }));

  const meta = report.templateExists
    ? `${report.templateRelativePath} · ${report.syncedCount} OK · ${pendingCount} pend.`
    : `${report.templateRelativePath} (no existe)`;

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar title="lit-nx · vite.template.ts" meta={meta} />
      <Divider />

      {step === 'menu' ? (
        <Box flexDirection="column">
          {!report.templateExists ? (
            <Text dimColor wrap="truncate">
              {trunc(
                `Sin ${report.templateRelativePath}: los módulos nuevos usan el vite.config.ts estándar.`,
                cols
              )}
            </Text>
          ) : null}
          <SelectList
            options={menuOptions}
            reservedRows={7}
            onSelect={(action) => {
              if (action === 'back') {
                onDone();
                exit();
              } else if (action === 'sync-all') {
                runSync();
              } else if (action === 'sync-select') {
                setStep('pick-sync-pkgs');
              } else if (action === 'init-default') {
                runInit();
              } else if (action === 'init-from-pkg') {
                setStep('pick-source-pkg');
              }
            }}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {step === 'pick-sync-pkgs' ? (
        <Box flexDirection="column">
          <Text bold>Selecciona módulos a actualizar desde {report.templateRelativePath}:</Text>
          <MultiSelectList
            reservedRows={7}
            initialSelected={report.packages
              .filter((p) => p.status !== 'synced')
              .map((p) => p.packageName)}
            options={report.packages.map((p) => ({
              id: p.packageName,
              label: p.packageName,
              hint: `${p.relativePath} [${p.mode}]`,
              badge: p.status === 'synced' ? 'al día' : p.status === 'missing' ? 'falta' : 'desact.',
            }))}
            onSubmit={(ids) => {
              if (ids.length === 0) {
                setStep('menu');
                return;
              }
              runSync(ids);
            }}
            onCancel={() => setStep('menu')}
          />
        </Box>
      ) : null}

      {step === 'pick-source-pkg' ? (
        <Box flexDirection="column">
          <Text bold>Elige el módulo cuyo vite.config.ts usar como plantilla:</Text>
          <SelectList
            options={sourcePkgOptions}
            reservedRows={7}
            onSelect={(pkg) => runInit(pkg.name)}
            onCancel={() => setStep('menu')}
          />
        </Box>
      ) : null}

      {step === 'done' && syncResult ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(
              `✓ Sincronizado: ${syncResult.updatedCount} actualizados · ${syncResult.createdCount} creados · ${syncResult.skippedCount} sin cambios`,
              cols
            )}
          </Text>
          {syncResult.files
            .filter((f) => f.action !== 'skipped')
            .slice(0, 6)
            .map((f) => (
              <Text key={f.absPath} dimColor wrap="truncate">
                {trunc(`  • [${f.action}] ${f.relativePath}`, cols)}
              </Text>
            ))}
        </Box>
      ) : null}

      {step === 'done' && initResult ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(
              `✓ ${initResult.relativePath} ${initResult.action === 'created' ? 'creado' : 'actualizado'}${
                initResult.sourcePackage ? ` desde ${initResult.sourcePackage}` : ''
              }`,
              cols
            )}
          </Text>
          <Text dimColor wrap="truncate">
            {trunc('Los nuevos módulos copiarán automáticamente esta plantilla.', cols)}
          </Text>
        </Box>
      ) : null}

      <FooterBar
        compact
        status={errorMsg}
        statusColor="red"
        hint={
          step === 'pick-sync-pkgs'
            ? 'Espacio marcar · a todas · Enter sincronizar · Esc volver'
            : step === 'done'
              ? 'Enter/Esc volver'
              : '↑/↓ mover · Enter seleccionar · Esc volver'
        }
      />
    </Box>
  );
};
