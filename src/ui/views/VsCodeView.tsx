import React, { useEffect, useState } from 'react';
import { Box, Text, useApp } from 'ink';
import {
  detectAvailableEditors,
  getVsCodeExtensionStatus,
  installVsCodeExtension,
  listEditorProfiles,
  uninstallVsCodeExtension,
  type VsCodeExtensionStatus,
  type VsCodeProfileInfo,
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

type VsCodeStep =
  | 'menu'
  | 'pick-profile-install'
  | 'pick-profile-uninstall'
  | 'profile-install'
  | 'profile-uninstall'
  | 'select-editor'
  | 'busy';

export const VsCodeView: React.FC<{
  onDone: (message?: string) => void;
}> = ({ onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<VsCodeStep>('menu');
  const [selectedEditor, setSelectedEditor] = useState<string | undefined>(undefined);
  const [availableEditors, setAvailableEditors] = useState<string[]>([]);
  const [detectedProfiles, setDetectedProfiles] = useState<VsCodeProfileInfo[]>([]);
  const [status, setStatus] = useState<VsCodeExtensionStatus | null>(null);
  const [busyLabel, setBusyLabel] = useState<string>('');
  const [notice, setNotice] = useState<string | undefined>();

  useEffect(() => {
    const editors = detectAvailableEditors();
    const initialEditor = editors[0];
    setAvailableEditors(editors);
    setStatus(getVsCodeExtensionStatus(initialEditor));
    setDetectedProfiles(listEditorProfiles({ editor: initialEditor }));
  }, []);

  const currentEditor = selectedEditor ?? status?.editor ?? 'code';

  const refreshForEditor = (editorCmd: string) => {
    setSelectedEditor(editorCmd);
    setStatus(getVsCodeExtensionStatus(editorCmd));
    setDetectedProfiles(listEditorProfiles({ editor: editorCmd }));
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
          label:
            detectedProfiles.length > 0
              ? `Elegir perfil de VS Code (${detectedProfiles.length} detectados + Default/Todos)...`
              : 'Instalar extensión en un perfil específico...',
          hint: `vía ${currentEditor} --profile <nombre>`,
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
        : `Instalando extensión en ${currentEditor} (perfil Default)...`
    );
    setStep('busy');
    try {
      const res = await installVsCodeExtension({
        editor: currentEditor,
        profile: cleanProfile ?? '',
      });
      onDone(`✓ ${res.message}`);
      exit();
    } catch (err) {
      setNotice(`✖ ${(err as Error).message}`);
      setStep('menu');
    }
  };

  const runInstallAll = async () => {
    setNotice(undefined);
    const targets: Array<string | undefined> = [undefined, ...detectedProfiles.map((p) => p.name)];
    setBusyLabel(`Instalando extensión en ${targets.length} perfiles de ${currentEditor}...`);
    setStep('busy');
    try {
      for (const p of targets) {
        await installVsCodeExtension({
          editor: currentEditor,
          profile: p ?? '',
        });
      }
      onDone(`✓ Extensión instalada en ${targets.length} perfiles de ${currentEditor}.`);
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
        profile: cleanProfile ?? '',
      });
      onDone(`✓ ${res.message}`);
      exit();
    } catch (err) {
      setNotice(`✖ ${(err as Error).message}`);
      setStep('menu');
    }
  };

  const runUninstallAll = () => {
    setNotice(undefined);
    const targets: Array<string | undefined> = [undefined, ...detectedProfiles.map((p) => p.name)];
    try {
      for (const p of targets) {
        uninstallVsCodeExtension({
          editor: currentEditor,
          profile: p ?? '',
        });
      }
      onDone(`✓ Extensión desinstalada de ${targets.length} perfiles de ${currentEditor}.`);
      exit();
    } catch (err) {
      setNotice(`✖ ${(err as Error).message}`);
      setStep('menu');
    }
  };

  const buildProfilePickerOptions = (): SelectOption<string>[] => {
    const list: SelectOption<string>[] = [
      { value: '__default__', label: 'Default (perfil predeterminado)' },
      ...detectedProfiles.map((p) => ({ value: `profile:${p.name}`, label: p.name })),
    ];
    if (detectedProfiles.length > 0) {
      const suffix = detectedProfiles.length === 1 ? '' : 's';
      list.push({
        value: '__all__',
        label: `Todos los perfiles (Default + ${detectedProfiles.length} personalizado${suffix})`,
      });
    }
    list.push({ value: '__custom__', label: 'Escribir otro nombre de perfil manualmente...' });
    list.push({ value: '__back__', label: 'Volver' });
    return list;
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
      setStep(detectedProfiles.length > 0 ? 'pick-profile-install' : 'profile-install');
      return;
    }
    if (val === 'uninstall') {
      runUninstall(status?.profile ?? undefined);
      return;
    }
    if (val === 'uninstall-profile') {
      setNotice(undefined);
      setStep(detectedProfiles.length > 0 ? 'pick-profile-uninstall' : 'profile-uninstall');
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
      ) : step === 'pick-profile-install' ? (
        <>
          <Text dimColor wrap="truncate">
            {trunc(`Perfiles detectados para ${currentEditor}:`, cols)}
          </Text>
          <SelectList
            options={buildProfilePickerOptions()}
            reservedRows={6}
            onSelect={(val) => {
              if (val === '__back__') setStep('menu');
              else if (val === '__default__') void runInstall(undefined);
              else if (val === '__all__') void runInstallAll();
              else if (val === '__custom__') setStep('profile-install');
              else if (val.startsWith('profile:')) void runInstall(val.slice('profile:'.length));
            }}
            onCancel={() => setStep('menu')}
          />
          <FooterBar compact hint="↑/↓ mover · Enter instalar en perfil · Esc volver" />
        </>
      ) : step === 'pick-profile-uninstall' ? (
        <>
          <Text dimColor wrap="truncate">
            {trunc(`Desinstalar extensión de perfil (${currentEditor}):`, cols)}
          </Text>
          <SelectList
            options={buildProfilePickerOptions()}
            reservedRows={6}
            onSelect={(val) => {
              if (val === '__back__') setStep('menu');
              else if (val === '__default__') runUninstall(undefined);
              else if (val === '__all__') runUninstallAll();
              else if (val === '__custom__') setStep('profile-uninstall');
              else if (val.startsWith('profile:')) runUninstall(val.slice('profile:'.length));
            }}
            onCancel={() => setStep('menu')}
          />
          <FooterBar compact hint="↑/↓ mover · Enter desinstalar · Esc volver" />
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
