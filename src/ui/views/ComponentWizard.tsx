import path from 'node:path';
import React, { useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { parseComponentSpec } from '../../core/naming.ts';
import {
  resolveDefaultComponentDir,
  scaffoldComponent,
  type ScaffoldComponentResult,
} from '../../core/scaffold.ts';
import type { WorkspaceContext } from '../../core/types.ts';
import {
  CompactConfirm,
  Divider,
  FooterBar,
  HeaderBar,
  SelectList,
  TextField,
  trunc,
  useViewport,
  type SelectOption,
} from '../components.tsx';

type Step = 'dir-pick' | 'dir-custom' | 'name' | 'export' | 'done';

export const ComponentWizard: React.FC<{
  ctx: WorkspaceContext;
  onDone: (message?: string) => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols, listRows } = useViewport(6);
  const defaultDir = resolveDefaultComponentDir(ctx);
  const [step, setStep] = useState<Step>('dir-pick');
  const [targetDir, setTargetDir] = useState(defaultDir);
  const [rawName, setRawName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [result, setResult] = useState<ScaffoldComponentResult | null>(null);

  useInput((_input, key) => {
    if (step === 'done' && (key.return || key.escape)) {
      onDone(
        result ? `✓ Componente <${result.spec.tag}> creado en ${result.targetDir}` : undefined
      );
      exit();
    }
  });

  const dirOptions: SelectOption<string>[] = [
    { value: defaultDir, label: 'Destino recomendado', hint: defaultDir },
  ];

  for (const pkg of ctx.packages) {
    const pkgSrc = path.join(pkg.absPath, ctx.config.component.defaultDir);
    if (pkgSrc !== defaultDir) {
      dirOptions.push({
        value: pkgSrc,
        label: pkg.name,
        hint: path.join(pkg.relativePath, ctx.config.component.defaultDir),
      });
    }
  }

  if (ctx.cwd !== defaultDir) {
    dirOptions.push({ value: ctx.cwd, label: 'Directorio actual (cwd)', hint: ctx.cwd });
  }
  dirOptions.push({
    value: '__custom__',
    label: 'Otra ruta...',
    hint: 'Relativa a cwd o absoluta',
  });

  const runCreate = (exportFromIndex: boolean) => {
    try {
      const res = scaffoldComponent({
        ctx,
        name: rawName,
        dir: targetDir,
        exportFromIndex,
      });
      setResult(res);
      setError(undefined);
      setStep('done');
    } catch (err) {
      setError(`✖ ${(err as Error).message}`);
      setStep('name');
    }
  };

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar title="lit-nx · Componente Lit" meta={path.basename(targetDir)} />
      <Divider />

      {step === 'dir-pick' ? (
        <Box flexDirection="column">
          <Text bold wrap="truncate">
            1/3 · Carpeta destino:
          </Text>
          <SelectList
            options={dirOptions}
            reservedRows={6}
            onSelect={(val) => {
              if (val === '__custom__') {
                setStep('dir-custom');
              } else {
                setTargetDir(val);
                setStep('name');
              }
            }}
            onCancel={() => {
              onDone();
              exit();
            }}
          />
        </Box>
      ) : null}

      {step === 'dir-custom' ? (
        <TextField
          label="Ruta destino:"
          initialValue={path.relative(ctx.cwd, targetDir) || '.'}
          placeholder="packages/page-login/src/components"
          validate={(v) => (v.trim() ? null : 'Ingresa una ruta válida.')}
          onSubmit={(val) => {
            setTargetDir(path.resolve(ctx.cwd, val.trim()));
            setStep('name');
          }}
          onCancel={() => setStep('dir-pick')}
        />
      ) : null}

      {step === 'name' ? (
        <TextField
          label="2/3 · Tag del componente (ej. ui-card o page-login):"
          initialValue={rawName}
          placeholder="ui-login-card"
          preview={(val) => {
            if (!val.trim()) return '<prefijo-nombre>.ts · <prefijo.nombre>.ts · <prefijo-nombre>.css';
            try {
              const spec = parseComponentSpec(val, undefined, ctx.config.component.styleImportSuffix);
              return `${spec.viewFile} · ${spec.logicFile} · ${spec.styleFile} (${spec.className})`;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          validate={(val) => {
            try {
              parseComponentSpec(val, undefined, ctx.config.component.styleImportSuffix);
              return null;
            } catch (e) {
              return (e as Error).message;
            }
          }}
          onSubmit={(val) => {
            setRawName(val.trim());
            setStep('export');
          }}
          onCancel={() => setStep('dir-pick')}
        />
      ) : null}

      {step === 'export' ? (
        <CompactConfirm
          title="3/3 · ¿Re-exportar en src/index.ts si existe?"
          lines={[`  <${rawName}> → ${targetDir}`]}
          confirmLabel="Sí, exportar"
          cancelLabel="No"
          defaultConfirm={true}
          onResult={(ok) => runCreate(ok)}
        />
      ) : null}

      {step === 'done' && result ? (
        <Box flexDirection="column">
          <Text color="green" bold wrap="truncate">
            {trunc(`✓ <${result.spec.tag}> creado (${result.files.length} archivos)`, cols)}
          </Text>
          {result.files.slice(0, Math.max(2, listRows)).map((f) => (
            <Text key={f.absPath} wrap="truncate">
              {trunc(`  • [${f.action}] ${f.relativePath}`, cols)}
            </Text>
          ))}
          {result.files.length > Math.max(2, listRows) ? (
            <Text dimColor>  … +{result.files.length - Math.max(2, listRows)} más</Text>
          ) : null}
        </Box>
      ) : null}

      <FooterBar
        compact
        status={error}
        statusColor="red"
        hint={step === 'done' ? 'Enter/Esc volver' : 'Enter continuar · Esc volver'}
      />
    </Box>
  );
};
