import React, { useEffect, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import {
  installSkills,
  listInstalledSkills,
  loadSkillsCatalog,
  type InstalledSkillResult,
  type LoadedCatalog,
} from '../../core/skills.ts';
import type { WorkspaceContext } from '../../core/types.ts';
import {
  Divider,
  FooterBar,
  HeaderBar,
  MultiSelectList,
  trunc,
  useViewport,
} from '../components.tsx';

type Stage = 'loading' | 'select' | 'installing' | 'done';

export const SkillsView: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols, listRows } = useViewport(6);
  const baseDir = ctx.workspaceRoot ?? ctx.cwd;
  const [stage, setStage] = useState<Stage>('loading');
  const [loaded, setLoaded] = useState<LoadedCatalog | null>(null);
  const [alreadyInstalled, setAlreadyInstalled] = useState<string[]>([]);
  const [installedNow, setInstalledNow] = useState<InstalledSkillResult[]>([]);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    setAlreadyInstalled(listInstalledSkills(baseDir, ctx.config.skills.targetDir));
    loadSkillsCatalog(ctx.config.skills)
      .then((res) => {
        setLoaded(res);
        setStage('select');
      })
      .catch((err) => {
        setError(`✖ ${(err as Error).message}`);
        setStage('done');
      });
  }, [baseDir, ctx.config.skills]);

  useInput((_input, key) => {
    if (stage === 'done' && (key.return || key.escape)) {
      onDone(
        installedNow.length > 0
          ? `✓ Skills instaladas: ${installedNow.map((s) => s.id).join(', ')}`
          : error
      );
      exit();
    }
  });

  const handleInstall = async (ids: string[]) => {
    if (ids.length === 0) {
      onDone('Sin cambios en skills.');
      exit();
      return;
    }
    setStage('installing');
    try {
      const res = await installSkills({
        baseDir,
        config: ctx.config.skills,
        skillIds: ids,
        force: true,
      });
      setInstalledNow(res.installed);
      setStage('done');
    } catch (err) {
      setError(`✖ ${(err as Error).message}`);
      setStage('done');
    }
  };

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Skills"
        meta={`${loaded ? loaded.source : 'cargando…'} → ${ctx.config.skills.targetDir}`}
      />
      <Divider />

      {stage === 'loading' ? <Text color="cyan">Consultando catálogo...</Text> : null}

      {stage === 'select' && loaded ? (
        <Box flexDirection="column">
          {loaded.warning ? (
            <Text color="yellow" wrap="truncate">
              {trunc(`⚠ ${loaded.warning}`, cols)}
            </Text>
          ) : null}
          <MultiSelectList
            reservedRows={loaded.warning ? 6 : 5}
            options={loaded.catalog.skills.map((s) => ({
              id: s.id,
              label: s.id,
              hint: s.description,
              badge: alreadyInstalled.includes(s.id) ? 'instalada' : `v${s.version}`,
            }))}
            initialSelected={alreadyInstalled}
            onSubmit={(ids) => void handleInstall(ids)}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {stage === 'installing' ? <Text color="cyan">Instalando skills...</Text> : null}

      {stage === 'done' ? (
        <Box flexDirection="column">
          {installedNow.length > 0 ? (
            <>
              <Text color="green" bold wrap="truncate">
                {trunc(`✓ ${installedNow.length} skill(s) instalada(s)`, cols)}
              </Text>
              {installedNow.slice(0, Math.max(2, listRows)).map((s) => (
                <Text key={s.id} wrap="truncate">
                  {trunc(`  • ${s.id} → ${s.targetDir} (${s.source})`, cols)}
                </Text>
              ))}
            </>
          ) : null}
          {error ? (
            <Text color="red" wrap="truncate">
              {trunc(error, cols)}
            </Text>
          ) : null}
        </Box>
      ) : null}

      <FooterBar
        compact
        hint={
          stage === 'select'
            ? 'Espacio marcar · a todas · Enter instalar · Esc volver'
            : 'Enter/Esc volver'
        }
      />
    </Box>
  );
};
