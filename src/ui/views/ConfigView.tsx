import React, { useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { CONFIG_FILE_NAME, saveWorkspaceConfig } from '../../core/config.ts';
import { normalizeScope } from '../../core/naming.ts';
import type { ComponentIdMode, WorkspaceContext } from '../../core/types.ts';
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

type Mode = 'menu' | 'edit-scope' | 'edit-packages' | 'edit-skills-dir' | 'edit-id-mode';

export const ConfigView: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [mode, setMode] = useState<Mode>('menu');
  const [scope, setScope] = useState(ctx.config.scope);
  const [packagesDir, setPackagesDir] = useState(ctx.config.packagesDir);
  const [skillsTargetDir, setSkillsTargetDir] = useState(ctx.config.skills.targetDir);
  const [idMode, setIdMode] = useState<ComponentIdMode>(ctx.config.component.idMode);
  const [status, setStatus] = useState<string | undefined>();

  useInput((input, key) => {
    if (mode === 'menu' && (input === 'q' || key.escape)) {
      onDone();
      exit();
    }
  });

  const saveTo = (target: 'file' | 'package') => {
    const root = ctx.workspaceRoot ?? ctx.cwd;
    try {
      const res = saveWorkspaceConfig(
        root,
        {
          scope,
          packagesDir,
          appsDir: ctx.config.appsDir,
          viteTemplate: ctx.config.viteTemplate,
          modulePrefixes: ctx.config.modulePrefixes,
          component: {
            ...ctx.config.component,
            idMode,
          },
          skills: {
            ...ctx.config.skills,
            targetDir: skillsTargetDir,
          },
          hierarchyIds: ctx.config.hierarchyIds,
        },
        target
      );
      onDone(
        `✓ Guardado en ${target === 'file' ? CONFIG_FILE_NAME : 'package.json ("nx-lit")'} (${res.path})`
      );
      exit();
    } catch (err) {
      setStatus(`✖ ${(err as Error).message}`);
      setMode('menu');
    }
  };

  const menuOptions: SelectOption<string>[] = [
    { value: 'scope', label: 'Cambiar scope', badge: scope },
    { value: 'packagesDir', label: 'Carpeta de módulos', badge: packagesDir },
    { value: 'idMode', label: 'Política de IDs en componentes', badge: idMode },
    { value: 'skillsDir', label: 'Carpeta de skills', badge: skillsTargetDir },
    { value: 'save-file', label: `Guardar en ${CONFIG_FILE_NAME}` },
    { value: 'save-pkg', label: 'Guardar en package.json ("nx-lit")' },
    { value: 'back', label: 'Volver' },
  ];

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar title="lit-nx · Configuración" meta={ctx.configSource} />
      <Divider />
      <Text dimColor wrap="truncate">
        {trunc(
          `Raíz: ${ctx.workspaceRoot ?? ctx.cwd} · ${ctx.configPath ?? 'defaults'}`,
          cols
        )}
      </Text>

      {mode === 'menu' ? (
        <SelectList
          options={menuOptions}
          reservedRows={status ? 7 : 6}
          onSelect={(val) => {
            if (val === 'scope') setMode('edit-scope');
            else if (val === 'packagesDir') setMode('edit-packages');
            else if (val === 'idMode') setMode('edit-id-mode');
            else if (val === 'skillsDir') setMode('edit-skills-dir');
            else if (val === 'save-file') saveTo('file');
            else if (val === 'save-pkg') saveTo('package');
            else {
              onDone();
              exit();
            }
          }}
          onCancel={() => {
            onDone();
            exit();
          }}
        />
      ) : null}

      {mode === 'edit-scope' ? (
        <TextField
          label="Nuevo scope (ej. @org):"
          initialValue={scope}
          validate={(v) => {
            try {
              normalizeScope(v);
              return null;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          onSubmit={(v) => {
            setScope(normalizeScope(v));
            setStatus('Scope actualizado (guarda para persistir).');
            setMode('menu');
          }}
          onCancel={() => setMode('menu')}
        />
      ) : null}

      {mode === 'edit-packages' ? (
        <TextField
          label="Carpeta de módulos:"
          initialValue={packagesDir}
          validate={(v) => (v.trim() ? null : 'No puede estar vacía.')}
          onSubmit={(v) => {
            setPackagesDir(v.trim());
            setStatus('Carpeta actualizada (guarda para persistir).');
            setMode('menu');
          }}
          onCancel={() => setMode('menu')}
        />
      ) : null}

      {mode === 'edit-id-mode' ? (
        <Box flexDirection="column">
          <Text bold>Política de IDs jerárquicos cortos:</Text>
          <SelectList<ComponentIdMode>
            initialIndex={idMode === 'always' ? 0 : idMode === 'on-collision' ? 1 : 2}
            reservedRows={7}
            options={[
              {
                value: 'always',
                label: 'always',
                hint: 'Todo componente nuevo nace con <tag>-<id> de su módulo',
              },
              {
                value: 'on-collision',
                label: 'on-collision',
                hint: 'Solo agrega <tag>-<id> si el nombre ya existe en otro paquete',
              },
              {
                value: 'off',
                label: 'off',
                hint: 'Sin IDs automáticos',
              },
            ]}
            onSelect={(picked) => {
              setIdMode(picked);
              setStatus(`Política de IDs: ${picked} (guarda para persistir).`);
              setMode('menu');
            }}
            onCancel={() => setMode('menu')}
          />
        </Box>
      ) : null}

      {mode === 'edit-skills-dir' ? (
        <TextField
          label="Carpeta destino de skills:"
          initialValue={skillsTargetDir}
          validate={(v) => (v.trim() ? null : 'No puede estar vacía.')}
          onSubmit={(v) => {
            setSkillsTargetDir(v.trim());
            setStatus('Destino de skills actualizado (guarda para persistir).');
            setMode('menu');
          }}
          onCancel={() => setMode('menu')}
        />
      ) : null}

      <FooterBar
        compact
        status={status}
        statusColor={status?.startsWith('✖') ? 'red' : 'yellow'}
        hint="↑/↓ mover · Enter elegir · Esc volver"
      />
    </Box>
  );
};
