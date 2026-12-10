import React, { useEffect, useState } from 'react';
import { Box, Text, useApp } from 'ink';
import {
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
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

export const VsCodeView: React.FC<{
  onDone: (message?: string) => void;
}> = ({ onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [status, setStatus] = useState<VsCodeExtensionStatus | null>(null);
  const [notice, setNotice] = useState<string | undefined>();

  useEffect(() => {
    setStatus(getVsCodeExtensionStatus());
  }, []);

  const options: SelectOption<string>[] = status
    ? [
        {
          value: 'install',
          label: status.installed
            ? status.updateAvailable
              ? `Actualizar extensión (v${status.installedVersion} → v${status.bundledVersion})`
              : `Reinstalar extensión (v${status.bundledVersion})`
            : `Instalar extensión VS Code (v${status.bundledVersion})`,
          hint: `vía ${status.editor} --install-extension`,
        },
        ...(status.installed
          ? [{ value: 'uninstall', label: 'Desinstalar extensión', hint: status.extensionId }]
          : []),
        { value: 'back', label: 'Volver' },
      ]
    : [{ value: 'back', label: 'Volver' }];

  const handleAction = async (val: string) => {
    if (val === 'back') {
      onDone();
      exit();
      return;
    }

    try {
      if (val === 'install') {
        const res = await installVsCodeExtension({ editor: status?.editor });
        onDone(`✓ ${res.message}`);
        exit();
        return;
      }
      if (val === 'uninstall') {
        const res = uninstallVsCodeExtension({ editor: status?.editor });
        onDone(`✓ ${res.message}`);
        exit();
      }
    } catch (err) {
      setNotice(`✖ ${(err as Error).message}`);
    }
  };

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Extensión VS Code"
        meta={status ? `${status.editor} · v${status.bundledVersion}` : 'detectando…'}
      />
      <Divider />
      {status ? (
        <Text dimColor wrap="truncate">
          {trunc(
            !status.editorAvailable
              ? `Editor "${status.editor}" no detectado en PATH`
              : status.installed
                ? `Instalada: ${status.extensionId}@${status.installedVersion}`
                : `No instalada (${status.extensionId})`,
            cols
          )}
        </Text>
      ) : (
        <Text dimColor>Comprobando extensión en VS Code...</Text>
      )}

      <SelectList
        options={options}
        reservedRows={notice ? 7 : 6}
        onSelect={handleAction}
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
    </Box>
  );
};
