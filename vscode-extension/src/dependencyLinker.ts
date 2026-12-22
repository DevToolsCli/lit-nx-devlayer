import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildWindowsCmdInvocation, needsWindowsCmdShell } from './cliRunner.ts';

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

export interface HealthRepairResult {
  consumerPkgChanged: boolean;
  targetEntryUpdated: boolean;
  targetPkgJsonFixed: boolean;
  rootWorkspacesUpdated: boolean;
  symlinkValidBefore: boolean;
  needsInstall: boolean;
  actions: string[];
}

export function isWorkspacePackageLinked(
  workspaceRoot: string,
  targetPkgName: string,
  targetPkgDir: string,
  consumerPkgDir?: string
): boolean {
  const expectedReal = (() => {
    try {
      return fs.realpathSync(targetPkgDir);
    } catch {
      return path.resolve(targetPkgDir);
    }
  })();

  const candidates = [
    path.join(workspaceRoot, 'node_modules', ...targetPkgName.split('/')),
    ...(consumerPkgDir
      ? [path.join(consumerPkgDir, 'node_modules', ...targetPkgName.split('/'))]
      : []),
  ];

  for (const linkPath of candidates) {
    try {
      if (fs.existsSync(linkPath)) {
        const real = fs.realpathSync(linkPath);
        if (real === expectedReal) {
          return true;
        }
      }
    } catch {
      // broken symlink or unreadable
    }
  }
  return false;
}

function ensureTargetComponentExported(targetPkgDir: string, relFromSrcNoExt?: string): boolean {
  if (!relFromSrcNoExt) return false;
  const srcDir = path.join(targetPkgDir, 'src');
  const indexPath = path.join(srcDir, 'index.ts');
  const normalized = relFromSrcNoExt.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || normalized === 'index') return false;

  const importTarget = `./${normalized}`;
  const exportLine = `export * from "${importTarget}";`;

  if (!fs.existsSync(indexPath)) {
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(indexPath, `${exportLine}\n`, 'utf8');
    return true;
  }

  const current = fs.readFileSync(indexPath, 'utf8');
  if (
    current.includes(`"${importTarget}"`) ||
    current.includes(`'${importTarget}'`) ||
    current.includes(`"${importTarget}.ts"`) ||
    current.includes(`'${importTarget}.ts'`)
  ) {
    return false;
  }

  const next =
    current.endsWith('\n') || current.length === 0
      ? `${current}${exportLine}\n`
      : `${current}\n${exportLine}\n`;
  fs.writeFileSync(indexPath, next, 'utf8');
  return true;
}

function ensureTargetPackageEntrypoints(targetPkgDir: string): boolean {
  const pkgPath = path.join(targetPkgDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;

  const raw = fs.readFileSync(pkgPath, 'utf8');
  const indent = detectIndent(raw);
  const pkg = JSON.parse(raw) as Record<string, unknown>;
  const hasSrcIndex = fs.existsSync(path.join(targetPkgDir, 'src', 'index.ts'));
  if (!hasSrcIndex) return false;

  let changed = false;
  if (typeof pkg.main !== 'string' || !pkg.main) {
    pkg.main = './src/index.ts';
    changed = true;
  }
  if (typeof pkg.types !== 'string' || !pkg.types) {
    pkg.types = './src/index.ts';
    changed = true;
  }
  if (!pkg.exports || typeof pkg.exports !== 'object' || Array.isArray(pkg.exports)) {
    pkg.exports = {
      '.': {
        types: pkg.types,
        import: pkg.main,
      },
    };
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, indent)}\n`, 'utf8');
  }
  return changed;
}

function ensureRootWorkspaceContainsPackage(workspaceRoot: string, targetPkgDir: string): boolean {
  const rootPkgPath = path.join(workspaceRoot, 'package.json');
  if (!fs.existsSync(rootPkgPath)) return false;

  const relPkg = path.relative(workspaceRoot, targetPkgDir).replace(/\\/g, '/');
  const firstSlash = relPkg.indexOf('/');
  if (firstSlash <= 0) return false;
  const glob = `${relPkg.slice(0, firstSlash)}/*`;

  const raw = fs.readFileSync(rootPkgPath, 'utf8');
  const indent = detectIndent(raw);
  const pkg = JSON.parse(raw) as Record<string, unknown>;
  const workspaces = Array.isArray(pkg.workspaces)
    ? pkg.workspaces.filter((w): w is string => typeof w === 'string')
    : [];

  if (workspaces.includes(glob)) return false;
  pkg.workspaces = [...workspaces, glob];
  fs.writeFileSync(rootPkgPath, `${JSON.stringify(pkg, null, indent)}\n`, 'utf8');
  return true;
}

/**
 * Discreetly verifies & repairs everything required for cross-package Lit component recognition:
 * 1. Target package re-exports the component in `src/index.ts`
 * 2. Target package `package.json` exposes `main`/`types`/`exports`
 * 3. Root `package.json` `workspaces` includes the target container glob
 * 4. Consumer package `package.json` lists the target dependency
 * 5. Checks whether `node_modules/<targetPkgName>` symlink is valid (determines if `install` is needed)
 */
export function ensureCrossPackageReferenceHealth(opts: {
  workspaceRoot: string;
  consumerPkgDir: string;
  targetPkgName: string;
  targetPkgDir?: string;
  versionSpec: string;
  componentRelFromSrc?: string;
  forceInstallIfUnresolved?: boolean;
}): HealthRepairResult {
  const actions: string[] = [];

  const targetEntryUpdated = opts.targetPkgDir
    ? ensureTargetComponentExported(opts.targetPkgDir, opts.componentRelFromSrc)
    : false;
  if (targetEntryUpdated) {
    actions.push(`re-export agregado en ${opts.targetPkgName}/src/index.ts`);
  }

  const targetPkgJsonFixed = opts.targetPkgDir
    ? ensureTargetPackageEntrypoints(opts.targetPkgDir)
    : false;
  if (targetPkgJsonFixed) {
    actions.push(`main/types/exports normalizados en ${opts.targetPkgName}/package.json`);
  }

  const rootWorkspacesUpdated = opts.targetPkgDir
    ? ensureRootWorkspaceContainsPackage(opts.workspaceRoot, opts.targetPkgDir)
    : false;
  if (rootWorkspacesUpdated) {
    actions.push('workspaces actualizado en package.json raíz');
  }

  const consumerAdd = addDependencyToPackageJson(
    opts.consumerPkgDir,
    opts.targetPkgName,
    opts.versionSpec
  );
  if (consumerAdd.changed) {
    actions.push(`dependencia ${opts.targetPkgName} agregada a package.json`);
  }

  const symlinkValidBefore = opts.targetPkgDir
    ? isWorkspacePackageLinked(
        opts.workspaceRoot,
        opts.targetPkgName,
        opts.targetPkgDir,
        opts.consumerPkgDir
      )
    : true;

  // In Nx / npm / bun workspaces, sibling packages under `packages/*` are already symlinked
  // at `node_modules/<targetPkgName>`. Avoid running a full `npm install` when the symlink
  // already exists (which is slow and makes npm prune untracked dirs like `node_modules/@api`).
  const needsInstall =
    rootWorkspacesUpdated ||
    !symlinkValidBefore ||
    (!opts.targetPkgDir && consumerAdd.changed) ||
    Boolean(opts.forceInstallIfUnresolved);

  return {
    consumerPkgChanged: consumerAdd.changed,
    targetEntryUpdated,
    targetPkgJsonFixed,
    rootWorkspacesUpdated,
    symlinkValidBefore,
    needsInstall,
    actions,
  };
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
  const bin = isWin ? (pm === 'bun' ? 'bun.exe' : `${pm}.cmd`) : pm;
  const args = ['install'];
  const command = `${pm} ${args.join(' ')}`;

  const promise = new Promise<InstallRunResult>((resolve) => {
    const invocation = needsWindowsCmdShell(bin)
      ? buildWindowsCmdInvocation(bin, args)
      : { command: bin, args, windowsVerbatimArguments: false };
    const child = spawn(invocation.command, invocation.args, {
      cwd: workspaceRoot,
      shell: false,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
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
