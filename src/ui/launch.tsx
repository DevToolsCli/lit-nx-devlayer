import React, { useEffect, useState } from 'react';
import { Box, render, useStdout } from 'ink';
import { resolveWorkspaceContext } from '../core/config.ts';
import type { WorkspaceContext, WorkspacePackage } from '../core/types.ts';
import { ComponentWizard } from './views/ComponentWizard.tsx';
import { ConfigView } from './views/ConfigView.tsx';
import { DoctorView } from './views/DoctorView.tsx';
import { MainMenu, type MainMenuAction } from './views/MainMenu.tsx';
import { MigrateView } from './views/MigrateView.tsx';
import { ModuleWizard } from './views/ModuleWizard.tsx';
import { PackageModeView } from './views/PackageModeView.tsx';
import { ProjectWizard } from './views/ProjectWizard.tsx';
import { RenameModuleView } from './views/RenameModuleView.tsx';
import { SkillsView } from './views/SkillsView.tsx';
import { UpdateView } from './views/UpdateView.tsx';
import { ViteTemplateView } from './views/ViteTemplateView.tsx';
import { VsCodeView } from './views/VsCodeView.tsx';
import { WorkspaceInfoView } from './views/WorkspaceInfoView.tsx';

const ENTER_ALT_SCREEN = '\x1b[?1049h\x1b[2J\x1b[H\x1b[?25l';
const EXIT_ALT_SCREEN = '\x1b[?25h\x1b[?1049l';

let altScreenDepth = 0;

function restoreTerminalOnExit(): void {
  if (altScreenDepth > 0 && process.stdout.isTTY) {
    altScreenDepth = 0;
    process.stdout.write(EXIT_ALT_SCREEN);
  }
}

process.on('exit', restoreTerminalOnExit);

const FullScreenFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { stdout } = useStdout();
  const [size, setSize] = useState(() => ({
    cols: stdout?.columns || 80,
    rows: stdout?.rows || 24,
  }));

  useEffect(() => {
    if (!stdout) return;
    const onResize = () => {
      setSize({
        cols: stdout.columns || 80,
        rows: stdout.rows || 24,
      });
    };
    stdout.on('resize', onResize);
    return () => {
      stdout.off('resize', onResize);
    };
  }, [stdout]);

  return (
    <Box flexDirection="column" width={size.cols} height={size.rows} overflow="hidden">
      {children}
    </Box>
  );
};

function runInk<T>(factory: (resolve: (val: T) => void) => React.ReactElement): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    let resolvedValue: T;
    const done = (val: T) => {
      if (!settled) {
        settled = true;
        resolvedValue = val;
      }
    };

    const useAlt = Boolean(process.stdout.isTTY);
    if (useAlt) {
      if (altScreenDepth === 0) process.stdout.write(ENTER_ALT_SCREEN);
      altScreenDepth++;
    }

    const instance = render(<FullScreenFrame>{factory(done)}</FullScreenFrame>, {
      exitOnCtrlC: false,
    });

    const cleanup = () => {
      if (useAlt && altScreenDepth > 0) {
        altScreenDepth--;
        if (altScreenDepth === 0) process.stdout.write(EXIT_ALT_SCREEN);
      }
    };

    instance.waitUntilExit().then(
      () => {
        cleanup();
        resolve(resolvedValue);
      },
      () => {
        cleanup();
        resolve(resolvedValue);
      }
    );
  });
}

export async function runComponentWizard(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <ComponentWizard ctx={ctx} onDone={done} />);
}

export async function runMigrateView(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <MigrateView ctx={ctx} onDone={done} />);
}

export async function runModuleWizard(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <ModuleWizard ctx={ctx} onDone={done} />);
}

export async function runRenameModuleView(
  ctx: WorkspaceContext,
  initialPackage?: WorkspacePackage | null
): Promise<string | undefined> {
  return runInk<string | undefined>((done) => (
    <RenameModuleView ctx={ctx} initialPackage={initialPackage} onDone={done} />
  ));
}

export async function runDoctorView(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <DoctorView ctx={ctx} onDone={done} />);
}

export async function runPackageModeView(
  ctx: WorkspaceContext,
  initialPackage?: WorkspacePackage | null
): Promise<string | undefined> {
  return runInk<string | undefined>((done) => (
    <PackageModeView ctx={ctx} initialPackage={initialPackage} onDone={done} />
  ));
}

export async function runViteTemplateView(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <ViteTemplateView ctx={ctx} onDone={done} />);
}

export async function runProjectWizard(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <ProjectWizard ctx={ctx} onDone={done} />);
}

export async function runSkillsView(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <SkillsView ctx={ctx} onDone={done} />);
}

export async function runVsCodeView(): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <VsCodeView onDone={done} />);
}

export async function runConfigView(ctx: WorkspaceContext): Promise<string | undefined> {
  return runInk<string | undefined>((done) => <ConfigView ctx={ctx} onDone={done} />);
}

export async function runWorkspaceInfoView(ctx: WorkspaceContext): Promise<void> {
  await runInk<void>((done) => <WorkspaceInfoView ctx={ctx} onDone={() => done(undefined)} />);
}

export async function runUpdateView(currentVersion: string): Promise<string | undefined> {
  return runInk<string | undefined>((done) => (
    <UpdateView currentVersion={currentVersion} onDone={done} />
  ));
}

export async function runMainMenuLoop(
  cwd: string,
  currentVersion: string,
  initialStatus?: string
): Promise<void> {
  let statusMessage: string | undefined = initialStatus;

  for (;;) {
    const ctx = resolveWorkspaceContext(cwd);
    const action = await runInk<MainMenuAction>((done) => (
      <MainMenu
        ctx={ctx}
        currentVersion={currentVersion}
        statusMessage={statusMessage}
        onSelect={done}
      />
    ));

    if (!action || action === 'exit') {
      return;
    }

    if (action === 'component') {
      statusMessage = await runComponentWizard(ctx);
    } else if (action === 'migrate') {
      statusMessage = await runMigrateView(ctx);
    } else if (action === 'module') {
      statusMessage = await runModuleWizard(ctx);
    } else if (action === 'rename-module') {
      statusMessage = await runRenameModuleView(ctx);
    } else if (action === 'mode') {
      statusMessage = await runPackageModeView(ctx);
    } else if (action === 'vite-template') {
      statusMessage = await runViteTemplateView(ctx);
    } else if (action === 'doctor') {
      statusMessage = await runDoctorView(ctx);
    } else if (action === 'project') {
      statusMessage = await runProjectWizard(ctx);
    } else if (action === 'skills') {
      statusMessage = await runSkillsView(ctx);
    } else if (action === 'vscode') {
      statusMessage = await runVsCodeView();
    } else if (action === 'config') {
      statusMessage = await runConfigView(ctx);
    } else if (action === 'update') {
      statusMessage = await runUpdateView(currentVersion);
    } else if (action === 'info') {
      await runWorkspaceInfoView(ctx);
      statusMessage = undefined;
    }
  }
}
