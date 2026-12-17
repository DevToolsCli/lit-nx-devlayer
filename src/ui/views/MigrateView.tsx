import React, { useMemo, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { resolveWorkspaceContext } from '../../core/config.ts';
import { tagAlreadyHasHierarchyId } from '../../core/hierarchyId.ts';
import { migrateComponents, type MigrationRunResult } from '../../core/migrateComponent.ts';
import { discoverWorkspaceComponentTags } from '../../core/scaffold.ts';
import type { WorkspaceContext } from '../../core/types.ts';
import {
  Divider,
  FooterBar,
  HeaderBar,
  SelectList,
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

type Step = 'pick-target' | 'confirm' | 'done';

interface MigrateChoice {
  kind: 'component' | 'package' | 'all';
  target?: string;
  label: string;
}

export const MigrateView: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<Step>('pick-target');
  const [selectedChoice, setSelectedChoice] = useState<MigrateChoice | null>(null);
  const [preview, setPreview] = useState<MigrationRunResult | null>(null);
  const [result, setResult] = useState<MigrationRunResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | undefined>();

  const components = useMemo(() => discoverWorkspaceComponentTags(ctx), [ctx]);

  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of components) {
      map.set(c.tag, (map.get(c.tag) ?? 0) + 1);
    }
    return map;
  }, [components]);

  useInput((input, key) => {
    if (!ctx.inWorkspace || components.length === 0) {
      if (key.return || key.escape || input === 'q' || input === 'Q') {
        onDone();
        exit();
      }
      return;
    }
    if (step === 'done' && (key.return || key.escape || input === 'q' || input === 'Q')) {
      onDone(
        result
          ? `✓ Migrados ${result.totalComponents} componente(s) (${result.totalReplacements} referencias en ${result.totalFilesAffected} archivo(s))`
          : undefined
      );
      exit();
    }
  });

  if (!ctx.inWorkspace || components.length === 0) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <HeaderBar title="lit-nx · Migrar componentes a ID" meta="sin componentes" />
        <Divider />
        <Text color="yellow">No se encontraron componentes Lit en este workspace.</Text>
        <FooterBar compact hint="Enter/Esc volver" />
      </Box>
    );
  }

  const options: SelectOption<MigrateChoice>[] = [];

  // Duplicate components first so they stand out
  const sortedComponents = [...components].sort((a, b) => {
    const dupA = (tagCounts.get(a.tag) ?? 0) > 1 ? 0 : 1;
    const dupB = (tagCounts.get(b.tag) ?? 0) > 1 ? 0 : 1;
    if (dupA !== dupB) return dupA - dupB;
    return a.relativePath.localeCompare(b.relativePath);
  });

  for (const c of sortedComponents) {
    const pkg = ctx.packages.find((p) => p.name === c.packageName);
    const modId = pkg ? ctx.config.hierarchyIds[pkg.relativePath] : undefined;
    const isDup = (tagCounts.get(c.tag) ?? 0) > 1;
    const migrated = !isDup && tagAlreadyHasHierarchyId(c.tag, modId);
    options.push({
      value: { kind: 'component', target: c.relativePath, label: `<${c.tag}> (${c.packageName})` },
      label: `<${c.tag}>`,
      hint: `${c.packageName} · ${c.relativePath}`,
      badge: isDup ? 'DUPLICADO' : migrated ? 'con ID' : 'migrar',
    });
  }

  options.push({
    value: { kind: 'all', label: 'Todos los componentes sin ID del workspace' },
    label: 'Migrar todos los componentes pendientes del workspace',
    hint: 'Actualiza tags y referencias globales en todo el proyecto',
    badge: 'masivo',
  });

  const handleSelectTarget = (choice: MigrateChoice) => {
    try {
      const freshCtx = resolveWorkspaceContext(ctx.cwd);
      const dry = migrateComponents({
        ctx: freshCtx,
        target: choice.target,
        all: choice.kind === 'all',
        dryRun: true,
      });
      if (dry.totalComponents === 0) {
        setErrorMsg('No hay cambios pendientes para esa selección (ya tiene ID).');
        return;
      }
      setSelectedChoice(choice);
      setPreview(dry);
      setErrorMsg(undefined);
      setStep('confirm');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
    }
  };

  const applyMigration = (renameFiles: boolean) => {
    if (!selectedChoice) return;
    try {
      const freshCtx = resolveWorkspaceContext(ctx.cwd);
      const res = migrateComponents({
        ctx: freshCtx,
        target: selectedChoice.target,
        all: selectedChoice.kind === 'all',
        renameFiles,
        dryRun: false,
      });
      setResult(res);
      setErrorMsg(undefined);
      setStep('done');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
      setStep('pick-target');
    }
  };

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Migrar a ID jerárquico"
        meta={`${components.length} comp · idMode: ${ctx.config.component.idMode}`}
      />
      <Divider />

      {step === 'pick-target' ? (
        <Box flexDirection="column">
          <Text bold>Elige el componente a migrar (actualiza referencias en todo el proyecto):</Text>
          <SelectList
            options={options}
            reservedRows={7}
            onSelect={handleSelectTarget}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {step === 'confirm' && preview ? (
        <Box flexDirection="column">
          <Text bold color="cyan" wrap="truncate">
            {trunc(
              `Vista previa: ${preview.totalComponents} comp · ${preview.totalFilesAffected} archivo(s) · ${preview.totalReplacements} referencia(s)`,
              cols
            )}
          </Text>
          {preview.migrations.slice(0, 3).map((m, idx) => (
            <Text key={idx} dimColor wrap="truncate">
              {trunc(
                `  • <${m.oldTag}> → <${m.newTag}> (${m.filesUpdated.length} arch., ${m.totalOccurrences} refs)`,
                cols
              )}
            </Text>
          ))}
          <SelectList<'tag-only' | 'tag-and-files' | 'back'>
            reservedRows={9}
            options={[
              {
                value: 'tag-only',
                label: 'Migrar tag y actualizar referencias en todo el proyecto',
                hint: 'Mantiene nombres de archivo actuales',
                badge: 'Recomendado',
              },
              {
                value: 'tag-and-files',
                label: 'Migrar tag + referencias + renombrar archivos de la terna',
                hint: 'Renombra .ts / .logic.ts / .css y actualiza src/index.ts',
              },
              {
                value: 'back',
                label: 'Volver',
              },
            ]}
            onSelect={(action) => {
              if (action === 'back') setStep('pick-target');
              else applyMigration(action === 'tag-and-files');
            }}
            onCancel={() => setStep('pick-target')}
          />
        </Box>
      ) : null}

      {step === 'done' && result ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(
              `✓ Migración aplicada: ${result.totalComponents} comp · ${result.totalReplacements} refs en ${result.totalFilesAffected} archivo(s)`,
              cols
            )}
          </Text>
          {result.migrations.slice(0, 4).map((m, idx) => (
            <Text key={idx} dimColor wrap="truncate">
              {trunc(`  • <${m.oldTag}> → <${m.newTag}> (${m.ownerPackage})`, cols)}
            </Text>
          ))}
        </Box>
      ) : null}

      <FooterBar
        compact
        status={errorMsg}
        statusColor="red"
        hint={step === 'done' ? 'Enter/Esc volver' : '↑/↓ mover · Enter seleccionar · Esc volver'}
      />
    </Box>
  );
};
