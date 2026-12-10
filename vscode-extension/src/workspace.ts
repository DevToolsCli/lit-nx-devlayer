import fs from 'node:fs';
import path from 'node:path';

export interface WorkspacePackageInfo {
  name: string;
  folderName: string;
  relativePath: string;
  absPath: string;
  description: string;
  entryPoint: string | null;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  internalDeps: string[];
  dependents: string[];
}

export interface WorkspaceIndex {
  workspaceRoot: string;
  workspaceName: string;
  scope: string;
  packagesDir: string;
  appsDir: string;
  packages: WorkspacePackageInfo[];
  cycles: string[][];
}

export interface ImportContextMatch {
  typed: string;
  startCol: number;
  quote: '"' | "'";
}

export interface DocumentImportSpecifier {
  specifier: string;
  line: number;
  startCol: number;
  endCol: number;
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function findWorkspaceRoot(startDir: string): string | null {
  let current = path.resolve(startDir);
  for (;;) {
    if (
      fs.existsSync(path.join(current, 'nx.json')) ||
      fs.existsSync(path.join(current, 'nx-lit.json'))
    ) {
      return current;
    }
    const pkg = readJsonSafe(path.join(current, 'package.json'));
    if (pkg && (Array.isArray(pkg.workspaces) || pkg['nx-lit'] !== undefined)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function readConfigMeta(workspaceRoot: string): {
  scope: string;
  packagesDir: string;
  appsDir: string;
} {
  const fileCfg = readJsonSafe(path.join(workspaceRoot, 'nx-lit.json'));
  const rootPkg = readJsonSafe(path.join(workspaceRoot, 'package.json'));
  const pkgCfg =
    rootPkg && typeof rootPkg['nx-lit'] === 'object' && rootPkg['nx-lit'] !== null
      ? (rootPkg['nx-lit'] as Record<string, unknown>)
      : null;

  const active = fileCfg ?? pkgCfg ?? {};
  let scope = typeof active.scope === 'string' && active.scope ? active.scope : '';
  if (!scope && typeof rootPkg?.name === 'string' && rootPkg.name.startsWith('@') && rootPkg.name.includes('/')) {
    scope = rootPkg.name.slice(0, rootPkg.name.indexOf('/'));
  }

  return {
    scope: scope || '@org',
    packagesDir: typeof active.packagesDir === 'string' && active.packagesDir ? active.packagesDir : 'packages',
    appsDir: typeof active.appsDir === 'string' && active.appsDir ? active.appsDir : 'apps',
  };
}

function detectCycles(packages: WorkspacePackageInfo[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const pkg of packages) {
    adj.set(pkg.name, pkg.internalDeps);
  }

  const visited = new Set<string>();
  const stack = new Set<string>();
  const pathStack: string[] = [];
  const cycles: string[][] = [];
  const seenKeys = new Set<string>();

  const dfs = (node: string) => {
    visited.add(node);
    stack.add(node);
    pathStack.push(node);

    for (const next of adj.get(node) ?? []) {
      if (!visited.has(next)) {
        dfs(next);
      } else if (stack.has(next)) {
        const idx = pathStack.indexOf(next);
        if (idx >= 0) {
          const cycle = [...pathStack.slice(idx), next];
          const canonical = [...cycle.slice(0, -1)].sort().join('|');
          if (!seenKeys.has(canonical)) {
            seenKeys.add(canonical);
            cycles.push(cycle);
          }
        }
      }
    }

    pathStack.pop();
    stack.delete(node);
  };

  for (const pkg of packages) {
    if (!visited.has(pkg.name)) dfs(pkg.name);
  }

  return cycles;
}

export function scanWorkspace(startDir: string): WorkspaceIndex | null {
  const workspaceRoot = findWorkspaceRoot(startDir);
  if (!workspaceRoot) return null;

  const rootPkg = readJsonSafe(path.join(workspaceRoot, 'package.json'));
  const workspaceName =
    (typeof rootPkg?.name === 'string' && rootPkg.name) || path.basename(workspaceRoot);
  const meta = readConfigMeta(workspaceRoot);

  const bases = new Set<string>([meta.packagesDir, meta.appsDir]);
  if (Array.isArray(rootPkg?.workspaces)) {
    for (const entry of rootPkg.workspaces) {
      if (typeof entry !== 'string') continue;
      const cleaned = entry.replace(/\/\*+$/, '').replace(/\/+$/, '');
      if (cleaned) bases.add(cleaned);
    }
  }

  const packages: WorkspacePackageInfo[] = [];
  const seenPaths = new Set<string>();

  for (const base of bases) {
    const container = path.join(workspaceRoot, base);
    if (!fs.existsSync(container)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(container, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') {
        continue;
      }
      const absPath = path.join(container, entry.name);
      if (seenPaths.has(absPath)) continue;
      const pkg = readJsonSafe(path.join(absPath, 'package.json'));
      if (!pkg) continue;

      seenPaths.add(absPath);
      const name = typeof pkg.name === 'string' && pkg.name ? pkg.name : entry.name;
      const description = typeof pkg.description === 'string' ? pkg.description : '';
      const scripts =
        pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)
          ? (pkg.scripts as Record<string, string>)
          : {};
      const dependencies =
        pkg.dependencies && typeof pkg.dependencies === 'object' && !Array.isArray(pkg.dependencies)
          ? (pkg.dependencies as Record<string, string>)
          : {};
      const devDependencies =
        pkg.devDependencies && typeof pkg.devDependencies === 'object' && !Array.isArray(pkg.devDependencies)
          ? (pkg.devDependencies as Record<string, string>)
          : {};
      const peerDependencies =
        pkg.peerDependencies && typeof pkg.peerDependencies === 'object' && !Array.isArray(pkg.peerDependencies)
          ? (pkg.peerDependencies as Record<string, string>)
          : {};

      const candidateEntry =
        typeof pkg.main === 'string' && fs.existsSync(path.join(absPath, pkg.main))
          ? path.join(absPath, pkg.main)
          : fs.existsSync(path.join(absPath, 'src', 'index.ts'))
            ? path.join(absPath, 'src', 'index.ts')
            : null;

      packages.push({
        name,
        folderName: entry.name,
        relativePath: path.relative(workspaceRoot, absPath).replace(/\\/g, '/'),
        absPath,
        description,
        entryPoint: candidateEntry,
        scripts,
        dependencies,
        devDependencies,
        peerDependencies,
        internalDeps: [],
        dependents: [],
      });
    }
  }

  const byName = new Map<string, WorkspacePackageInfo>();
  for (const pkg of packages) {
    byName.set(pkg.name, pkg);
  }

  for (const pkg of packages) {
    const allDepNames = new Set([
      ...Object.keys(pkg.dependencies),
      ...Object.keys(pkg.devDependencies),
      ...Object.keys(pkg.peerDependencies),
    ]);
    pkg.internalDeps = Array.from(allDepNames)
      .filter((dep) => byName.has(dep) && dep !== pkg.name)
      .sort();

    for (const dep of pkg.internalDeps) {
      byName.get(dep)?.dependents.push(pkg.name);
    }
  }

  for (const pkg of packages) {
    pkg.dependents.sort();
  }
  packages.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  return {
    workspaceRoot,
    workspaceName,
    scope: meta.scope,
    packagesDir: meta.packagesDir,
    appsDir: meta.appsDir,
    packages,
    cycles: detectCycles(packages),
  };
}

export function findContainingPackage(
  index: WorkspaceIndex,
  filePath: string
): WorkspacePackageInfo | null {
  const abs = path.resolve(filePath);
  for (const pkg of index.packages) {
    const rel = path.relative(pkg.absPath, abs);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      return pkg;
    }
  }
  return null;
}

export function hasDeclaredDependency(pkg: WorkspacePackageInfo, targetPkgName: string): boolean {
  return (
    targetPkgName in pkg.dependencies ||
    targetPkgName in pkg.devDependencies ||
    targetPkgName in pkg.peerDependencies
  );
}

export function detectPackageManager(
  workspaceRoot: string,
  configured: 'auto' | 'npm' | 'bun' | 'pnpm' = 'auto'
): 'npm' | 'bun' | 'pnpm' {
  if (configured !== 'auto') return configured;
  if (fs.existsSync(path.join(workspaceRoot, 'pnpm-lock.yaml'))) return 'pnpm';
  if (
    fs.existsSync(path.join(workspaceRoot, 'bun.lock')) ||
    fs.existsSync(path.join(workspaceRoot, 'bun.lockb'))
  ) {
    return 'bun';
  }
  return 'npm';
}

export function getDependencyVersionSpec(pm: 'npm' | 'bun' | 'pnpm'): string {
  return pm === 'pnpm' || pm === 'bun' ? 'workspace:*' : '*';
}

const IMPORT_PATTERNS: RegExp[] = [
  /\b(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s*(["'])([^"']*)$/,
  /\bimport\s*(["'])([^"']*)$/,
  /\bimport\s*\(\s*(["'])([^"']*)$/,
];

export function detectImportContext(linePrefix: string): ImportContextMatch | null {
  for (const regex of IMPORT_PATTERNS) {
    const match = regex.exec(linePrefix);
    if (match) {
      const quote = match[1] as '"' | "'";
      const typed = match[2] ?? '';
      const startCol = linePrefix.length - typed.length;
      return { typed, startCol, quote };
    }
  }
  return null;
}

export const VALID_COMPONENT_TAG_REGEX = /^[a-z][a-z0-9]*-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface ExplorerTargetClassification {
  kind: 'module-container' | 'package-root' | 'component-dir' | 'outside';
  workspaceRoot: string;
  targetParentDir?: string;
  packageInfo?: WorkspacePackageInfo;
  componentDir?: string;
}

export interface AutoComponentFolderEvaluation {
  eligible: boolean;
  reason?: string;
  tag?: string;
  targetDir?: string;
  packageInfo?: WorkspacePackageInfo;
}

export function classifyExplorerTarget(
  index: WorkspaceIndex,
  fsPath: string
): ExplorerTargetClassification {
  const abs = path.resolve(fsPath);
  const relFromRoot = path.relative(index.workspaceRoot, abs);
  if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    return { kind: 'outside', workspaceRoot: index.workspaceRoot };
  }

  const pkg = findContainingPackage(index, abs);
  if (pkg) {
    const srcDir = path.join(pkg.absPath, 'src');
    const relFromSrc = path.relative(srcDir, abs);
    const isInsideSrc =
      relFromSrc === '' || (!relFromSrc.startsWith('..') && !path.isAbsolute(relFromSrc));
    if (isInsideSrc) {
      return {
        kind: 'component-dir',
        workspaceRoot: index.workspaceRoot,
        packageInfo: pkg,
        componentDir: abs,
      };
    }
    return {
      kind: 'package-root',
      workspaceRoot: index.workspaceRoot,
      packageInfo: pkg,
      componentDir: srcDir,
    };
  }

  const normalizedRel = relFromRoot.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const targetParentDir = normalizedRel || index.packagesDir;
  return {
    kind: 'module-container',
    workspaceRoot: index.workspaceRoot,
    targetParentDir,
  };
}

/**
 * Checks whether a newly created folder qualifies for automatic Lit component triplet scaffolding:
 * - Exists and is an empty directory
 * - Lives strictly inside `<package>/src/` (not `src/` itself, not `node_modules` or `dist`)
 * - Folder basename is a valid custom-element tag with at least one hyphen (e.g. `ui-card`)
 */
export function evaluateAutoComponentFolder(
  index: WorkspaceIndex,
  folderPath: string
): AutoComponentFolderEvaluation {
  const abs = path.resolve(folderPath);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch {
    return { eligible: false, reason: 'not-found' };
  }
  if (!stat.isDirectory()) {
    return { eligible: false, reason: 'not-directory' };
  }

  const folderName = path.basename(abs);
  if (!VALID_COMPONENT_TAG_REGEX.test(folderName)) {
    return { eligible: false, reason: 'invalid-tag' };
  }

  const pkg = findContainingPackage(index, abs);
  if (!pkg) {
    return { eligible: false, reason: 'outside-package' };
  }

  const srcDir = path.join(pkg.absPath, 'src');
  const relFromSrc = path.relative(srcDir, abs);
  if (!relFromSrc || relFromSrc.startsWith('..') || path.isAbsolute(relFromSrc)) {
    return { eligible: false, reason: 'outside-src' };
  }

  const segments = relFromSrc.split(path.sep);
  if (segments.some((s) => s === 'node_modules' || s === 'dist' || s.startsWith('.'))) {
    return { eligible: false, reason: 'ignored-segment' };
  }

  try {
    if (fs.readdirSync(abs).length > 0) {
      return { eligible: false, reason: 'not-empty' };
    }
  } catch {
    return { eligible: false, reason: 'unreadable' };
  }

  return {
    eligible: true,
    tag: folderName,
    targetDir: abs,
    packageInfo: pkg,
  };
}

export function extractImportedSpecifiers(documentText: string): DocumentImportSpecifier[] {
  const results: DocumentImportSpecifier[] = [];
  const lines = documentText.split(/\r?\n/);
  const lineRegex =
    /(?:\b(?:import|export)\s+(?:type\s+)?[^;]*?\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])([^"']+)\1/g;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    lineRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = lineRegex.exec(line)) !== null) {
      const specifier = match[2];
      const full = match[0];
      const quoteOffset = full.lastIndexOf(match[1], full.length - 2);
      const startCol = match.index + quoteOffset + 1;
      const endCol = startCol + specifier.length;
      results.push({ specifier, line: lineIdx, startCol, endCol });
    }
  }

  return results;
}
