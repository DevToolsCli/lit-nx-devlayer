import path from 'node:path';
import React, { useEffect, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { normalizeProjectName, normalizeScope } from '../../core/naming.ts';
import {
  scaffoldProject,
  type ProjectConfigStorage,
  type ScaffoldProjectResult,
} from '../../core/scaffold.ts';
import {
  installSkills,
  loadSkillsCatalog,
  type InstalledSkillResult,
  type LoadedCatalog,
} from '../../core/skills.ts';
import type { WorkspaceContext } from '../../core/types.ts';
import {
  CompactConfirm,
  Divider,
  FooterBar,
  HeaderBar,
  MultiSelectList,
  SelectList,
  TextField,
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

type Step =
  | 'name'
  | 'scope'
  | 'packages-dir'
  | 'config-storage'
  | 'ask-skills'
  | 'pick-skills'
  | 'ask-install'
  | 'running'
  | 'done';

export const ProjectWizard: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<Step>('name');
  const [projectName, setProjectName] = useState('');
  const [scope, setScope] = useState('@org');
  const [packagesDir, setPackagesDir] = useState('packages');
  const [configIn, setConfigIn] = useState<ProjectConfigStorage>('none');
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<LoadedCatalog | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | undefined>();
  const [result, setResult] = useState<ScaffoldProjectResult | null>(null);
  const [installedSkills, setInstalledSkills] = useState<InstalledSkillResult[]>([]);

  useEffect(() => {
    if (step !== 'pick-skills' || catalog) return;
    loadSkillsCatalog(ctx.config.skills)
      .then((loaded) => setCatalog(loaded))
      .catch((err) => setStatusMsg(`✖ ${(err as Error).message}`));
  }, [step, catalog, ctx.config.skills]);

  useInput((_input, key) => {
    if (step === 'done' && (key.return || key.escape)) {
      onDone(
        result ? `✓ Proyecto "${result.projectName}" creado en ${result.projectDir}` : undefined
      );
      exit();
    }
  });

  const executeCreate = async (runInstall: boolean) => {
    setStep('running');
    try {
      const projRes = scaffoldProject({
        cwd: ctx.cwd,
        name: projectName,
        scope,
        packagesDir,
        configIn,
        install: runInstall,
      });
      setResult(projRes);

      if (selectedSkills.length > 0) {
        const skRes = await installSkills({
          baseDir: projRes.projectDir,
          config: ctx.config.skills,
          skillIds: selectedSkills,
          force: true,
        });
        setInstalledSkills(skRes.installed);
      }

      setStatusMsg(undefined);
      setStep('done');
    } catch (err) {
      setStatusMsg(`✖ ${(err as Error).message}`);
      setStep('name');
    }
  };

  const configOptions: SelectOption<ProjectConfigStorage>[] = [
    { value: 'none', label: 'Sin archivo (usar defaults)', hint: 'Infiere scope de package.json' },
    { value: 'package', label: 'En package.json ("nx-lit")', hint: 'Raíz limpia' },
    { value: 'file', label: 'Crear nx-lit.json', hint: 'Archivo en raíz' },
  ];

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar title="lit-nx · Proyecto Nx + Lit" meta={ctx.cwd} />
      <Divider />

      {step === 'name' ? (
        <TextField
          label="1/6 · Nombre del proyecto:"
          initialValue={projectName}
          placeholder="frontend-web"
          preview={(val) => {
            if (!val.trim()) return null;
            try {
              return `Destino: ${path.resolve(ctx.cwd, normalizeProjectName(val))}`;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          validate={(val) => {
            try {
              normalizeProjectName(val);
              return null;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          onSubmit={(val) => {
            const norm = normalizeProjectName(val);
            setProjectName(norm);
            setScope(`@${norm}`);
            setStep('scope');
          }}
          onCancel={() => {
            onDone();
            exit();
          }}
        />
      ) : null}

      {step === 'scope' ? (
        <TextField
          label="2/6 · Scope del monorepo:"
          initialValue={scope}
          placeholder="@org"
          validate={(val) => {
            try {
              normalizeScope(val);
              return null;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          onSubmit={(val) => {
            setScope(normalizeScope(val));
            setStep('packages-dir');
          }}
          onCancel={() => setStep('name')}
        />
      ) : null}

      {step === 'packages-dir' ? (
        <TextField
          label="3/6 · Carpeta por defecto para módulos:"
          initialValue={packagesDir}
          placeholder="packages"
          validate={(val) => (val.trim() ? null : 'Ingresa una carpeta válida.')}
          onSubmit={(val) => {
            setPackagesDir(val.trim());
            setStep('config-storage');
          }}
          onCancel={() => setStep('scope')}
        />
      ) : null}

      {step === 'config-storage' ? (
        <Box flexDirection="column">
          <Text bold>4/6 · Configuración (opcional):</Text>
          <SelectList
            options={configOptions}
            reservedRows={6}
            onSelect={(val) => {
              setConfigIn(val);
              setStep('ask-skills');
            }}
            onCancel={() => setStep('packages-dir')}
          />
        </Box>
      ) : null}

      {step === 'ask-skills' ? (
        <CompactConfirm
          title="5/6 · ¿Instalar skills de docs/skills/?"
          lines={[`  Destino: ${projectName}/${ctx.config.skills.targetDir}`]}
          confirmLabel="Sí, elegir"
          cancelLabel="No"
          defaultConfirm={false}
          onResult={(yes) => {
            if (yes) setStep('pick-skills');
            else {
              setSelectedSkills([]);
              setStep('ask-install');
            }
          }}
        />
      ) : null}

      {step === 'pick-skills' ? (
        <Box flexDirection="column">
          <Text bold>Selecciona skills:</Text>
          {catalog ? (
            <Box flexDirection="column">
              {catalog.warning ? (
                <Text color="yellow" wrap="truncate">
                  {trunc(`⚠ ${catalog.warning}`, cols)}
                </Text>
              ) : null}
              <MultiSelectList
                reservedRows={catalog.warning ? 7 : 6}
                options={catalog.catalog.skills.map((s) => ({
                  id: s.id,
                  label: s.id,
                  hint: s.description,
                  badge: catalog.source,
                }))}
                onSubmit={(ids) => {
                  setSelectedSkills(ids);
                  setStep('ask-install');
                }}
                onCancel={() => setStep('ask-skills')}
              />
            </Box>
          ) : (
            <Text dimColor>Cargando catálogo...</Text>
          )}
        </Box>
      ) : null}

      {step === 'ask-install' ? (
        <CompactConfirm
          title="6/6 · ¿Ejecutar npm install al finalizar?"
          lines={[`  ${projectName} (${scope}) → ${path.resolve(ctx.cwd, projectName)}`]}
          confirmLabel="Sí, instalar"
          cancelLabel="No, solo crear"
          defaultConfirm={false}
          onResult={(yes) => void executeCreate(yes)}
        />
      ) : null}

      {step === 'running' ? <Text color="cyan">Creando proyecto...</Text> : null}

      {step === 'done' && result ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(`✓ "${result.projectName}" creado (${result.files.length} archivos)`, cols)}
          </Text>
          <Text dimColor wrap="truncate">
            {trunc(
              `Siguiente: cd ${result.projectName}${result.installed ? '' : ' && npm install'} && lit-nx module login -t page`,
              cols
            )}
          </Text>
          {installedSkills.length > 0 ? (
            <Text color="green" wrap="truncate">
              {trunc(`• Skills: ${installedSkills.map((s) => s.id).join(', ')}`, cols)}
            </Text>
          ) : null}
          {result.installMessage ? (
            <Text color="cyan" wrap="truncate">
              {trunc(`• ${result.installMessage}`, cols)}
            </Text>
          ) : null}
        </Box>
      ) : null}

      <FooterBar
        compact
        status={statusMsg}
        statusColor="red"
        hint={
          step === 'pick-skills'
            ? 'Espacio marcar · a todas · Enter confirmar · Esc volver'
            : step === 'done'
              ? 'Enter/Esc volver'
              : 'Enter continuar · Esc volver'
        }
      />
    </Box>
  );
};
