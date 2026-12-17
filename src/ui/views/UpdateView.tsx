import React, { useEffect, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import {
  checkForUpdates,
  performSelfUpdate,
  type SelfUpdateResult,
  type UpdateCheckResult,
} from '../../core/selfUpdate.ts';
import {
  Divider,
  FooterBar,
  HeaderBar,
  SelectList,
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

type Step = 'checking' | 'menu' | 'updating' | 'done';
type Action = 'update' | 'force-update' | 'recheck' | 'back';

export const UpdateView: React.FC<{
  currentVersion: string;
  onDone: (message?: string) => void;
}> = ({ currentVersion, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<Step>('checking');
  const [check, setCheck] = useState<UpdateCheckResult | null>(null);
  const [result, setResult] = useState<SelfUpdateResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | undefined>();

  const runCheck = () => {
    setStep('checking');
    setErrorMsg(undefined);
    checkForUpdates({ currentVersion, forceLive: true })
      .then((res) => {
        setCheck(res);
        setStep('menu');
      })
      .catch((err) => {
        setErrorMsg(`✖ ${(err as Error).message}`);
        setStep('menu');
      });
  };

  useEffect(() => {
    runCheck();
  }, []);

  useInput((input, key) => {
    if (step === 'done' && (key.return || key.escape || input === 'q' || input === 'Q')) {
      onDone(result ? `✓ ${result.message}` : undefined);
      exit();
    }
  });

  const runUpdate = (force: boolean) => {
    setStep('updating');
    setErrorMsg(undefined);
    performSelfUpdate({ currentVersion, force })
      .then((res) => {
        setResult(res);
        setStep('done');
      })
      .catch((err) => {
        setErrorMsg(`✖ ${(err as Error).message}`);
        setStep('menu');
      });
  };

  const options: SelectOption<Action>[] = [];
  if (check?.updateAvailable) {
    options.push({
      value: 'update',
      label: `Actualizar a v${check.latestVersion}`,
      hint: `Método detectado: ${check.installMethod} (actualiza también la extensión VS Code)`,
      badge: 'Recomendado',
    });
  } else if (check?.latestVersion) {
    options.push({
      value: 'force-update',
      label: `Reinstalar v${check.latestVersion}`,
      hint: `Método detectado: ${check.installMethod}`,
    });
  }
  options.push(
    { value: 'recheck', label: 'Volver a comprobar versión' },
    { value: 'back', label: 'Volver' }
  );

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Actualización"
        meta={`actual v${currentVersion}${check?.latestVersion ? ` · última v${check.latestVersion}` : ''}`}
      />
      <Divider />

      {step === 'checking' ? <Text color="cyan">Consultando última versión...</Text> : null}

      {step === 'menu' ? (
        <Box flexDirection="column">
          {check ? (
            <Text color={check.updateAvailable ? 'yellow' : 'green'} wrap="truncate">
              {trunc(
                check.latestVersion
                  ? check.updateAvailable
                    ? `⬆ Hay una nueva versión disponible: v${check.latestVersion} (actual v${check.currentVersion} · ${check.installMethod})`
                    : `✓ Estás al día con v${check.currentVersion} (${check.installMethod})`
                  : `⚠ No se pudo consultar la última versión${check.warning ? `: ${check.warning}` : ''}`,
                cols
              )}
            </Text>
          ) : null}
          <SelectList
            options={options}
            reservedRows={7}
            onSelect={(action) => {
              if (action === 'back') {
                onDone();
                exit();
              } else if (action === 'update') {
                runUpdate(false);
              } else if (action === 'force-update') {
                runUpdate(true);
              } else if (action === 'recheck') {
                runCheck();
              }
            }}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {step === 'updating' ? (
        <Text color="cyan">Descargando e instalando actualización...</Text>
      ) : null}

      {step === 'done' && result ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(`✓ ${result.message}`, cols)}
          </Text>
          {result.updated ? (
            <Text dimColor wrap="truncate">
              {trunc('Vuelve a ejecutar "lit-nx" para usar la nueva versión.', cols)}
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
            : step === 'menu'
              ? '↑/↓ mover · Enter seleccionar · Esc volver'
              : 'Esperando respuesta...'
        }
      />
    </Box>
  );
};
