import fs from 'node:fs';
import path from 'node:path';
import {
  resolveHierarchicalIdTag,
  tagAlreadyHasHierarchyId,
} from './hierarchyId.ts';
import { parseComponentSpec, VALID_TAG_REGEX } from './naming.ts';
import {
  discoverWorkspaceComponentTags,
  type RegisteredComponentTag,
} from './scaffold.ts';
import {
  CliError,
  EXIT_USAGE,
  type WorkspaceContext,
  type WorkspacePackage,
} from './types.ts';

export interface FileReferenceEdit {
  filePath: string;
  relativePath: string;
  occurrences: number;
  isDefinitionFile: boolean;
  previewLines: string[];
  nextContent: string;
}

export interface FileRenamePlan {
  fromAbs: string;
  toAbs: string;
  fromRel: string;
  toRel: string;
}

export interface SingleComponentMigrationPlan {
  oldTag: string;
  newTag: string;
  hierarchyId: string;
  ownerPackage: string;
  ownerPackageRelPath: string;
  definitionFile: string;
  definitionRelPath: string;
  duplicateProtected: boolean;
  referenceEdits: FileReferenceEdit[];
  fileRenames: FileRenamePlan[];
  dirRename: FileRenamePlan | null;
  totalOccurrences: number;
}

export interface MigrationRunResult {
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
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function walkWorkspaceScanFiles(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > 8 || !fs.existsSync(dir)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (
      entry.name.startsWith('.') ||
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkWorkspaceScanFiles(abs, out, depth + 1);
    } else if (
      entry.isFile() &&
      /\.(?:ts|tsx|js|jsx|html|css|scss)$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts')
    ) {
      out.push(abs);
    }
  }
  return out;
}

function replaceSelectorTagToken(selector: string, oldTag: string, newTag: string): {
  text: string;
  count: number;
} {
  const escaped = escapeRegExp(oldTag);
  const regex = new RegExp(`(?<![a-zA-Z0-9_.\\-#])${escaped}(?![a-zA-Z0-9_-])`, 'g');
  let count = 0;
  const text = selector.replace(regex, () => {
    count++;
    return newTag;
  });
  return { text, count };
}

/**
 * Replaces all Lit/HTML/DOM/CSS references to `oldTag` with `newTag` inside a file's text
 * without touching unrelated prose, class selectors (`.old-tag`), or CSS variables (`--old-tag`).
 */
export function replaceComponentTagReferencesInText(
  content: string,
  fileExt: string,
  oldTag: string,
  newTag: string,
  isDefinitionFile: boolean
): { nextContent: string; occurrences: number; previewLines: string[] } {
  const escaped = escapeRegExp(oldTag);
  let next = content;
  let occurrences = 0;

  // 1. Definition-specific replacements (`@customElement`, `customElements.define`, `HTMLElementTagNameMap`)
  if (isDefinitionFile) {
    next = next.replace(
      new RegExp(`(@customElement\\s*\\(\\s*["'])${escaped}(["']\\s*\\))`, 'g'),
      (_m, p1, p2) => {
        occurrences++;
        return `${p1}${newTag}${p2}`;
      }
    );
    next = next.replace(
      new RegExp(`(customElements\\.define\\s*\\(\\s*["'])${escaped}(["'])`, 'g'),
      (_m, p1, p2) => {
        occurrences++;
        return `${p1}${newTag}${p2}`;
      }
    );
    next = next.replace(
      new RegExp(`(["'])${escaped}(\\1\\s*:\\s*[A-Za-z_$][A-Za-z0-9_$]*)`, 'g'),
      (_m, q, rest) => {
        occurrences++;
        return `${q}${newTag}${rest}`;
      }
    );
  }

  // 2. HTML / Lit template opening & closing tags (`.ts`, `.tsx`, `.js`, `.jsx`, `.html`)
  if (fileExt !== '.css' && fileExt !== '.scss') {
    next = next.replace(
      new RegExp(`(<\\/\\s*)${escaped}(?=\\s*>)`, 'g'),
      (_m, p1) => {
        occurrences++;
        return `${p1}${newTag}`;
      }
    );
    next = next.replace(
      new RegExp(`(<)${escaped}(?=[\\s/>])`, 'g'),
      (_m, p1) => {
        occurrences++;
        return `${p1}${newTag}`;
      }
    );

    // 3. Programmatic DOM & Lit decorator references (`.ts`, `.tsx`, `.js`, `.jsx`)
    if (fileExt !== '.html') {
      next = next.replace(
        new RegExp(
          `(\\b(?:createElement|get|whenDefined)\\s*\\(\\s*["'])${escaped}(["']\\s*[,)])`,
          'g'
        ),
        (_m, p1, p2) => {
          occurrences++;
          return `${p1}${newTag}${p2}`;
        }
      );

      // @query("..."), @queryAll("..."), @queryAsync("..."), querySelector("..."), querySelectorAll("..."), closest("..."), matches("...")
      next = next.replace(
        new RegExp(
          `((?:@query(?:All|Async)?|\\b(?:querySelector(?:All)?|closest|matches))\\s*\\(\\s*)(["'\`])([^"'\\\`]*?)\\2`,
          'g'
        ),
        (full, prefix, quote, selectorBody) => {
          const replaced = replaceSelectorTagToken(selectorBody, oldTag, newTag);
          if (replaced.count === 0) return full;
          occurrences += replaced.count;
          return `${prefix}${quote}${replaced.text}${quote}`;
        }
      );
    }
  } else {
    // 4. CSS / SCSS element selectors (ignoring `.old-tag`, `#old-tag`, `--old-tag`)
    const replaced = replaceSelectorTagToken(next, oldTag, newTag);
    next = replaced.text;
    occurrences += replaced.count;
  }

  if (occurrences === 0) {
    return { nextContent: content, occurrences: 0, previewLines: [] };
  }

  const origLines = content.split(/\r?\n/);
  const nextLines = next.split(/\r?\n/);
  const previewLines: string[] = [];
  for (let i = 0; i < nextLines.length; i++) {
    if (origLines[i] !== nextLines[i]) {
      previewLines.push(`L${i + 1}: ${nextLines[i].trim()}`);
      if (previewLines.length >= 4) break;
    }
  }

  return { nextContent: next, occurrences, previewLines };
}

function getPackagesEligibleForReferenceScan(
  ctx: WorkspaceContext,
  ownerPkg: WorkspacePackage,
  oldTag: string,
  allRegistered: RegisteredComponentTag[]
): { packages: WorkspacePackage[]; duplicateProtected: boolean } {
  const otherDefinerPkgs = new Set(
    allRegistered
      .filter((r) => r.tag === oldTag && r.packageName !== ownerPkg.name)
      .map((r) => r.packageName)
  );

  if (otherDefinerPkgs.size === 0) {
    return { packages: ctx.packages, duplicateProtected: false };
  }

  // Another package also defines `<oldTag>`: only update owner package + packages that depend on ownerPkg
  // (never touching packages that define their own `<oldTag>`!)
  const eligible = ctx.packages.filter((pkg) => {
    if (pkg.absPath === ownerPkg.absPath) return true;
    if (otherDefinerPkgs.has(pkg.name)) return false;
    return pkg.internalDeps.includes(ownerPkg.name);
  });

  return { packages: eligible, duplicateProtected: true };
}

function resolveMigrationTargets(
  ctx: WorkspaceContext,
  allRegistered: RegisteredComponentTag[],
  target?: string,
  all?: boolean
): RegisteredComponentTag[] {
  if (all) {
    return allRegistered.filter((entry) => {
      const pkg = ctx.packages.find((p) => p.name === entry.packageName);
      if (!pkg) return false;
      const modId = ctx.config.hierarchyIds[pkg.relativePath];
      return !tagAlreadyHasHierarchyId(entry.tag, modId);
    });
  }

  if (!target?.trim()) {
    if (ctx.currentPackage) {
      return allRegistered.filter((e) => e.packageName === ctx.currentPackage!.name);
    }
    throw new CliError(
      'Debes indicar un componente (tag o ruta de archivo), un paquete, o usar --all.',
      { code: 'MISSING_MIGRATE_TARGET', exitCode: EXIT_USAGE }
    );
  }

  const clean = target.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const absCandidate = path.resolve(ctx.cwd, target);

  // 1. Exact file path match
  const byFile = allRegistered.filter(
    (e) => path.resolve(e.filePath) === absCandidate || e.relativePath === clean
  );
  if (byFile.length > 0) return byFile;

  // 2. Package match (migrates all un-migrated components in that package)
  const matchedPkg = ctx.packages.find(
    (p) =>
      p.name === clean ||
      p.folderName === clean ||
      p.relativePath === clean ||
      path.resolve(p.absPath) === absCandidate
  );
  if (matchedPkg) {
    const inPkg = allRegistered.filter((e) => e.packageName === matchedPkg.name);
    if (inPkg.length === 0) {
      throw new CliError(`No se encontraron componentes Lit en ${matchedPkg.name}.`, {
        code: 'NO_COMPONENTS_IN_PACKAGE',
      });
    }
    return inPkg;
  }

  // 3. Tag match
  const byTag = allRegistered.filter((e) => e.tag === clean);
  if (byTag.length === 1) return byTag;
  if (byTag.length > 1) {
    const locations = byTag.map((e) => `${e.packageName} (${e.relativePath})`).join(', ');
    throw new CliError(
      `El tag <${clean}> existe en múltiples paquetes (${locations}). Especifica la ruta del archivo o el nombre del paquete para desambiguar.`,
      { code: 'AMBIGUOUS_COMPONENT_TAG', exitCode: EXIT_USAGE }
    );
  }

  throw new CliError(`No se encontró ningún componente o paquete coincidente con "${target}".`, {
    code: 'MIGRATE_TARGET_NOT_FOUND',
    exitCode: EXIT_USAGE,
  });
}

function planTripletFileRenames(
  workspaceRoot: string,
  entry: RegisteredComponentTag,
  newTag: string
): FileRenamePlan[] {
  const dir = path.dirname(entry.filePath);
  const oldSpec = parseComponentSpec(entry.tag);
  const newSpec = parseComponentSpec(newTag);
  const pairs: Array<[string, string]> = [
    [oldSpec.viewFile, newSpec.viewFile],
    [oldSpec.logicFile, newSpec.logicFile],
    [oldSpec.styleFile, newSpec.styleFile],
  ];

  const renames: FileRenamePlan[] = [];
  for (const [oldFile, newFile] of pairs) {
    const fromAbs = path.join(dir, oldFile);
    const toAbs = path.join(dir, newFile);
    if (oldFile !== newFile && fs.existsSync(fromAbs) && !fs.existsSync(toAbs)) {
      renames.push({
        fromAbs,
        toAbs,
        fromRel: path.relative(workspaceRoot, fromAbs).replace(/\\/g, '/'),
        toRel: path.relative(workspaceRoot, toAbs).replace(/\\/g, '/'),
      });
    }
  }
  return renames;
}

function planComponentDirRename(
  workspaceRoot: string,
  ownerPkgSrcDir: string,
  entry: RegisteredComponentTag,
  newTag: string,
  allRegistered: RegisteredComponentTag[]
): FileRenamePlan | null {
  const dir = path.resolve(path.dirname(entry.filePath));
  if (dir === path.resolve(ownerPkgSrcDir)) return null;
  if (path.basename(dir) !== entry.tag || entry.tag === newTag) return null;

  // Ensure no other component lives inside this component's dedicated folder
  const hasOtherComponent = allRegistered.some((other) => {
    if (path.resolve(other.filePath) === path.resolve(entry.filePath)) return false;
    const rel = path.relative(dir, other.filePath);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
  if (hasOtherComponent) return null;

  const toAbs = path.join(path.dirname(dir), newTag);
  if (fs.existsSync(toAbs)) return null;

  return {
    fromAbs: dir,
    toAbs,
    fromRel: path.relative(workspaceRoot, dir).replace(/\\/g, '/'),
    toRel: path.relative(workspaceRoot, toAbs).replace(/\\/g, '/'),
  };
}

export function migrateComponents(opts: {
  ctx: WorkspaceContext;
  target?: string;
  all?: boolean;
  explicitTargetTag?: string;
  renameFiles?: boolean;
  dryRun?: boolean;
}): MigrationRunResult {
  if (!opts.ctx.inWorkspace || !opts.ctx.workspaceRoot) {
    throw new CliError('No se detectó un workspace Nx en el directorio actual.', {
      code: 'WORKSPACE_NOT_FOUND',
      exitCode: EXIT_USAGE,
    });
  }

  const workspaceRoot = opts.ctx.workspaceRoot;
  const allRegistered = discoverWorkspaceComponentTags(opts.ctx);
  const targets = resolveMigrationTargets(opts.ctx, allRegistered, opts.target, opts.all);

  if (opts.explicitTargetTag && targets.length > 1) {
    throw new CliError('La opción --to <tag> solo puede usarse al migrar un único componente.', {
      code: 'EXPLICIT_TAG_MULTIPLE_TARGETS',
      exitCode: EXIT_USAGE,
    });
  }

  if (opts.explicitTargetTag && !VALID_TAG_REGEX.test(opts.explicitTargetTag.trim().toLowerCase())) {
    throw new CliError(
      `Tag destino inválido: "${opts.explicitTargetTag}". Debe estar en minúsculas y contener al menos un guion.`,
      { code: 'INVALID_CUSTOM_ELEMENT_TAG', exitCode: EXIT_USAGE }
    );
  }

  const occupiedTags = new Set<string>(allRegistered.map((r) => r.tag));
  const plans: SingleComponentMigrationPlan[] = [];

  for (const entry of targets) {
    const ownerPkg = opts.ctx.packages.find((p) => p.name === entry.packageName);
    if (!ownerPkg) continue;

    let newTag: string;
    let hierarchyId = '';

    if (opts.explicitTargetTag) {
      const cleanExplicit = opts.explicitTargetTag.trim().toLowerCase();
      if (cleanExplicit === entry.tag) continue;
      if (occupiedTags.has(cleanExplicit)) {
        throw new CliError(`El tag destino <${cleanExplicit}> ya está registrado en el proyecto.`, {
          code: 'DUPLICATE_COMPONENT_TAG',
        });
      }
      newTag = cleanExplicit;
    } else {
      const existingModId = opts.ctx.config.hierarchyIds[ownerPkg.relativePath];
      const isDuplicate = allRegistered.filter((r) => r.tag === entry.tag).length > 1;
      if (!isDuplicate && tagAlreadyHasHierarchyId(entry.tag, existingModId)) {
        continue; // Already migrated with this module's ID and unique
      }

      const srcDir = path.join(ownerPkg.absPath, opts.ctx.config.component.defaultDir);
      const relDir = path.relative(srcDir, path.dirname(entry.filePath)).replace(/\\/g, '/');
      const subfoldersFromSrc =
        relDir && relDir !== '.' && !relDir.startsWith('..') ? relDir.split('/').filter(Boolean) : [];

      const resolved = resolveHierarchicalIdTag({
        ctx: opts.ctx,
        desiredTag: entry.tag,
        moduleRelPath: ownerPkg.relativePath,
        subfoldersFromSrc,
        existingTags: occupiedTags,
        persist: !opts.dryRun,
      });
      newTag = resolved.tag;
      hierarchyId = resolved.id;
    }

    occupiedTags.add(newTag);

    const { packages: scanPackages, duplicateProtected } = getPackagesEligibleForReferenceScan(
      opts.ctx,
      ownerPkg,
      entry.tag,
      allRegistered
    );

    const ownerSrcDir = path.join(ownerPkg.absPath, opts.ctx.config.component.defaultDir);
    const fileRenames = opts.renameFiles
      ? planTripletFileRenames(workspaceRoot, entry, newTag)
      : [];
    const dirRename = opts.renameFiles
      ? planComponentDirRename(workspaceRoot, ownerSrcDir, entry, newTag, allRegistered)
      : null;

    const oldSpec = parseComponentSpec(entry.tag);
    const newSpec = parseComponentSpec(newTag);

    const referenceEdits: FileReferenceEdit[] = [];
    const seenFiles = new Set<string>();

    for (const pkg of scanPackages) {
      const pkgFiles = walkWorkspaceScanFiles(pkg.absPath);
      for (const filePath of pkgFiles) {
        const absFile = path.resolve(filePath);
        if (seenFiles.has(absFile)) continue;
        seenFiles.add(absFile);

        let content: string;
        try {
          content = fs.readFileSync(absFile, 'utf8');
        } catch {
          continue;
        }
        if (!content.includes(entry.tag) && !(fileRenames.length > 0 && content.includes(oldSpec.logicImportPath))) {
          continue;
        }

        const isDef = absFile === path.resolve(entry.filePath);
        const ext = path.extname(absFile).toLowerCase();
        const replaced = replaceComponentTagReferencesInText(
          content,
          ext,
          entry.tag,
          newTag,
          isDef
        );

        let finalContent = replaced.nextContent;
        let finalOccurrences = replaced.occurrences;
        const previewLines = [...replaced.previewLines];

        // If renaming triplet files (and optionally component folder), also update internal triplet imports, src/index.ts exports, and index.html script src
        if ((fileRenames.length > 0 || dirRename) && pkg.absPath === ownerPkg.absPath) {
          const pathReplacements: Array<[string, string]> = [];
          if (isDef) {
            pathReplacements.push([oldSpec.logicImportPath, newSpec.logicImportPath]);
            pathReplacements.push([oldSpec.styleFile, newSpec.styleFile]);
          }
          if (dirRename) {
            pathReplacements.push([`/${entry.tag}/${oldSpec.viewFile}`, `/${newTag}/${newSpec.viewFile}`]);
            pathReplacements.push([`./${entry.tag}/${oldSpec.viewFile}`, `./${newTag}/${newSpec.viewFile}`]);
            pathReplacements.push([`/${entry.tag}/${entry.tag}"`, `/${newTag}/${newTag}"`]);
            pathReplacements.push([`/${entry.tag}/${entry.tag}'`, `/${newTag}/${newTag}'`]);
            pathReplacements.push([`./${entry.tag}/${entry.tag}"`, `./${newTag}/${newTag}"`]);
            pathReplacements.push([`./${entry.tag}/${entry.tag}'`, `./${newTag}/${newTag}'`]);
            pathReplacements.push([`/${entry.tag}/`, `/${newTag}/`]);
            pathReplacements.push([`./${entry.tag}/`, `./${newTag}/`]);
          }
          pathReplacements.push([`/${oldSpec.viewFile}`, `/${newSpec.viewFile}`]);
          pathReplacements.push([`/${entry.tag}"`, `/${newTag}"`]);
          pathReplacements.push([`/${entry.tag}'`, `/${newTag}'`]);
          pathReplacements.push([`./${entry.tag}"`, `./${newTag}"`]);
          pathReplacements.push([`./${entry.tag}'`, `./${newTag}'`]);

          for (const [fromStr, toStr] of pathReplacements) {
            if (fromStr !== toStr && finalContent.includes(fromStr)) {
              const parts = finalContent.split(fromStr);
              finalOccurrences += parts.length - 1;
              finalContent = parts.join(toStr);
            }
          }
        }

        if (finalOccurrences > 0 && finalContent !== content) {
          referenceEdits.push({
            filePath: absFile,
            relativePath: path.relative(workspaceRoot, absFile).replace(/\\/g, '/'),
            occurrences: finalOccurrences,
            isDefinitionFile: isDef,
            previewLines,
            nextContent: finalContent,
          });
        }
      }
    }

    plans.push({
      oldTag: entry.tag,
      newTag,
      hierarchyId,
      ownerPackage: ownerPkg.name,
      ownerPackageRelPath: ownerPkg.relativePath,
      definitionFile: entry.filePath,
      definitionRelPath: entry.relativePath,
      duplicateProtected,
      referenceEdits,
      fileRenames,
      dirRename,
      totalOccurrences: referenceEdits.reduce((sum, e) => sum + e.occurrences, 0),
    });
  }

  // Apply edits & renames when not in dryRun mode
  if (!opts.dryRun) {
    for (const plan of plans) {
      for (const edit of plan.referenceEdits) {
        fs.writeFileSync(edit.filePath, edit.nextContent, 'utf8');
      }
      for (const ren of plan.fileRenames) {
        if (fs.existsSync(ren.fromAbs) && !fs.existsSync(ren.toAbs)) {
          fs.renameSync(ren.fromAbs, ren.toAbs);
        }
      }
      if (plan.dirRename && fs.existsSync(plan.dirRename.fromAbs) && !fs.existsSync(plan.dirRename.toAbs)) {
        fs.renameSync(plan.dirRename.fromAbs, plan.dirRename.toAbs);
      }
    }
  }

  const uniqueFiles = new Set<string>();
  let totalReplacements = 0;
  for (const p of plans) {
    for (const e of p.referenceEdits) {
      uniqueFiles.add(e.filePath);
      totalReplacements += e.occurrences;
    }
  }

  return {
    dryRun: Boolean(opts.dryRun),
    renameFiles: Boolean(opts.renameFiles),
    migrations: plans.map((p) => ({
      oldTag: p.oldTag,
      newTag: p.newTag,
      hierarchyId: p.hierarchyId,
      ownerPackage: p.ownerPackage,
      definitionRelPath: p.definitionRelPath,
      duplicateProtected: p.duplicateProtected,
      filesUpdated: p.referenceEdits.map((e) => ({
        relativePath: e.relativePath,
        occurrences: e.occurrences,
        isDefinitionFile: e.isDefinitionFile,
        previewLines: e.previewLines,
      })),
      filesRenamed: [
        ...p.fileRenames.map((r) => ({ from: r.fromRel, to: r.toRel })),
        ...(p.dirRename ? [{ from: p.dirRename.fromRel, to: p.dirRename.toRel }] : []),
      ],
      totalOccurrences: p.totalOccurrences,
    })),
    totalComponents: plans.length,
    totalFilesAffected: uniqueFiles.size,
    totalReplacements,
  };
}
