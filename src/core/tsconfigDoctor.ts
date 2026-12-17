import fs from 'node:fs';
import path from 'node:path';
import {
  renderModuleTsconfigJson,
  renderModuleTsconfigLibJson,
  renderModuleViteConfigTs,
  renderRootTsconfigBaseJson,
} from './templates.ts';
import {
  CliError,
  EXIT_USAGE,
  type DetectedPackageMode,
  type PackageMode,
  type ScaffoldFileResult,
  type WorkspaceContext,
  type WorkspacePackage,
} from './types.ts';

export type DiagnosticSeverity = 'error' | 'warning';

export type DiagnosticCode =
  | 'BASE_TSCONFIG_MISSING'
  | 'BASE_EMIT_FLAGS_CONFLICT'
  | 'BASE_NOT_LIT_COMPATIBLE'
  | 'BASE_MISSING_CUSTOM_CONDITIONS'
  | 'WORKSPACE_ID_SCALE_ADVISORY'
  | 'PKG_TSCONFIG_MISSING'
  | 'PKG_TSCONFIG_INVALID'
  | 'PKG_TSCONFIG_NOT_EXTENDING_BASE'
  | 'PKG_DECLARATION_MAP_CONFLICT'
  | 'PKG_NO_EMIT_CONFLICT'
  | 'PKG_ALLOW_TS_EXT_CONFLICT'
  | 'PKG_LIT_OPTIONS_MISSING'
  | 'PKG_INTERNAL_EMIT_MISMATCH'
  | 'PKG_EXTERNAL_INCOMPLETE'
  | 'PKG_MODE_SIGNALS_CONFLICT';

export type FixStrategy = 'standardize-base' | 'override-packages';

export interface WorkspaceDiagnostic {
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  scope: 'root' | 'package';
  packageName?: string;
  filePath: string;
  relativePath: string;
  message: string;
  suggestion: string;
}

export interface PackageModeInspection {
  packageName: string;
  folderName: string;
  relativePath: string;
  absPath: string;
  inferredMode: PackageMode;
  status: DetectedPackageMode;
  hasTsconfig: boolean;
  hasTsconfigLib: boolean;
  hasViteLibBuild: boolean;
  hasDistEntrypoints: boolean;
  issues: WorkspaceDiagnostic[];
}

export interface WorkspaceDiagnosis {
  workspaceRoot: string;
  scope: string;
  baseTsconfigPath: string;
  baseHasLitDefaults: boolean;
  issues: WorkspaceDiagnostic[];
  packages: PackageModeInspection[];
  errorCount: number;
  warningCount: number;
  recommendedStrategies: Array<{
    id: FixStrategy;
    label: string;
    description: string;
    recommended?: boolean;
  }>;
}

export interface FixWorkspaceResult {
  strategy: FixStrategy;
  files: ScaffoldFileResult[];
  beforeErrors: number;
  beforeWarnings: number;
  afterErrors: number;
  afterWarnings: number;
  remainingIssues: WorkspaceDiagnostic[];
}

export interface ConvertPackageModeResult {
  packageName: string;
  relativePath: string;
  previousMode: DetectedPackageMode;
  targetMode: PackageMode;
  files: ScaffoldFileResult[];
  notes: string[];
}

export interface RawTsconfig {
  extends?: string | string[];
  compilerOptions?: Record<string, unknown>;
  include?: string[];
  exclude?: string[];
  files?: string[];
  references?: unknown[];
  [key: string]: unknown;
}

/**
 * Strips // and /* *\/ comments and trailing commas outside string literals so JSON.parse
 * can safely parse JSONC tsconfig files.
 */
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
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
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
      while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r') {
        i++;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i++;
      }
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  // Remove trailing commas before } or ] outside strings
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
      if (out[k] === '}' || out[k] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

export function readTsconfigSafe(filePath: string): {
  exists: boolean;
  parsed: RawTsconfig | null;
  parseError?: string;
} {
  if (!fs.existsSync(filePath)) {
    return { exists: false, parsed: null };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(stripJsonComments(raw)) as RawTsconfig;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { exists: true, parsed };
    }
    return { exists: true, parsed: null, parseError: 'El contenido no es un objeto JSON válido.' };
  } catch (err) {
    return { exists: true, parsed: null, parseError: (err as Error).message };
  }
}

function readJsonObjSafe(filePath: string): Record<string, unknown> | null {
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

function detectIndent(raw: string): string {
  const match = raw.match(/\n([ \t]+)"/);
  return match ? match[1] : '  ';
}

function resolveExtendsPath(fromFile: string, ext: string): string | null {
  if (!ext.startsWith('.')) return null;
  const candidate = path.resolve(path.dirname(fromFile), ext);
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }
  if (!candidate.endsWith('.json') && fs.existsSync(`${candidate}.json`)) {
    return `${candidate}.json`;
  }
  return null;
}

export function resolveEffectiveCompilerOptions(
  tsconfigPath: string,
  visited = new Set<string>()
): {
  options: Record<string, unknown>;
  chain: string[];
  raw: RawTsconfig | null;
  parseError?: string;
} {
  const abs = path.resolve(tsconfigPath);
  if (visited.has(abs)) {
    return { options: {}, chain: [], raw: null };
  }
  visited.add(abs);

  const read = readTsconfigSafe(abs);
  if (!read.exists || !read.parsed) {
    return { options: {}, chain: [], raw: null, parseError: read.parseError };
  }

  let merged: Record<string, unknown> = {};
  const chain: string[] = [];

  const extList = Array.isArray(read.parsed.extends)
    ? read.parsed.extends
    : typeof read.parsed.extends === 'string'
      ? [read.parsed.extends]
      : [];

  for (const ext of extList) {
    const parentPath = resolveExtendsPath(abs, ext);
    if (parentPath) {
      const parentResolved = resolveEffectiveCompilerOptions(parentPath, visited);
      merged = { ...merged, ...parentResolved.options };
      chain.push(...parentResolved.chain);
    }
  }

  const localOpts =
    read.parsed.compilerOptions &&
    typeof read.parsed.compilerOptions === 'object' &&
    !Array.isArray(read.parsed.compilerOptions)
      ? read.parsed.compilerOptions
      : {};

  merged = { ...merged, ...localOpts };
  chain.push(abs);

  return { options: merged, chain, raw: read.parsed };
}

function hasDomLib(libValue: unknown): boolean {
  if (!Array.isArray(libValue)) return false;
  return libValue.some((entry) => typeof entry === 'string' && entry.toLowerCase() === 'dom');
}

export function isLitCompatibleBaseTsconfig(baseTsconfigPath: string): boolean {
  const read = readTsconfigSafe(baseTsconfigPath);
  if (!read.exists || !read.parsed?.compilerOptions) return false;
  const co = read.parsed.compilerOptions;
  const hasEmitFlags =
    co.composite === true ||
    co.declaration === true ||
    co.declarationMap === true ||
    co.emitDeclarationOnly === true ||
    co.noEmit === true;

  const moduleRes =
    typeof co.moduleResolution === 'string' ? co.moduleResolution.toLowerCase() : '';

  return (
    !hasEmitFlags &&
    co.experimentalDecorators === true &&
    co.useDefineForClassFields === false &&
    moduleRes === 'bundler' &&
    hasDomLib(co.lib)
  );
}

function hasViteLibBuild(pkgDir: string): boolean {
  const vitePath = path.join(pkgDir, 'vite.config.ts');
  if (!fs.existsSync(vitePath)) return false;
  try {
    const content = fs.readFileSync(vitePath, 'utf8');
    return /\bbuild\s*:\s*\{[\s\S]*?\blib\s*:\s*\{/.test(content);
  } catch {
    return false;
  }
}

function hasDistEntrypoints(pkgJson: Record<string, unknown> | null): boolean {
  if (!pkgJson) return false;
  const main = typeof pkgJson.main === 'string' ? pkgJson.main : '';
  const types = typeof pkgJson.types === 'string' ? pkgJson.types : '';
  if (main.includes('dist/') || types.includes('dist/')) return true;

  const exportsField = pkgJson.exports;
  if (exportsField && typeof exportsField === 'object' && !Array.isArray(exportsField)) {
    const dot = (exportsField as Record<string, unknown>)['.'];
    if (typeof dot === 'string' && dot.includes('dist/')) return true;
    if (dot && typeof dot === 'object' && !Array.isArray(dot)) {
      const dotObj = dot as Record<string, unknown>;
      for (const val of Object.values(dotObj)) {
        if (typeof val === 'string' && val.includes('dist/')) return true;
      }
    }
  }
  return false;
}

function hasSrcEntrypoints(pkgJson: Record<string, unknown> | null): boolean {
  if (!pkgJson) return false;
  const main = typeof pkgJson.main === 'string' ? pkgJson.main : '';
  const types = typeof pkgJson.types === 'string' ? pkgJson.types : '';
  return main.includes('src/') || types.includes('src/');
}

function checkTsconfigConflicts(
  effective: Record<string, unknown>,
  filePath: string,
  workspaceRoot: string,
  packageName: string
): WorkspaceDiagnostic[] {
  const issues: WorkspaceDiagnostic[] = [];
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
      message:
        'TS5069: "declarationMap": true activo (heredado o local) sin "declaration": true ni "composite": true.',
      suggestion:
        'Desactiva "declarationMap": false en el paquete o elimina flags de emit de tsconfig.base.json.',
    });
  }

  if (noEmit && (composite || emitDeclarationOnly)) {
    const conflicting = [
      composite ? '"composite": true' : null,
      emitDeclarationOnly ? '"emitDeclarationOnly": true' : null,
    ]
      .filter(Boolean)
      .join(' y ');
    issues.push({
      code: 'PKG_NO_EMIT_CONFLICT',
      severity: 'error',
      scope: 'package',
      packageName,
      filePath,
      relativePath,
      message: `TS5053/TS6310: "noEmit": true entra en conflicto con ${conflicting}.`,
      suggestion:
        'Para módulos internos usa "noEmit": true con "composite": false y "emitDeclarationOnly": false.',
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
      message:
        'TS5096: "allowImportingTsExtensions": true requiere "noEmit": true o "emitDeclarationOnly": true.',
      suggestion:
        'Desactiva "allowImportingTsExtensions": false al emitir JS o habilita "emitDeclarationOnly": true.',
    });
  }

  return issues;
}

export function inspectPackage(
  workspaceRoot: string,
  pkgDir: string,
  pkgName: string,
  folderName: string,
  scope: string
): PackageModeInspection {
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  const tsconfigPath = path.join(pkgDir, 'tsconfig.json');
  const tsconfigLibPath = path.join(pkgDir, 'tsconfig.lib.json');
  const baseTsconfigPath = path.join(workspaceRoot, 'tsconfig.base.json');
  const baseExists = fs.existsSync(baseTsconfigPath);
  const relativePath = path.relative(workspaceRoot, pkgDir).replace(/\\/g, '/');

  const pkgJson = readJsonObjSafe(pkgJsonPath);
  const hasTsconfig = fs.existsSync(tsconfigPath);
  const hasTsconfigLib = fs.existsSync(tsconfigLibPath);
  const viteLib = hasViteLibBuild(pkgDir);
  const distEntry = hasDistEntrypoints(pkgJson);
  const srcEntry = hasSrcEntrypoints(pkgJson);

  const externalSignals = [
    distEntry,
    hasTsconfigLib,
    viteLib,
    pkgJson?.private === false && Array.isArray(pkgJson?.files),
  ].filter(Boolean).length;

  const inferredMode: PackageMode = externalSignals >= 1 ? 'external' : 'internal';
  const issues: WorkspaceDiagnostic[] = [];

  if (!hasTsconfig) {
    issues.push({
      code: 'PKG_TSCONFIG_MISSING',
      severity: 'error',
      scope: 'package',
      packageName: pkgName,
      filePath: tsconfigPath,
      relativePath: path.relative(workspaceRoot, tsconfigPath).replace(/\\/g, '/'),
      message: `El paquete ${pkgName} no tiene tsconfig.json.`,
      suggestion: 'Genera un tsconfig.json alineado con la configuración base del workspace.',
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
        message: `No se pudo parsear tsconfig.json: ${resolved.parseError}`,
        suggestion: 'Corrige la sintaxis JSON o regenera el archivo con lit-nx doctor --fix.',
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
          message: `tsconfig.json no hereda de tsconfig.base.json.`,
          suggestion: `Agrega "extends": "${path.relative(pkgDir, baseTsconfigPath).replace(/\\/g, '/')}" para compartir la base Lit.`,
        });
      }

      issues.push(...checkTsconfigConflicts(resolved.options, tsconfigPath, workspaceRoot, pkgName));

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
          message: `Faltan opciones recomendadas para componentes Lit: ${missingLit.join(', ')}.`,
          suggestion: 'Estandariza tsconfig.base.json (base Lit) o completa estas opciones en el paquete.',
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
            message:
              'El paquete funciona como módulo interno (src/index.ts), pero su tsconfig efectivo no desactiva emit/declaraciones.',
            suggestion:
              'Usa "noEmit": true con "composite", "declaration", "declarationMap" y "emitDeclarationOnly" en false, o convierte el paquete a librería externa.',
          });
        }
      }
    }
  }

  if (inferredMode === 'external') {
    const missingExternal: string[] = [];
    if (!distEntry) missingExternal.push('main/types/exports apuntando a ./dist/*');
    if (!hasTsconfigLib) missingExternal.push('tsconfig.lib.json');
    if (!viteLib) missingExternal.push('build.lib en vite.config.ts');

    const scripts =
      pkgJson?.scripts && typeof pkgJson.scripts === 'object'
        ? (pkgJson.scripts as Record<string, string>)
        : {};
    if (!scripts.build || !scripts.build.includes('tsconfig.lib.json')) {
      missingExternal.push('script "build" emitiendo .d.ts (tsc -p tsconfig.lib.json)');
    }

    const exportsField = pkgJson?.exports as Record<string, unknown> | undefined;
    const dotExport =
      exportsField && typeof exportsField['.'] === 'object' && exportsField['.'] !== null
        ? (exportsField['.'] as Record<string, unknown>)
        : null;
    if (!dotExport || typeof dotExport[`${scope}/source`] !== 'string') {
      missingExternal.push(`exports["."]["${scope}/source"] para desarrollo interno en monorepo`);
    }

    if (missingExternal.length > 0) {
      issues.push({
        code: srcEntry ? 'PKG_MODE_SIGNALS_CONFLICT' : 'PKG_EXTERNAL_INCOMPLETE',
        severity: srcEntry ? 'error' : 'warning',
        scope: 'package',
        packageName: pkgName,
        filePath: pkgJsonPath,
        relativePath: path.relative(workspaceRoot, pkgJsonPath).replace(/\\/g, '/'),
        message: srcEntry
          ? `Señales mezcladas entre interno y externo; faltan piezas de librería externa: ${missingExternal.join(', ')}.`
          : `Configuración de librería externa incompleta: falta ${missingExternal.join(', ')}.`,
        suggestion: `Ejecuta "lit-nx mode ${folderName} --to external" para completarlo o "--to internal" para dejarlo como interno.`,
      });
    }

    if (hasTsconfigLib) {
      const resolvedLib = resolveEffectiveCompilerOptions(tsconfigLibPath);
      if (resolvedLib.parseError) {
        issues.push({
          code: 'PKG_TSCONFIG_INVALID',
          severity: 'error',
          scope: 'package',
          packageName: pkgName,
          filePath: tsconfigLibPath,
          relativePath: path.relative(workspaceRoot, tsconfigLibPath).replace(/\\/g, '/'),
          message: `No se pudo parsear tsconfig.lib.json: ${resolvedLib.parseError}`,
          suggestion: `Regenera tsconfig.lib.json con "lit-nx mode ${folderName} --to external".`,
        });
      } else {
        issues.push(
          ...checkTsconfigConflicts(resolvedLib.options, tsconfigLibPath, workspaceRoot, pkgName)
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
            message:
              'tsconfig.lib.json debe tener "noEmit": false, "declaration": true y "emitDeclarationOnly": true para generar dist/*.d.ts.',
            suggestion: `Repara el paquete con "lit-nx mode ${folderName} --to external".`,
          });
        }
      }
    }
  }

  const hasErrorOrModeConflict = issues.some(
    (i) =>
      i.severity === 'error' ||
      i.code === 'PKG_MODE_SIGNALS_CONFLICT' ||
      i.code === 'PKG_EXTERNAL_INCOMPLETE' ||
      i.code === 'PKG_INTERNAL_EMIT_MISMATCH'
  );

  return {
    packageName: pkgName,
    folderName,
    relativePath,
    absPath: pkgDir,
    inferredMode,
    status: hasErrorOrModeConflict ? 'incongruent' : inferredMode,
    hasTsconfig,
    hasTsconfigLib,
    hasViteLibBuild: viteLib,
    hasDistEntrypoints: distEntry,
    issues,
  };
}

export function detectPackageModeQuick(
  workspaceRoot: string,
  pkgDir: string,
  pkgName: string,
  folderName: string,
  scope: string
): DetectedPackageMode {
  return inspectPackage(workspaceRoot, pkgDir, pkgName, folderName, scope).status;
}

export function diagnoseWorkspace(ctx: WorkspaceContext): WorkspaceDiagnosis {
  if (!ctx.workspaceRoot) {
    throw new CliError('No se detectó un workspace Nx en el directorio actual.', {
      code: 'WORKSPACE_NOT_FOUND',
      exitCode: EXIT_USAGE,
    });
  }

  const workspaceRoot = ctx.workspaceRoot;
  const scope = ctx.config.scope;
  const baseTsconfigPath = path.join(workspaceRoot, 'tsconfig.base.json');
  const baseRel = 'tsconfig.base.json';
  const issues: WorkspaceDiagnostic[] = [];

  const packages: PackageModeInspection[] = ctx.packages.map((pkg) =>
    inspectPackage(workspaceRoot, pkg.absPath, pkg.name, pkg.folderName, scope)
  );

  const hasExternalPkg = packages.some((p) => p.inferredMode === 'external');
  const hasInternalPkg = packages.some((p) => p.inferredMode === 'internal');

  const baseRead = readTsconfigSafe(baseTsconfigPath);
  if (!baseRead.exists) {
    issues.push({
      code: 'BASE_TSCONFIG_MISSING',
      severity: 'warning',
      scope: 'root',
      filePath: baseTsconfigPath,
      relativePath: baseRel,
      message: 'No existe tsconfig.base.json en la raíz del workspace.',
      suggestion: 'Crea tsconfig.base.json con la configuración base para componentes Lit.',
    });
  } else if (baseRead.parsed) {
    const co = baseRead.parsed.compilerOptions ?? {};
    const activeEmitFlags: string[] = [];
    if (co.composite === true) activeEmitFlags.push('"composite": true');
    if (co.declaration === true) activeEmitFlags.push('"declaration": true');
    if (co.declarationMap === true) activeEmitFlags.push('"declarationMap": true');
    if (co.emitDeclarationOnly === true) activeEmitFlags.push('"emitDeclarationOnly": true');
    if (co.noEmit === true && hasExternalPkg) activeEmitFlags.push('"noEmit": true');

    if (activeEmitFlags.length > 0) {
      const severity: DiagnosticSeverity =
        (co.composite === true || co.declarationMap === true || co.emitDeclarationOnly === true) &&
        hasInternalPkg
          ? 'error'
          : 'warning';
      issues.push({
        code: 'BASE_EMIT_FLAGS_CONFLICT',
        severity,
        scope: 'root',
        filePath: baseTsconfigPath,
        relativePath: baseRel,
        message: `tsconfig.base.json define flags de compilación/librería (${activeEmitFlags.join(', ')}) que entran en conflicto con la configuración individual de cada paquete.`,
        suggestion:
          'Deja tsconfig.base.json solo con la base para componentes Lit (sin flags de emit) y que cada paquete defina su modo (interno o librería externa).',
      });
    }

    const modRes = typeof co.moduleResolution === 'string' ? co.moduleResolution.toLowerCase() : '';
    const missingBaseLit: string[] = [];
    if (co.experimentalDecorators !== true) missingBaseLit.push('experimentalDecorators: true');
    if (co.useDefineForClassFields !== false) missingBaseLit.push('useDefineForClassFields: false');
    if (modRes !== 'bundler') missingBaseLit.push('moduleResolution: "bundler"');
    if (!hasDomLib(co.lib)) missingBaseLit.push('lib con DOM');

    if (missingBaseLit.length > 0) {
      issues.push({
        code: 'BASE_NOT_LIT_COMPATIBLE',
        severity: 'warning',
        scope: 'root',
        filePath: baseTsconfigPath,
        relativePath: baseRel,
        message: `tsconfig.base.json no tiene la configuración base para componentes Lit (falta ${missingBaseLit.join(', ')}).`,
        suggestion:
          'Estandariza tsconfig.base.json para Lit + bundler o mantén los overrides explícitos en cada paquete.',
      });
    }

    const customConds = Array.isArray(co.customConditions)
      ? co.customConditions.filter((c): c is string => typeof c === 'string')
      : [];
    const expectedCond = `${scope}/source`;
    if (hasExternalPkg && !customConds.includes(expectedCond)) {
      issues.push({
        code: 'BASE_MISSING_CUSTOM_CONDITIONS',
        severity: 'warning',
        scope: 'root',
        filePath: baseTsconfigPath,
        relativePath: baseRel,
        message: `Hay librerías externas, pero tsconfig.base.json no incluye "${expectedCond}" en customConditions.`,
        suggestion: `Agrega "${expectedCond}" a compilerOptions.customConditions para resolver fuentes dentro del monorepo sin compilar primero.`,
      });
    }
  }

  for (const pkg of packages) {
    issues.push(...pkg.issues);
  }

  // Advisory when root-level module hierarchy IDs reach 4+ chars (huge workspace scale)
  const longModuleIds = Object.entries(ctx.config.hierarchyIds ?? {}).filter(
    ([key, id]) => !key.includes('/src/') && id.length >= 4
  );
  if (longModuleIds.length > 0) {
    issues.push({
      code: 'WORKSPACE_ID_SCALE_ADVISORY',
      severity: 'warning',
      scope: 'root',
      filePath: ctx.configPath ?? path.join(workspaceRoot, 'package.json'),
      relativePath: ctx.configPath
        ? path.relative(workspaceRoot, ctx.configPath).replace(/\\/g, '/')
        : 'package.json',
      message: `Los IDs jerárquicos del workspace escalaron a ${longModuleIds[0][1].length} caracteres (${Object.keys(ctx.config.hierarchyIds).length} nodos).`,
      suggestion:
        'La aplicación ya tiene escala suficiente para evaluar dividirla en una segunda aplicación web independiente.',
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    workspaceRoot,
    scope,
    baseTsconfigPath,
    baseHasLitDefaults: isLitCompatibleBaseTsconfig(baseTsconfigPath),
    issues,
    packages,
    errorCount,
    warningCount,
    recommendedStrategies: [
      {
        id: 'standardize-base',
        label: 'Estandarizar tsconfig.base.json (base Lit) y alinear paquetes',
        description:
          'Limpia flags de emit en tsconfig.base.json, aplica la base Lit compartida y alinea cada paquete según su modo (interno o externo).',
        recommended: true,
      },
      {
        id: 'override-packages',
        label: 'Corregir solo los paquetes sin tocar tsconfig.base.json',
        description:
          'Deja intacto tsconfig.base.json y añade overrides defensivos explícitos en cada paquete.',
      },
    ],
  };
}

function writeTracked(
  workspaceRoot: string,
  absPath: string,
  content: string
): ScaffoldFileResult {
  const existed = fs.existsSync(absPath);
  const rel = path.relative(workspaceRoot, absPath).replace(/\\/g, '/');
  if (existed && fs.readFileSync(absPath, 'utf8') === content) {
    return { relativePath: rel, absPath, action: 'skipped' };
  }
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
  return { relativePath: rel, absPath, action: existed ? 'updated' : 'created' };
}

function standardizeBaseTsconfig(workspaceRoot: string, scope: string): ScaffoldFileResult {
  const basePath = path.join(workspaceRoot, 'tsconfig.base.json');
  const existing = readTsconfigSafe(basePath);

  if (!existing.exists || !existing.parsed) {
    return writeTracked(workspaceRoot, basePath, renderRootTsconfigBaseJson(scope));
  }

  const rawText = fs.readFileSync(basePath, 'utf8');
  const indent = detectIndent(rawText);
  const doc: RawTsconfig = { ...existing.parsed };
  const co: Record<string, unknown> = { ...(doc.compilerOptions ?? {}) };

  // Remove per-package emit/project-reference flags from root base
  delete co.composite;
  delete co.declaration;
  delete co.declarationMap;
  delete co.emitDeclarationOnly;
  delete co.noEmit;

  // Ensure Lit component base defaults
  co.target = 'ES2023';
  co.lib = ['ES2023', 'DOM', 'DOM.Iterable'];
  co.experimentalDecorators = true;
  co.useDefineForClassFields = false;
  co.module = 'ESNext';
  co.moduleResolution = 'bundler';
  co.allowArbitraryExtensions = true;
  co.verbatimModuleSyntax = true;
  co.moduleDetection = 'force';
  if (co.isolatedModules === undefined) co.isolatedModules = true;
  if (co.strict === undefined) co.strict = true;
  if (co.skipLibCheck === undefined) co.skipLibCheck = true;
  if (co.noImplicitOverride === undefined) co.noImplicitOverride = true;
  if (co.noImplicitReturns === undefined) co.noImplicitReturns = true;
  if (co.noFallthroughCasesInSwitch === undefined) co.noFallthroughCasesInSwitch = true;
  if (co.noUnusedLocals === undefined) co.noUnusedLocals = true;
  if (co.noEmitOnError === undefined) co.noEmitOnError = true;
  if (co.noUncheckedSideEffectImports === undefined) co.noUncheckedSideEffectImports = false;

  const expectedCond = `${scope}/source`;
  const prevConds = Array.isArray(co.customConditions)
    ? co.customConditions.filter((c): c is string => typeof c === 'string')
    : [];
  if (!prevConds.includes(expectedCond)) {
    co.customConditions = [...prevConds, expectedCond];
  }

  doc.compilerOptions = co;
  return writeTracked(workspaceRoot, basePath, `${JSON.stringify(doc, null, indent)}\n`);
}

function alignPackageTsconfig(
  workspaceRoot: string,
  pkgDir: string,
  baseHasLitDefaults: boolean
): ScaffoldFileResult {
  const tsconfigPath = path.join(pkgDir, 'tsconfig.json');
  const basePath = path.join(workspaceRoot, 'tsconfig.base.json');
  const extendsPath = fs.existsSync(basePath)
    ? path.relative(pkgDir, basePath).replace(/\\/g, '/')
    : null;

  const existing = readTsconfigSafe(tsconfigPath);
  if (!existing.exists || !existing.parsed) {
    return writeTracked(
      workspaceRoot,
      tsconfigPath,
      renderModuleTsconfigJson({ extendsPath, baseHasLitDefaults })
    );
  }

  const rawText = fs.readFileSync(tsconfigPath, 'utf8');
  const indent = detectIndent(rawText);
  const doc: RawTsconfig = { ...existing.parsed };
  if (extendsPath) {
    doc.extends = extendsPath;
  }

  const co: Record<string, unknown> = { ...(doc.compilerOptions ?? {}) };

  if (extendsPath && baseHasLitDefaults) {
    // Clean redundant base keys so package tsconfig stays focused on package usage
    delete co.target;
    delete co.lib;
    delete co.experimentalDecorators;
    delete co.useDefineForClassFields;
    delete co.module;
    delete co.moduleResolution;
    delete co.allowArbitraryExtensions;
    delete co.verbatimModuleSyntax;
    delete co.moduleDetection;
  } else {
    co.target = 'ES2023';
    co.experimentalDecorators = true;
    co.useDefineForClassFields = false;
    co.module = 'ESNext';
    co.moduleResolution = 'bundler';
    co.lib = ['ES2023', 'DOM', 'DOM.Iterable'];
    co.allowArbitraryExtensions = true;
    co.verbatimModuleSyntax = true;
    co.moduleDetection = 'force';
    co.skipLibCheck = true;
  }

  const existingTypes = Array.isArray(co.types)
    ? co.types.filter((t): t is string => typeof t === 'string')
    : [];
  co.types = existingTypes.includes('vite/client')
    ? existingTypes
    : [...existingTypes, 'vite/client'];
  co.allowImportingTsExtensions = true;
  co.composite = false;
  co.declaration = false;
  co.declarationMap = false;
  co.emitDeclarationOnly = false;
  co.noEmit = true;

  doc.compilerOptions = co;
  if (!Array.isArray(doc.include) || doc.include.length === 0) {
    doc.include = ['src'];
  }

  return writeTracked(workspaceRoot, tsconfigPath, `${JSON.stringify(doc, null, indent)}\n`);
}

/**
 * Safely injects or removes the `build: { lib: ... }` block in a package's `vite.config.ts`
 * while preserving all existing user plugins (viteWebLog, autoOpenApi, viteMockApi, etc.).
 */
export function transformViteConfigForMode(
  existingContent: string | null,
  targetMode: PackageMode
): string {
  if (existingContent === null) {
    return renderModuleViteConfigTs(targetMode);
  }

  const usesTabs = /\n\t/.test(existingContent);
  const ind = usesTabs ? '\t' : '  ';

  if (targetMode === 'external') {
    if (/\bbuild\s*:\s*\{[\s\S]*?\blib\s*:\s*\{/.test(existingContent)) {
      return existingContent;
    }

    let next = existingContent;
    if (!/\bfileURLToPath\b/.test(next)) {
      next = `import { fileURLToPath } from "node:url";\n${next}`;
    }

    const libBlock = [
      `${ind}build: {`,
      `${ind}${ind}lib: {`,
      `${ind}${ind}${ind}entry: fileURLToPath(new URL("./src/index.ts", import.meta.url)),`,
      `${ind}${ind}${ind}formats: ["es"],`,
      `${ind}${ind}${ind}fileName: () => "index.js",`,
      `${ind}${ind}},`,
      `${ind}${ind}rollupOptions: {`,
      `${ind}${ind}${ind}external: [/^lit(\\/.*)?$/],`,
      `${ind}${ind}},`,
      `${ind}},`,
    ].join('\n');

    const defineMatch = /defineConfig\s*\(\s*\{(\r?\n)?/.exec(next);
    if (defineMatch && defineMatch.index !== undefined) {
      const insertPos = defineMatch.index + defineMatch[0].length;
      const prefixNewline = defineMatch[1] ? '' : '\n';
      return `${next.slice(0, insertPos)}${prefixNewline}${libBlock}\n${next.slice(insertPos)}`;
    }

    return renderModuleViteConfigTs('external');
  }

  // targetMode === 'internal': remove `build: { ... lib: { ... } ... }` if present
  const buildPropRegex = /^[ \t]*build\s*:\s*\{/gm;
  let next = existingContent;
  let match: RegExpExecArray | null;

  while ((match = buildPropRegex.exec(next)) !== null) {
    const startIdx = match.index;
    const braceStart = next.indexOf('{', startIdx);
    let depth = 0;
    let inStr: string | null = null;
    let escaped = false;
    let endIdx = -1;

    for (let i = braceStart; i < next.length; i++) {
      const ch = next[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inStr = ch;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }

    if (endIdx === -1) break;
    const blockBody = next.slice(braceStart, endIdx);
    if (!/\blib\s*:\s*\{/.test(blockBody)) {
      continue;
    }

    // Consume trailing comma and newline
    let after = endIdx;
    while (after < next.length && (next[after] === ' ' || next[after] === '\t')) after++;
    if (next[after] === ',') after++;
    if (next[after] === '\r') after++;
    if (next[after] === '\n') after++;

    next = `${next.slice(0, startIdx)}${next.slice(after)}`;
    break;
  }

  // Clean up unused fileURLToPath import if we removed the only usage
  const withoutImport = next.replace(
    /^import\s*\{\s*fileURLToPath\s*\}\s*from\s*["']node:url["'];?\r?\n/m,
    ''
  );
  if (withoutImport !== next && !/\bfileURLToPath\b/.test(withoutImport)) {
    next = withoutImport;
  }

  return next;
}

function updatePackageJsonForMode(
  workspaceRoot: string,
  pkgDir: string,
  scope: string,
  targetMode: PackageMode
): ScaffoldFileResult {
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  const raw = fs.readFileSync(pkgJsonPath, 'utf8');
  const indent = detectIndent(raw);
  const pkg = JSON.parse(raw) as Record<string, unknown>;

  const scripts =
    pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)
      ? { ...(pkg.scripts as Record<string, string>) }
      : {};

  if (targetMode === 'external') {
    pkg.private = false;
    if (!pkg.version || pkg.version === '0.0.0') {
      pkg.version = '0.1.0';
    }
    pkg.type = 'module';
    pkg.main = './dist/index.js';
    pkg.module = './dist/index.js';
    pkg.types = './dist/index.d.ts';

    const existingExports =
      pkg.exports && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports)
        ? { ...(pkg.exports as Record<string, unknown>) }
        : {};
    existingExports['.'] = {
      [`${scope}/source`]: './src/index.ts',
      types: './dist/index.d.ts',
      import: './dist/index.js',
    };
    pkg.exports = existingExports;

    const existingFiles = Array.isArray(pkg.files)
      ? pkg.files.filter((f): f is string => typeof f === 'string')
      : [];
    if (!existingFiles.includes('dist')) {
      pkg.files = [...existingFiles, 'dist'];
    }

    scripts.dev = scripts.dev || 'vite';
    scripts.build = 'vite build && tsc -p tsconfig.lib.json';
    scripts.typecheck = scripts.typecheck || 'tsc --noEmit';
    scripts.lint = scripts.lint || 'biome check .';
    pkg.scripts = scripts;

    const peerDeps =
      pkg.peerDependencies &&
      typeof pkg.peerDependencies === 'object' &&
      !Array.isArray(pkg.peerDependencies)
        ? { ...(pkg.peerDependencies as Record<string, string>) }
        : {};
    if (!peerDeps.lit) {
      peerDeps.lit = '^3.0.0';
    }
    pkg.peerDependencies = peerDeps;
  } else {
    pkg.private = true;
    pkg.type = 'module';
    pkg.main = './src/index.ts';
    delete pkg.module;
    pkg.types = './src/index.ts';

    const existingExports =
      pkg.exports && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports)
        ? { ...(pkg.exports as Record<string, unknown>) }
        : {};
    existingExports['.'] = {
      types: './src/index.ts',
      import: './src/index.ts',
    };
    pkg.exports = existingExports;

    if (
      Array.isArray(pkg.files) &&
      pkg.files.length === 1 &&
      pkg.files[0] === 'dist'
    ) {
      delete pkg.files;
    }

    scripts.dev = scripts.dev || 'vite';
    scripts.build = 'tsc && vite build';
    scripts.typecheck = scripts.typecheck || 'tsc --noEmit';
    scripts.lint = scripts.lint || 'biome check .';
    pkg.scripts = scripts;
  }

  return writeTracked(workspaceRoot, pkgJsonPath, `${JSON.stringify(pkg, null, indent)}\n`);
}

export function resolveWorkspacePackage(
  ctx: WorkspaceContext,
  selector?: string
): WorkspacePackage {
  if (!ctx.inWorkspace || !ctx.workspaceRoot) {
    throw new CliError('No se detectó un workspace Nx en el directorio actual.', {
      code: 'WORKSPACE_NOT_FOUND',
      exitCode: EXIT_USAGE,
    });
  }

  if (!selector?.trim()) {
    if (ctx.currentPackage) return ctx.currentPackage;
    throw new CliError(
      'Debes indicar el paquete (nombre, carpeta o ruta relativa), o ejecutar el comando dentro de un módulo.',
      { code: 'MISSING_PACKAGE_SELECTOR', exitCode: EXIT_USAGE }
    );
  }

  const clean = selector.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const absCandidate = path.resolve(ctx.cwd, selector);
  const found = ctx.packages.find(
    (p) =>
      p.name === clean ||
      p.folderName === clean ||
      p.relativePath === clean ||
      path.resolve(p.absPath) === absCandidate
  );

  if (!found) {
    const available = ctx.packages.map((p) => p.folderName).join(', ');
    throw new CliError(
      `No se encontró el paquete "${selector}". Disponibles: ${available || '(ninguno)'}`,
      { code: 'PACKAGE_NOT_FOUND', exitCode: EXIT_USAGE }
    );
  }

  return found;
}

export function convertPackageMode(opts: {
  ctx: WorkspaceContext;
  packageSelector?: string;
  targetMode: PackageMode;
  ensureBaseCustomCondition?: boolean;
}): ConvertPackageModeResult {
  const pkg = resolveWorkspacePackage(opts.ctx, opts.packageSelector);
  const workspaceRoot = opts.ctx.workspaceRoot!;
  const scope = opts.ctx.config.scope;
  const before = inspectPackage(workspaceRoot, pkg.absPath, pkg.name, pkg.folderName, scope);

  const files: ScaffoldFileResult[] = [];
  const notes: string[] = [];

  const basePath = path.join(workspaceRoot, 'tsconfig.base.json');
  const baseHasLitDefaults = isLitCompatibleBaseTsconfig(basePath);

  // 1. package.json
  files.push(updatePackageJsonForMode(workspaceRoot, pkg.absPath, scope, opts.targetMode));

  // 2. tsconfig.json
  files.push(alignPackageTsconfig(workspaceRoot, pkg.absPath, baseHasLitDefaults));

  // 3. tsconfig.lib.json
  const tsconfigLibPath = path.join(pkg.absPath, 'tsconfig.lib.json');
  if (opts.targetMode === 'external') {
    files.push(writeTracked(workspaceRoot, tsconfigLibPath, renderModuleTsconfigLibJson()));
  } else if (fs.existsSync(tsconfigLibPath)) {
    fs.unlinkSync(tsconfigLibPath);
    files.push({
      relativePath: path.relative(workspaceRoot, tsconfigLibPath).replace(/\\/g, '/'),
      absPath: tsconfigLibPath,
      action: 'updated',
    });
    notes.push('Se eliminó tsconfig.lib.json al cambiar a modo interno.');
  }

  // 4. vite.config.ts (preserves user plugins)
  const vitePath = path.join(pkg.absPath, 'vite.config.ts');
  const existingVite = fs.existsSync(vitePath) ? fs.readFileSync(vitePath, 'utf8') : null;
  const nextVite = transformViteConfigForMode(existingVite, opts.targetMode);
  files.push(writeTracked(workspaceRoot, vitePath, nextVite));

  // 5. Ensure customConditions in tsconfig.base.json when switching to external
  if (opts.targetMode === 'external' && opts.ensureBaseCustomCondition !== false && fs.existsSync(basePath)) {
    const baseRead = readTsconfigSafe(basePath);
    if (baseRead.parsed) {
      const co = { ...(baseRead.parsed.compilerOptions ?? {}) };
      const expectedCond = `${scope}/source`;
      const prevConds = Array.isArray(co.customConditions)
        ? co.customConditions.filter((c): c is string => typeof c === 'string')
        : [];
      if (!prevConds.includes(expectedCond)) {
        const rawBase = fs.readFileSync(basePath, 'utf8');
        const indent = detectIndent(rawBase);
        co.customConditions = [...prevConds, expectedCond];
        const nextBase = { ...baseRead.parsed, compilerOptions: co };
        files.push(writeTracked(workspaceRoot, basePath, `${JSON.stringify(nextBase, null, indent)}\n`));
        notes.push(`Se agregó "${expectedCond}" a customConditions en tsconfig.base.json.`);
      }
    }
  }

  return {
    packageName: pkg.name,
    relativePath: pkg.relativePath,
    previousMode: before.status,
    targetMode: opts.targetMode,
    files,
    notes,
  };
}

export function fixWorkspaceConfig(opts: {
  ctx: WorkspaceContext;
  strategy: FixStrategy;
}): FixWorkspaceResult {
  const before = diagnoseWorkspace(opts.ctx);
  const workspaceRoot = before.workspaceRoot;
  const scope = before.scope;
  const files: ScaffoldFileResult[] = [];

  if (opts.strategy === 'standardize-base') {
    files.push(standardizeBaseTsconfig(workspaceRoot, scope));
  }

  const baseHasLitDefaults = isLitCompatibleBaseTsconfig(before.baseTsconfigPath);

  for (const pkg of before.packages) {
    files.push(alignPackageTsconfig(workspaceRoot, pkg.absPath, baseHasLitDefaults));

    if (pkg.inferredMode === 'external') {
      const tsconfigLibPath = path.join(pkg.absPath, 'tsconfig.lib.json');
      files.push(writeTracked(workspaceRoot, tsconfigLibPath, renderModuleTsconfigLibJson()));
      files.push(updatePackageJsonForMode(workspaceRoot, pkg.absPath, scope, 'external'));
      const vitePath = path.join(pkg.absPath, 'vite.config.ts');
      const existingVite = fs.existsSync(vitePath) ? fs.readFileSync(vitePath, 'utf8') : null;
      files.push(
        writeTracked(workspaceRoot, vitePath, transformViteConfigForMode(existingVite, 'external'))
      );
    }
  }

  const after = diagnoseWorkspace(opts.ctx);
  return {
    strategy: opts.strategy,
    files: files.filter((f) => f.action !== 'skipped'),
    beforeErrors: before.errorCount,
    beforeWarnings: before.warningCount,
    afterErrors: after.errorCount,
    afterWarnings: after.warningCount,
    remainingIssues: after.issues,
  };
}
