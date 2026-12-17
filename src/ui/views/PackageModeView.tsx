import React, { useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import {
  convertPackageMode,
  type ConvertPackageModeResult,
} from '../../core/tsconfigDoctor.ts';
import type { PackageMode, WorkspaceContext, WorkspacePackage } from '../../core/types.ts';
import {
  Divider,
  FooterBar,
  HeaderBar,
  SelectList,
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

type Step = 'pick-package' | 'pick-mode' | 'done';

export const PackageModeView: React.FC<{
  ctx: WorkspaceContext;
  initialPackage?: WorkspacePackage | null;
  onDone: (message?: string) => void;
}> = ({ ctx, initialPackage = null, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<Step>(initialPackage ? 'pick-mode' : 'pick-package');
  const [selectedPkg, setSelectedPkg] = useState<WorkspacePackage | null>(initialPackage);
  const [result, setResult] = useState<ConvertPackageModeResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | undefined>();

  useInput((input, key) => {
    if (step === 'done' && (key.return || key.escape || input === 'q' || input === 'Q')) {
      onDone(
        result
          ? `✓ ${result.packageName} ahora es librería ${result.targetMode === 'external' ? 'externa (compilable)' : 'interna'}`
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
        <HeaderBar title="lit-nx · Modo de módulo" meta="sin paquetes" />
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
    badge:
      pkg.mode === 'external'
        ? 'externo'
        : pkg.mode === 'incongruent'
          ? 'incongruente'
          : 'interno',
  }));

  const modeOptions: SelectOption<PackageMode>[] = [
    {
      value: 'internal',
      label: 'Interno (monorepo)',
      hint: 'Consumo directo desde src/index.ts (noEmit: true, sin tsconfig.lib.json)',
      badge: selectedPkg?.mode === 'internal' ? 'actual' : undefined,
    },
    {
      value: 'external',
      label: 'Externo (librería compilable / npm)',
      hint: 'Vite lib (dist/index.js) + tsconfig.lib.json (dist/*.d.ts) + customCondition source',
      badge: selectedPkg?.mode === 'external' ? 'actual' : undefined,
    },
  ];

  const applyConversion = (targetMode: PackageMode) => {
    if (!selectedPkg) return;
    try {
      const res = convertPackageMode({
        ctx,
        packageSelector: selectedPkg.name,
        targetMode,
      });
      setResult(res);
      setErrorMsg(undefined);
      setStep('done');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
      setStep('pick-package');
    }
  };

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Modo de módulo"
        meta={selectedPkg ? `${selectedPkg.name} [${selectedPkg.mode}]` : `${ctx.packages.length} paquete(s)`}
      />
      <Divider />

      {step === 'pick-package' ? (
        <Box flexDirection="column">
          <Text bold>1/2 · Selecciona el módulo a configurar:</Text>
          <SelectList
            options={pkgOptions}
            reservedRows={6}
            onSelect={(pkg) => {
              setSelectedPkg(pkg);
              setStep('pick-mode');
            }}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {step === 'pick-mode' && selectedPkg ? (
        <Box flexDirection="column">
          <Text bold wrap="truncate">
            {trunc(`2/2 · Modo destino para ${selectedPkg.name}:`, cols)}
          </Text>
          <SelectList
            options={modeOptions}
            initialIndex={selectedPkg.mode === 'internal' ? 1 : 0}
            reservedRows={6}
            onSelect={(mode) => applyConversion(mode)}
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

      {step === 'done' && result ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(
              `✓ ${result.packageName}: ${result.previousMode} → ${result.targetMode}`,
              cols
            )}
          </Text>
          {result.files
            .filter((f) => f.action !== 'skipped')
            .map((f) => (
              <Text key={f.absPath} dimColor wrap="truncate">
                {trunc(`  • [${f.action}] ${f.relativePath}`, cols)}
              </Text>
            ))}
          {result.notes.map((n, idx) => (
            <Text key={idx} color="cyan" wrap="truncate">
              {trunc(`  • ${n}`, cols)}
            </Text>
          ))}
        </Box>
      ) : null}

      <FooterBar
        compact
        status={errorMsg}
        statusColor="red"
        hint={
          step === 'done'
            ? 'Enter/Esc volver'
            : '↑/↓ mover · Enter seleccionar · Esc volver'
        }
      />
    </Box>
  );
};
