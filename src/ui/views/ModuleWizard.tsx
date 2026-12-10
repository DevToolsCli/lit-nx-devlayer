import React, { useEffect, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { deriveDefaultModuleTag, normalizeModuleFolderName } from '../../core/naming.ts';
import { scaffoldModule, type ScaffoldModuleResult } from '../../core/scaffold.ts';
import {
  installSkills,
  loadSkillsCatalog,
  type InstalledSkillResult,
  type LoadedCatalog,
} from '../../core/skills.ts';
import type { ModulePrefixOption, WorkspaceContext } from '../../core/types.ts';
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

type Step = 'type' | 'name' | 'description' | 'dir' | 'ask-skills' | 'pick-skills' | 'running' | 'done';

export const ModuleWizard: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols } = useViewport();
  const [step, setStep] = useState<Step>('type');
  const [selectedType, setSelectedType] = useState<ModulePrefixOption>(
    ctx.config.modulePrefixes[0]
  );
  const [rawName, setRawName] = useState('');
  const [description, setDescription] = useState('');
  const [targetDir, setTargetDir] = useState(ctx.config.packagesDir);
  const [catalog, setCatalog] = useState<LoadedCatalog | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | undefined>();
  const [result, setResult] = useState<ScaffoldModuleResult | null>(null);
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
        result ? `✓ Módulo ${result.packageName} creado en ${result.relativeModuleDir}` : undefined
      );
      exit();
    }
  });

  const executeScaffold = async (skillIds: string[]) => {
    setStep('running');
    try {
      const modRes = scaffoldModule({
        ctx,
        name: rawName,
        type: selectedType.key,
        description,
        targetDir,
      });
      setResult(modRes);

      if (skillIds.length > 0) {
        const baseDir = ctx.workspaceRoot ?? ctx.cwd;
        const skRes = await installSkills({
          baseDir,
          config: ctx.config.skills,
          skillIds,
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

  const prefixOptions: SelectOption<ModulePrefixOption>[] = ctx.config.modulePrefixes.map((opt) => ({
    value: opt,
    label: opt.label,
    hint: opt.description,
  }));

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar title="lit-nx · Módulo" meta={`${ctx.config.scope} · ${targetDir}/`} />
      <Divider />

      {step === 'type' ? (
        <Box flexDirection="column">
          <Text bold>1/5 · Tipo / prefijo:</Text>
          <SelectList
            options={prefixOptions}
            reservedRows={6}
            onSelect={(opt) => {
              setSelectedType(opt);
              setStep('name');
            }}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {step === 'name' ? (
        <TextField
          label={`2/5 · Nombre (prefijo ${selectedType.prefix || 'libre'}):`}
          initialValue={rawName}
          placeholder="login"
          preview={(val) => {
            if (!val.trim()) return null;
            try {
              const folder = normalizeModuleFolderName(val, selectedType.prefix);
              const tag = deriveDefaultModuleTag(folder);
              return `${targetDir}/${folder} · ${ctx.config.scope}/${folder} · <${tag}>`;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          validate={(val) => {
            try {
              normalizeModuleFolderName(val, selectedType.prefix);
              return null;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          onSubmit={(val) => {
            setRawName(val.trim());
            setStep('description');
          }}
          onCancel={() => setStep('type')}
        />
      ) : null}

      {step === 'description' ? (
        <TextField
          label="3/5 · Descripción (opcional):"
          initialValue={description}
          placeholder="Módulo Lit para autenticación"
          onSubmit={(val) => {
            setDescription(val.trim());
            setStep('dir');
          }}
          onCancel={() => setStep('name')}
        />
      ) : null}

      {step === 'dir' ? (
        <TextField
          label="4/5 · Carpeta destino:"
          initialValue={targetDir}
          placeholder={ctx.config.packagesDir}
          validate={(val) => (val.trim() ? null : 'La carpeta destino no puede estar vacía.')}
          onSubmit={(val) => {
            setTargetDir(val.trim());
            setStep('ask-skills');
          }}
          onCancel={() => setStep('description')}
        />
      ) : null}

      {step === 'ask-skills' ? (
        <CompactConfirm
          title="5/5 · ¿Instalar skills de docs/skills/?"
          lines={[
            `  ${ctx.config.scope}/${normalizeModuleFolderName(rawName, selectedType.prefix)} → ${targetDir}/${normalizeModuleFolderName(rawName, selectedType.prefix)}`,
          ]}
          confirmLabel="Sí, elegir"
          cancelLabel="No, crear"
          defaultConfirm={false}
          onResult={(yes) => {
            if (yes) setStep('pick-skills');
            else void executeScaffold([]);
          }}
        />
      ) : null}

      {step === 'pick-skills' ? (
        <Box flexDirection="column">
          <Text bold wrap="truncate">
            {trunc(`Skills → ${ctx.config.skills.targetDir}:`, cols)}
          </Text>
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
                onSubmit={(ids) => void executeScaffold(ids)}
                onCancel={() => setStep('ask-skills')}
              />
            </Box>
          ) : (
            <Text dimColor>Cargando catálogo...</Text>
          )}
        </Box>
      ) : null}

      {step === 'running' ? <Text color="cyan">Generando módulo...</Text> : null}

      {step === 'done' && result ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(`✓ ${result.packageName} creado (${result.files.length} archivos)`, cols)}
          </Text>
          <Text dimColor wrap="truncate">
            {trunc(`${result.relativeModuleDir} · <${result.mainComponent.tag}>`, cols)}
          </Text>
          {result.workspaceUpdated ? (
            <Text color="cyan" wrap="truncate">
              • workspaces actualizado en package.json
            </Text>
          ) : null}
          {installedSkills.length > 0 ? (
            <Text color="green" wrap="truncate">
              {trunc(`• Skills: ${installedSkills.map((s) => s.id).join(', ')}`, cols)}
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
