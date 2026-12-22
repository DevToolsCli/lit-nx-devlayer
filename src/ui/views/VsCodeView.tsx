import React, { useEffect, useState } from 'react';
import { Box, Text, useApp } from 'ink';
import {
  detectAvailableEditors,
  getVsCodeExtensionStatus,
  installVsCodeExtension,
  uninstallVsCodeExtension,
  type VsCodeExtensionStatus,
} from '../../core/vscode.ts';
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

type VsCodeStep = 'menu' | 'profile-install' | 'profile-uninstall' | 'select-editor' | 'busy';

export const VsCodeView: React.FC<{
  onDone: (message?: string) => void;
}> = ({ onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<VsCodeStep>('menu');
  const [selectedEditor, setSelectedEditor] = useState<string | undefined>(undefined);
  const [availableEditors, setAvailableEditors] = useState<string[]>([]);
  const [status, setStatus] = useState<VsCodeExtensionStatus | null>(null);
  const [busyLabel, setBusyLabel] = useState<string>('');
  const [notice, setNotice] = useState<string | undefined>();

  useEffect(() => {
    const editors = detectAvailableEditors();
    setAvailableEditors(editors);
    setStatus(getVsCodeExtensionStatus(editors[0]));
  }, []);

  const currentEditor = selectedEditor ?? status?.editor ?? 'code';

  const refreshForEditor = (editorCmd: string) => {
    setSelectedEditor(editorCmd);
    setStatus(getVsCodeExtensionStatus(editorCmd));
    setNotice(undefined);
    setStep('menu');
  };

  const options: SelectOption<string>[] = status
    ? [
        {
          value: 'install',
          label: status.installed
            ? status.updateAvailable
              ? `Actualizar extensión (v${status.installedVersion} → v${status.bundledVersion})`
              : `Reinstalar extensión (v${status.bundledVersion})`
            : `Instalar extensión VS Code (v${status.bundledVersion})`,
          hint: status.profile
            ? `vía ${currentEditor} --profile "${status.profile}"`
            : `vía ${currentEditor} (perfil Default)`,
        },
        {
          value: 'install-profile',
          label: 'Instalar extensión en un perfil específico...',
          hint: `vía ${currentEditor} --profile <nombre> (ej. mi-perfil)`,
        },
        ...(availableEditors.length > 1
          ? [
              {
                value: 'select-editor',
                label: 'Cambiar editor',
                badge: currentEditor,
                hint: availableEditors.join(', '),
              },
            ]
          : []),
        ...(status.installed
          ? [{ value: 'uninstall', label: 'Desinstalar extensión', hint: status.extensionId }]
          : []),
        {
          value: 'uninstall-profile',
          label: 'Desinstalar extensión de un perfil específico...',
          hint: `vía ${currentEditor} --profile <nombre>`,
        },
        { value: 'back', label: 'Volver' },
      ]
    : [{ value: 'back', label: 'Volver' }];

  const runInstall = async (profile?: string) => {
    const cleanProfile = profile?.trim() || undefined;
    setNotice(undefined);
    setBusyLabel(
      cleanProfile
        ? `Instalando extensión en ${currentEditor} [perfil: ${cleanProfile}]...`
        : `Instalando extensión en ${currentEditor}...`
    );
    setStep('busy');
    try {
      const res = await installVsCodeExtension({
        editor: currentEditor,
        profile: cleanProfile,
      });
      onDone(`✓ ${res.message}`);
      exit();
    } catch (err) {
      setNotice(`✖ ${(err as Error).message}`);
      setStep('menu');
    }
  };

  const runUninstall = (profile?: string) => {
    const cleanProfile = profile?.trim() || undefined;
    setNotice(undefined);
    try {
      const res = uninstallVsCodeExtension({
        editor: currentEditor,
        profile: cleanProfile,
      });
      onDone(`✓ ${res.message}`);
      exit();
    } catch (err) {
      setNotice(`✖ ${(err as Error).message}`);
      setStep('menu');
    }
  };

  const handleAction = async (val: string) => {
    if (val === 'back') {
      onDone();
      exit();
      return;
    }
    if (val === 'install') {
      await runInstall(status?.profile ?? undefined);
      return;
    }
    if (val === 'install-profile') {
      setNotice(undefined);
      setStep('profile-install');
      return;
    }
    if (val === 'uninstall') {
      runUninstall(status?.profile ?? undefined);
      return;
    }
    if (val === 'uninstall-profile') {
      setNotice(undefined);
      setStep('profile-uninstall');
      return;
    }
    if (val === 'select-editor') {
      setNotice(undefined);
      setStep('select-editor');
    }
  };

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Extensión VS Code"
        meta={
          status
            ? `${currentEditor}${status.profile ? ` [${status.profile}]` : ''} · v${status.bundledVersion}`
            : 'detectando…'
        }
      />
      <Divider />

      {step === 'busy' ? (
        <>
          <Text color="cyan" wrap="truncate">
            {trunc(busyLabel, cols)}
          </Text>
          <FooterBar compact hint="Espera un momento mientras el editor aplica los cambios..." />
        </>
      ) : step === 'profile-install' ? (
        <>
          <TextField
            label="Nombre exacto del perfil de VS Code para instalar"
            initialValue={status?.profile ?? ''}
            placeholder="ej. mi-perfil"
            preview={(val) => {
              const name = val.trim() || 'mi-perfil';
              return `→ ${currentEditor} --profile "${name}" --install-extension <vsix> --force`;
            }}
            validate={(val) =>
              val.trim()
                ? null
                : 'Ingresa el nombre del perfil (ver esquina inferior izquierda de VS Code).'
            }
            onSubmit={(val) => {
              void runInstall(val);
            }}
            onCancel={() => setStep('menu')}
          />
          <FooterBar
            compact
            status={notice}
            statusColor="red"
            hint="Enter instalar en perfil · Ctrl+U limpiar · Esc volver"
          />
        </>
      ) : step === 'profile-uninstall' ? (
        <>
          <TextField
            label="Nombre exacto del perfil de VS Code para desinstalar"
            initialValue={status?.profile ?? ''}
            placeholder="ej. mi-perfil"
            preview={(val) => {
              const name = val.trim() || 'mi-perfil';
              return `→ ${currentEditor} --profile "${name}" --uninstall-extension ${status?.extensionId ?? 'devtoolscli.lit-nx-devlayer'}`;
            }}
            validate={(val) => (val.trim() ? null : 'Ingresa el nombre del perfil de VS Code.')}
            onSubmit={(val) => {
              runUninstall(val);
            }}
            onCancel={() => setStep('menu')}
          />
          <FooterBar
            compact
            status={notice}
            statusColor="red"
            hint="Enter desinstalar del perfil · Ctrl+U limpiar · Esc volver"
          />
        </>
      ) : step === 'select-editor' ? (
        <>
          <Text dimColor wrap="truncate">
            {trunc('Selecciona el editor CLI destino:', cols)}
          </Text>
          <SelectList
            options={[
              ...availableEditors.map((ed) => ({
                value: ed,
                label: ed,
                badge: ed === currentEditor ? 'actual' : undefined,
              })),
              { value: '__back__', label: 'Volver' },
            ]}
            reservedRows={6}
            onSelect={(val) => {
              if (val === '__back__') setStep('menu');
              else refreshForEditor(val);
            }}
            onCancel={() => setStep('menu')}
          />
          <FooterBar compact hint="↑/↓ mover · Enter seleccionar · Esc volver" />
        </>
      ) : (
        <>
          {status ? (
            <Text dimColor wrap="truncate">
              {trunc(
                !status.editorAvailable
                  ? `Editor "${currentEditor}" no detectado en PATH`
                  : status.installed
                    ? `Instalada (${status.profile ?? 'Default'}): ${status.extensionId}@${status.installedVersion}`
                    : `No instalada en ${status.profile ?? 'Default'} (${status.extensionId})`,
                cols
              )}
            </Text>
          ) : (
            <Text dimColor>Comprobando extensión en VS Code...</Text>
          )}

          <SelectList
            options={options}
            reservedRows={notice ? 7 : 6}
            onSelect={(val) => {
              void handleAction(val);
            }}
            onCancel={() => {
              onDone();
              exit();
            }}
          />

          <FooterBar
            compact
            status={notice}
            statusColor="red"
            hint="↑/↓ mover · Enter ejecutar · Esc volver"
          />
        </>
      )}
    </Box>
  );
};
