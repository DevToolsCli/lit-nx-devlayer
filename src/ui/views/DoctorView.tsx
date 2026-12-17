import React, { useMemo, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { resolveWorkspaceContext } from '../../core/config.ts';
import {
  diagnoseWorkspace,
  fixWorkspaceConfig,
  type FixStrategy,
  type FixWorkspaceResult,
  type WorkspaceDiagnosis,
} from '../../core/tsconfigDoctor.ts';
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

type Step = 'overview' | 'choose-fix' | 'done';
type FixChoice = FixStrategy | 'back';

export const DoctorView: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols, listRows } = useViewport(10);
  const [step, setStep] = useState<Step>('overview');
  const [offset, setOffset] = useState(0);
  const [fixResult, setFixResult] = useState<FixWorkspaceResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | undefined>();

  const diagnosis: WorkspaceDiagnosis | null = useMemo(() => {
    if (!ctx.inWorkspace) return null;
    try {
      return diagnoseWorkspace(ctx);
    } catch {
      return null;
    }
  }, [ctx]);

  const issueLines = diagnosis?.issues ?? [];
  const visibleCount = Math.max(2, listRows);
  const maxOffset = Math.max(0, issueLines.length - visibleCount);

  useInput((input, key) => {
    if (step === 'overview') {
      if (key.escape || input === 'q' || input === 'Q') {
        onDone();
        exit();
        return;
      }
      if (key.downArrow || input === 'j') {
        setOffset((o) => Math.min(maxOffset, o + 1));
        return;
      }
      if (key.upArrow || input === 'k') {
        setOffset((o) => Math.max(0, o - 1));
        return;
      }
      if (key.return) {
        if (diagnosis && diagnosis.issues.length > 0) {
          setStep('choose-fix');
        } else {
          onDone('✓ Workspace sin incongruencias de configuración.');
          exit();
        }
      }
      return;
    }

    if (step === 'done' && (key.return || key.escape || input === 'q' || input === 'Q')) {
      onDone(
        fixResult
          ? `✓ Reparación (${fixResult.strategy}): ${fixResult.files.length} archivo(s), ${fixResult.afterErrors} error(es) restantes`
          : undefined
      );
      exit();
    }
  });

  if (!ctx.inWorkspace || !diagnosis) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <HeaderBar title="lit-nx · Diagnóstico" meta="sin workspace" />
        <Divider />
        <Text color="yellow">No se detectó un workspace Nx en este directorio.</Text>
        <FooterBar compact hint="Enter/Esc volver" />
      </Box>
    );
  }

  const fixOptions: SelectOption<FixChoice>[] = [
    ...diagnosis.recommendedStrategies.map((s) => ({
      value: s.id as FixChoice,
      label: s.label,
      hint: s.description,
      badge: s.recommended ? 'Recomendado' : undefined,
    })),
    {
      value: 'back',
      label: 'Volver sin cambios',
    },
  ];

  const applyStrategy = (strategy: FixStrategy) => {
    try {
      const freshCtx = resolveWorkspaceContext(ctx.cwd);
      const res = fixWorkspaceConfig({ ctx: freshCtx, strategy });
      setFixResult(res);
      setErrorMsg(undefined);
      setStep('done');
    } catch (err) {
      setErrorMsg(`✖ ${(err as Error).message}`);
      setStep('overview');
    }
  };

  const visibleIssues = issueLines.slice(offset, offset + visibleCount);

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Diagnóstico"
        meta={`${diagnosis.errorCount} err · ${diagnosis.warningCount} avisos · ${diagnosis.packages.length} pkg`}
      />
      <Divider />

      {step === 'overview' ? (
        <Box flexDirection="column">
          {issueLines.length === 0 ? (
            <Box flexDirection="column">
              <Text color="green" bold>
                ✓ No se detectaron incongruencias entre tsconfig.base.json y los paquetes.
              </Text>
              <Text dimColor wrap="truncate">
                {trunc(
                  `Base Lit: ${diagnosis.baseHasLitDefaults ? 'sí' : 'personalizada'} · Paquetes: ${diagnosis.packages
                    .map((p) => `${p.folderName}[${p.status}]`)
                    .join(', ')}`,
                  cols
                )}
              </Text>
            </Box>
          ) : (
            <Box flexDirection="column">
              <Text bold wrap="truncate">
                {trunc(
                  `Hallazgos (${issueLines.length})${maxOffset > 0 ? ` [${offset + 1}-${Math.min(issueLines.length, offset + visibleCount)}]` : ''}:`,
                  cols
                )}
              </Text>
              {visibleIssues.map((issue, idx) => {
                const icon = issue.severity === 'error' ? '✖' : '⚠';
                const color = issue.severity === 'error' ? 'red' : 'yellow';
                return (
                  <Text key={`${issue.code}-${issue.relativePath}-${idx}`} color={color} wrap="truncate">
                    {trunc(`${icon} [${issue.relativePath}] ${issue.message}`, cols)}
                  </Text>
                );
              })}
            </Box>
          )}
        </Box>
      ) : null}

      {step === 'choose-fix' ? (
        <Box flexDirection="column">
          <Text bold>Elige cómo resolver las incongruencias:</Text>
          <SelectList
            options={fixOptions}
            reservedRows={7}
            onSelect={(choice) => {
              if (choice === 'back') {
                setStep('overview');
                return;
              }
              applyStrategy(choice);
            }}
            onCancel={() => setStep('overview')}
          />
        </Box>
      ) : null}

      {step === 'done' && fixResult ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(
              `✓ Estrategia "${fixResult.strategy}" aplicada (${fixResult.files.length} archivo(s) modificados)`,
              cols
            )}
          </Text>
          <Text dimColor wrap="truncate">
            {trunc(
              `Antes: ${fixResult.beforeErrors} err / ${fixResult.beforeWarnings} avisos → Ahora: ${fixResult.afterErrors} err / ${fixResult.afterWarnings} avisos`,
              cols
            )}
          </Text>
          {fixResult.files.slice(0, 5).map((f) => (
            <Text key={f.absPath} dimColor wrap="truncate">
              {trunc(`  • [${f.action}] ${f.relativePath}`, cols)}
            </Text>
          ))}
        </Box>
      ) : null}

      <FooterBar
        compact
        status={errorMsg}
        statusColor="red"
        hint={
          step === 'overview'
            ? issueLines.length > 0
              ? '↑/↓ scroll · Enter ver opciones de solución · Esc volver'
              : 'Enter/Esc volver'
            : step === 'choose-fix'
              ? '↑/↓ elegir opción · Enter aplicar · Esc volver'
              : 'Enter/Esc volver'
        }
      />
    </Box>
  );
};
