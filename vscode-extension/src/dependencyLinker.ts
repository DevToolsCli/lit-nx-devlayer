import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface AddDependencyResult {
  changed: boolean;
  packageJsonPath: string;
}

function detectIndent(raw: string): string {
  const match = raw.match(/\n([ \t]+)"/);
  return match ? match[1] : '  ';
}

export function addDependencyToPackageJson(
  consumerPkgDir: string,
  targetPkgName: string,
  versionSpec: string
): AddDependencyResult {
  const packageJsonPath = path.join(consumerPkgDir, 'package.json');
  if (!fs.existsSync(packageJsonPath)) {
    throw new Error(`No se encontró package.json en ${consumerPkgDir}`);
  }

  const raw = fs.readFileSync(packageJsonPath, 'utf8');
  const indent = detectIndent(raw);
  const pkg = JSON.parse(raw) as Record<string, unknown>;

  const deps = (pkg.dependencies as Record<string, string> | undefined) ?? {};
  const devDeps = (pkg.devDependencies as Record<string, string> | undefined) ?? {};
  const peerDeps = (pkg.peerDependencies as Record<string, string> | undefined) ?? {};

  if (targetPkgName in deps || targetPkgName in devDeps || targetPkgName in peerDeps) {
    return { changed: false, packageJsonPath };
  }

  const sortedDeps: Record<string, string> = {};
  const nextKeys = [...Object.keys(deps), targetPkgName].sort((a, b) => a.localeCompare(b));
  for (const key of nextKeys) {
    sortedDeps[key] = key === targetPkgName ? versionSpec : deps[key];
  }

  pkg.dependencies = sortedDeps;
  fs.writeFileSync(packageJsonPath, `${JSON.stringify(pkg, null, indent)}\n`, 'utf8');
  return { changed: true, packageJsonPath };
}

export interface InstallRunResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  command: string;
}

const activeInstalls = new Map<string, Promise<InstallRunResult>>();

export function runWorkspaceInstall(
  workspaceRoot: string,
  pm: 'npm' | 'bun' | 'pnpm'
): Promise<InstallRunResult> {
  const key = `${workspaceRoot}::${pm}`;
  const existing = activeInstalls.get(key);
  if (existing) return existing;

  const isWin = process.platform === 'win32';
  const bin = isWin ? `${pm}.cmd` : pm;
  const args = ['install'];
  const command = `${pm} ${args.join(' ')}`;

  const promise = new Promise<InstallRunResult>((resolve) => {
    const child = spawn(bin, args, {
      cwd: workspaceRoot,
      shell: isWin,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });

    child.on('error', (err) => {
      activeInstalls.delete(key);
      resolve({
        ok: false,
        exitCode: 1,
        stdout,
        stderr: err.message,
        command,
      });
    });

    child.on('close', (code) => {
      activeInstalls.delete(key);
      resolve({
        ok: code === 0,
        exitCode: code ?? 1,
        stdout,
        stderr,
        command,
      });
    });
  });

  activeInstalls.set(key, promise);
  return promise;
}
