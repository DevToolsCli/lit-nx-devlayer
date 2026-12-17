import fs from 'node:fs';
import path from 'node:path';
import { detectPackageModeQuick } from './tsconfigDoctor.ts';
import {
  CliError,
  type ConfigSource,
  type LitNxConfig,
  type ModulePrefixOption,
  type PartialLitNxConfig,
  type WorkspaceContext,
  type WorkspacePackage,
} from './types.ts';

export const CONFIG_FILE_NAME = 'nx-lit.json';
export const PACKAGE_JSON_CONFIG_KEY = 'nx-lit';

export const DEFAULT_MODULE_PREFIXES: ModulePrefixOption[] = [
  { key: 'page', prefix: 'page-', label: 'page-<nombre>', description: 'Página o vista principal' },
  { key: 'module', prefix: 'module-', label: 'module-<nombre>', description: 'Módulo funcional reutilizable' },
  { key: 'api', prefix: 'api-', label: 'api-<nombre>', description: 'Capa o cliente de integración API' },
  { key: 'component', prefix: 'component-', label: 'component-<nombre>', description: 'Componente UI independiente' },
  { key: 'custom', prefix: '', label: '<nombre libre>', description: 'Sin prefijo fijo' },
];

export const DEFAULT_CONFIG: LitNxConfig = {
  scope: '@org',
  packagesDir: 'packages',
  appsDir: 'apps',
  viteTemplate: 'vite.template.ts',
  modulePrefixes: DEFAULT_MODULE_PREFIXES,
  component: {
    defaultDir: 'src',
    styleImportSuffix: '?inline',
    idMode: 'on-collision',
    idLength: 2,
  },
  skills: {
    baseUrl: 'https://devtoolscli.github.io/lit-nx-devlayer/skills',
    targetDir: '.agents/skills',
  },
  hierarchyIds: {},
};

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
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
    const hasNxJson = fs.existsSync(path.join(current, 'nx.json'));
    const hasConfigFile = fs.existsSync(path.join(current, CONFIG_FILE_NAME));
    if (hasNxJson || hasConfigFile) {
      return current;
    }

    const pkg = readJsonSafe(path.join(current, 'package.json'));
    if (pkg && (Array.isArray(pkg.workspaces) || pkg[PACKAGE_JSON_CONFIG_KEY] !== undefined)) {
      return current;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

function inferScopeFromWorkspace(workspaceRoot: string | null): string {
  if (!workspaceRoot) return DEFAULT_CONFIG.scope;
  const rootPkg = readJsonSafe(path.join(workspaceRoot, 'package.json'));
  const rootName = typeof rootPkg?.name === 'string' ? rootPkg.name : '';
  if (rootName.startsWith('@') && rootName.includes('/')) {
    return rootName.slice(0, rootName.indexOf('/'));
  }

  for (const dirName of ['packages', 'apps']) {
    const container = path.join(workspaceRoot, dirName);
    if (!fs.existsSync(container)) continue;
    try {
      for (const entry of fs.readdirSync(container, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const pkg = readJsonSafe(path.join(container, entry.name, 'package.json'));
        const name = typeof pkg?.name === 'string' ? pkg.name : '';
        if (name.startsWith('@') && name.includes('/')) {
          return name.slice(0, name.indexOf('/'));
        }
      }
    } catch {
      // ignore unreadable directories
    }
  }

  return DEFAULT_CONFIG.scope;
}

export function mergeConfig(partial: PartialLitNxConfig, fallbackScope = DEFAULT_CONFIG.scope): LitNxConfig {
  const prefixes =
    Array.isArray(partial.modulePrefixes) && partial.modulePrefixes.length > 0
      ? partial.modulePrefixes
      : DEFAULT_MODULE_PREFIXES;

  return {
    scope: partial.scope?.trim() || fallbackScope,
    packagesDir: partial.packagesDir?.trim() || DEFAULT_CONFIG.packagesDir,
    appsDir: partial.appsDir?.trim() || DEFAULT_CONFIG.appsDir,
    viteTemplate: partial.viteTemplate?.trim() || DEFAULT_CONFIG.viteTemplate,
    modulePrefixes: prefixes.map((p) => ({
      key: p.key,
      prefix: p.prefix,
      label: p.label || (p.prefix ? `${p.prefix}<nombre>` : '<nombre libre>'),
      description: p.description || '',
    })),
    component: {
      defaultDir: partial.component?.defaultDir?.trim() || DEFAULT_CONFIG.component.defaultDir,
      styleImportSuffix:
        partial.component?.styleImportSuffix ?? DEFAULT_CONFIG.component.styleImportSuffix,
      idMode:
        partial.component?.idMode === 'always' ||
        partial.component?.idMode === 'on-collision' ||
        partial.component?.idMode === 'off'
          ? partial.component.idMode
          : DEFAULT_CONFIG.component.idMode,
      idLength:
        typeof partial.component?.idLength === 'number' && partial.component.idLength >= 2
          ? Math.floor(partial.component.idLength)
          : DEFAULT_CONFIG.component.idLength,
    },
    skills: {
      baseUrl: partial.skills?.baseUrl?.trim() || DEFAULT_CONFIG.skills.baseUrl,
      targetDir: partial.skills?.targetDir?.trim() || DEFAULT_CONFIG.skills.targetDir,
    },
    hierarchyIds:
      partial.hierarchyIds &&
      typeof partial.hierarchyIds === 'object' &&
      !Array.isArray(partial.hierarchyIds)
        ? { ...partial.hierarchyIds }
        : {},
  };
}

export function loadWorkspaceConfig(workspaceRoot: string | null): {
  config: LitNxConfig;
  configSource: ConfigSource;
  configPath: string | null;
} {
  const inferredScope = inferScopeFromWorkspace(workspaceRoot);

  if (!workspaceRoot) {
    return {
      config: mergeConfig({}, inferredScope),
      configSource: 'defaults',
      configPath: null,
    };
  }

  const configFile = path.join(workspaceRoot, CONFIG_FILE_NAME);
  if (fs.existsSync(configFile)) {
    const raw = fs.readFileSync(configFile, 'utf8');
    let parsed: PartialLitNxConfig;
    try {
      parsed = JSON.parse(raw) as PartialLitNxConfig;
    } catch (err) {
      throw new CliError(`No se pudo parsear ${CONFIG_FILE_NAME}: ${(err as Error).message}`, {
        code: 'INVALID_CONFIG',
      });
    }
    return {
      config: mergeConfig(parsed, inferredScope),
      configSource: 'nx-lit.json',
      configPath: configFile,
    };
  }

  const rootPkgPath = path.join(workspaceRoot, 'package.json');
  const rootPkg = readJsonSafe(rootPkgPath);
  const embedded = rootPkg?.[PACKAGE_JSON_CONFIG_KEY] ?? rootPkg?.litNx;
  if (embedded && typeof embedded === 'object' && !Array.isArray(embedded)) {
    return {
      config: mergeConfig(embedded as PartialLitNxConfig, inferredScope),
      configSource: 'package.json',
      configPath: rootPkgPath,
    };
  }

  return {
    config: mergeConfig({}, inferredScope),
    configSource: 'defaults',
    configPath: null,
  };
}

export function saveWorkspaceConfig(
  workspaceRoot: string,
  partial: PartialLitNxConfig,
  target: 'file' | 'package'
): { target: 'file' | 'package'; path: string; config: LitNxConfig } {
  const inferredScope = inferScopeFromWorkspace(workspaceRoot);
  const merged = mergeConfig(partial, inferredScope);

  if (target === 'file') {
    const filePath = path.join(workspaceRoot, CONFIG_FILE_NAME);
    fs.writeFileSync(filePath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
    return { target, path: filePath, config: merged };
  }

  const pkgPath = path.join(workspaceRoot, 'package.json');
  const existingPkg = readJsonSafe(pkgPath);
  if (!existingPkg) {
    throw new CliError(`No se encontró package.json en ${workspaceRoot} para guardar la configuración.`, {
      code: 'PACKAGE_JSON_NOT_FOUND',
    });
  }

  existingPkg[PACKAGE_JSON_CONFIG_KEY] = {
    scope: merged.scope,
    packagesDir: merged.packagesDir,
    appsDir: merged.appsDir,
    ...(merged.viteTemplate !== DEFAULT_CONFIG.viteTemplate
      ? { viteTemplate: merged.viteTemplate }
      : {}),
    ...(merged.component.idMode !== DEFAULT_CONFIG.component.idMode ||
    merged.component.idLength !== DEFAULT_CONFIG.component.idLength
      ? {
          component: {
            idMode: merged.component.idMode,
            idLength: merged.component.idLength,
          },
        }
      : {}),
    skills: merged.skills,
    ...(Object.keys(merged.hierarchyIds).length > 0
      ? { hierarchyIds: merged.hierarchyIds }
      : {}),
  };
  fs.writeFileSync(pkgPath, `${JSON.stringify(existingPkg, null, 2)}\n`, 'utf8');
  return { target, path: pkgPath, config: merged };
}

function collectWorkspaceBases(workspaceRoot: string, config: LitNxConfig): string[] {
  const bases = new Set<string>([config.packagesDir, config.appsDir]);
  const rootPkg = readJsonSafe(path.join(workspaceRoot, 'package.json'));
  const workspaces = Array.isArray(rootPkg?.workspaces) ? rootPkg.workspaces : [];
  for (const entry of workspaces) {
    if (typeof entry !== 'string') continue;
    const cleaned = entry.replace(/\/\*+$/, '').replace(/\/+$/, '');
    if (cleaned) bases.add(cleaned);
  }
  return Array.from(bases);
}

export function discoverWorkspacePackages(workspaceRoot: string, config: LitNxConfig): WorkspacePackage[] {
  const bases = collectWorkspaceBases(workspaceRoot, config);
  const rawPackages: Array<{
    name: string;
    folderName: string;
    relativePath: string;
    absPath: string;
    description: string;
    scripts: Record<string, string>;
    allDeps: string[];
  }> = [];
  const seenPaths = new Set<string>();

  for (const base of bases) {
    const containerDir = path.join(workspaceRoot, base);
    if (!fs.existsSync(containerDir)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(containerDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const absPath = path.join(containerDir, entry.name);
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
      const depsObj = {
        ...((pkg.dependencies as Record<string, string> | undefined) ?? {}),
        ...((pkg.devDependencies as Record<string, string> | undefined) ?? {}),
        ...((pkg.peerDependencies as Record<string, string> | undefined) ?? {}),
      };

      rawPackages.push({
        name,
        folderName: entry.name,
        relativePath: path.relative(workspaceRoot, absPath).replace(/\\/g, '/'),
        absPath,
        description,
        scripts,
        allDeps: Object.keys(depsObj),
      });
    }
  }

  const internalNames = new Set(rawPackages.map((p) => p.name));
  return rawPackages
    .map((p) => ({
      name: p.name,
      folderName: p.folderName,
      relativePath: p.relativePath,
      absPath: p.absPath,
      description: p.description,
      mode: detectPackageModeQuick(workspaceRoot, p.absPath, p.name, p.folderName, config.scope),
      scripts: p.scripts,
      internalDeps: p.allDeps.filter((dep) => internalNames.has(dep) && dep !== p.name).sort(),
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export function resolveWorkspaceContext(startDir = process.cwd()): WorkspaceContext {
  const cwd = path.resolve(startDir);
  const workspaceRoot = findWorkspaceRoot(cwd);
  const { config, configSource, configPath } = loadWorkspaceConfig(workspaceRoot);

  if (!workspaceRoot) {
    return {
      cwd,
      workspaceRoot: null,
      workspaceName: null,
      inWorkspace: false,
      currentPackage: null,
      packages: [],
      config,
      configSource,
      configPath,
    };
  }

  const rootPkg = readJsonSafe(path.join(workspaceRoot, 'package.json'));
  const workspaceName =
    (typeof rootPkg?.name === 'string' && rootPkg.name) || path.basename(workspaceRoot);
  const packages = discoverWorkspacePackages(workspaceRoot, config);

  const currentPackage =
    packages.find((pkg) => {
      const rel = path.relative(pkg.absPath, cwd);
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    }) ?? null;

  return {
    cwd,
    workspaceRoot,
    workspaceName,
    inWorkspace: true,
    currentPackage,
    packages,
    config,
    configSource,
    configPath,
  };
}
