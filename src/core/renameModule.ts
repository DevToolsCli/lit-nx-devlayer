import fs from 'node:fs';
import path from 'node:path';
import { persistHierarchyIds, resolveHierarchicalIdTag } from './hierarchyId.ts';
import { replaceComponentTagReferencesInText } from './migrateComponent.ts';
import {
  deriveDefaultModuleTag,
  normalizeModuleFolderName,
  parseComponentSpec,
  VALID_TAG_REGEX,
} from './naming.ts';
import {
  discoverWorkspaceComponentTags,
  resolveModulePrefix,
  type RegisteredComponentTag,
} from './scaffold.ts';
import { resolveWorkspacePackage } from './tsconfigDoctor.ts';
import {
  CliError,
  EXIT_USAGE,
  type WorkspaceContext,
  type WorkspacePackage,
} from './types.ts';

export interface RenameModuleOptions {
  ctx: WorkspaceContext;
  packageSelector: string;
  newName: string;
  type?: string;
  prefix?: string;
  renameMainComponent?: boolean;
  dryRun?: boolean;
}

export interface RenameModuleResult {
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
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectIndent(raw: string): string {
  const match = raw.match(/\n([ \t]+)"/);
  return match ? match[1] : '  ';
}

function walkWorkspaceCodeFiles(dir: string, out: string[] = [], depth = 0): string[] {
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
      walkWorkspaceCodeFiles(abs, out, depth + 1);
    } else if (
      entry.isFile() &&
      /\.(?:ts|tsx|js|jsx|mts|mjs|cts|cjs|html|css|scss)$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts')
    ) {
      out.push(abs);
    }
  }
  return out;
}

/**
 * Replaces module specifier imports/exports/requires referencing `oldPackageName`
 * (exact match or subpath `<oldPackageName>/...`) with `newPackageName`.
 */
export function replacePackageSpecifierReferencesInText(
  content: string,
  oldPackageName: string,
  newPackageName: string
): { nextContent: string; occurrences: number } {
  if (!content.includes(oldPackageName)) {
    return { nextContent: content, occurrences: 0 };
  }

  const escaped = escapeRegExp(oldPackageName);
  const regex = new RegExp(
    `((?:\\b(?:import|export)\\s+(?:type\\s+)?[^;]*?\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+|\\brequire\\s*\\(\\s*)(["']))${escaped}(?=(?:\\/|\\2))`,
    'g'
  );

  let occurrences = 0;
  const nextContent = content.replace(regex, (_match, prefix) => {
    occurrences++;
    return `${prefix}${newPackageName}`;
  });

  return { nextContent, occurrences };
}

function replaceWholeWord(
  content: string,
  oldWord: string,
  newWord: string
): { nextContent: string; occurrences: number } {
  if (!oldWord || oldWord === newWord || !content.includes(oldWord)) {
    return { nextContent: content, occurrences: 0 };
  }
  const regex = new RegExp(`\\b${escapeRegExp(oldWord)}\\b`, 'g');
  let occurrences = 0;
  const nextContent = content.replace(regex, () => {
    occurrences++;
    return newWord;
  });
  return { nextContent, occurrences };
}

function renameDependencyKeyInObject(
  obj: unknown,
  oldKey: string,
  newKey: string
): { next: Record<string, unknown>; changed: boolean } | null {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  if (!(oldKey in rec)) return null;

  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === oldKey) {
      next[newKey] = v;
    } else if (k !== newKey) {
      next[k] = v;
    } else {
      next[k] = v;
    }
  }
  return { next, changed: true };
}

function detectMainComponentForPackage(
  pkg: WorkspacePackage,
  pkgComponents: RegisteredComponentTag[],
  hierarchyIds: Record<string, string>
): RegisteredComponentTag | null {
  const oldDefaultTag = deriveDefaultModuleTag(pkg.folderName);
  const modId = hierarchyIds[pkg.relativePath];

  // 1. Exact match with default module tag (e.g. `page-login` or `admin-app`)
  const exact = pkgComponents.find((c) => c.tag === oldDefaultTag);
  if (exact) return exact;

  // 2. Match with persisted module hierarchy ID (e.g. `page-login-k4`)
  if (modId) {
    const withModId = pkgComponents.find((c) => c.tag === `${oldDefaultTag}-${modId}`);
    if (withModId) return withModId;
  }

  // 3. Match with short alphanumeric ID suffix (e.g. `page-login-a7`)
  const suffixRegex = new RegExp(`^${escapeRegExp(oldDefaultTag)}-[a-z0-9]{2,6}$`);
  const withShortSuffix = pkgComponents.find((c) => suffixRegex.test(c.tag));
  if (withShortSuffix) return withShortSuffix;

  return null;
}

export function detectModuleMainComponent(
  ctx: WorkspaceContext,
  pkg: WorkspacePackage
): RegisteredComponentTag | null {
  const allRegistered = discoverWorkspaceComponentTags(ctx);
  const pkgComponents = allRegistered.filter((c) => c.packageName === pkg.name);
  return detectMainComponentForPackage(pkg, pkgComponents, ctx.config.hierarchyIds ?? {});
}

export function renameModule(opts: RenameModuleOptions): RenameModuleResult {
  if (!opts.ctx.inWorkspace || !opts.ctx.workspaceRoot) {
    throw new CliError('No se detectó un workspace Nx en el directorio actual.', {
      code: 'WORKSPACE_NOT_FOUND',
      exitCode: EXIT_USAGE,
    });
  }

  const workspaceRoot = opts.ctx.workspaceRoot;
  const targetPkg = resolveWorkspacePackage(opts.ctx, opts.packageSelector);

  const prefix =
    opts.prefix !== undefined || opts.type !== undefined
      ? resolveModulePrefix(opts.ctx.config, opts.type, opts.prefix)
      : '';

  const newFolderName = normalizeModuleFolderName(opts.newName, prefix);
  const oldFolderName = targetPkg.folderName;
  const oldPackageName = targetPkg.name;
  const oldScope =
    oldPackageName.startsWith('@') && oldPackageName.includes('/')
      ? oldPackageName.slice(0, oldPackageName.indexOf('/'))
      : '';
  const newPackageName = oldScope ? `${oldScope}/${newFolderName}` : newFolderName;

  const oldModuleDir = path.resolve(targetPkg.absPath);
  const newModuleDir = path.join(path.dirname(oldModuleDir), newFolderName);
  const oldRelativePath = targetPkg.relativePath;
  const newRelativePath = path.relative(workspaceRoot, newModuleDir).replace(/\\/g, '/');

  if (newFolderName === oldFolderName && newPackageName === oldPackageName) {
    throw new CliError(`El módulo ya se llama "${oldPackageName}" (${oldFolderName}).`, {
      code: 'SAME_MODULE_NAME',
      exitCode: EXIT_USAGE,
    });
  }

  const nameConflict = opts.ctx.packages.find(
    (p) => p.absPath !== targetPkg.absPath && p.name === newPackageName
  );
  if (nameConflict) {
    throw new CliError(
      `Ya existe otro paquete llamado "${newPackageName}" en ${nameConflict.relativePath}.`,
      { code: 'MODULE_NAME_EXISTS' }
    );
  }

  if (newModuleDir !== oldModuleDir && fs.existsSync(newModuleDir)) {
    throw new CliError(
      `Ya existe un directorio destino en ${newRelativePath}. Elige otro nombre.`,
      { code: 'MODULE_TARGET_EXISTS' }
    );
  }

  const allRegistered = discoverWorkspaceComponentTags(opts.ctx);
  const pkgComponents = allRegistered.filter((c) => c.packageName === targetPkg.name);

  // Plan main component rename (default: true)
  const shouldRenameMain = opts.renameMainComponent !== false;
  let mainPlan: {
    entry: RegisteredComponentTag;
    oldTag: string;
    newTag: string;
    oldClassName: string;
    newClassName: string;
    oldSpec: ReturnType<typeof parseComponentSpec>;
    newSpec: ReturnType<typeof parseComponentSpec>;
    fileRenames: Array<{ fromAbs: string; toAbs: string; fromRel: string; toRel: string }>;
    dirRename: { fromAbs: string; toAbs: string; fromRel: string; toRel: string } | null;
    duplicateProtected: boolean;
  } | null = null;

  if (shouldRenameMain) {
    const mainComp = detectMainComponentForPackage(
      targetPkg,
      pkgComponents,
      opts.ctx.config.hierarchyIds ?? {}
    );
    if (mainComp) {
      const oldDefaultTag = deriveDefaultModuleTag(oldFolderName);
      const baseNewTag = deriveDefaultModuleTag(newFolderName);
      const existingModId = opts.ctx.config.hierarchyIds[oldRelativePath];

      let idSuffix = '';
      if (mainComp.tag !== oldDefaultTag && mainComp.tag.startsWith(`${oldDefaultTag}-`)) {
        idSuffix = mainComp.tag.slice(oldDefaultTag.length + 1);
      }

      let candidateNewTag = idSuffix ? `${baseNewTag}-${idSuffix}` : baseNewTag;
      const otherTags = new Set(
        allRegistered
          .filter((r) => path.resolve(r.filePath) !== path.resolve(mainComp.filePath))
          .map((r) => r.tag)
      );

      if (otherTags.has(candidateNewTag)) {
        if (existingModId && !otherTags.has(`${baseNewTag}-${existingModId}`)) {
          candidateNewTag = `${baseNewTag}-${existingModId}`;
        } else {
          const resolved = resolveHierarchicalIdTag({
            ctx: opts.ctx,
            desiredTag: baseNewTag,
            moduleRelPath: oldRelativePath,
            existingTags: otherTags,
            persist: !opts.dryRun,
          });
          candidateNewTag = resolved.tag;
        }
      }

      if (candidateNewTag !== mainComp.tag && VALID_TAG_REGEX.test(candidateNewTag)) {
        const oldSpec = parseComponentSpec(
          mainComp.tag,
          undefined,
          opts.ctx.config.component.styleImportSuffix
        );
        const newSpec = parseComponentSpec(
          candidateNewTag,
          undefined,
          opts.ctx.config.component.styleImportSuffix
        );

        const compDir = path.dirname(mainComp.filePath);
        const filePairs: Array<[string, string]> = [
          [oldSpec.viewFile, newSpec.viewFile],
          [oldSpec.logicFile, newSpec.logicFile],
          [oldSpec.styleFile, newSpec.styleFile],
        ];
        const fileRenames: Array<{ fromAbs: string; toAbs: string; fromRel: string; toRel: string }> =
          [];
        for (const [oldFile, newFile] of filePairs) {
          const fromAbs = path.join(compDir, oldFile);
          const toAbs = path.join(compDir, newFile);
          if (oldFile !== newFile && fs.existsSync(fromAbs) && !fs.existsSync(toAbs)) {
            fileRenames.push({
              fromAbs,
              toAbs,
              fromRel: path.relative(workspaceRoot, fromAbs).replace(/\\/g, '/'),
              toRel: path
                .relative(workspaceRoot, toAbs)
                .replace(/\\/g, '/')
                .replace(oldRelativePath, newRelativePath),
            });
          }
        }

        const srcDir = path.join(oldModuleDir, opts.ctx.config.component.defaultDir);
        let dirRename: { fromAbs: string; toAbs: string; fromRel: string; toRel: string } | null =
          null;
        if (
          path.resolve(compDir) !== path.resolve(srcDir) &&
          path.basename(compDir) === mainComp.tag
        ) {
          const hasOtherCompInDir = allRegistered.some((other) => {
            if (path.resolve(other.filePath) === path.resolve(mainComp.filePath)) return false;
            const rel = path.relative(compDir, other.filePath);
            return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
          });
          const nextCompDir = path.join(path.dirname(compDir), candidateNewTag);
          if (!hasOtherCompInDir && !fs.existsSync(nextCompDir)) {
            dirRename = {
              fromAbs: compDir,
              toAbs: nextCompDir,
              fromRel: path.relative(workspaceRoot, compDir).replace(/\\/g, '/'),
              toRel: path
                .relative(workspaceRoot, nextCompDir)
                .replace(/\\/g, '/')
                .replace(oldRelativePath, newRelativePath),
            };
          }
        }

        const otherDefinerPkgs = new Set(
          allRegistered
            .filter((r) => r.tag === mainComp.tag && r.packageName !== targetPkg.name)
            .map((r) => r.packageName)
        );

        mainPlan = {
          entry: mainComp,
          oldTag: mainComp.tag,
          newTag: candidateNewTag,
          oldClassName: mainComp.className,
          newClassName: newSpec.className,
          oldSpec,
          newSpec,
          fileRenames,
          dirRename,
          duplicateProtected: otherDefinerPkgs.size > 0,
        };
      }
    }
  }

  // 1. Plan package.json updates (target module + all other packages + root package.json)
  const pendingWrites: Array<{ absPath: string; content: string; isInsideTarget: boolean }> = [];
  const packageJsonUpdates: Array<{ relativePath: string; changes: string[] }> = [];
  const dependentsAffected: string[] = [];

  const targetPkgJsonPath = path.join(oldModuleDir, 'package.json');
  if (fs.existsSync(targetPkgJsonPath)) {
    const raw = fs.readFileSync(targetPkgJsonPath, 'utf8');
    const indent = detectIndent(raw);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const changes: string[] = [];
    if (parsed.name !== newPackageName) {
      parsed.name = newPackageName;
      changes.push(`name: "${oldPackageName}" → "${newPackageName}"`);
    }
    if (parsed.description === `${oldFolderName} Lit module`) {
      parsed.description = `${newFolderName} Lit module`;
      changes.push(`description actualizada`);
    }
    if (changes.length > 0) {
      pendingWrites.push({
        absPath: targetPkgJsonPath,
        content: `${JSON.stringify(parsed, null, indent)}\n`,
        isInsideTarget: true,
      });
      packageJsonUpdates.push({
        relativePath: `${newRelativePath}/package.json`,
        changes,
      });
    }
  }

  const depFields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;
  const otherPkgJsonCandidates: Array<{ absPath: string; pkgName?: string }> = [
    { absPath: path.join(workspaceRoot, 'package.json') },
    ...opts.ctx.packages
      .filter((p) => p.absPath !== targetPkg.absPath)
      .map((p) => ({ absPath: path.join(p.absPath, 'package.json'), pkgName: p.name })),
  ];

  for (const cand of otherPkgJsonCandidates) {
    if (!fs.existsSync(cand.absPath)) continue;
    let raw: string;
    let parsed: Record<string, unknown>;
    try {
      raw = fs.readFileSync(cand.absPath, 'utf8');
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    const indent = detectIndent(raw);
    const changes: string[] = [];
    for (const field of depFields) {
      const renamed = renameDependencyKeyInObject(parsed[field], oldPackageName, newPackageName);
      if (renamed?.changed) {
        parsed[field] = renamed.next;
        changes.push(`${field}: "${oldPackageName}" → "${newPackageName}"`);
      }
    }
    if (changes.length > 0) {
      pendingWrites.push({
        absPath: cand.absPath,
        content: `${JSON.stringify(parsed, null, indent)}\n`,
        isInsideTarget: false,
      });
      packageJsonUpdates.push({
        relativePath: path.relative(workspaceRoot, cand.absPath).replace(/\\/g, '/'),
        changes,
      });
      if (cand.pkgName && !dependentsAffected.includes(cand.pkgName)) {
        dependentsAffected.push(cand.pkgName);
      }
    }
  }

  // 2. Plan source/HTML/CSS updates across all workspace packages
  const sourceFilesUpdated: Array<{ relativePath: string; occurrences: number }> = [];
  let totalReplacements = packageJsonUpdates.reduce((sum, u) => sum + u.changes.length, 0);

  const otherDefinerPkgs = mainPlan
    ? new Set(
        allRegistered
          .filter((r) => r.tag === mainPlan!.oldTag && r.packageName !== targetPkg.name)
          .map((r) => r.packageName)
      )
    : new Set<string>();

  for (const pkg of opts.ctx.packages) {
    const isTarget = pkg.absPath === targetPkg.absPath;
    const pkgDependsOnTarget = pkg.internalDeps.includes(oldPackageName);
    const files = walkWorkspaceCodeFiles(pkg.absPath);

    for (const filePath of files) {
      const absFile = path.resolve(filePath);
      let content: string;
      try {
        content = fs.readFileSync(absFile, 'utf8');
      } catch {
        continue;
      }

      const ext = path.extname(absFile).toLowerCase();
      let next = content;
      let fileOccurrences = 0;

      // (a) Update package specifier imports/exports (`@scope/old` -> `@scope/new`)
      let importedOldPackageInThisFile = false;
      if (ext !== '.css' && ext !== '.scss' && ext !== '.html') {
        const specRes = replacePackageSpecifierReferencesInText(
          next,
          oldPackageName,
          newPackageName
        );
        if (specRes.occurrences > 0) {
          next = specRes.nextContent;
          fileOccurrences += specRes.occurrences;
          importedOldPackageInThisFile = true;
          if (!isTarget && !dependentsAffected.includes(pkg.name)) {
            dependentsAffected.push(pkg.name);
          }
        }
      }

      // (b) Inside target module: update index.html <title>
      if (isTarget && path.basename(absFile) === 'index.html') {
        const titleRegex = new RegExp(`(<title>\\s*)${escapeRegExp(oldFolderName)}(\\s*</title>)`, 'g');
        next = next.replace(titleRegex, (_m, p1, p2) => {
          fileOccurrences++;
          return `${p1}${newFolderName}${p2}`;
        });
      }

      // (c) Main component references (always inside target module; also in dependent packages if not conflicting)
      if (mainPlan) {
        const canUpdateMainTagInThisPkg =
          isTarget ||
          (!otherDefinerPkgs.has(pkg.name) && (pkgDependsOnTarget || importedOldPackageInThisFile));

        if (canUpdateMainTagInThisPkg) {
          const isDef = isTarget && absFile === path.resolve(mainPlan.entry.filePath);
          const isLogic =
            isTarget &&
            absFile ===
              path.resolve(path.dirname(mainPlan.entry.filePath), mainPlan.oldSpec.logicFile);

          const tagRes = replaceComponentTagReferencesInText(
            next,
            ext,
            mainPlan.oldTag,
            mainPlan.newTag,
            isDef
          );
          if (tagRes.occurrences > 0) {
            next = tagRes.nextContent;
            fileOccurrences += tagRes.occurrences;
          }

          if (isTarget) {
            // Update default label / demo strings in triplet files
            if (isDef || isLogic) {
              const labelRegex = new RegExp(`(label\\s*=\\s*["'])${escapeRegExp(mainPlan.oldTag)}(["'])`, 'g');
              next = next.replace(labelRegex, (_m, p1, p2) => {
                fileOccurrences++;
                return `${p1}${mainPlan!.newTag}${p2}`;
              });
            }

            // Update component class name & logic script class name inside the module
            if (ext !== '.css' && ext !== '.scss' && ext !== '.html') {
              const scriptRes = replaceWholeWord(
                next,
                `${mainPlan.oldClassName}Script`,
                `${mainPlan.newClassName}Script`
              );
              if (scriptRes.occurrences > 0) {
                next = scriptRes.nextContent;
                fileOccurrences += scriptRes.occurrences;
              }

              const classRes = replaceWholeWord(next, mainPlan.oldClassName, mainPlan.newClassName);
              if (classRes.occurrences > 0) {
                next = classRes.nextContent;
                fileOccurrences += classRes.occurrences;
              }
            }

            // Update relative triplet imports, src/index.ts exports, and index.html script src
            if (mainPlan.fileRenames.length > 0 || mainPlan.dirRename) {
              const pathReplacements: Array<[string, string]> = [];
              if (isDef) {
                pathReplacements.push([
                  mainPlan.oldSpec.logicImportPath,
                  mainPlan.newSpec.logicImportPath,
                ]);
                pathReplacements.push([mainPlan.oldSpec.styleFile, mainPlan.newSpec.styleFile]);
              }
              if (mainPlan.dirRename) {
                pathReplacements.push([
                  `/${mainPlan.oldTag}/${mainPlan.oldSpec.viewFile}`,
                  `/${mainPlan.newTag}/${mainPlan.newSpec.viewFile}`,
                ]);
                pathReplacements.push([
                  `./${mainPlan.oldTag}/${mainPlan.oldSpec.viewFile}`,
                  `./${mainPlan.newTag}/${mainPlan.newSpec.viewFile}`,
                ]);
                pathReplacements.push([
                  `/${mainPlan.oldTag}/${mainPlan.oldTag}"`,
                  `/${mainPlan.newTag}/${mainPlan.newTag}"`,
                ]);
                pathReplacements.push([
                  `/${mainPlan.oldTag}/${mainPlan.oldTag}'`,
                  `/${mainPlan.newTag}/${mainPlan.newTag}'`,
                ]);
                pathReplacements.push([
                  `./${mainPlan.oldTag}/${mainPlan.oldTag}"`,
                  `./${mainPlan.newTag}/${mainPlan.newTag}"`,
                ]);
                pathReplacements.push([
                  `./${mainPlan.oldTag}/${mainPlan.oldTag}'`,
                  `./${mainPlan.newTag}/${mainPlan.newTag}'`,
                ]);
                pathReplacements.push([`/${mainPlan.oldTag}/`, `/${mainPlan.newTag}/`]);
                pathReplacements.push([`./${mainPlan.oldTag}/`, `./${mainPlan.newTag}/`]);
              }
              pathReplacements.push([
                `/${mainPlan.oldSpec.viewFile}`,
                `/${mainPlan.newSpec.viewFile}`,
              ]);
              pathReplacements.push([
                `./${mainPlan.oldSpec.viewFile}`,
                `./${mainPlan.newSpec.viewFile}`,
              ]);
              pathReplacements.push([
                `/${mainPlan.oldSpec.logicFile}`,
                `/${mainPlan.newSpec.logicFile}`,
              ]);
              pathReplacements.push([
                `./${mainPlan.oldSpec.logicFile}`,
                `./${mainPlan.newSpec.logicFile}`,
              ]);
              pathReplacements.push([`/${mainPlan.oldTag}"`, `/${mainPlan.newTag}"`]);
              pathReplacements.push([`/${mainPlan.oldTag}'`, `/${mainPlan.newTag}'`]);
              pathReplacements.push([`./${mainPlan.oldTag}"`, `./${mainPlan.newTag}"`]);
              pathReplacements.push([`./${mainPlan.oldTag}'`, `./${mainPlan.newTag}'`]);
              pathReplacements.push([
                `${mainPlan.oldSpec.logicImportPath}"`,
                `${mainPlan.newSpec.logicImportPath}"`,
              ]);
              pathReplacements.push([
                `${mainPlan.oldSpec.logicImportPath}'`,
                `${mainPlan.newSpec.logicImportPath}'`,
              ]);

              for (const [fromStr, toStr] of pathReplacements) {
                if (fromStr !== toStr && next.includes(fromStr)) {
                  const parts = next.split(fromStr);
                  fileOccurrences += parts.length - 1;
                  next = parts.join(toStr);
                }
              }
            }
          } else if (
            importedOldPackageInThisFile &&
            ext !== '.css' &&
            ext !== '.scss' &&
            ext !== '.html'
          ) {
            // Consumer file explicitly imported from oldPackageName -> also update named class references
            const classRes = replaceWholeWord(next, mainPlan.oldClassName, mainPlan.newClassName);
            if (classRes.occurrences > 0) {
              next = classRes.nextContent;
              fileOccurrences += classRes.occurrences;
            }
          }
        }
      }

      if (fileOccurrences > 0 && next !== content) {
        pendingWrites.push({ absPath: absFile, content: next, isInsideTarget: isTarget });
        const rawRel = path.relative(workspaceRoot, absFile).replace(/\\/g, '/');
        const displayRel = isTarget
          ? rawRel.replace(oldRelativePath, newRelativePath)
          : rawRel;
        sourceFilesUpdated.push({ relativePath: displayRel, occurrences: fileOccurrences });
        totalReplacements += fileOccurrences;
      }
    }
  }

  // 3. Plan hierarchyIds migration
  const currentIds = { ...(opts.ctx.config.hierarchyIds ?? {}) };
  const nextIds: Record<string, string> = {};
  const hierarchyIdsUpdated: Array<{ from: string; to: string; id: string }> = [];

  for (const [key, id] of Object.entries(currentIds)) {
    if (key === oldRelativePath || key.startsWith(`${oldRelativePath}/`)) {
      const nextKey = `${newRelativePath}${key.slice(oldRelativePath.length)}`;
      nextIds[nextKey] = id;
      hierarchyIdsUpdated.push({ from: key, to: nextKey, id });
    } else {
      nextIds[key] = id;
    }
  }

  // 4. Apply all filesystem edits when not in dryRun mode
  if (!opts.dryRun) {
    // Write files outside & inside target before renaming directories
    for (const write of pendingWrites) {
      fs.writeFileSync(write.absPath, write.content, 'utf8');
    }

    // Rename main component triplet files & folder (if any) inside oldModuleDir
    if (mainPlan) {
      for (const ren of mainPlan.fileRenames) {
        if (fs.existsSync(ren.fromAbs) && !fs.existsSync(ren.toAbs)) {
          fs.renameSync(ren.fromAbs, ren.toAbs);
        }
      }
      if (
        mainPlan.dirRename &&
        fs.existsSync(mainPlan.dirRename.fromAbs) &&
        !fs.existsSync(mainPlan.dirRename.toAbs)
      ) {
        fs.renameSync(mainPlan.dirRename.fromAbs, mainPlan.dirRename.toAbs);
      }
    }

    // Rename module directory itself
    if (oldModuleDir !== newModuleDir) {
      fs.renameSync(oldModuleDir, newModuleDir);
    }

    // Persist migrated hierarchyIds
    if (hierarchyIdsUpdated.length > 0) {
      persistHierarchyIds(opts.ctx, nextIds);
    }
  }

  const allRenamedFiles = mainPlan
    ? [
        ...mainPlan.fileRenames.map((r) => ({ from: r.fromRel, to: r.toRel })),
        ...(mainPlan.dirRename
          ? [{ from: mainPlan.dirRename.fromRel, to: mainPlan.dirRename.toRel }]
          : []),
      ]
    : [];

  return {
    dryRun: Boolean(opts.dryRun),
    oldPackageName,
    newPackageName,
    oldFolderName,
    newFolderName,
    oldRelativePath,
    newRelativePath,
    oldModuleDir,
    newModuleDir,
    mainComponentRenamed: mainPlan
      ? {
          oldTag: mainPlan.oldTag,
          newTag: mainPlan.newTag,
          oldClassName: mainPlan.oldClassName,
          newClassName: mainPlan.newClassName,
          filesRenamed: allRenamedFiles,
        }
      : null,
    hierarchyIdsUpdated,
    packageJsonUpdates,
    sourceFilesUpdated,
    dependentsAffected: dependentsAffected.sort(),
    totalFilesUpdated: packageJsonUpdates.length + sourceFilesUpdated.length,
    totalReplacements,
  };
}
