import React, { useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import type { WorkspaceContext } from '../../core/types.ts';
import { Divider, FooterBar, HeaderBar, trunc, useViewport } from '../components.tsx';

export const WorkspaceInfoView: React.FC<{
  ctx: WorkspaceContext;
  onDone: () => void;
}> = ({ ctx, onDone }) => {
  const { exit } = useApp();
  const { cols, listRows } = useViewport(7);
  const [offset, setOffset] = useState(0);

  const visibleCount = Math.max(2, listRows);
  const maxOffset = Math.max(0, ctx.packages.length - visibleCount);

  useInput((input, key) => {
    if (key.escape || key.return || input === 'q' || input === 'Q') {
      onDone();
      exit();
      return;
    }
    if (key.downArrow || input === 'j') {
      setOffset((o) => Math.min(maxOffset, o + 1));
    } else if (key.upArrow || input === 'k') {
      setOffset((o) => Math.max(0, o - 1));
    }
  });

  const visiblePackages = ctx.packages.slice(offset, offset + visibleCount);

  return (
    <Box flexDirection="column" paddingX={1}>
      <HeaderBar
        title="lit-nx · Workspace"
        meta={`${ctx.workspaceName ?? 'sin workspace'} · ${ctx.config.scope} · ${ctx.configSource}`}
      />
      <Divider />
      <Text dimColor wrap="truncate">
        {trunc(`Raíz: ${ctx.workspaceRoot ?? 'No detectada'} · cwd: ${ctx.cwd}`, cols)}
      </Text>
      <Text bold wrap="truncate">
        {trunc(
          `Paquetes (${ctx.packages.length})${maxOffset > 0 ? ` [${offset + 1}-${Math.min(ctx.packages.length, offset + visibleCount)}]` : ''}:`,
          cols
        )}
      </Text>

      {ctx.packages.length === 0 ? (
        <Text dimColor>  (Ningún paquete encontrado)</Text>
      ) : (
        visiblePackages.map((pkg) => {
          const deps = pkg.internalDeps.length > 0 ? ` → ${pkg.internalDeps.join(', ')}` : '';
          const mark = ctx.currentPackage?.absPath === pkg.absPath ? ' ★' : '';
          const modeLabel =
            pkg.mode === 'external'
              ? '[externo]'
              : pkg.mode === 'incongruent'
                ? '[⚠ incongruente]'
                : '[interno]';
          return (
            <Text
              key={pkg.absPath}
              color={pkg.mode === 'incongruent' ? 'yellow' : undefined}
              wrap="truncate"
            >
              {trunc(`  • ${pkg.name}${mark} ${modeLabel} (${pkg.relativePath})${deps}`, cols)}
            </Text>
          );
        })
      )}

      <FooterBar
        compact
        hint={maxOffset > 0 ? '↑/↓ scroll · Enter/Esc volver' : 'Enter/q/Esc volver'}
      />
    </Box>
  );
};
