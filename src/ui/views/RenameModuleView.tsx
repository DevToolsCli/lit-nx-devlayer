import React, { useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { resolveWorkspaceContext } from '../../core/config.ts';
import { normalizeModuleFolderName } from '../../core/naming.ts';
import { renameModule, type RenameModuleResult } from '../../core/renameModule.ts';
import type { ModulePrefixOption, WorkspaceContext, WorkspacePackage } from '../../core/types.ts';
import {
  Divider,
  FooterBar,
  HeaderBar,
  SelectList,
  TextField,
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

type Step = 'pick-package' | 'pick-type' | 'input-name' | 'confirm' | 'done';

function extractBaseNameAndPrefix(
  folderName: string,
  prefixes: ModulePrefixOption[]
): { matchedType: ModulePrefixOption; baseName: string } {
  for (const opt of prefixes) {
    if (opt.prefix && folderName.startsWith(opt.prefix) && folderName.length > opt.prefix.length) {
      return { matchedType: opt, baseName: folderName.slice(opt.prefix.length) };
    }
  }
  const custom =
    prefixes.find((p) => p.prefix === '') ??
    prefixes[prefixes.length - 1] ?? {
      key: 'custom',
      prefix: '',
      label: '<nombre libre>',
      description: 'Sin prefijo fijo',
    };
  return { matchedType: custom, baseName: folderName };
}

export const RenameModuleView: React.FC<{
  ctx: WorkspaceContext;
  initialPackage?: WorkspacePackage | null;
  onDone: (message?: string) => void;
}> = ({ ctx, initialPackage = null, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();

  const initialExtracted = initialPackage
    ? extractBaseNameAndPrefix(initialPackage.folderName, ctx.config.modulePrefixes)
    : null;

  const [step, setStep] = useState<Step>(initialPackage ? 'pick-type' : 'pick-package');
  const [selectedPkg, setSelectedPkg] = useState<WorkspacePackage | null>(initialPackage);
  const [selectedType, setSelectedType] = useState<ModulePrefixOption>(
    initialExtracted?.matchedType ?? ctx.config.modulePrefixes[0]
  );
  const [rawNewName, setRawNewName] = useState(initialExtracted?.baseName ?? '');
  const [preview, setPreview] = useState<RenameModuleResult | null>(null);
  const [result, setResult] = useState<RenameModuleResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | undefined>();

  useInput((input, key) => {
    if (step === 'done' && (key.return || key.escape || input === 'q' || input === 'Q')) {
      onDone(
        result
          ? `✓ Módulo renombrado: ${result.oldPackageName} → ${result.newPackageName} (${result.totalFilesUpdated} archivo(s))`
          : undefined
      );
      exit();
    }
    if (!ctx.inWorkspace || ctx.packages.length === 0) {
      if (key.return || key.escape || input === 'q' || input === 'Q') {
        onDone();
        exit();
      }
    }
  });

  if (!ctx.inWorkspace || ctx.packages.length === 0) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <HeaderBar title="lit-nx · Renombrar módulo" meta="sin paquetes" />
        <Divider />
        <Text color="yellow">No se encontraron paquetes en este workspace Nx.</Text>
        <FooterBar compact hint="Enter/Esc volver" />
      </Box>
    );
  }

  const pkgOptions: SelectOption<WorkspacePackage>[] = ctx.packages.map((pkg) => ({
    value: pkg,
    label: pkg.name,
    hint: pkg.relativePath,
    badge: pkg.mode,
  }));

  const typeOptions: SelectOption<ModulePrefixOption>[] = ctx.config.modulePrefixes.map((opt) => ({
    value: opt,
    label: opt.label,
    hint: opt.description,
    badge:
      selectedPkg &&
      opt.prefix &&
      selectedPkg.folderName.startsWith(opt.prefix)
        ? 'actual'
        : undefined,
  }));

  const buildPreview = (candidateName: string) => {
    if (!selectedPkg) return;
    try {
      const freshCtx = resolveWorkspaceContext(ctx.cwd);
      const dry = renameModule({
        ctx: freshCtx,
        packageSelector: selectedPkg.name,
        newName: candidateName,
        type: selectedType.key,
        renameMainComponent: true,
        dryRun: true,
      });
      setRawNewName(candidateName);
      setPreview(dry);
      setErrorMsg(undefined);
      setStep('confirm');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
    }
  };

  const applyRename = (renameMainComponent: boolean) => {
    if (!selectedPkg) return;
    try {
      const freshCtx = resolveWorkspaceContext(ctx.cwd);
      const res = renameModule({
        ctx: freshCtx,
        packageSelector: selectedPkg.name,
        newName: rawNewName,
        type: selectedType.key,
        renameMainComponent,
        dryRun: false,
      });
      setResult(res);
      setErrorMsg(undefined);
      setStep('done');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
      setStep('input-name');
    }
  };

  const currentTypeIndex = Math.max(
    0,
    ctx.config.modulePrefixes.findIndex((p) => p.key === selectedType.key)
  );

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Renombrar módulo"
        meta={selectedPkg ? selectedPkg.name : `${ctx.packages.length} paquete(s)`}
      />
      <Divider />

      {step === 'pick-package' ? (
        <Box flexDirection="column">
          <Text bold>1/4 · Selecciona el módulo a renombrar:</Text>
          <SelectList
            options={pkgOptions}
            reservedRows={6}
            onSelect={(pkg) => {
              const extracted = extractBaseNameAndPrefix(pkg.folderName, ctx.config.modulePrefixes);
              setSelectedPkg(pkg);
              setSelectedType(extracted.matchedType);
              setRawNewName(extracted.baseName);
              setErrorMsg(undefined);
              setStep('pick-type');
            }}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {step === 'pick-type' && selectedPkg ? (
        <Box flexDirection="column">
          <Text bold wrap="truncate">
            {trunc(`2/4 · Prefijo destino para ${selectedPkg.name}:`, cols)}
          </Text>
          <SelectList
            options={typeOptions}
            initialIndex={currentTypeIndex}
            reservedRows={6}
            onSelect={(opt) => {
              setSelectedType(opt);
              setErrorMsg(undefined);
              setStep('input-name');
            }}
            onCancel={() => {
              if (initialPackage) {
                onDone();
                exit();
              } else {
                setStep('pick-package');
              }
            }}
          />
        </Box>
      ) : null}

      {step === 'input-name' && selectedPkg ? (
        <TextField
          label={`3/4 · Nuevo nombre (prefijo ${selectedType.prefix || 'libre'}):`}
          initialValue={rawNewName}
          placeholder="auth"
          preview={(val) => {
            if (!val.trim()) return null;
            try {
              const nextFolder = normalizeModuleFolderName(val, selectedType.prefix);
              const scopePrefix =
                selectedPkg.name.startsWith('@') && selectedPkg.name.includes('/')
                  ? `${selectedPkg.name.slice(0, selectedPkg.name.indexOf('/'))}/`
                  : '';
              return `${selectedPkg.name} → ${scopePrefix}${nextFolder}`;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          validate={(val) => {
            try {
              const nextFolder = normalizeModuleFolderName(val, selectedType.prefix);
              if (nextFolder === selectedPkg.folderName) {
                return 'Ingresa un nombre diferente al actual.';
              }
              return null;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          onSubmit={(val) => buildPreview(val.trim())}
          onCancel={() => setStep('pick-type')}
        />
      ) : null}

      {step === 'confirm' && preview ? (
        <Box flexDirection="column">
          <Text bold color="cyan" wrap="truncate">
            {trunc(`4/4 · Vista previa: ${preview.oldPackageName} → ${preview.newPackageName}`, cols)}
          </Text>
          <Text dimColor wrap="truncate">
            {trunc(
              `  Carpeta: ${preview.oldRelativePath} → ${preview.newRelativePath} · ${preview.totalFilesUpdated} archivo(s) · ${preview.totalReplacements} cambio(s)`,
              cols
            )}
          </Text>
          {preview.mainComponentRenamed ? (
            <Text dimColor wrap="truncate">
              {trunc(
                `  Componente principal: <${preview.mainComponentRenamed.oldTag}> → <${preview.mainComponentRenamed.newTag}>`,
                cols
              )}
            </Text>
          ) : null}
          <SelectList<'with-component' | 'module-only' | 'back'>
            reservedRows={9}
            options={
              preview.mainComponentRenamed
                ? [
                    {
                      value: 'with-component',
                      label: `Renombrar módulo y componente <${preview.mainComponentRenamed.oldTag}> → <${preview.mainComponentRenamed.newTag}>`,
                      hint: 'Actualiza referencias en el módulo y dependientes',
                      badge: 'Recomendado',
                    },
                    {
                      value: 'module-only',
                      label: 'Renombrar solo el módulo (mantener tag del componente)',
                      hint: 'Actualiza carpeta, package.json, imports y hierarchyIds',
                    },
                    { value: 'back', label: 'Volver' },
                  ]
                : [
                    {
                      value: 'module-only',
                      label: 'Confirmar renombrado de módulo',
                      hint: 'Actualiza carpeta, package.json, imports y hierarchyIds',
                      badge: 'Confirmar',
                    },
                    { value: 'back', label: 'Volver' },
                  ]
            }
            onSelect={(choice) => {
              if (choice === 'back') setStep('input-name');
              else applyRename(choice === 'with-component');
            }}
            onCancel={() => setStep('input-name')}
          />
        </Box>
      ) : null}

      {step === 'done' && result ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(`✓ ${result.oldPackageName} → ${result.newPackageName}`, cols)}
          </Text>
          <Text dimColor wrap="truncate">
            {trunc(
              `  ${result.oldRelativePath} → ${result.newRelativePath} (${result.totalFilesUpdated} archivo(s), ${result.totalReplacements} cambio(s))`,
              cols
            )}
          </Text>
          {result.mainComponentRenamed ? (
            <Text color="cyan" wrap="truncate">
              {trunc(
                `  • Componente principal: <${result.mainComponentRenamed.oldTag}> → <${result.mainComponentRenamed.newTag}>`,
                cols
              )}
            </Text>
          ) : null}
          {result.dependentsAffected.length > 0 ? (
            <Text color="cyan" wrap="truncate">
              {trunc(`  • Dependientes actualizados: ${result.dependentsAffected.join(', ')}`, cols)}
            </Text>
          ) : null}
        </Box>
      ) : null}

      <FooterBar
        compact
        status={errorMsg}
        statusColor="red"
        hint={
          step === 'done'
            ? 'Enter/Esc volver'
            : step === 'input-name'
              ? 'Enter continuar · Esc volver'
              : '↑/↓ mover · Enter seleccionar · Esc volver'
        }
      />
    </Box>
  );
};
