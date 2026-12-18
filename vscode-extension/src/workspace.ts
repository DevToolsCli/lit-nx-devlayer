import fs from 'node:fs';
import path from 'node:path';

export type PackageMode = 'internal' | 'external';
export type DetectedPackageMode = PackageMode | 'incongruent';

export interface WorkspaceConfigIssue {
  code: string;
  severity: 'error' | 'warning';
  scope: 'root' | 'package';
  packageName?: string;
  filePath: string;
  relativePath: string;
  message: string;
  suggestion: string;
  highlightKey?: string;
  duplicateTag?: string;
  suggestedTag?: string;
}

export type LitPropBindingKind = 'attribute' | 'boolean' | 'property';

export interface LitComponentPropInfo {
  name: string;
  attributeName?: string;
  type: string;
  defaultValue?: string;
  bindingKind?: LitPropBindingKind;
  description?: string;
}

export interface LitComponentEventInfo {
  name: string;
  detailType?: string;
}

export interface LitComponentInfo {
  tag: string;
  className: string;
  packageName: string;
  packageDir: string;
  packageRelPath: string;
  filePath: string;
  relFromSrc: string;
  exportedClass: boolean;
  exportedFromEntry: boolean;
  properties: LitComponentPropInfo[];
  events?: LitComponentEventInfo[];
}

export interface WorkspacePackageInfo {
  name: string;
  folderName: string;
  relativePath: string;
  absPath: string;
  description: string;
  mode: DetectedPackageMode;
  inferredMode: PackageMode;
  entryPoint: string | null;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  internalDeps: string[];
  dependents: string[];
  components: LitComponentInfo[];
  configIssues: WorkspaceConfigIssue[];
}

export type ComponentIdMode = 'always' | 'on-collision' | 'off';

export interface WorkspaceIndex {
  workspaceRoot: string;
  workspaceName: string;
  scope: string;
  packagesDir: string;
  appsDir: string;
  componentIdMode: ComponentIdMode;
  hierarchyIds: Record<string, string>;
  viteTemplatePath: string;
  viteTemplateExists: boolean;
  viteTemplateOutdatedCount: number;
  packages: WorkspacePackageInfo[];
  cycles: string[][];
  configIssues: WorkspaceConfigIssue[];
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

export function stripJsonComments(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  let cleaned = '';
  inString = false;
  escaped = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }

  return cleaned;
}

function readTsconfigSafe(filePath: string): {
  exists: boolean;
  parsed: Record<string, unknown> | null;
  parseError?: string;
} {
  if (!fs.existsSync(filePath)) return { exists: false, parsed: null };
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(stripJsonComments(raw));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { exists: true, parsed: parsed as Record<string, unknown> };
    }
    return { exists: true, parsed: null, parseError: 'El archivo no contiene un objeto JSON.' };
  } catch (err) {
    return { exists: true, parsed: null, parseError: (err as Error).message };
  }
}

function resolveExtendsPath(fromFile: string, ext: string): string | null {
  if (!ext.startsWith('.')) return null;
  const candidate = path.resolve(path.dirname(fromFile), ext);
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  if (!candidate.endsWith('.json') && fs.existsSync(`${candidate}.json`)) return `${candidate}.json`;
  return null;
}

function resolveEffectiveCompilerOptions(
  tsconfigPath: string,
  visited = new Set<string>()
): {
  options: Record<string, unknown>;
  chain: string[];
  parseError?: string;
} {
  const abs = path.resolve(tsconfigPath);
  if (visited.has(abs)) return { options: {}, chain: [] };
  visited.add(abs);

  const read = readTsconfigSafe(abs);
  if (!read.exists || !read.parsed) {
    return { options: {}, chain: [], parseError: read.parseError };
  }

  let merged: Record<string, unknown> = {};
  const chain: string[] = [];
  const extRaw = read.parsed.extends;
  const extList = Array.isArray(extRaw) ? extRaw : typeof extRaw === 'string' ? [extRaw] : [];
  for (const ext of extList) {
    if (typeof ext !== 'string') continue;
    const parent = resolveExtendsPath(abs, ext);
    if (parent) {
      const parentRes = resolveEffectiveCompilerOptions(parent, visited);
      merged = { ...merged, ...parentRes.options };
      chain.push(...parentRes.chain);
    }
  }

  const localOpts =
    read.parsed.compilerOptions &&
    typeof read.parsed.compilerOptions === 'object' &&
    !Array.isArray(read.parsed.compilerOptions)
      ? (read.parsed.compilerOptions as Record<string, unknown>)
      : {};

  merged = { ...merged, ...localOpts };
  chain.push(abs);
  return { options: merged, chain };
}

function hasDomLib(libValue: unknown): boolean {
  return Array.isArray(libValue) && libValue.some((e) => typeof e === 'string' && e.toLowerCase() === 'dom');
}

function hasViteLibBuild(pkgDir: string): boolean {
  const vitePath = path.join(pkgDir, 'vite.config.ts');
  if (!fs.existsSync(vitePath)) return false;
  try {
    return /\bbuild\s*:\s*\{[\s\S]*?\blib\s*:\s*\{/.test(fs.readFileSync(vitePath, 'utf8'));
  } catch {
    return false;
  }
}

function hasDistEntrypoints(pkgJson: Record<string, unknown> | null): boolean {
  if (!pkgJson) return false;
  const main = typeof pkgJson.main === 'string' ? pkgJson.main : '';
  const types = typeof pkgJson.types === 'string' ? pkgJson.types : '';
  if (main.includes('dist/') || types.includes('dist/')) return true;
  const exp = pkgJson.exports;
  if (exp && typeof exp === 'object' && !Array.isArray(exp)) {
    const dot = (exp as Record<string, unknown>)['.'];
    if (typeof dot === 'string' && dot.includes('dist/')) return true;
    if (dot && typeof dot === 'object' && !Array.isArray(dot)) {
      return Object.values(dot as Record<string, unknown>).some(
        (v) => typeof v === 'string' && v.includes('dist/')
      );
    }
  }
  return false;
}

function inspectTsconfigConflicts(
  effective: Record<string, unknown>,
  filePath: string,
  workspaceRoot: string,
  packageName: string
): WorkspaceConfigIssue[] {
  const issues: WorkspaceConfigIssue[] = [];
  const relativePath = path.relative(workspaceRoot, filePath).replace(/\\/g, '/');

  const composite = effective.composite === true;
  const declaration = effective.declaration === true;
  const declarationMap = effective.declarationMap === true;
  const emitDeclarationOnly = effective.emitDeclarationOnly === true;
  const noEmit = effective.noEmit === true;
  const allowImportingTsExtensions = effective.allowImportingTsExtensions === true;

  if (declarationMap && !declaration && !composite) {
    issues.push({
      code: 'PKG_DECLARATION_MAP_CONFLICT',
      severity: 'error',
      scope: 'package',
      packageName,
      filePath,
      relativePath,
      highlightKey: 'declarationMap',
      message:
        'TS5069: "declarationMap": true activo (heredado o local) sin "declaration": true ni "composite": true.',
      suggestion: 'Desactiva "declarationMap": false o neutraliza tsconfig.base.json.',
    });
  }

  if (noEmit && (composite || emitDeclarationOnly)) {
    issues.push({
      code: 'PKG_NO_EMIT_CONFLICT',
      severity: 'error',
      scope: 'package',
      packageName,
      filePath,
      relativePath,
      highlightKey: 'noEmit',
      message: 'TS5053/TS6310: "noEmit": true entra en conflicto con "composite" o "emitDeclarationOnly".',
      suggestion: 'Desactiva composite/emitDeclarationOnly o limpia tsconfig.base.json.',
    });
  }

  if (allowImportingTsExtensions && !noEmit && !emitDeclarationOnly) {
    issues.push({
      code: 'PKG_ALLOW_TS_EXT_CONFLICT',
      severity: 'error',
      scope: 'package',
      packageName,
      filePath,
      relativePath,
      highlightKey: 'allowImportingTsExtensions',
      message:
        'TS5096: "allowImportingTsExtensions": true requiere "noEmit": true o "emitDeclarationOnly": true.',
      suggestion: 'Desactiva allowImportingTsExtensions o habilita emitDeclarationOnly.',
    });
  }

  return issues;
}

function inspectPackageConfig(
  workspaceRoot: string,
  pkgDir: string,
  pkgName: string,
  folderName: string,
  pkgJson: Record<string, unknown>,
  scope: string
): {
  inferredMode: PackageMode;
  mode: DetectedPackageMode;
  issues: WorkspaceConfigIssue[];
} {
  const baseTsconfigPath = path.join(workspaceRoot, 'tsconfig.base.json');
  const baseExists = fs.existsSync(baseTsconfigPath);
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  const tsconfigPath = path.join(pkgDir, 'tsconfig.json');
  const tsconfigLibPath = path.join(pkgDir, 'tsconfig.lib.json');

  const hasTsconfig = fs.existsSync(tsconfigPath);
  const hasTsconfigLib = fs.existsSync(tsconfigLibPath);
  const viteLib = hasViteLibBuild(pkgDir);
  const distEntry = hasDistEntrypoints(pkgJson);
  const srcEntry =
    (typeof pkgJson.main === 'string' && pkgJson.main.includes('src/')) ||
    (typeof pkgJson.types === 'string' && pkgJson.types.includes('src/'));

  const externalSignals = [
    distEntry,
    hasTsconfigLib,
    viteLib,
    pkgJson.private === false && Array.isArray(pkgJson.files),
  ].filter(Boolean).length;

  const inferredMode: PackageMode = externalSignals >= 1 ? 'external' : 'internal';
  const issues: WorkspaceConfigIssue[] = [];

  if (!hasTsconfig) {
    issues.push({
      code: 'PKG_TSCONFIG_MISSING',
      severity: 'error',
      scope: 'package',
      packageName: pkgName,
      filePath: pkgJsonPath,
      relativePath: path.relative(workspaceRoot, tsconfigPath).replace(/\\/g, '/'),
      highlightKey: 'name',
      message: `El paquete ${pkgName} no tiene tsconfig.json.`,
      suggestion: 'Ejecuta "lit-nx: Diagnosticar configuración" para generarlo.',
    });
  } else {
    const resolved = resolveEffectiveCompilerOptions(tsconfigPath);
    if (resolved.parseError) {
      issues.push({
        code: 'PKG_TSCONFIG_INVALID',
        severity: 'error',
        scope: 'package',
        packageName: pkgName,
        filePath: tsconfigPath,
        relativePath: path.relative(workspaceRoot, tsconfigPath).replace(/\\/g, '/'),
        message: `tsconfig.json inválido: ${resolved.parseError}`,
        suggestion: 'Corrige la sintaxis JSON o repara con lit-nx doctor.',
      });
    } else {
      if (baseExists && !resolved.chain.includes(path.resolve(baseTsconfigPath))) {
        issues.push({
          code: 'PKG_TSCONFIG_NOT_EXTENDING_BASE',
          severity: 'warning',
          scope: 'package',
          packageName: pkgName,
          filePath: tsconfigPath,
          relativePath: path.relative(workspaceRoot, tsconfigPath).replace(/\\/g, '/'),
          highlightKey: 'compilerOptions',
          message: 'tsconfig.json no hereda de tsconfig.base.json.',
          suggestion: 'Agrega "extends" hacia tsconfig.base.json para compartir la base Lit.',
        });
      }

      issues.push(...inspectTsconfigConflicts(resolved.options, tsconfigPath, workspaceRoot, pkgName));

      const modRes =
        typeof resolved.options.moduleResolution === 'string'
          ? resolved.options.moduleResolution.toLowerCase()
          : '';
      const missingLit: string[] = [];
      if (resolved.options.experimentalDecorators !== true) missingLit.push('experimentalDecorators');
      if (resolved.options.useDefineForClassFields !== false) {
        missingLit.push('useDefineForClassFields: false');
      }
      if (modRes !== 'bundler') missingLit.push('moduleResolution: "bundler"');
      if (!hasDomLib(resolved.options.lib)) missingLit.push('lib: DOM');

      if (missingLit.length > 0) {
        issues.push({
          code: 'PKG_LIT_OPTIONS_MISSING',
          severity: 'warning',
          scope: 'package',
          packageName: pkgName,
          filePath: tsconfigPath,
          relativePath: path.relative(workspaceRoot, tsconfigPath).replace(/\\/g, '/'),
          highlightKey: 'compilerOptions',
          message: `Faltan opciones recomendadas para Lit: ${missingLit.join(', ')}.`,
          suggestion: 'Estandariza tsconfig.base.json o completa las opciones en el paquete.',
        });
      }

      if (inferredMode === 'internal') {
        const hasUnexpectedEmit =
          resolved.options.noEmit !== true ||
          resolved.options.composite === true ||
          resolved.options.declaration === true ||
          resolved.options.declarationMap === true ||
          resolved.options.emitDeclarationOnly === true;
        if (hasUnexpectedEmit) {
          issues.push({
            code: 'PKG_INTERNAL_EMIT_MISMATCH',
            severity: 'warning',
            scope: 'package',
            packageName: pkgName,
            filePath: tsconfigPath,
            relativePath: path.relative(workspaceRoot, tsconfigPath).replace(/\\/g, '/'),
            highlightKey: 'compilerOptions',
            message:
              'Módulo interno sin "noEmit": true o con flags de declaración/composite activos.',
            suggestion: 'Alinea el paquete como interno o conviértelo a librería externa.',
          });
        }
      }
    }
  }

  if (inferredMode === 'external') {
    const missingExt: string[] = [];
    if (!distEntry) missingExt.push('main/types/exports a ./dist/*');
    if (!hasTsconfigLib) missingExt.push('tsconfig.lib.json');
    if (!viteLib) missingExt.push('build.lib en vite.config.ts');
    const scripts =
      pkgJson.scripts && typeof pkgJson.scripts === 'object'
        ? (pkgJson.scripts as Record<string, string>)
        : {};
    if (!scripts.build || !scripts.build.includes('tsconfig.lib.json')) {
      missingExt.push('script build con tsc -p tsconfig.lib.json');
    }
    const exp = pkgJson.exports as Record<string, unknown> | undefined;
    const dot =
      exp && typeof exp['.'] === 'object' && exp['.'] !== null
        ? (exp['.'] as Record<string, unknown>)
        : null;
    if (!dot || typeof dot[`${scope}/source`] !== 'string') {
      missingExt.push(`exports["."]["${scope}/source"]`);
    }

    if (missingExt.length > 0) {
      issues.push({
        code: srcEntry ? 'PKG_MODE_SIGNALS_CONFLICT' : 'PKG_EXTERNAL_INCOMPLETE',
        severity: srcEntry ? 'error' : 'warning',
        scope: 'package',
        packageName: pkgName,
        filePath: pkgJsonPath,
        relativePath: path.relative(workspaceRoot, pkgJsonPath).replace(/\\/g, '/'),
        highlightKey: 'main',
        message: srcEntry
          ? `Señales mezcladas entre interno y externo; faltan piezas externas: ${missingExt.join(', ')}.`
          : `Librería externa incompleta: falta ${missingExt.join(', ')}.`,
        suggestion: `Convierte ${folderName} explícitamente a librería externa o interna.`,
      });
    }

    if (hasTsconfigLib) {
      const resolvedLib = resolveEffectiveCompilerOptions(tsconfigLibPath);
      if (!resolvedLib.parseError) {
        issues.push(
          ...inspectTsconfigConflicts(resolvedLib.options, tsconfigLibPath, workspaceRoot, pkgName)
        );
        if (
          resolvedLib.options.noEmit === true ||
          resolvedLib.options.declaration !== true ||
          resolvedLib.options.emitDeclarationOnly !== true
        ) {
          issues.push({
            code: 'PKG_EXTERNAL_INCOMPLETE',
            severity: 'error',
            scope: 'package',
            packageName: pkgName,
            filePath: tsconfigLibPath,
            relativePath: path.relative(workspaceRoot, tsconfigLibPath).replace(/\\/g, '/'),
            highlightKey: 'compilerOptions',
            message:
              'tsconfig.lib.json requiere "noEmit": false, "declaration": true y "emitDeclarationOnly": true.',
            suggestion: `Repara ${folderName} en modo externo.`,
          });
        }
      }
    }
  }

  const isIncongruent = issues.some(
    (i) =>
      i.severity === 'error' ||
      i.code === 'PKG_MODE_SIGNALS_CONFLICT' ||
      i.code === 'PKG_EXTERNAL_INCOMPLETE' ||
      i.code === 'PKG_INTERNAL_EMIT_MISMATCH'
  );

  return {
    inferredMode,
    mode: isIncongruent ? 'incongruent' : inferredMode,
    issues,
  };
}

function inspectRootTsconfigIssues(
  workspaceRoot: string,
  scope: string,
  packages: WorkspacePackageInfo[]
): WorkspaceConfigIssue[] {
  const basePath = path.join(workspaceRoot, 'tsconfig.base.json');
  const issues: WorkspaceConfigIssue[] = [];
  const hasExternal = packages.some((p) => p.inferredMode === 'external');
  const hasInternal = packages.some((p) => p.inferredMode === 'internal');

  const read = readTsconfigSafe(basePath);
  if (!read.exists || !read.parsed) return issues;

  const co =
    read.parsed.compilerOptions &&
    typeof read.parsed.compilerOptions === 'object' &&
    !Array.isArray(read.parsed.compilerOptions)
      ? (read.parsed.compilerOptions as Record<string, unknown>)
      : {};

  const activeEmit: string[] = [];
  if (co.composite === true) activeEmit.push('composite');
  if (co.declaration === true) activeEmit.push('declaration');
  if (co.declarationMap === true) activeEmit.push('declarationMap');
  if (co.emitDeclarationOnly === true) activeEmit.push('emitDeclarationOnly');
  if (co.noEmit === true && hasExternal) activeEmit.push('noEmit');

  if (activeEmit.length > 0) {
    issues.push({
      code: 'BASE_EMIT_FLAGS_CONFLICT',
      severity:
        (co.composite === true || co.declarationMap === true || co.emitDeclarationOnly === true) &&
        hasInternal
          ? 'error'
          : 'warning',
      scope: 'root',
      filePath: basePath,
      relativePath: 'tsconfig.base.json',
      highlightKey: activeEmit[0],
      message: `tsconfig.base.json define flags de emit/librería (${activeEmit.join(', ')}) que discrepan con los paquetes individuales.`,
      suggestion:
        'Estandariza tsconfig.base.json para componentes Lit (sin flags de emit) o sobrescribe en cada paquete.',
    });
  }

  const modRes = typeof co.moduleResolution === 'string' ? co.moduleResolution.toLowerCase() : '';
  const missingBaseLit: string[] = [];
  if (co.experimentalDecorators !== true) missingBaseLit.push('experimentalDecorators');
  if (co.useDefineForClassFields !== false) missingBaseLit.push('useDefineForClassFields: false');
  if (modRes !== 'bundler') missingBaseLit.push('moduleResolution: "bundler"');
  if (!hasDomLib(co.lib)) missingBaseLit.push('lib: DOM');

  if (missingBaseLit.length > 0) {
    issues.push({
      code: 'BASE_NOT_LIT_COMPATIBLE',
      severity: 'warning',
      scope: 'root',
      filePath: basePath,
      relativePath: 'tsconfig.base.json',
      highlightKey: 'moduleResolution',
      message: `tsconfig.base.json no tiene la base recomendada para componentes Lit (falta ${missingBaseLit.join(', ')}).`,
      suggestion: 'Estandariza tsconfig.base.json como base Lit compartida.',
    });
  }

  const customConds = Array.isArray(co.customConditions)
    ? co.customConditions.filter((c): c is string => typeof c === 'string')
    : [];
  if (hasExternal && !customConds.includes(`${scope}/source`)) {
    issues.push({
      code: 'BASE_MISSING_CUSTOM_CONDITIONS',
      severity: 'warning',
      scope: 'root',
      filePath: basePath,
      relativePath: 'tsconfig.base.json',
      highlightKey: 'customConditions',
      message: `Falta "${scope}/source" en customConditions para resolver librerías externas desde fuente en el monorepo.`,
      suggestion: `Agrega "${scope}/source" a compilerOptions.customConditions.`,
    });
  }

  return issues;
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
  viteTemplate: string;
  componentIdMode: ComponentIdMode;
  hierarchyIds: Record<string, string>;
} {
  const fileCfg = readJsonSafe(path.join(workspaceRoot, 'nx-lit.json'));
  const rootPkg = readJsonSafe(path.join(workspaceRoot, 'package.json'));
  const pkgCfgRaw = rootPkg ? (rootPkg['nx-lit'] ?? rootPkg.litNx) : null;
  const pkgCfg =
    pkgCfgRaw && typeof pkgCfgRaw === 'object' && !Array.isArray(pkgCfgRaw)
      ? (pkgCfgRaw as Record<string, unknown>)
      : null;

  const active = fileCfg ?? pkgCfg ?? {};
  let scope = typeof active.scope === 'string' && active.scope ? active.scope : '';
  if (!scope && typeof rootPkg?.name === 'string' && rootPkg.name.startsWith('@') && rootPkg.name.includes('/')) {
    scope = rootPkg.name.slice(0, rootPkg.name.indexOf('/'));
  }

  const compObj =
    active.component && typeof active.component === 'object' && !Array.isArray(active.component)
      ? (active.component as Record<string, unknown>)
      : null;
  const rawMode = compObj?.idMode;
  const componentIdMode: ComponentIdMode =
    rawMode === 'always' || rawMode === 'on-collision' || rawMode === 'off'
      ? rawMode
      : 'on-collision';

  const rawIds =
    active.hierarchyIds &&
    typeof active.hierarchyIds === 'object' &&
    !Array.isArray(active.hierarchyIds)
      ? (active.hierarchyIds as Record<string, unknown>)
      : {};
  const hierarchyIds: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawIds)) {
    if (typeof v === 'string' && v.trim()) hierarchyIds[k] = v.trim();
  }

  return {
    scope: scope || '@org',
    packagesDir: typeof active.packagesDir === 'string' && active.packagesDir ? active.packagesDir : 'packages',
    appsDir: typeof active.appsDir === 'string' && active.appsDir ? active.appsDir : 'apps',
    viteTemplate:
      typeof active.viteTemplate === 'string' && active.viteTemplate.trim()
        ? active.viteTemplate.trim()
        : 'vite.template.ts',
    componentIdMode,
    hierarchyIds,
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

function collectTsFiles(dir: string, out: string[] = [], depth = 0): string[] {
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
      collectTsFiles(abs, out, depth + 1);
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

function inferTypeFromDefaultValue(defaultValue?: string): string | null {
  if (!defaultValue) return null;
  const trimmed = defaultValue.trim();
  if (!trimmed) return null;
  if (/^["'`]/.test(trimmed)) return 'string';
  if (trimmed === 'true' || trimmed === 'false') return 'boolean';
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return 'number';
  if (trimmed.startsWith('[')) return 'unknown[]';
  if (trimmed.startsWith('{')) return 'object';
  return null;
}

function classifyPropBinding(
  typeStr: string,
  decoratorType: string | null,
  attributeDisabled: boolean
): LitPropBindingKind {
  if (attributeDisabled) return 'property';

  const normalized = (typeStr || '').trim();
  const lower = normalized.toLowerCase();
  const decLower = (decoratorType || '').toLowerCase();

  if (lower === 'boolean' || decLower === 'boolean' || /\bboolean\b/.test(lower)) {
    return 'boolean';
  }
  if (
    lower === 'string' ||
    decLower === 'string' ||
    // String literal union like `"sm" | "md" | "lg"`
    /^(?:["'][^"']*["']\s*\|\s*)*["'][^"']*["']$/.test(normalized)
  ) {
    return 'attribute';
  }
  if (
    lower === 'number' ||
    decLower === 'number' ||
    decLower === 'array' ||
    decLower === 'object' ||
    /\[\]$/.test(normalized) ||
    /^(?:Array|Record|Map|Set|ReadonlyArray|Partial|Required|Pick|Omit)</.test(normalized) ||
    lower === 'object' ||
    // Custom PascalCase interface / type (excluding String/Boolean/Number already checked)
    /^[A-Z][A-Za-z0-9_]*(?:\s*\|\s*(?:null|undefined))*$/.test(normalized)
  ) {
    return 'property';
  }
  return 'attribute';
}

function extractLeadingComment(source: string, matchIndex: number): string | undefined {
  const before = source.slice(Math.max(0, matchIndex - 400), matchIndex).trimEnd();
  // JSDoc block comment `/** ... */`
  const jsdocMatch = /\/\*\*([\s\S]*?)\*\/$/.exec(before);
  if (jsdocMatch) {
    const cleaned = jsdocMatch[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\*\s?/, '').trim())
      .filter((line) => line && !line.startsWith('@'))
      .join(' ')
      .trim();
    return cleaned || undefined;
  }
  // Single line comment `// ...` immediately preceding
  const lineMatch = /(?:^|\n)[ \t]*\/\/[ \t]*(.+)$/.exec(before);
  if (lineMatch) {
    return lineMatch[1].trim() || undefined;
  }
  return undefined;
}

export function extractLitProperties(source: string): LitComponentPropInfo[] {
  const props: LitComponentPropInfo[] = [];
  const propRegex =
    /@property\s*\(([^)]*)\)\s*(?:(?:public|private|protected|readonly|declare|override)\s+)*([a-zA-Z_$][a-zA-Z0-9_$]*)\s*[?!]?\s*(?::\s*([^=;\n]+))?(?:\s*=\s*([^;\n]+))?/g;
  let match: RegExpExecArray | null;
  while ((match = propRegex.exec(source)) !== null) {
    const rawOpts = match[1] ?? '';
    const name = match[2];
    const tsTypeRaw = match[3]?.trim().replace(/\s+/g, ' ');
    const defaultValue = match[4]?.trim().replace(/\s+/g, ' ');
    if (!name || props.some((p) => p.name === name)) continue;

    const decTypeMatch = /\btype\s*:\s*([A-Za-z_$][A-Za-z0-9_$]*)/.exec(rawOpts);
    const decoratorType = decTypeMatch ? decTypeMatch[1] : null;

    const attrFalse = /\battribute\s*:\s*false\b/.test(rawOpts);
    const attrStringMatch = /\battribute\s*:\s*["']([^"']+)["']/.exec(rawOpts);
    const attributeName = attrFalse
      ? undefined
      : attrStringMatch
        ? attrStringMatch[1]
        : name.toLowerCase();

    const inferredType =
      tsTypeRaw ||
      (decoratorType ? decoratorType.toLowerCase() : null) ||
      inferTypeFromDefaultValue(defaultValue) ||
      'unknown';

    const bindingKind = classifyPropBinding(inferredType, decoratorType, attrFalse);
    const description = extractLeadingComment(source, match.index);

    props.push({
      name,
      attributeName,
      type: inferredType,
      defaultValue,
      bindingKind,
      description,
    });
  }
  return props;
}

export function extractLitEvents(source: string): LitComponentEventInfo[] {
  const events: LitComponentEventInfo[] = [];
  const eventRegex = /new\s+CustomEvent(?:\s*<([^>]+)>)?\s*\(\s*["']([a-zA-Z][a-zA-Z0-9:._-]*)["']/g;
  let match: RegExpExecArray | null;
  while ((match = eventRegex.exec(source)) !== null) {
    const detailType = match[1]?.trim().replace(/\s+/g, ' ');
    const name = match[2];
    if (name && !events.some((e) => e.name === name)) {
      events.push({ name, detailType });
    }
  }
  return events;
}

function isExportedFromEntry(srcDir: string, relFromSrcNoExt: string): boolean {
  const indexPath = path.join(srcDir, 'index.ts');
  if (!fs.existsSync(indexPath)) return false;
  try {
    const content = fs.readFileSync(indexPath, 'utf8');
    const normalized = relFromSrcNoExt.replace(/\\/g, '/').replace(/^\.\//, '');
    const candidates = [
      `./${normalized}`,
      `./${normalized}.ts`,
      `./${normalized}.js`,
    ];
    if (normalized.endsWith('/index')) {
      candidates.push(`./${normalized.slice(0, -'/index'.length)}`);
    }
    return candidates.some((c) => content.includes(`"${c}"`) || content.includes(`'${c}'`));
  } catch {
    return false;
  }
}

export function discoverPackageLitComponents(
  pkgDir: string,
  packageName: string,
  packageRelPath: string
): LitComponentInfo[] {
  const srcDir = path.join(pkgDir, 'src');
  if (!fs.existsSync(srcDir)) return [];

  const files = collectTsFiles(srcDir);
  const components: LitComponentInfo[] = [];
  const seenTags = new Set<string>();

  const decoratorRegex =
    /@customElement\s*\(\s*["']([a-z][a-z0-9-]*)["']\s*\)[\s\S]{0,220}?\b(export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  const defineRegex =
    /customElements\.define\s*\(\s*["']([a-z][a-z0-9-]*)["']\s*,\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\)/g;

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

    const relFromSrc = path
      .relative(srcDir, filePath)
      .replace(/\\/g, '/')
      .replace(/\.(?:ts|tsx|js|jsx)$/, '');
    const exportedFromEntry = isExportedFromEntry(srcDir, relFromSrc);
    const properties = extractLitProperties(content);
    const events = extractLitEvents(content);

    decoratorRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = decoratorRegex.exec(content)) !== null) {
      const tag = match[1];
      const exportedClass = Boolean(match[2]);
      const className = match[3];
      if (!tag.includes('-') || seenTags.has(tag)) continue;
      seenTags.add(tag);
      components.push({
        tag,
        className,
        packageName,
        packageDir: pkgDir,
        packageRelPath,
        filePath,
        relFromSrc,
        exportedClass,
        exportedFromEntry,
        properties,
        events,
      });
    }

    defineRegex.lastIndex = 0;
    while ((match = defineRegex.exec(content)) !== null) {
      const tag = match[1];
      const className = match[2];
      if (!tag.includes('-') || seenTags.has(tag)) continue;
      seenTags.add(tag);
      const exportedClass = new RegExp(`\\bexport\\s+class\\s+${className}\\b`).test(content);
      components.push({
        tag,
        className,
        packageName,
        packageDir: pkgDir,
        packageRelPath,
        filePath,
        relFromSrc,
        exportedClass,
        exportedFromEntry,
        properties,
        events,
      });
    }
  }

  return components.sort((a, b) => a.tag.localeCompare(b.tag));
}

function toKebabCase(raw: string): string {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s./\\]+/g, '-')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function combineTagParts(prefixParts: string[], desiredTag: string): string {
  const cleanTag = toKebabCase(desiredTag);
  const cleanPrefixes = prefixParts.map((p) => toKebabCase(p)).filter(Boolean);
  if (cleanPrefixes.length === 0) return cleanTag;

  const joinedPrefix = cleanPrefixes.join('-');
  if (cleanTag === joinedPrefix || cleanTag.startsWith(`${joinedPrefix}-`)) {
    return cleanTag;
  }

  const firstPrefixSeg = cleanPrefixes[0].split('-')[0];
  const tagSegs = cleanTag.split('-');
  if (
    firstPrefixSeg &&
    tagSegs.length >= 2 &&
    tagSegs[0] === firstPrefixSeg &&
    cleanPrefixes[0].includes('-')
  ) {
    return `${joinedPrefix}-${tagSegs.slice(1).join('-')}`;
  }

  return `${joinedPrefix}-${cleanTag}`;
}

export function suggestHierarchicalComponentTag(opts: {
  desiredTag: string;
  moduleFolder?: string | null;
  subfoldersFromSrc?: string[];
  existingTags: Set<string>;
}): string {
  const desired = toKebabCase(opts.desiredTag);
  const mod = opts.moduleFolder ? toKebabCase(opts.moduleFolder) : '';
  const subs = (opts.subfoldersFromSrc ?? [])
    .map((s) => toKebabCase(s))
    .filter((s) => Boolean(s) && s !== desired && s !== mod);

  const candidates: string[] = [];
  if (mod) {
    candidates.push(combineTagParts([mod], desired));
  }
  if (mod && subs.length > 0) {
    candidates.push(combineTagParts([mod, ...subs], desired));
  } else if (subs.length > 0) {
    candidates.push(combineTagParts(subs, desired));
  }

  for (const cand of candidates) {
    if (VALID_COMPONENT_TAG_REGEX.test(cand) && !opts.existingTags.has(cand)) {
      return cand;
    }
  }

  const base = candidates[0] || desired;
  let counter = 2;
  while (opts.existingTags.has(`${base}-${counter}`)) {
    counter++;
  }
  return `${base}-${counter}`;
}

export interface DuplicateTagCheckResult {
  duplicate: boolean;
  existing?: LitComponentInfo;
  suggestedTag?: string;
}

function derivePreviewShortId(moduleRelPath: string, hierarchyIds: Record<string, string>): string {
  const existing = hierarchyIds[moduleRelPath];
  if (existing) return existing;
  // Lightweight deterministic 2-char preview when not yet persisted (CLI persists random unique ID on write)
  let hash = 5381;
  for (let i = 0; i < moduleRelPath.length; i++) {
    hash = ((hash << 5) + hash + moduleRelPath.charCodeAt(i)) >>> 0;
  }
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  return `${chars[hash % 36]}${chars[Math.floor(hash / 36) % 36]}`;
}

export function findDuplicateComponentTag(
  index: WorkspaceIndex,
  desiredTag: string,
  targetDir: string
): DuplicateTagCheckResult {
  const cleanTag = toKebabCase(desiredTag);
  const allComponents = index.packages.flatMap((p) => p.components);
  const existing = allComponents.find((c) => c.tag === cleanTag);
  if (!existing) {
    return { duplicate: false };
  }

  const containingPkg = findContainingPackage(index, targetDir);
  const modRel =
    containingPkg?.relativePath ??
    path.relative(index.workspaceRoot, targetDir).replace(/\\/g, '/');
  const shortId = derivePreviewShortId(modRel, index.hierarchyIds);
  const existingSet = new Set(allComponents.map((c) => c.tag));
  const idCandidate = `${cleanTag}-${shortId}`;

  const suggestedTag =
    VALID_COMPONENT_TAG_REGEX.test(idCandidate) && !existingSet.has(idCandidate)
      ? idCandidate
      : suggestHierarchicalComponentTag({
          desiredTag: cleanTag,
          moduleFolder: containingPkg?.folderName ?? path.basename(targetDir),
          existingTags: existingSet,
        });

  return { duplicate: true, existing, suggestedTag };
}

function inspectDuplicateComponentTagIssues(
  workspaceRoot: string,
  packages: WorkspacePackageInfo[],
  hierarchyIds: Record<string, string>
): WorkspaceConfigIssue[] {
  const byTag = new Map<string, LitComponentInfo[]>();
  const allTags = new Set<string>();

  for (const pkg of packages) {
    for (const comp of pkg.components) {
      allTags.add(comp.tag);
      const list = byTag.get(comp.tag) ?? [];
      list.push(comp);
      byTag.set(comp.tag, list);
    }
  }

  const issues: WorkspaceConfigIssue[] = [];
  for (const [tag, entries] of byTag.entries()) {
    if (entries.length < 2) continue;

    for (const entry of entries) {
      const others = entries
        .filter((e) => e.filePath !== entry.filePath)
        .map((e) => `${e.packageName} (${path.relative(workspaceRoot, e.filePath).replace(/\\/g, '/')})`)
        .join(', ');

      const pkg = packages.find((p) => p.absPath === entry.packageDir);
      const modRel = pkg?.relativePath ?? entry.packageRelPath;
      const shortId = derivePreviewShortId(modRel, hierarchyIds);
      const idCand = `${tag}-${shortId}`;
      const suggestedTag =
        VALID_COMPONENT_TAG_REGEX.test(idCand) && !allTags.has(idCand)
          ? idCand
          : suggestHierarchicalComponentTag({
              desiredTag: tag,
              moduleFolder: pkg?.folderName ?? path.basename(entry.packageDir),
              existingTags: allTags,
            });

      const relPath = path.relative(workspaceRoot, entry.filePath).replace(/\\/g, '/');
      const issue: WorkspaceConfigIssue = {
        code: 'DUPLICATE_COMPONENT_TAG',
        severity: 'error',
        scope: 'package',
        packageName: entry.packageName,
        filePath: entry.filePath,
        relativePath: relPath,
        highlightKey: tag,
        duplicateTag: tag,
        suggestedTag,
        message: `El custom element "<${tag}>" está duplicado en el proyecto (también registrado en ${others}).`,
        suggestion: `Migra a ID jerárquico corto (ej. "<${suggestedTag}>") actualizando referencias en todo el proyecto.`,
      };
      issues.push(issue);
      pkg?.configIssues.push(issue);
    }
  }

  return issues;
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

      const inspection = inspectPackageConfig(
        workspaceRoot,
        absPath,
        name,
        entry.name,
        pkg,
        meta.scope
      );

      const pkgRelPath = path.relative(workspaceRoot, absPath).replace(/\\/g, '/');
      const components = discoverPackageLitComponents(absPath, name, pkgRelPath);

      packages.push({
        name,
        folderName: entry.name,
        relativePath: pkgRelPath,
        absPath,
        description,
        mode: inspection.mode,
        inferredMode: inspection.inferredMode,
        entryPoint: candidateEntry,
        scripts,
        dependencies,
        devDependencies,
        peerDependencies,
        internalDeps: [],
        dependents: [],
        components,
        configIssues: inspection.issues,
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

  const rootIssues = inspectRootTsconfigIssues(workspaceRoot, meta.scope, packages);
  const duplicateTagIssues = inspectDuplicateComponentTagIssues(
    workspaceRoot,
    packages,
    meta.hierarchyIds
  );
  const configIssues = [
    ...rootIssues,
    ...packages.flatMap((p) => p.configIssues.filter((i) => i.code !== 'DUPLICATE_COMPONENT_TAG')),
    ...duplicateTagIssues,
  ];

  const viteTemplatePath = path.resolve(workspaceRoot, meta.viteTemplate);
  const viteTemplateExists = fs.existsSync(viteTemplatePath);
  let viteTemplateOutdatedCount = 0;
  if (viteTemplateExists) {
    try {
      const tplContent = fs.readFileSync(viteTemplatePath, 'utf8');
      const cleanApps = meta.appsDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      for (const pkg of packages) {
        if (cleanApps && (pkg.relativePath === cleanApps || pkg.relativePath.startsWith(`${cleanApps}/`))) {
          continue;
        }
        const vitePath = path.join(pkg.absPath, 'vite.config.ts');
        if (!fs.existsSync(vitePath)) {
          viteTemplateOutdatedCount++;
          continue;
        }
        const cur = fs.readFileSync(vitePath, 'utf8');
        if (pkg.inferredMode === 'internal' && cur !== tplContent) {
          viteTemplateOutdatedCount++;
        } else if (pkg.inferredMode === 'external' && !cur.includes(tplContent.trim().slice(0, 40))) {
          // Lightweight heuristic; exact sync runs via CLI
          viteTemplateOutdatedCount++;
        }
      }
    } catch {
      // ignore read errors
    }
  }

  return {
    workspaceRoot,
    workspaceName,
    scope: meta.scope,
    packagesDir: meta.packagesDir,
    appsDir: meta.appsDir,
    componentIdMode: meta.componentIdMode,
    hierarchyIds: meta.hierarchyIds,
    viteTemplatePath,
    viteTemplateExists,
    viteTemplateOutdatedCount,
    packages,
    cycles: detectCycles(packages),
    configIssues,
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
