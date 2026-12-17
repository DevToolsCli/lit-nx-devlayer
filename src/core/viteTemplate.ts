import fs from 'node:fs';
import path from 'node:path';
import { renderModuleViteConfigTs } from './templates.ts';
import {
  inspectPackage,
  resolveWorkspacePackage,
  transformViteConfigForMode,
} from './tsconfigDoctor.ts';
import {
  CliError,
  EXIT_USAGE,
  type LitNxConfig,
  type PackageMode,
  type ScaffoldFileResult,
  type WorkspaceContext,
  type WorkspacePackage,
} from './types.ts';

export const DEFAULT_VITE_TEMPLATE_FILE = 'vite.template.ts';

export interface ViteTemplateInfo {
  exists: boolean;
  filePath: string;
  relativePath: string;
  content: string | null;
}

export interface ViteTemplatePackageStatus {
  packageName: string;
  folderName: string;
  relativePath: string;
  absPath: string;
  mode: PackageMode;
  status: 'synced' | 'outdated' | 'missing';
}

export interface ViteTemplateSyncReport {
  workspaceRoot: string;
  templateExists: boolean;
  templatePath: string;
  templateRelativePath: string;
  packages: ViteTemplatePackageStatus[];
  syncedCount: number;
  outdatedCount: number;
  missingCount: number;
}

export interface SyncViteTemplateResult {
  templatePath: string;
  templateRelativePath: string;
  files: ScaffoldFileResult[];
  updatedCount: number;
  createdCount: number;
  skippedCount: number;
}

export interface InitViteTemplateResult {
  filePath: string;
  relativePath: string;
  action: 'created' | 'updated';
  sourcePackage: string | null;
}

export function getViteTemplatePath(workspaceRoot: string, config?: Pick<LitNxConfig, 'viteTemplate'>): string {
  const rel = config?.viteTemplate?.trim() || DEFAULT_VITE_TEMPLATE_FILE;
  return path.resolve(workspaceRoot, rel);
}

export function readViteTemplate(
  workspaceRoot: string | null,
  config?: Pick<LitNxConfig, 'viteTemplate'>
): ViteTemplateInfo {
  const rel = config?.viteTemplate?.trim() || DEFAULT_VITE_TEMPLATE_FILE;
  if (!workspaceRoot) {
    return { exists: false, filePath: rel, relativePath: rel, content: null };
  }
  const filePath = path.resolve(workspaceRoot, rel);
  const relativePath = path.relative(workspaceRoot, filePath).replace(/\\/g, '/');
  if (!fs.existsSync(filePath)) {
    return { exists: false, filePath, relativePath, content: null };
  }
  return {
    exists: true,
    filePath,
    relativePath,
    content: fs.readFileSync(filePath, 'utf8'),
  };
}

export function renderModuleViteConfigWithTemplate(opts: {
  workspaceRoot: string | null;
  config?: Pick<LitNxConfig, 'viteTemplate'>;
  mode: PackageMode;
}): {
  content: string;
  source: 'template' | 'default';
  templateRelativePath: string | null;
} {
  const tpl = readViteTemplate(opts.workspaceRoot, opts.config);
  if (tpl.exists && tpl.content !== null) {
    const content =
      opts.mode === 'external'
        ? transformViteConfigForMode(tpl.content, 'external')
        : tpl.content;
    return {
      content,
      source: 'template',
      templateRelativePath: tpl.relativePath,
    };
  }
  return {
    content: renderModuleViteConfigTs(opts.mode),
    source: 'default',
    templateRelativePath: null,
  };
}

function isInAppsDir(pkg: WorkspacePackage, appsDir: string): boolean {
  const cleanApps = appsDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanApps) return false;
  return pkg.relativePath === cleanApps || pkg.relativePath.startsWith(`${cleanApps}/`);
}

function selectTargetPackages(
  ctx: WorkspaceContext,
  opts: { packageSelectors?: string[]; includeApps?: boolean }
): WorkspacePackage[] {
  if (opts.packageSelectors && opts.packageSelectors.length > 0) {
    const selected: WorkspacePackage[] = [];
    const seen = new Set<string>();
    for (const sel of opts.packageSelectors) {
      const pkg = resolveWorkspacePackage(ctx, sel);
      if (!seen.has(pkg.absPath)) {
        seen.add(pkg.absPath);
        selected.push(pkg);
      }
    }
    return selected;
  }

  return ctx.packages.filter((pkg) => opts.includeApps || !isInAppsDir(pkg, ctx.config.appsDir));
}

export function inspectViteTemplateSync(
  ctx: WorkspaceContext,
  opts: { includeApps?: boolean; packageSelectors?: string[] } = {}
): ViteTemplateSyncReport {
  if (!ctx.workspaceRoot) {
    throw new CliError('No se detectó un workspace Nx en el directorio actual.', {
      code: 'WORKSPACE_NOT_FOUND',
      exitCode: EXIT_USAGE,
    });
  }

  const workspaceRoot = ctx.workspaceRoot;
  const tpl = readViteTemplate(workspaceRoot, ctx.config);
  const targets = selectTargetPackages(ctx, opts);

  const packages: ViteTemplatePackageStatus[] = targets.map((pkg) => {
    const inspected = inspectPackage(
      workspaceRoot,
      pkg.absPath,
      pkg.name,
      pkg.folderName,
      ctx.config.scope
    );
    const mode = inspected.inferredMode;
    const vitePath = path.join(pkg.absPath, 'vite.config.ts');

    let status: 'synced' | 'outdated' | 'missing' = 'missing';
    if (!fs.existsSync(vitePath)) {
      status = 'missing';
    } else if (!tpl.exists || tpl.content === null) {
      status = 'synced';
    } else {
      const expected =
        mode === 'external'
          ? transformViteConfigForMode(tpl.content, 'external')
          : tpl.content;
      const current = fs.readFileSync(vitePath, 'utf8');
      status = current === expected ? 'synced' : 'outdated';
    }

    return {
      packageName: pkg.name,
      folderName: pkg.folderName,
      relativePath: pkg.relativePath,
      absPath: pkg.absPath,
      mode,
      status,
    };
  });

  return {
    workspaceRoot,
    templateExists: tpl.exists,
    templatePath: tpl.filePath,
    templateRelativePath: tpl.relativePath,
    packages,
    syncedCount: packages.filter((p) => p.status === 'synced').length,
    outdatedCount: packages.filter((p) => p.status === 'outdated').length,
    missingCount: packages.filter((p) => p.status === 'missing').length,
  };
}

export function initViteTemplate(opts: {
  ctx: WorkspaceContext;
  fromPackage?: string;
  force?: boolean;
}): InitViteTemplateResult {
  if (!opts.ctx.workspaceRoot) {
    throw new CliError('No se detectó un workspace Nx en el directorio actual.', {
      code: 'WORKSPACE_NOT_FOUND',
      exitCode: EXIT_USAGE,
    });
  }

  const workspaceRoot = opts.ctx.workspaceRoot;
  const tplPath = getViteTemplatePath(workspaceRoot, opts.ctx.config);
  const relPath = path.relative(workspaceRoot, tplPath).replace(/\\/g, '/');
  const existed = fs.existsSync(tplPath);

  if (existed && !opts.force) {
    throw new CliError(
      `Ya existe ${relPath} en el workspace. Usa --force para sobrescribirlo.`,
      { code: 'VITE_TEMPLATE_EXISTS' }
    );
  }

  let content: string;
  let sourcePackage: string | null = null;

  if (opts.fromPackage?.trim()) {
    const pkg = resolveWorkspacePackage(opts.ctx, opts.fromPackage);
    const srcVite = path.join(pkg.absPath, 'vite.config.ts');
    if (!fs.existsSync(srcVite)) {
      throw new CliError(`El paquete ${pkg.name} no tiene vite.config.ts para copiar.`, {
        code: 'VITE_CONFIG_NOT_FOUND',
      });
    }
    // Strip build.lib if copying from an external library so base template works for both modes
    content = transformViteConfigForMode(fs.readFileSync(srcVite, 'utf8'), 'internal');
    sourcePackage = pkg.name;
  } else {
    content = renderModuleViteConfigTs('internal');
  }

  fs.mkdirSync(path.dirname(tplPath), { recursive: true });
  fs.writeFileSync(tplPath, content, 'utf8');

  return {
    filePath: tplPath,
    relativePath: relPath,
    action: existed ? 'updated' : 'created',
    sourcePackage,
  };
}

export function syncViteTemplate(opts: {
  ctx: WorkspaceContext;
  packageSelectors?: string[];
  includeApps?: boolean;
}): SyncViteTemplateResult {
  if (!opts.ctx.workspaceRoot) {
    throw new CliError('No se detectó un workspace Nx en el directorio actual.', {
      code: 'WORKSPACE_NOT_FOUND',
      exitCode: EXIT_USAGE,
    });
  }

  const workspaceRoot = opts.ctx.workspaceRoot;
  const tpl = readViteTemplate(workspaceRoot, opts.ctx.config);
  if (!tpl.exists || tpl.content === null) {
    throw new CliError(
      `No existe ${tpl.relativePath} en la raíz del workspace. Créalo primero con "lit-nx vite-template init".`,
      { code: 'VITE_TEMPLATE_NOT_FOUND' }
    );
  }

  const targets = selectTargetPackages(opts.ctx, {
    packageSelectors: opts.packageSelectors,
    includeApps: opts.includeApps,
  });

  const files: ScaffoldFileResult[] = [];
  for (const pkg of targets) {
    const inspected = inspectPackage(
      workspaceRoot,
      pkg.absPath,
      pkg.name,
      pkg.folderName,
      opts.ctx.config.scope
    );
    const expected =
      inspected.inferredMode === 'external'
        ? transformViteConfigForMode(tpl.content, 'external')
        : tpl.content;

    const vitePath = path.join(pkg.absPath, 'vite.config.ts');
    const rel = path.relative(workspaceRoot, vitePath).replace(/\\/g, '/');
    const existed = fs.existsSync(vitePath);

    if (existed && fs.readFileSync(vitePath, 'utf8') === expected) {
      files.push({ relativePath: rel, absPath: vitePath, action: 'skipped' });
      continue;
    }

    fs.mkdirSync(path.dirname(vitePath), { recursive: true });
    fs.writeFileSync(vitePath, expected, 'utf8');
    files.push({ relativePath: rel, absPath: vitePath, action: existed ? 'updated' : 'created' });
  }

  return {
    templatePath: tpl.filePath,
    templateRelativePath: tpl.relativePath,
    files,
    updatedCount: files.filter((f) => f.action === 'updated').length,
    createdCount: files.filter((f) => f.action === 'created').length,
    skippedCount: files.filter((f) => f.action === 'skipped').length,
  };
}
