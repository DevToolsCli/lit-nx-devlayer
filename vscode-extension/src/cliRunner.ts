import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface CliComponentResult {
  ok: true;
  component: {
    spec: {
      tag: string;
      className: string;
      viewFile: string;
      logicFile: string;
      styleFile: string;
    };
    targetDir: string;
    files: Array<{ relativePath: string; absPath: string; action: string }>;
    exportedInIndex: string | null;
    renamedFrom?: string;
    renamedDirFrom?: string;
    hierarchyId?: string;
  };
}

export interface CliModuleResult {
  ok: true;
  module: {
    packageName: string;
    folderName: string;
    mode: 'internal' | 'external';
    moduleDir: string;
    relativeModuleDir: string;
    mainComponent: {
      tag: string;
      className: string;
      viewFile: string;
      logicFile: string;
      styleFile: string;
    };
    files: Array<{ relativePath: string; absPath: string; action: string }>;
    workspaceUpdated: boolean;
    warnings?: string[];
  };
}

export interface CliModeResult {
  ok: true;
  result: {
    packageName: string;
    relativePath: string;
    previousMode: 'internal' | 'external' | 'incongruent';
    targetMode: 'internal' | 'external';
    files: Array<{ relativePath: string; absPath: string; action: string }>;
    notes: string[];
  };
}

export interface CliDoctorFixResult {
  ok: true;
  fix: {
    strategy: 'standardize-base' | 'override-packages';
    files: Array<{ relativePath: string; absPath: string; action: string }>;
    beforeErrors: number;
    beforeWarnings: number;
    afterErrors: number;
    afterWarnings: number;
  };
}

export interface CliViteTemplateSyncResult {
  ok: true;
  sync: {
    templatePath: string;
    templateRelativePath: string;
    files: Array<{ relativePath: string; absPath: string; action: string }>;
    updatedCount: number;
    createdCount: number;
    skippedCount: number;
  };
}

export interface CliViteTemplateInitResult {
  ok: true;
  template: {
    filePath: string;
    relativePath: string;
    action: 'created' | 'updated';
    sourcePackage: string | null;
  };
}

export interface CliMigrateResult {
  ok: true;
  migration: {
    dryRun: boolean;
    renameFiles: boolean;
    migrations: Array<{
      oldTag: string;
      newTag: string;
      hierarchyId: string;
      ownerPackage: string;
      definitionRelPath: string;
      duplicateProtected: boolean;
      filesUpdated: Array<{
        relativePath: string;
        occurrences: number;
        isDefinitionFile: boolean;
        previewLines: string[];
      }>;
      filesRenamed: Array<{ from: string; to: string }>;
      totalOccurrences: number;
    }>;
    totalComponents: number;
    totalFilesAffected: number;
    totalReplacements: number;
  };
}

export interface CliRenameModuleResult {
  ok: true;
  rename: {
    dryRun: boolean;
    oldPackageName: string;
    newPackageName: string;
    oldFolderName: string;
    newFolderName: string;
    oldRelativePath: string;
    newRelativePath: string;
    oldModuleDir: string;
    newModuleDir: string;
    mainComponentRenamed: {
      oldTag: string;
      newTag: string;
      oldClassName: string;
      newClassName: string;
      filesRenamed: Array<{ from: string; to: string }>;
    } | null;
    hierarchyIdsUpdated: Array<{ from: string; to: string; id: string }>;
    packageJsonUpdates: Array<{ relativePath: string; changes: string[] }>;
    sourceFilesUpdated: Array<{ relativePath: string; occurrences: number }>;
    dependentsAffected: string[];
    totalFilesUpdated: number;
    totalReplacements: number;
  };
}

export function needsWindowsCmdShell(
  command: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (platform !== 'win32') return false;
  const lower = command.trim().toLowerCase();
  return lower.endsWith('.cmd') || lower.endsWith('.bat') || lower === 'npx';
}

export function quoteWindowsCmdArg(arg: string): string {
  if (arg.length === 0) return '""';
  if (/^[a-zA-Z0-9_./:@\\+-]+$/.test(arg)) {
    return arg;
  }
  const parts = arg.split('%').map((segment) => {
    if (segment.length === 0) return '';
    const escaped = segment
      .replace(/(\\*)"/g, '$1$1\\"')
      .replace(/(\\+)$/, '$1$1');
    return `"${escaped}"`;
  });
  return parts.join('^%');
}

export function buildWindowsCmdInvocation(
  command: string,
  args: string[],
  comspec = process.env.ComSpec || 'cmd.exe'
): { command: string; args: string[]; windowsVerbatimArguments: boolean } {
  const commandLine = [quoteWindowsCmdArg(command), ...args.map((a) => quoteWindowsCmdArg(a))].join(
    ' '
  );
  return {
    command: comspec,
    args: ['/d', '/s', '/c', `"${commandLine}"`],
    windowsVerbatimArguments: true,
  };
}

function findExecutableInWindowsPath(
  names: string[],
  pathEnv = process.env.PATH || process.env.Path || ''
): string | null {
  const dirs = pathEnv
    .split(';')
    .map((d) => d.trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function resolveLitNxCommand(
  configuredPath: string,
  workspaceRoot: string | null,
  platform: NodeJS.Platform = process.platform
): { command: string; prefixArgs: string[] } {
  const trimmed = configuredPath.trim();
  if (trimmed) {
    return { command: trimmed, prefixArgs: [] };
  }

  const isWin = platform === 'win32';
  const binName = isWin ? 'lit-nx.exe' : 'lit-nx';

  if (workspaceRoot) {
    const localBin = path.join(
      workspaceRoot,
      'node_modules',
      '.bin',
      isWin ? 'lit-nx.cmd' : 'lit-nx'
    );
    if (fs.existsSync(localBin)) {
      return { command: localBin, prefixArgs: [] };
    }
  }

  const standardBin = isWin
    ? path.join(
        process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
        'lit-nx',
        'bin',
        binName
      )
    : path.join(os.homedir(), '.local', 'bin', binName);

  if (fs.existsSync(standardBin)) {
    return { command: standardBin, prefixArgs: [] };
  }

  if (isWin) {
    const fromPath = findExecutableInWindowsPath(['lit-nx.exe', 'lit-nx.cmd', 'lit-nx.bat']);
    if (fromPath) {
      return { command: fromPath, prefixArgs: [] };
    }

    const appDataNpmCmd = path.join(
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
      'npm',
      'lit-nx.cmd'
    );
    if (fs.existsSync(appDataNpmCmd)) {
      return { command: appDataNpmCmd, prefixArgs: [] };
    }
  }

  return { command: 'lit-nx', prefixArgs: [] };
}

async function executeLitNxJson<T>(opts: {
  configuredCliPath: string;
  workspaceRoot: string | null;
  fallbackCwd: string;
  args: string[];
}): Promise<T> {
  const { command, prefixArgs } = resolveLitNxCommand(opts.configuredCliPath, opts.workspaceRoot);
  const fullArgs = [...prefixArgs, ...opts.args];
  const isWin = process.platform === 'win32';

  const runOnce = (cmd: string, cmdArgs: string[]) =>
    new Promise<{ code: number; stdout: string; stderr: string; enoent?: boolean }>((resolve) => {
      const useWinCmd = needsWindowsCmdShell(cmd);
      const invocation = useWinCmd
        ? buildWindowsCmdInvocation(cmd, cmdArgs)
        : { command: cmd, args: cmdArgs, windowsVerbatimArguments: false };

      const child = spawn(invocation.command, invocation.args, {
        cwd: opts.workspaceRoot ?? opts.fallbackCwd,
        shell: false,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, LIT_NX_NO_AUTO_VSCODE: '1' },
      });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.stderr?.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', (err: NodeJS.ErrnoException) => {
        resolve({ code: 1, stdout, stderr: err.message, enoent: err.code === 'ENOENT' });
      });
      child.on('close', (code) => {
        resolve({ code: code ?? 1, stdout, stderr });
      });
    });

  let res = await runOnce(command, fullArgs);
  if (res.enoent && command === 'lit-nx') {
    const npxCmd = isWin ? 'npx.cmd' : 'npx';
    res = await runOnce(npxCmd, ['--yes', '@dev_tools_cli/lit-nx-devlayer', ...fullArgs]);
  }

  if (res.code !== 0) {
    let message = (res.stderr || res.stdout || `Error ejecutando ${command}`).trim();
    try {
      const parsedErr = JSON.parse(res.stderr || res.stdout) as {
        error?: { message?: string };
      };
      if (parsedErr.error?.message) message = parsedErr.error.message;
    } catch {
      // keep raw stderr
    }
    throw new Error(message);
  }

  try {
    return JSON.parse(res.stdout) as T;
  } catch (err) {
    throw new Error(`Respuesta inválida de lit-nx: ${(err as Error).message}`);
  }
}

export async function runLitNxComponentCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string | null;
  targetDir: string;
  tag: string;
  exportFromIndex: boolean;
  autoRename?: boolean;
  withId?: boolean;
  renameDir?: boolean;
}): Promise<CliComponentResult> {
  return executeLitNxJson<CliComponentResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.targetDir,
    args: [
      'component',
      opts.tag,
      '--dir',
      opts.targetDir,
      ...(opts.exportFromIndex ? [] : ['--no-export']),
      ...(opts.withId === true ? ['--with-id'] : opts.withId === false ? ['--no-id'] : []),
      ...(opts.autoRename ? ['--auto-rename'] : []),
      ...(opts.renameDir ? ['--rename-dir'] : []),
      '--json',
    ],
  });
}

export async function runLitNxModuleCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  name: string;
  type: string;
  mode?: 'internal' | 'external';
  description?: string;
  targetParentDir?: string;
}): Promise<CliModuleResult> {
  const args = ['module', opts.name, '--type', opts.type];
  if (opts.mode) {
    args.push('--mode', opts.mode);
  }
  if (opts.description?.trim()) {
    args.push('--description', opts.description.trim());
  }
  if (opts.targetParentDir?.trim()) {
    args.push('--dir', opts.targetParentDir.trim());
  }
  args.push('--json');

  return executeLitNxJson<CliModuleResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.workspaceRoot,
    args,
  });
}

export async function runLitNxModeCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  packageSelector: string;
  targetMode: 'internal' | 'external';
}): Promise<CliModeResult> {
  return executeLitNxJson<CliModeResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.workspaceRoot,
    args: ['mode', opts.packageSelector, '--to', opts.targetMode, '--json'],
  });
}

export async function runLitNxDoctorFixCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  strategy: 'standardize-base' | 'override-packages';
}): Promise<CliDoctorFixResult> {
  return executeLitNxJson<CliDoctorFixResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.workspaceRoot,
    args: ['doctor', '--fix', '--strategy', opts.strategy, '--json'],
  });
}

export async function runLitNxViteTemplateSyncCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  packages?: string[];
  includeApps?: boolean;
}): Promise<CliViteTemplateSyncResult> {
  const args = ['vite-template', 'sync', ...(opts.packages ?? [])];
  if (opts.includeApps) args.push('--include-apps');
  args.push('--json');

  return executeLitNxJson<CliViteTemplateSyncResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.workspaceRoot,
    args,
  });
}

export async function runLitNxViteTemplateInitCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  fromPackage?: string;
  force?: boolean;
}): Promise<CliViteTemplateInitResult> {
  const args = ['vite-template', 'init'];
  if (opts.fromPackage?.trim()) args.push('--from', opts.fromPackage.trim());
  if (opts.force) args.push('--force');
  args.push('--json');

  return executeLitNxJson<CliViteTemplateInitResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.workspaceRoot,
    args,
  });
}

export async function runLitNxMigrateCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  target?: string;
  all?: boolean;
  explicitTargetTag?: string;
  renameFiles?: boolean;
  dryRun?: boolean;
}): Promise<CliMigrateResult> {
  const args = ['migrate'];
  if (opts.target?.trim()) args.push(opts.target.trim());
  if (opts.all) args.push('--all');
  if (opts.explicitTargetTag?.trim()) args.push('--to', opts.explicitTargetTag.trim());
  if (opts.renameFiles) args.push('--rename-files');
  if (opts.dryRun) args.push('--dry-run');
  args.push('--json');

  return executeLitNxJson<CliMigrateResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.workspaceRoot,
    args,
  });
}

export async function runLitNxRenameModuleCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  packageSelector: string;
  newName: string;
  type?: string;
  renameMainComponent?: boolean;
  dryRun?: boolean;
}): Promise<CliRenameModuleResult> {
  const args = ['rename-module', opts.packageSelector, opts.newName];
  if (opts.type?.trim()) args.push('--type', opts.type.trim());
  if (opts.renameMainComponent === false) args.push('--no-rename-component');
  if (opts.dryRun) args.push('--dry-run');
  args.push('--json');

  return executeLitNxJson<CliRenameModuleResult>({
    configuredCliPath: opts.configuredCliPath,
    workspaceRoot: opts.workspaceRoot,
    fallbackCwd: opts.workspaceRoot,
    args,
  });
}
