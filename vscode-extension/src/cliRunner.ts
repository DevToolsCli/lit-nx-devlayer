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
  };
}

export interface CliModuleResult {
  ok: true;
  module: {
    packageName: string;
    folderName: string;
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
  };
}

export function resolveLitNxCommand(
  configuredPath: string,
  workspaceRoot: string | null
): { command: string; prefixArgs: string[] } {
  const trimmed = configuredPath.trim();
  if (trimmed) {
    return { command: trimmed, prefixArgs: [] };
  }

  const isWin = process.platform === 'win32';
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
      const child = spawn(cmd, cmdArgs, {
        cwd: opts.workspaceRoot ?? opts.fallbackCwd,
        shell: isWin && (cmd.endsWith('.cmd') || cmd === 'npx'),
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
      '--json',
    ],
  });
}

export async function runLitNxModuleCli(opts: {
  configuredCliPath: string;
  workspaceRoot: string;
  name: string;
  type: string;
  description?: string;
  targetParentDir?: string;
}): Promise<CliModuleResult> {
  const args = ['module', opts.name, '--type', opts.type];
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
