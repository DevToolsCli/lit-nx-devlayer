import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_FILE_NAME, mergeConfig } from './config.ts';
import { resolveHierarchicalIdTag } from './hierarchyId.ts';
import {
  deriveDefaultModuleTag,
  normalizeModuleFolderName,
  normalizeProjectName,
  normalizeScope,
  parseComponentSpec,
  type ParsedComponentSpec,
} from './naming.ts';
import {
  renderComponentLogicTs,
  renderComponentStyleCss,
  renderComponentViewTs,
  renderModuleBiomeJson,
  renderModuleGitignore,
  renderModuleIndexCss,
  renderModuleIndexHtml,
  renderModuleIndexTs,
  renderModulePackageJson,
  renderModuleTsconfigJson,
  renderModuleTsconfigLibJson,
  renderModuleViteEnvDts,
  renderRootGitignore,
  renderRootNxJson,
  renderRootPackageJson,
  renderRootTsconfigBaseJson,
  renderRootTsconfigJson,
} from './templates.ts';
import { isLitCompatibleBaseTsconfig, readTsconfigSafe } from './tsconfigDoctor.ts';
import { renderModuleViteConfigWithTemplate } from './viteTemplate.ts';
import {
  CliError,
  EXIT_USAGE,
  type LitNxConfig,
  type PackageMode,
  type ScaffoldFileResult,
  type WorkspaceContext,
} from './types.ts';

function writeFileTracked(
  baseForRel: string,
  absPath: string,
  content: string,
  force = false
): ScaffoldFileResult {
  const relativePath = path.relative(baseForRel, absPath).replace(/\\/g, '/');
  const existed = fs.existsSync(absPath);
  if (existed && !force) {
    return { relativePath, absPath, action: 'skipped' };
  }
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
  return { relativePath, absPath, action: existed ? 'updated' : 'created' };
}

function ensureWorkspaceGlob(workspaceRoot: string, targetParentDir: string): boolean {
  const pkgPath = path.join(workspaceRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;

  const cleanRel = targetParentDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleanRel || cleanRel === '.') return false;

  const glob = `${cleanRel}/*`;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    const existing = Array.isArray(pkg.workspaces)
      ? pkg.workspaces.filter((w): w is string => typeof w === 'string')
      : [];
    if (existing.includes(glob)) return false;
    pkg.workspaces = [...existing, glob];
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

export interface RegisteredComponentTag {
  tag: string;
  className: string;
  packageName: string;
  relativePath: string;
  filePath: string;
}

function walkComponentSourceFiles(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || !fs.existsSync(dir)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') {
      continue;
    }
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkComponentSourceFiles(abs, out, depth + 1);
    } else if (
      entry.isFile() &&
      /\.(?:ts|tsx|js|jsx)$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts') &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.spec.ts')
    ) {
      out.push(abs);
    }
  }
  return out;
}

export function discoverWorkspaceComponentTags(ctx: WorkspaceContext): RegisteredComponentTag[] {
  if (!ctx.workspaceRoot) return [];
  const results: RegisteredComponentTag[] = [];
  const decoratorRegex =
    /@customElement\s*\(\s*["']([a-z][a-z0-9-]*)["']\s*\)[\s\S]{0,220}?\b(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  const defineRegex =
    /customElements\.define\s*\(\s*["']([a-z][a-z0-9-]*)["']\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)/g;

  for (const pkg of ctx.packages) {
    const srcDir = path.join(pkg.absPath, ctx.config.component.defaultDir);
    const files = walkComponentSourceFiles(srcDir);
    for (const filePath of files) {
      let content: string;
      try {
        content = fs.readFileSync(filePath, 'utf8');
      } catch {
        continue;
      }
      if (!content.includes('customElement') && !content.includes('customElements.define')) {
        continue;
      }
      const relativePath = path.relative(ctx.workspaceRoot, filePath).replace(/\\/g, '/');

      decoratorRegex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = decoratorRegex.exec(content)) !== null) {
        results.push({
          tag: match[1],
          className: match[2],
          packageName: pkg.name,
          relativePath,
          filePath,
        });
      }

      defineRegex.lastIndex = 0;
      while ((match = defineRegex.exec(content)) !== null) {
        if (!results.some((r) => r.filePath === filePath && r.tag === match![1])) {
          results.push({
            tag: match[1],
            className: match[2],
            packageName: pkg.name,
            relativePath,
            filePath,
          });
        }
      }
    }
  }
  return results;
}

export interface ScaffoldComponentOptions {
  ctx: WorkspaceContext;
  name: string;
  prefix?: string;
  dir?: string;
  exportFromIndex?: boolean;
  withId?: boolean;
  autoRename?: boolean;
  renameDir?: boolean;
  force?: boolean;
}

export interface ScaffoldComponentResult {
  spec: ParsedComponentSpec;
  targetDir: string;
  files: ScaffoldFileResult[];
  exportedInIndex: string | null;
  renamedFrom?: string;
  renamedDirFrom?: string;
  hierarchyId?: string;
}

export function resolveDefaultComponentDir(ctx: WorkspaceContext): string {
  if (ctx.currentPackage) {
    const pkgSrc = path.join(ctx.currentPackage.absPath, ctx.config.component.defaultDir);
    const relFromSrc = path.relative(pkgSrc, ctx.cwd);
    if (relFromSrc === '' || (!relFromSrc.startsWith('..') && !path.isAbsolute(relFromSrc))) {
      return ctx.cwd;
    }
    return pkgSrc;
  }
  return ctx.cwd;
}

export function scaffoldComponent(opts: ScaffoldComponentOptions): ScaffoldComponentResult {
  let spec = parseComponentSpec(
    opts.name,
    opts.prefix,
    opts.ctx.config.component.styleImportSuffix
  );
  const originalTag = spec.tag;

  let targetDir = opts.dir
    ? path.resolve(opts.ctx.cwd, opts.dir)
    : resolveDefaultComponentDir(opts.ctx);

  const containingPkg =
    opts.ctx.packages.find((pkg) => {
      const rel = path.relative(pkg.absPath, targetDir);
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    }) ?? opts.ctx.currentPackage;

  let renamedFrom: string | undefined;
  let renamedDirFrom: string | undefined;
  let hierarchyId: string | undefined;

  if (opts.ctx.inWorkspace) {
    const existingEntries = discoverWorkspaceComponentTags(opts.ctx);
    const existingTagSet = new Set(existingEntries.map((e) => e.tag));

    const srcDir = containingPkg
      ? path.join(containingPkg.absPath, opts.ctx.config.component.defaultDir)
      : null;
    const relFromSrc = srcDir ? path.relative(srcDir, targetDir).replace(/\\/g, '/') : '';
    const subfoldersFromSrc =
      relFromSrc && !relFromSrc.startsWith('..') && !path.isAbsolute(relFromSrc)
        ? relFromSrc.split('/').filter(Boolean)
        : [];
    const moduleRelPath =
      containingPkg?.relativePath ??
      path.relative(opts.ctx.workspaceRoot!, targetDir).replace(/\\/g, '/');

    const shouldApplyId =
      opts.withId === true ||
      (opts.withId !== false && opts.ctx.config.component.idMode === 'always');

    if (shouldApplyId) {
      const resolved = resolveHierarchicalIdTag({
        ctx: opts.ctx,
        desiredTag: spec.tag,
        moduleRelPath,
        subfoldersFromSrc,
        existingTags: existingTagSet,
        persist: true,
      });
      hierarchyId = resolved.id;
      if (resolved.tag !== spec.tag) {
        spec = parseComponentSpec(
          resolved.tag,
          undefined,
          opts.ctx.config.component.styleImportSuffix
        );
      }
    }

    const desiredViewAbs = path.resolve(path.join(targetDir, spec.viewFile));
    const conflict = existingEntries.find(
      (entry) =>
        entry.tag === spec.tag &&
        !(opts.force && path.resolve(entry.filePath) === desiredViewAbs)
    );

    if (conflict) {
      const resolved = resolveHierarchicalIdTag({
        ctx: opts.ctx,
        desiredTag: spec.tag,
        moduleRelPath,
        subfoldersFromSrc,
        existingTags: existingTagSet,
        persist: Boolean(opts.autoRename),
      });

      if (opts.autoRename) {
        renamedFrom = spec.tag;
        hierarchyId = resolved.id;
        spec = parseComponentSpec(
          resolved.tag,
          undefined,
          opts.ctx.config.component.styleImportSuffix
        );
      } else {
        throw new CliError(
          `El componente <${spec.tag}> ya está registrado en ${conflict.packageName} (${conflict.relativePath}). Sugerencia con ID jerárquico: <${resolved.tag}> (usa --auto-rename para aplicarla automáticamente).`,
          {
            code: 'DUPLICATE_COMPONENT_TAG',
            details: {
              tag: spec.tag,
              existingPackage: conflict.packageName,
              existingFile: conflict.relativePath,
              suggestedTag: resolved.tag,
              hierarchyId: resolved.id,
            },
          }
        );
      }
    }
  }

  if (
    opts.renameDir &&
    spec.tag !== originalTag &&
    path.basename(targetDir) === originalTag &&
    fs.existsSync(targetDir) &&
    fs.statSync(targetDir).isDirectory()
  ) {
    const srcDir = containingPkg
      ? path.join(containingPkg.absPath, opts.ctx.config.component.defaultDir)
      : null;
    const isPackageSrcRoot = srcDir ? path.resolve(targetDir) === path.resolve(srcDir) : false;
    const isEmptyDir = fs.readdirSync(targetDir).length === 0;
    if (!isPackageSrcRoot && isEmptyDir) {
      const nextTargetDir = path.join(path.dirname(targetDir), spec.tag);
      if (!fs.existsSync(nextTargetDir)) {
        fs.renameSync(targetDir, nextTargetDir);
        renamedDirFrom = targetDir;
        targetDir = nextTargetDir;
      }
    }
  }

  const viewAbs = path.join(targetDir, spec.viewFile);
  const logicAbs = path.join(targetDir, spec.logicFile);
  const styleAbs = path.join(targetDir, spec.styleFile);

  if (!opts.force) {
    const existing = [viewAbs, logicAbs, styleAbs].filter((f) => fs.existsSync(f));
    if (existing.length > 0) {
      const names = existing.map((f) => path.basename(f)).join(', ');
      throw new CliError(
        `Ya existen archivos del componente en ${targetDir}: ${names}. Usa --force para sobrescribir.`,
        { code: 'COMPONENT_EXISTS' }
      );
    }
  }

  const baseForRel = opts.ctx.workspaceRoot ?? opts.ctx.cwd;
  const files: ScaffoldFileResult[] = [
    writeFileTracked(baseForRel, viewAbs, renderComponentViewTs(spec), opts.force),
    writeFileTracked(baseForRel, logicAbs, renderComponentLogicTs(spec), opts.force),
    writeFileTracked(baseForRel, styleAbs, renderComponentStyleCss(spec), opts.force),
  ];

  let exportedInIndex: string | null = null;
  const isPageModule = Boolean(containingPkg?.folderName.startsWith('page-'));
  const shouldExportInIndex =
    opts.exportFromIndex === true ||
    (opts.exportFromIndex !== false && !isPageModule);

  if (shouldExportInIndex) {
    if (containingPkg) {
      const srcDir = path.join(containingPkg.absPath, opts.ctx.config.component.defaultDir);
      const indexFile = path.join(srcDir, 'index.ts');
      const relFromSrc = path.relative(srcDir, targetDir);
      const isInsideSrc =
        relFromSrc === '' || (!relFromSrc.startsWith('..') && !path.isAbsolute(relFromSrc));

      if (isInsideSrc && fs.existsSync(indexFile)) {
        const importTarget = relFromSrc
          ? `./${relFromSrc.replace(/\\/g, '/')}/${spec.tag}`
          : `./${spec.tag}`;
        const exportLine = `export * from "${importTarget}";`;
        const currentContent = fs.readFileSync(indexFile, 'utf8');
        if (!currentContent.includes(importTarget)) {
          const nextContent =
            currentContent.endsWith('\n') || currentContent.length === 0
              ? `${currentContent}${exportLine}\n`
              : `${currentContent}\n${exportLine}\n`;
          fs.writeFileSync(indexFile, nextContent, 'utf8');
          exportedInIndex = path.relative(baseForRel, indexFile).replace(/\\/g, '/');
          files.push({
            relativePath: exportedInIndex,
            absPath: indexFile,
            action: 'updated',
          });
        }
      }
    }
  }

  return {
    spec,
    targetDir,
    files,
    exportedInIndex,
    ...(renamedFrom ? { renamedFrom } : {}),
    ...(renamedDirFrom ? { renamedDirFrom } : {}),
    ...(hierarchyId ? { hierarchyId } : {}),
  };
}

export interface ScaffoldModuleOptions {
  ctx: WorkspaceContext;
  name: string;
  type?: string;
  prefix?: string;
  mode?: PackageMode;
  description?: string;
  targetDir?: string;
  tag?: string;
  force?: boolean;
}

export interface ScaffoldModuleResult {
  packageName: string;
  folderName: string;
  mode: PackageMode;
  moduleDir: string;
  relativeModuleDir: string;
  mainComponent: ParsedComponentSpec;
  viteConfigSource: 'template' | 'default';
  files: ScaffoldFileResult[];
  workspaceUpdated: boolean;
  warnings: string[];
}

export function resolveModulePrefix(
  config: LitNxConfig,
  typeOrKey?: string,
  explicitPrefix?: string
): string {
  if (explicitPrefix !== undefined) {
    return explicitPrefix;
  }
  if (!typeOrKey) {
    return '';
  }
  const lowered = typeOrKey.trim().toLowerCase();
  const matched = config.modulePrefixes.find(
    (opt) =>
      opt.key.toLowerCase() === lowered ||
      opt.prefix.toLowerCase() === lowered ||
      opt.prefix.replace(/-+$/, '').toLowerCase() === lowered
  );
  if (matched) {
    return matched.prefix;
  }
  throw new CliError(
    `Tipo de módulo desconocido: "${typeOrKey}". Tipos válidos: ${config.modulePrefixes.map((p) => p.key).join(', ')}.`,
    { code: 'INVALID_MODULE_TYPE', exitCode: EXIT_USAGE }
  );
}

export function scaffoldModule(opts: ScaffoldModuleOptions): ScaffoldModuleResult {
  const rootDir = opts.ctx.workspaceRoot ?? opts.ctx.cwd;
  const parentDirRel = (opts.targetDir?.trim() || opts.ctx.config.packagesDir)
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');

  const prefix = resolveModulePrefix(opts.ctx.config, opts.type, opts.prefix);
  const folderName = normalizeModuleFolderName(opts.name, prefix);
  const moduleDir = path.resolve(rootDir, parentDirRel, folderName);

  if (fs.existsSync(moduleDir) && !opts.force) {
    const entries = fs.readdirSync(moduleDir);
    if (entries.length > 0) {
      throw new CliError(
        `El módulo "${folderName}" ya existe en ${moduleDir}. Usa --force para sobrescribir.`,
        { code: 'MODULE_EXISTS' }
      );
    }
  }

  const scope = normalizeScope(opts.ctx.config.scope);
  const mode: PackageMode = opts.mode ?? 'internal';
  const packageName = `${scope}/${folderName}`;
  const description = opts.description?.trim() || `${folderName} Lit module`;
  let mainTag = opts.tag?.trim() || deriveDefaultModuleTag(folderName);
  const relativeModuleDir = path.relative(rootDir, moduleDir).replace(/\\/g, '/');

  if (opts.ctx.inWorkspace) {
    const existingTags = new Set(discoverWorkspaceComponentTags(opts.ctx).map((e) => e.tag));
    const parsedInitial = parseComponentSpec(
      mainTag,
      undefined,
      opts.ctx.config.component.styleImportSuffix
    );
    const shouldAddId =
      opts.ctx.config.component.idMode === 'always' ||
      (opts.ctx.config.component.idMode !== 'off' && existingTags.has(parsedInitial.tag));
    if (shouldAddId) {
      const resolved = resolveHierarchicalIdTag({
        ctx: opts.ctx,
        desiredTag: parsedInitial.tag,
        moduleRelPath: relativeModuleDir,
        existingTags,
        persist: true,
      });
      mainTag = resolved.tag;
    }
  }

  const mainComponent = parseComponentSpec(
    mainTag,
    undefined,
    opts.ctx.config.component.styleImportSuffix
  );

  const rootTsconfigBase = path.join(rootDir, 'tsconfig.base.json');
  const baseExists = fs.existsSync(rootTsconfigBase);
  const extendsPath = baseExists
    ? path.relative(moduleDir, rootTsconfigBase).replace(/\\/g, '/')
    : null;
  const baseHasLitDefaults = baseExists ? isLitCompatibleBaseTsconfig(rootTsconfigBase) : false;

  const warnings: string[] = [];
  if (baseExists && !baseHasLitDefaults) {
    const baseRead = readTsconfigSafe(rootTsconfigBase);
    const co = baseRead.parsed?.compilerOptions ?? {};
    if (co.composite === true || co.declarationMap === true || co.emitDeclarationOnly === true) {
      warnings.push(
        'tsconfig.base.json define flags de librería/emit (composite/declarationMap/emitDeclarationOnly). Se generaron overrides defensivos en el módulo; ejecuta "lit-nx doctor" para estandarizar el workspace.'
      );
    } else {
      warnings.push(
        'tsconfig.base.json aún no tiene la configuración base para componentes Lit; ejecuta "lit-nx doctor" si deseas estandarizarla.'
      );
    }
  }

  const viteRendered = renderModuleViteConfigWithTemplate({
    workspaceRoot: opts.ctx.workspaceRoot ?? rootDir,
    config: opts.ctx.config,
    mode,
  });

  const srcDir = path.join(moduleDir, opts.ctx.config.component.defaultDir);
  const files: ScaffoldFileResult[] = [
    writeFileTracked(
      rootDir,
      path.join(moduleDir, 'package.json'),
      renderModulePackageJson({ packageName, description, mode, scope }),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(moduleDir, 'tsconfig.json'),
      renderModuleTsconfigJson({ extendsPath, baseHasLitDefaults }),
      opts.force
    ),
    ...(mode === 'external'
      ? [
          writeFileTracked(
            rootDir,
            path.join(moduleDir, 'tsconfig.lib.json'),
            renderModuleTsconfigLibJson(),
            opts.force
          ),
        ]
      : []),
    writeFileTracked(
      rootDir,
      path.join(moduleDir, 'biome.json'),
      renderModuleBiomeJson(),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(moduleDir, 'vite.config.ts'),
      viteRendered.content,
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(moduleDir, 'index.html'),
      renderModuleIndexHtml({
        title: folderName,
        tag: mainComponent.tag,
        viewFile: mainComponent.viewFile,
      }),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(moduleDir, '.gitignore'),
      renderModuleGitignore(),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(srcDir, 'index.ts'),
      renderModuleIndexTs(mainComponent),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(srcDir, 'index.css'),
      renderModuleIndexCss(),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(srcDir, 'vite-env.d.ts'),
      renderModuleViteEnvDts(),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(srcDir, mainComponent.viewFile),
      renderComponentViewTs(mainComponent),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(srcDir, mainComponent.logicFile),
      renderComponentLogicTs(mainComponent),
      opts.force
    ),
    writeFileTracked(
      rootDir,
      path.join(srcDir, mainComponent.styleFile),
      renderComponentStyleCss(mainComponent),
      opts.force
    ),
  ];

  const workspaceUpdated = opts.ctx.inWorkspace
    ? ensureWorkspaceGlob(rootDir, parentDirRel)
    : false;

  return {
    packageName,
    folderName,
    mode,
    moduleDir,
    relativeModuleDir: path.relative(rootDir, moduleDir).replace(/\\/g, '/'),
    mainComponent,
    viteConfigSource: viteRendered.source,
    files,
    workspaceUpdated,
    warnings,
  };
}

export type ProjectConfigStorage = 'file' | 'package' | 'none';

export interface ScaffoldProjectOptions {
  cwd: string;
  name: string;
  scope?: string;
  packagesDir?: string;
  appsDir?: string;
  configIn?: ProjectConfigStorage;
  install?: boolean;
  packageManager?: 'npm' | 'bun' | 'pnpm';
  force?: boolean;
}

export interface ScaffoldProjectResult {
  projectName: string;
  projectDir: string;
  scope: string;
  configIn: ProjectConfigStorage;
  files: ScaffoldFileResult[];
  installed: boolean;
  installMessage?: string;
}

export function scaffoldProject(opts: ScaffoldProjectOptions): ScaffoldProjectResult {
  const projectName = normalizeProjectName(opts.name);
  const projectDir = path.resolve(opts.cwd, projectName);

  if (fs.existsSync(projectDir) && !opts.force) {
    const entries = fs.readdirSync(projectDir);
    if (entries.length > 0) {
      throw new CliError(
        `El directorio destino ya existe y no está vacío: ${projectDir}. Usa --force para sobrescribir.`,
        { code: 'PROJECT_DIR_NOT_EMPTY' }
      );
    }
  }

  const scope = normalizeScope(opts.scope || `@${projectName}`);
  const packagesDir = (opts.packagesDir?.trim() || 'packages').replace(/^\/+|\/+$/g, '');
  const appsDir = (opts.appsDir?.trim() || 'apps').replace(/^\/+|\/+$/g, '');
  const configIn: ProjectConfigStorage = opts.configIn ?? 'none';

  const config = mergeConfig({ scope, packagesDir, appsDir }, scope);

  fs.mkdirSync(projectDir, { recursive: true });
  const files: ScaffoldFileResult[] = [
    writeFileTracked(
      projectDir,
      path.join(projectDir, 'package.json'),
      renderRootPackageJson({
        scope,
        packagesDir,
        appsDir,
        embedConfig: configIn === 'package',
        config,
      }),
      opts.force
    ),
    writeFileTracked(
      projectDir,
      path.join(projectDir, 'nx.json'),
      renderRootNxJson(packagesDir),
      opts.force
    ),
    writeFileTracked(
      projectDir,
      path.join(projectDir, 'tsconfig.base.json'),
      renderRootTsconfigBaseJson(scope),
      opts.force
    ),
    writeFileTracked(
      projectDir,
      path.join(projectDir, 'tsconfig.json'),
      renderRootTsconfigJson(),
      opts.force
    ),
    writeFileTracked(
      projectDir,
      path.join(projectDir, '.gitignore'),
      renderRootGitignore(),
      opts.force
    ),
    writeFileTracked(projectDir, path.join(projectDir, packagesDir, '.gitkeep'), '', opts.force),
    writeFileTracked(projectDir, path.join(projectDir, appsDir, '.gitkeep'), '', opts.force),
  ];

  if (configIn === 'file') {
    files.push(
      writeFileTracked(
        projectDir,
        path.join(projectDir, CONFIG_FILE_NAME),
        `${JSON.stringify(config, null, 2)}\n`,
        opts.force
      )
    );
  }

  let installed = false;
  let installMessage: string | undefined;
  if (opts.install) {
    const pm = opts.packageManager || 'npm';
    const res = spawnSync(pm, ['install'], {
      cwd: projectDir,
      encoding: 'utf8',
      stdio: 'pipe',
    });
    if (res.status === 0) {
      installed = true;
      installMessage = `Dependencias instaladas con ${pm} install.`;
    } else {
      installMessage = `Error al ejecutar ${pm} install: ${(res.stderr || res.stdout || '').trim()}`;
    }
  }

  return {
    projectName,
    projectDir,
    scope,
    configIn,
    files,
    installed,
    installMessage,
  };
}
