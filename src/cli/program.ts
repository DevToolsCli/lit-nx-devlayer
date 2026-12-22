import path from 'node:path';
import { Command } from 'commander';
import pkgJson from '../../package.json';
import {
  CONFIG_FILE_NAME,
  resolveWorkspaceContext,
  saveWorkspaceConfig,
} from '../core/config.ts';
import {
  scaffoldComponent,
  scaffoldModule,
  scaffoldProject,
  type ProjectConfigStorage,
} from '../core/scaffold.ts';
import { migrateComponents } from '../core/migrateComponent.ts';
import { renameModule } from '../core/renameModule.ts';
import { checkForUpdates, performSelfUpdate } from '../core/selfUpdate.ts';
import { installSkills, listInstalledSkills, loadSkillsCatalog } from '../core/skills.ts';
import {
  convertPackageMode,
  diagnoseWorkspace,
  fixWorkspaceConfig,
  resolveWorkspacePackage,
  type FixStrategy,
} from '../core/tsconfigDoctor.ts';
import {
  ensureVsCodeExtensionInstalled,
  getVsCodeExtensionStatus,
  installVsCodeExtension,
  listEditorProfiles,
  selectAndInstallVsCodeExtension,
  uninstallVsCodeExtension,
} from '../core/vscode.ts';
import {
  initViteTemplate,
  inspectViteTemplateSync,
  syncViteTemplate,
} from '../core/viteTemplate.ts';
import {
  CliError,
  EXIT_ERROR,
  EXIT_USAGE,
  type ComponentIdMode,
  type PackageMode,
} from '../core/types.ts';
import {
  runComponentWizard,
  runConfigView,
  runDoctorView,
  runMainMenuLoop,
  runMigrateView,
  runModuleWizard,
  runPackageModeView,
  runProjectWizard,
  runRenameModuleView,
  runSkillsView,
  runUpdateView,
  runViteTemplateView,
  runVsCodeView,
  runWorkspaceInfoView,
} from '../ui/launch.tsx';
import { emitJson } from './output.ts';

function getVersion(): string {
  if (typeof __LIT_NX_VERSION__ === 'string' && __LIT_NX_VERSION__) {
    return __LIT_NX_VERSION__;
  }
  return pkgJson.version || '0.1.0';
}

function isInteractive(cmdOpts: { json?: boolean; tui?: boolean }): boolean {
  if (cmdOpts.json) return false;
  if (cmdOpts.tui === false) return false;
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

function parseCommaList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveCwd(program: Command): string {
  const globalOpts = program.opts<{ cwd?: string }>();
  return globalOpts.cwd ? path.resolve(globalOpts.cwd) : process.cwd();
}

function resolveJson(program: Command, localOpts?: { json?: boolean }): boolean {
  const globalOpts = program.opts<{ json?: boolean }>();
  return Boolean(localOpts?.json || globalOpts.json);
}

function resolveTui(program: Command, localOpts?: { tui?: boolean }): boolean {
  const globalOpts = program.opts<{ tui?: boolean }>();
  if (localOpts?.tui === false || globalOpts.tui === false) return false;
  return true;
}

export function buildProgram(): Command {
  const program = new Command();

  program
    .name('lit-nx')
    .description(
      'Capa de herramientas Nx + Lit + Vite con menú interactivo Ink y ejecución completa sin TTY'
    )
    .version(getVersion(), '-v, --version', 'Muestra la versión de lit-nx')
    .option('-C, --cwd <dir>', 'Ejecuta el comando tomando otro directorio como carpeta actual')
    .option('--json', 'Salida estructurada en JSON (sin TUI)')
    .option('--no-tui', 'Desactiva la interfaz interactiva TUI')
    .option('--no-auto-vscode', 'Omite la instalación automática de la extensión de VS Code')
    .option('--vscode-profile <name>', 'Perfil de VS Code destino para la sincronización automática')
    .option('--install-vscode', 'Instala o actualiza la extensión VS Code empaquetada')
    .option('--select-profile', 'Detecta perfiles de VS Code y pregunta en cuál instalar la extensión')
    .option('--uninstall-vscode', 'Desinstala la extensión VS Code')
    .option('--vscode-status', 'Muestra el estado de la extensión VS Code en JSON')
    .option('--editor <cmd>', 'Editor objetivo (code, code-insiders, cursor, windsurf, agy, codium)')
    .option('--profile <name>', 'Perfil de VS Code objetivo (ej. mi-perfil)')
    .hook('preAction', async (thisCommand, actionCommand) => {
      const globalOpts = thisCommand.opts<{
        autoVscode?: boolean;
        vscodeProfile?: string;
        profile?: string;
        installVscode?: boolean;
        selectProfile?: boolean;
        uninstallVscode?: boolean;
        vscodeStatus?: boolean;
        json?: boolean;
        tui?: boolean;
      }>();
      if (
        globalOpts.autoVscode === false ||
        globalOpts.installVscode ||
        globalOpts.selectProfile ||
        globalOpts.uninstallVscode ||
        globalOpts.vscodeStatus
      ) {
        return;
      }

      const cmdName = actionCommand.name();
      const parentName = actionCommand.parent?.name();
      if (
        cmdName === 'vscode' ||
        parentName === 'vscode' ||
        cmdName === 'update' ||
        parentName === 'update'
      ) {
        return;
      }

      const interactive = isInteractive({
        json: Boolean(globalOpts.json || actionCommand.opts<{ json?: boolean }>().json),
        tui: globalOpts.tui,
      });

      const res = await ensureVsCodeExtensionInstalled({
        forceLiveCheck: interactive && cmdName === 'lit-nx',
        profile: globalOpts.profile ?? globalOpts.vscodeProfile,
      });

      if ((res.action === 'installed' || res.action === 'updated') && res.message) {
        if (interactive && cmdName === 'lit-nx') {
          (thisCommand as Command & { _autoVsCodeMessage?: string })._autoVsCodeMessage =
            `✓ ${res.message}`;
        } else if (!globalOpts.json && !actionCommand.opts<{ json?: boolean }>().json) {
          process.stderr.write(`✓ ${res.message}\n`);
        }
      }
    })
    .action(async () => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program);
      const tui = resolveTui(program);
      const gOpts = program.opts<{
        installVscode?: boolean;
        selectProfile?: boolean;
        uninstallVscode?: boolean;
        vscodeStatus?: boolean;
        editor?: string;
        profile?: string;
        vscodeProfile?: string;
      }>();
      const targetProfile = gOpts.profile ?? gOpts.vscodeProfile;

      if (gOpts.vscodeStatus) {
        const st = getVsCodeExtensionStatus(gOpts.editor, targetProfile);
        emitJson(st);
        return;
      }
      if (gOpts.selectProfile) {
        const res = await selectAndInstallVsCodeExtension({ editor: gOpts.editor });
        if (json) {
          emitJson(res);
        } else if (res.cancelled) {
          console.log(res.message);
        } else if (res.ok) {
          console.log(`✓ ${res.message}`);
        } else {
          throw new CliError(res.message, { code: 'VSIX_SELECT_FAILED', exitCode: EXIT_ERROR });
        }
        return;
      }
      if (gOpts.installVscode) {
        const res = await installVsCodeExtension({ editor: gOpts.editor, profile: targetProfile });
        if (json) emitJson({ ok: true, ...res });
        else console.log(`✓ ${res.message}`);
        return;
      }
      if (gOpts.uninstallVscode) {
        const res = uninstallVsCodeExtension({ editor: gOpts.editor, profile: targetProfile });
        if (json) emitJson({ ok: true, ...res });
        else console.log(`✓ ${res.message}`);
        return;
      }

      if (isInteractive({ json, tui })) {
        const autoMsg = (program as Command & { _autoVsCodeMessage?: string })._autoVsCodeMessage;
        await runMainMenuLoop(cwd, getVersion(), autoMsg);
        return;
      }

      if (json) {
        const ctx = resolveWorkspaceContext(cwd);
        emitJson({ ok: true, version: getVersion(), context: ctx });
        return;
      }

      program.outputHelp();
    });

  // ── project ────────────────────────────────────────────────────────────────
  program
    .command('project')
    .alias('init-project')
    .description('Crea un nuevo proyecto monorepo Nx + Lit base')
    .argument('[name]', 'Nombre del proyecto (carpeta destino)')
    .option('--scope <scope>', 'Scope del monorepo (ej. @org)')
    .option('--packages-dir <dir>', 'Carpeta de módulos por defecto', 'packages')
    .option('--apps-dir <dir>', 'Carpeta de aplicaciones por defecto', 'apps')
    .option(
      '--config-in <storage>',
      'Dónde guardar configuración: none | file | package',
      'none'
    )
    .option('--skills <ids>', 'Skills a instalar separadas por coma')
    .option('--offline', 'Usar solo caché/catálogo local para skills')
    .option('--install', 'Ejecutar instalación de dependencias al crear el proyecto')
    .option('--pm <pm>', 'Gestor de paquetes para --install (npm | bun | pnpm)', 'npm')
    .option('--force', 'Sobrescribir si el directorio ya existe')
    .option('--json', 'Salida JSON')
    .action(async (name: string | undefined, opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (!name) {
        if (isInteractive({ json, tui })) {
          const msg = await runProjectWizard(ctx);
          if (msg) console.log(msg);
          return;
        }
        throw new CliError('Debes indicar el nombre del proyecto: lit-nx project <nombre>', {
          code: 'MISSING_PROJECT_NAME',
          exitCode: EXIT_USAGE,
        });
      }

      const configIn = opts.configIn as ProjectConfigStorage;
      if (!['none', 'file', 'package'].includes(configIn)) {
        throw new CliError(`Valor inválido para --config-in: "${opts.configIn}". Usa none, file o package.`, {
          code: 'INVALID_CONFIG_IN',
          exitCode: EXIT_USAGE,
        });
      }

      const pm = opts.pm as 'npm' | 'bun' | 'pnpm';
      if (!['npm', 'bun', 'pnpm'].includes(pm)) {
        throw new CliError(`Gestor inválido para --pm: "${opts.pm}". Usa npm, bun o pnpm.`, {
          code: 'INVALID_PM',
          exitCode: EXIT_USAGE,
        });
      }

      const result = scaffoldProject({
        cwd,
        name,
        scope: opts.scope,
        packagesDir: opts.packagesDir,
        appsDir: opts.appsDir,
        configIn,
        install: Boolean(opts.install),
        packageManager: pm,
        force: Boolean(opts.force),
      });

      const skillIds = parseCommaList(opts.skills);
      let skillsResult = null;
      if (skillIds.length > 0) {
        skillsResult = await installSkills({
          baseDir: result.projectDir,
          config: ctx.config.skills,
          skillIds,
          offline: Boolean(opts.offline),
          force: true,
        });
      }

      if (json) {
        emitJson({ ok: true, project: result, skills: skillsResult });
        return;
      }

      console.log(`✓ Proyecto Nx + Lit "${result.projectName}" creado en ${result.projectDir}`);
      console.log(`  Scope: ${result.scope} · Archivos: ${result.files.length}`);
      if (skillsResult) {
        console.log(`  Skills instaladas: ${skillsResult.installed.map((s) => s.id).join(', ')}`);
      }
      if (result.installMessage) {
        console.log(`  ${result.installMessage}`);
      }
    });

  // ── module ─────────────────────────────────────────────────────────────────
  program
    .command('module')
    .aliases(['mod', 'pkg'])
    .description('Crea un módulo/paquete limpio Nx + Lit + Vite + Biome')
    .argument('[name]', 'Nombre del módulo (ej. login)')
    .option('-t, --type <type>', 'Tipo/prefijo: page | module | api | component | custom', 'custom')
    .option('-p, --prefix <prefix>', 'Prefijo explícito (sobrescribe --type)')
    .option(
      '-m, --mode <mode>',
      'Modo del paquete: internal (monorepo) | external (librería compilable / npm)',
      'internal'
    )
    .option('-d, --description <text>', 'Descripción del módulo')
    .option('--dir <folder>', 'Carpeta destino relativa al workspace (default: packages)')
    .option('--tag <tag>', 'Tag inicial del componente principal (ej. page-login)')
    .option('--skills <ids>', 'Skills a instalar separadas por coma')
    .option('--offline', 'Usar solo caché/catálogo local para skills')
    .option('--force', 'Sobrescribir si el módulo ya existe')
    .option('--json', 'Salida JSON')
    .action(async (name: string | undefined, opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (!name) {
        if (isInteractive({ json, tui })) {
          const msg = await runModuleWizard(ctx);
          if (msg) console.log(msg);
          return;
        }
        throw new CliError('Debes indicar el nombre del módulo: lit-nx module <nombre> [--type page]', {
          code: 'MISSING_MODULE_NAME',
          exitCode: EXIT_USAGE,
        });
      }

      const mode = String(opts.mode || 'internal').toLowerCase() as PackageMode;
      if (mode !== 'internal' && mode !== 'external') {
        throw new CliError(`Valor inválido para --mode: "${opts.mode}". Usa "internal" o "external".`, {
          code: 'INVALID_PACKAGE_MODE',
          exitCode: EXIT_USAGE,
        });
      }

      const result = scaffoldModule({
        ctx,
        name,
        type: opts.type,
        prefix: opts.prefix,
        mode,
        description: opts.description,
        targetDir: opts.dir,
        tag: opts.tag,
        force: Boolean(opts.force),
      });

      const skillIds = parseCommaList(opts.skills);
      let skillsResult = null;
      if (skillIds.length > 0) {
        skillsResult = await installSkills({
          baseDir: ctx.workspaceRoot ?? cwd,
          config: ctx.config.skills,
          skillIds,
          offline: Boolean(opts.offline),
          force: true,
        });
      }

      if (json) {
        emitJson({ ok: true, module: result, skills: skillsResult });
        return;
      }

      console.log(
        `✓ Módulo ${result.packageName} [${result.mode}] creado en ${result.relativeModuleDir}`
      );
      console.log(
        `  Componente inicial: <${result.mainComponent.tag}> (${result.files.length} archivos${
          result.viteConfigSource === 'template' ? ' · vite.config.ts desde vite.template.ts' : ''
        })`
      );
      if (result.workspaceUpdated) {
        console.log('  • Se agregó la carpeta al campo workspaces del package.json raíz');
      }
      for (const w of result.warnings) {
        console.log(`  ⚠ ${w}`);
      }
      if (skillsResult) {
        console.log(`  Skills instaladas: ${skillsResult.installed.map((s) => s.id).join(', ')}`);
      }
    });

  // ── rename-module ──────────────────────────────────────────────────────────
  program
    .command('rename-module')
    .aliases(['rename', 'mv-module'])
    .description(
      'Renombra un módulo (carpeta, package.json, imports, dependencias, hierarchyIds y componente principal)'
    )
    .argument('[package]', 'Módulo actual (nombre de paquete, carpeta o ruta relativa)')
    .argument('[newName]', 'Nuevo nombre del módulo (ej. auth o page-auth)')
    .option('-t, --type <type>', 'Tipo/prefijo destino: page | module | api | component | custom')
    .option('-p, --prefix <prefix>', 'Prefijo explícito (sobrescribe --type)')
    .option('--no-rename-component', 'No renombrar el componente principal del módulo')
    .option('--dry-run', 'Muestra la vista previa sin modificar el disco')
    .option('--json', 'Salida JSON')
    .action(async (pkgSelector: string | undefined, newName: string | undefined, opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (!pkgSelector || !newName) {
        if (isInteractive({ json, tui })) {
          const initialPkg = pkgSelector ? resolveWorkspacePackage(ctx, pkgSelector) : null;
          const msg = await runRenameModuleView(ctx, initialPkg);
          if (msg) console.log(msg);
          return;
        }
        throw new CliError(
          'Debes indicar el módulo actual y el nuevo nombre: lit-nx rename-module <paquete> <nuevo-nombre>',
          { code: 'MISSING_RENAME_ARGS', exitCode: EXIT_USAGE }
        );
      }

      const result = renameModule({
        ctx,
        packageSelector: pkgSelector,
        newName,
        type: opts.type,
        prefix: opts.prefix,
        renameMainComponent: opts.renameComponent !== false,
        dryRun: Boolean(opts.dryRun),
      });

      if (json) {
        emitJson({ ok: true, rename: result });
        return;
      }

      const label = result.dryRun ? '[DRY-RUN] Vista previa' : '✓ Módulo renombrado';
      console.log(`${label}: ${result.oldPackageName} → ${result.newPackageName}`);
      console.log(
        `  Carpeta: ${result.oldRelativePath} → ${result.newRelativePath} (${result.totalFilesUpdated} archivo(s), ${result.totalReplacements} cambio(s))`
      );
      if (result.mainComponentRenamed) {
        console.log(
          `  Componente principal: <${result.mainComponentRenamed.oldTag}> → <${result.mainComponentRenamed.newTag}>`
        );
      }
      if (result.dependentsAffected.length > 0) {
        console.log(`  Dependientes actualizados: ${result.dependentsAffected.join(', ')}`);
      }
      if (result.hierarchyIdsUpdated.length > 0) {
        console.log(`  hierarchyIds migrados: ${result.hierarchyIdsUpdated.length}`);
      }
    });

  // ── mode ───────────────────────────────────────────────────────────────────
  program
    .command('mode')
    .alias('package-mode')
    .description('Convierte un módulo entre librería interna (monorepo) y externa (compilable / npm)')
    .argument('[package]', 'Nombre del paquete, carpeta o ruta relativa (default: paquete actual)')
    .option('--to <mode>', 'Modo destino: internal | external')
    .option('--json', 'Salida JSON')
    .action(async (pkgSelector: string | undefined, opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (!opts.to) {
        if (isInteractive({ json, tui })) {
          const initialPkg = pkgSelector ? resolveWorkspacePackage(ctx, pkgSelector) : null;
          const msg = await runPackageModeView(ctx, initialPkg);
          if (msg) console.log(msg);
          return;
        }
        throw new CliError(
          'Debes indicar el modo destino: lit-nx mode <paquete> --to internal|external',
          { code: 'MISSING_TARGET_MODE', exitCode: EXIT_USAGE }
        );
      }

      const targetMode = String(opts.to).toLowerCase() as PackageMode;
      if (targetMode !== 'internal' && targetMode !== 'external') {
        throw new CliError(`Modo inválido "${opts.to}". Usa "internal" o "external".`, {
          code: 'INVALID_PACKAGE_MODE',
          exitCode: EXIT_USAGE,
        });
      }

      const result = convertPackageMode({
        ctx,
        packageSelector: pkgSelector,
        targetMode,
      });

      if (json) {
        emitJson({ ok: true, result });
        return;
      }

      console.log(
        `✓ ${result.packageName} (${result.relativePath}): ${result.previousMode} → ${result.targetMode}`
      );
      for (const f of result.files.filter((item) => item.action !== 'skipped')) {
        console.log(`  • [${f.action}] ${f.relativePath}`);
      }
      for (const note of result.notes) {
        console.log(`  • ${note}`);
      }
    });

  // ── doctor ─────────────────────────────────────────────────────────────────
  program
    .command('doctor')
    .alias('check')
    .description('Detecta incongruencias entre tsconfig.base.json y paquetes, con opciones de solución')
    .option('--fix', 'Aplica la estrategia de reparación seleccionada')
    .option(
      '--strategy <strategy>',
      'Estrategia para --fix: standardize-base | override-packages',
      'standardize-base'
    )
    .option('--strict', 'Devuelve código de salida 1 si existen errores de configuración')
    .option('--json', 'Salida JSON')
    .action(async (opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (!opts.fix && isInteractive({ json, tui })) {
        const msg = await runDoctorView(ctx);
        if (msg) console.log(msg);
        return;
      }

      if (opts.fix) {
        const strategy = String(opts.strategy || 'standardize-base') as FixStrategy;
        if (strategy !== 'standardize-base' && strategy !== 'override-packages') {
          throw new CliError(
            `Estrategia inválida "${opts.strategy}". Usa "standardize-base" o "override-packages".`,
            { code: 'INVALID_FIX_STRATEGY', exitCode: EXIT_USAGE }
          );
        }

        const fixed = fixWorkspaceConfig({ ctx, strategy });
        if (json) {
          emitJson({ ok: true, fix: fixed });
          return;
        }

        console.log(
          `✓ Reparación (${fixed.strategy}): ${fixed.files.length} archivo(s) actualizados`
        );
        console.log(
          `  Antes: ${fixed.beforeErrors} error(es), ${fixed.beforeWarnings} aviso(s) → Ahora: ${fixed.afterErrors} error(es), ${fixed.afterWarnings} aviso(s)`
        );
        for (const f of fixed.files) {
          console.log(`  • [${f.action}] ${f.relativePath}`);
        }
        return;
      }

      const diagnosis = diagnoseWorkspace(ctx);
      if (json) {
        emitJson({ ok: true, diagnosis });
        if (opts.strict && diagnosis.errorCount > 0) {
          process.exit(EXIT_ERROR);
        }
        return;
      }

      console.log(
        `Diagnóstico workspace (${diagnosis.packages.length} paquetes · ${diagnosis.errorCount} error(es) · ${diagnosis.warningCount} aviso(s))`
      );
      if (diagnosis.issues.length === 0) {
        console.log('✓ Sin incongruencias detectadas.');
        return;
      }

      for (const issue of diagnosis.issues) {
        const icon = issue.severity === 'error' ? '✖' : '⚠';
        console.log(`  ${icon} [${issue.relativePath}] (${issue.code}) ${issue.message}`);
        console.log(`    → ${issue.suggestion}`);
      }
      console.log('');
      console.log('Opciones de solución:');
      for (const s of diagnosis.recommendedStrategies) {
        const rec = s.recommended ? ' (Recomendada)' : '';
        console.log(`  • lit-nx doctor --fix --strategy ${s.id}${rec}`);
        console.log(`    ${s.description}`);
      }

      if (opts.strict && diagnosis.errorCount > 0) {
        process.exit(EXIT_ERROR);
      }
    });

  // ── vite-template ──────────────────────────────────────────────────────────
  const viteTemplateCmd = program
    .command('vite-template')
    .aliases(['vt', 'template'])
    .description('Gestiona vite.template.ts en la raíz y sincroniza vite.config.ts en módulos')
    .action(async () => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (isInteractive({ json, tui })) {
        const msg = await runViteTemplateView(ctx);
        if (msg) console.log(msg);
        return;
      }

      const report = inspectViteTemplateSync(ctx);
      if (json) {
        emitJson({ ok: true, report });
        return;
      }

      console.log(
        `Plantilla: ${report.templateRelativePath} (${report.templateExists ? 'activa' : 'no existe'})`
      );
      for (const p of report.packages) {
        console.log(`  - ${p.packageName} [${p.mode}] · ${p.status} (${p.relativePath})`);
      }
    });

  viteTemplateCmd
    .command('status')
    .description('Muestra si vite.template.ts existe y qué módulos están desactualizados')
    .option('--include-apps', 'Incluir también proyectos dentro de apps/')
    .option('--json', 'Salida JSON')
    .action((opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const ctx = resolveWorkspaceContext(cwd);
      const report = inspectViteTemplateSync(ctx, { includeApps: Boolean(opts.includeApps) });

      if (json) {
        emitJson({ ok: true, report });
        return;
      }

      console.log(
        `Plantilla: ${report.templateRelativePath} (${report.templateExists ? 'activa' : 'no existe'})`
      );
      if (report.templateExists) {
        console.log(
          `Módulos: ${report.syncedCount} al día · ${report.outdatedCount} desactualizados · ${report.missingCount} sin vite.config.ts`
        );
      }
      for (const p of report.packages) {
        console.log(`  - ${p.packageName} [${p.mode}] · ${p.status} (${p.relativePath})`);
      }
    });

  viteTemplateCmd
    .command('init')
    .description('Crea o actualiza vite.template.ts en la raíz del workspace')
    .option('--from <package>', 'Copia el vite.config.ts de un módulo existente como plantilla')
    .option('--force', 'Sobrescribir vite.template.ts si ya existe')
    .option('--json', 'Salida JSON')
    .action((opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const ctx = resolveWorkspaceContext(cwd);
      const res = initViteTemplate({
        ctx,
        fromPackage: opts.from,
        force: Boolean(opts.force),
      });

      if (json) {
        emitJson({ ok: true, template: res });
        return;
      }

      console.log(
        `✓ ${res.relativePath} ${res.action === 'created' ? 'creado' : 'actualizado'}${
          res.sourcePackage ? ` desde ${res.sourcePackage}` : ''
        }`
      );
    });

  viteTemplateCmd
    .command('sync')
    .description('Auto-actualiza vite.config.ts en los módulos desde vite.template.ts')
    .argument('[packages...]', 'Módulos específicos (si se omite, actualiza todos en packages/)')
    .option('--include-apps', 'Incluir también proyectos dentro de apps/')
    .option('--json', 'Salida JSON')
    .action((pkgSelectors: string[], opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const ctx = resolveWorkspaceContext(cwd);
      const res = syncViteTemplate({
        ctx,
        packageSelectors: pkgSelectors.length > 0 ? pkgSelectors : undefined,
        includeApps: Boolean(opts.includeApps),
      });

      if (json) {
        emitJson({ ok: true, sync: res });
        return;
      }

      console.log(
        `✓ Sincronizado desde ${res.templateRelativePath}: ${res.updatedCount} actualizados · ${res.createdCount} creados · ${res.skippedCount} sin cambios`
      );
      for (const f of res.files.filter((item) => item.action !== 'skipped')) {
        console.log(`  • [${f.action}] ${f.relativePath}`);
      }
    });

  // ── component ──────────────────────────────────────────────────────────────
  program
    .command('component')
    .aliases(['comp', 'c'])
    .description('Genera la terna Lit: <prefijo-nombre>.ts, <prefijo.nombre>.ts y <prefijo-nombre>.css')
    .argument('[name]', 'Nombre del componente (ej. ui-card o card con --prefix ui)')
    .option('-p, --prefix <prefix>', 'Prefijo del componente (ej. ui, page, app)')
    .option('--dir <path>', 'Carpeta destino (relativa a cwd o absoluta)')
    .option('--export', 'Forzar agregar export * en src/index.ts (incluso en módulos page-*)')
    .option('--no-export', 'No agregar export * en src/index.ts')
    .option('--with-id', 'Añade automáticamente el ID jerárquico corto del módulo (<tag>-<id>)')
    .option('--no-id', 'Omite el ID jerárquico automático incluso si component.idMode es always')
    .option(
      '--auto-rename',
      'Si el tag ya existe en otro paquete, usa automáticamente el ID jerárquico corto'
    )
    .option(
      '--rename-dir',
      'Si la carpeta destino coincide con el nombre base del componente y se aplicó un ID, renombra también la carpeta'
    )
    .option('--force', 'Sobrescribir archivos existentes')
    .option('--json', 'Salida JSON')
    .action(async (name: string | undefined, opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (!name) {
        if (isInteractive({ json, tui })) {
          const msg = await runComponentWizard(ctx);
          if (msg) console.log(msg);
          return;
        }
        throw new CliError(
          'Debes indicar el nombre del componente: lit-nx component <prefijo-nombre> [--dir <ruta>]',
          { code: 'MISSING_COMPONENT_NAME', exitCode: EXIT_USAGE }
        );
      }

      const withIdOpt =
        opts.withId === true ? true : opts.id === false ? false : undefined;

      const exportOpt =
        process.argv.includes('--export')
          ? true
          : opts.export === false
            ? false
            : undefined;

      const result = scaffoldComponent({
        ctx,
        name,
        prefix: opts.prefix,
        dir: opts.dir,
        exportFromIndex: exportOpt,
        withId: withIdOpt,
        autoRename: Boolean(opts.autoRename),
        renameDir: Boolean(opts.renameDir),
        force: Boolean(opts.force),
      });

      if (json) {
        emitJson({ ok: true, component: result });
        return;
      }

      if (result.renamedFrom) {
        console.log(
          `⚠ <${result.renamedFrom}> ya estaba registrado en el proyecto → renombrado con ID jerárquico a <${result.spec.tag}>`
        );
      }
      console.log(`✓ Componente <${result.spec.tag}> creado en ${result.targetDir}`);
      for (const f of result.files) {
        console.log(`  • [${f.action}] ${f.relativePath}`);
      }
    });

  // ── migrate ────────────────────────────────────────────────────────────────
  program
    .command('migrate')
    .alias('migrate-component')
    .description(
      'Migra uno o más componentes a tags con ID jerárquico corto y actualiza todas sus referencias en el proyecto'
    )
    .argument('[target]', 'Tag, ruta del archivo del componente o nombre del paquete')
    .option('--all', 'Migra todos los componentes sin ID jerárquico en el workspace')
    .option('--to <tag>', 'Tag destino explícito (solo para un componente)')
    .option('--rename-files', 'También renombra los archivos de la terna (.ts/.logic.ts/.css) y actualiza exports')
    .option('--dry-run', 'Muestra la vista previa de archivos y referencias sin modificar el disco')
    .option('--json', 'Salida JSON')
    .action(async (target: string | undefined, opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (!target && !opts.all && isInteractive({ json, tui })) {
        const msg = await runMigrateView(ctx);
        if (msg) console.log(msg);
        return;
      }

      const res = migrateComponents({
        ctx,
        target,
        all: Boolean(opts.all),
        explicitTargetTag: opts.to,
        renameFiles: Boolean(opts.renameFiles),
        dryRun: Boolean(opts.dryRun),
      });

      if (json) {
        emitJson({ ok: true, migration: res });
        return;
      }

      if (res.totalComponents === 0) {
        console.log('✓ No había componentes pendientes por migrar.');
        return;
      }

      const label = res.dryRun ? '[DRY-RUN] Vista previa' : '✓ Migración completada';
      console.log(
        `${label}: ${res.totalComponents} componente(s) · ${res.totalReplacements} referencia(s) en ${res.totalFilesAffected} archivo(s)`
      );
      for (const m of res.migrations) {
        console.log(`  • <${m.oldTag}> → <${m.newTag}> (${m.ownerPackage})`);
        for (const f of m.filesUpdated) {
          console.log(`      - ${f.relativePath} (${f.occurrences} cambio(s))`);
        }
        for (const r of m.filesRenamed) {
          console.log(`      - [rename] ${r.from} → ${r.to}`);
        }
      }
    });

  // ── skills ─────────────────────────────────────────────────────────────────
  const skillsCmd = program
    .command('skills')
    .description('Explora e instala skills desde docs/skills/skills.json')
    .action(async () => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (isInteractive({ json, tui })) {
        const msg = await runSkillsView(ctx);
        if (msg) console.log(msg);
        return;
      }

      const loaded = await loadSkillsCatalog(ctx.config.skills);
      const installed = listInstalledSkills(ctx.workspaceRoot ?? cwd, ctx.config.skills.targetDir);
      if (json) {
        emitJson({ ok: true, ...loaded, installed, targetDir: ctx.config.skills.targetDir });
        return;
      }
      for (const s of loaded.catalog.skills) {
        const mark = installed.includes(s.id) ? '[instalada]' : '';
        console.log(`- ${s.id} (v${s.version}) ${mark} — ${s.description}`);
      }
    });

  skillsCmd
    .command('list')
    .description('Lista las skills disponibles en docs/skills/skills.json')
    .option('--offline', 'Usar caché o catálogo incluido sin consultar red')
    .option('--json', 'Salida JSON')
    .action(async (opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const ctx = resolveWorkspaceContext(cwd);
      const loaded = await loadSkillsCatalog(ctx.config.skills, { offline: Boolean(opts.offline) });
      const installed = listInstalledSkills(ctx.workspaceRoot ?? cwd, ctx.config.skills.targetDir);

      if (json) {
        emitJson({ ok: true, ...loaded, installed, targetDir: ctx.config.skills.targetDir });
        return;
      }

      console.log(`Catálogo docs/skills/skills.json (fuente: ${loaded.source})`);
      if (loaded.warning) console.log(`⚠ ${loaded.warning}`);
      for (const s of loaded.catalog.skills) {
        const mark = installed.includes(s.id) ? ' [instalada]' : '';
        console.log(`  • ${s.id} v${s.version}${mark} — ${s.description}`);
      }
    });

  skillsCmd
    .command('install')
    .description('Instala una o más skills en el proyecto')
    .argument('[ids...]', 'IDs de skills a instalar')
    .option('--all', 'Instala todas las skills del catálogo')
    .option('--target-dir <dir>', 'Carpeta destino (default: .agents/skills)')
    .option('--offline', 'Usar caché o catálogo incluido sin consultar red')
    .option('--force', 'Sobrescribir si la skill ya está instalada')
    .option('--json', 'Salida JSON')
    .action(async (ids: string[], opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const ctx = resolveWorkspaceContext(cwd);

      let skillIds = ids;
      if (opts.all) {
        const loaded = await loadSkillsCatalog(ctx.config.skills, {
          offline: Boolean(opts.offline),
        });
        skillIds = loaded.catalog.skills.map((s) => s.id);
      }

      const res = await installSkills({
        baseDir: ctx.workspaceRoot ?? cwd,
        config: ctx.config.skills,
        skillIds,
        targetDirOverride: opts.targetDir,
        offline: Boolean(opts.offline),
        force: Boolean(opts.force),
      });

      if (json) {
        emitJson({ ok: true, ...res });
        return;
      }

      if (res.warning) console.log(`⚠ ${res.warning}`);
      for (const s of res.installed) {
        console.log(`✓ Skill "${s.id}" instalada en ${s.targetDir} (${s.source})`);
      }
    });

  // ── config ─────────────────────────────────────────────────────────────────
  const configCmd = program
    .command('config')
    .description('Consulta o guarda configuración en nx-lit.json o package.json')
    .action(async () => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (isInteractive({ json, tui })) {
        const msg = await runConfigView(ctx);
        if (msg) console.log(msg);
        return;
      }

      if (json) {
        emitJson({
          ok: true,
          source: ctx.configSource,
          path: ctx.configPath,
          config: ctx.config,
        });
        return;
      }

      console.log(`Fuente: ${ctx.configSource}${ctx.configPath ? ` (${ctx.configPath})` : ''}`);
      console.log(JSON.stringify(ctx.config, null, 2));
    });

  configCmd
    .command('show')
    .description('Muestra la configuración activa resuelta')
    .option('--json', 'Salida JSON')
    .action((opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const ctx = resolveWorkspaceContext(cwd);

      if (json) {
        emitJson({
          ok: true,
          source: ctx.configSource,
          path: ctx.configPath,
          config: ctx.config,
        });
        return;
      }

      console.log(`Fuente: ${ctx.configSource}${ctx.configPath ? ` (${ctx.configPath})` : ''}`);
      console.log(JSON.stringify(ctx.config, null, 2));
    });

  configCmd
    .command('init')
    .description(`Guarda la configuración en ${CONFIG_FILE_NAME} o dentro de package.json`)
    .option('--in <target>', 'Destino: file (nx-lit.json) | package (package.json["nx-lit"])', 'file')
    .option('--scope <scope>', 'Scope del monorepo')
    .option('--packages-dir <dir>', 'Carpeta por defecto de módulos')
    .option('--skills-dir <dir>', 'Carpeta destino de skills')
    .option('--id-mode <mode>', 'Política de IDs cortos en componentes: always | on-collision | off')
    .option('--json', 'Salida JSON')
    .action((opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const ctx = resolveWorkspaceContext(cwd);

      if (opts.in !== 'file' && opts.in !== 'package') {
        throw new CliError(`Destino inválido "${opts.in}". Usa "file" o "package".`, {
          code: 'INVALID_CONFIG_TARGET',
          exitCode: EXIT_USAGE,
        });
      }

      let idMode: ComponentIdMode = ctx.config.component.idMode;
      if (opts.idMode !== undefined) {
        const val = String(opts.idMode).toLowerCase();
        if (val !== 'always' && val !== 'on-collision' && val !== 'off') {
          throw new CliError(
            `Valor inválido para --id-mode: "${opts.idMode}". Usa always, on-collision u off.`,
            { code: 'INVALID_ID_MODE', exitCode: EXIT_USAGE }
          );
        }
        idMode = val;
      }

      const saved = saveWorkspaceConfig(
        ctx.workspaceRoot ?? cwd,
        {
          scope: opts.scope ?? ctx.config.scope,
          packagesDir: opts.packagesDir ?? ctx.config.packagesDir,
          appsDir: ctx.config.appsDir,
          viteTemplate: ctx.config.viteTemplate,
          component: {
            ...ctx.config.component,
            idMode,
          },
          skills: {
            ...ctx.config.skills,
            targetDir: opts.skillsDir ?? ctx.config.skills.targetDir,
          },
          hierarchyIds: ctx.config.hierarchyIds,
        },
        opts.in
      );

      if (json) {
        emitJson({ ok: true, ...saved });
        return;
      }

      console.log(`✓ Configuración guardada en ${saved.path}`);
    });

  // ── vscode ─────────────────────────────────────────────────────────────────
  const vscodeCmd = program
    .command('vscode')
    .description('Instala, actualiza o consulta la extensión de VS Code (.vsix)')
    .option('--editor <cmd>', 'Comando del editor (code, code-insiders, cursor, windsurf, agy, codium)')
    .option('--profile <name>', 'Perfil de VS Code destino (ej. mi-perfil)')
    .action(async (opts) => {
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const profile = opts.profile ?? program.opts<{ vscodeProfile?: string }>().vscodeProfile;

      if (!opts.editor && !profile && isInteractive({ json, tui })) {
        const msg = await runVsCodeView();
        if (msg) console.log(msg);
        return;
      }

      const st = getVsCodeExtensionStatus(opts.editor, profile);
      if (json) {
        emitJson({ ok: true, status: st });
        return;
      }
      console.log(`Editor: ${st.editor} (${st.editorAvailable ? 'disponible' : 'no encontrado'})`);
      if (st.profile) console.log(`Perfil: ${st.profile}`);
      console.log(
        `Extensión: ${st.extensionId} · empaquetada v${st.bundledVersion} · ${
          st.installed ? `instalada v${st.installedVersion}` : 'no instalada'
        }`
      );
    });

  vscodeCmd
    .command('status')
    .description('Comprueba si la extensión de VS Code está instalada o desactualizada')
    .option('--editor <cmd>', 'Comando del editor (code, code-insiders, cursor, windsurf, agy, codium)')
    .option('--profile <name>', 'Perfil de VS Code a consultar (ej. mi-perfil)')
    .option('--json', 'Salida JSON')
    .action((opts) => {
      const json = resolveJson(program, opts);
      const profile = opts.profile ?? program.opts<{ vscodeProfile?: string }>().vscodeProfile;
      const st = getVsCodeExtensionStatus(opts.editor, profile);

      if (json) {
        emitJson({ ok: true, status: st });
        return;
      }

      console.log(`Editor: ${st.editor} (${st.editorAvailable ? 'disponible' : 'no encontrado'})`);
      if (st.profile) console.log(`Perfil: ${st.profile}`);
      console.log(`Extensión: ${st.extensionId}`);
      console.log(`Versión en lit-nx: v${st.bundledVersion}`);
      console.log(
        `Estado: ${
          st.installed
            ? st.updateAvailable
              ? `instalada v${st.installedVersion} (actualización disponible)`
              : `instalada v${st.installedVersion} (al día)`
            : 'no instalada'
        }`
      );
    });

  vscodeCmd
    .command('install')
    .description('Instala o actualiza la extensión .vsix empaquetada (o remota desde GitHub Pages)')
    .option('--editor <cmd>', 'Comando del editor (code, code-insiders, cursor, windsurf, agy, codium)')
    .option('--profile <name>', 'Instala la extensión en un perfil específico de VS Code (ej. mi-perfil)')
    .option('--all-profiles', 'Instala en Default y en todos los perfiles detectados en storage.json')
    .option('--select-profile', 'Abre el menú interactivo para elegir perfil')
    .option('--vsix <path>', 'Ruta personalizada a un archivo .vsix')
    .option('--remote', 'Descarga la última versión del .vsix directamente desde GitHub Pages')
    .option('--json', 'Salida JSON')
    .action(async (opts) => {
      const json = resolveJson(program, opts);
      if (opts.selectProfile) {
        const sel = await selectAndInstallVsCodeExtension({
          editor: opts.editor,
          vsixPath: opts.vsix,
          remote: Boolean(opts.remote),
        });
        if (json) {
          emitJson(sel);
        } else if (sel.cancelled) {
          console.log(sel.message);
        } else if (sel.ok) {
          console.log(`✓ ${sel.message}`);
        } else {
          throw new CliError(sel.message, { code: 'VSIX_SELECT_FAILED', exitCode: EXIT_ERROR });
        }
        return;
      }

      if (opts.allProfiles) {
        const profiles = listEditorProfiles({ editor: opts.editor });
        const targets: Array<string | undefined> = [undefined, ...profiles.map((p) => p.name)];
        const results = [];
        for (const p of targets) {
          results.push(
            await installVsCodeExtension({
              editor: opts.editor,
              profile: p ?? '',
              vsixPath: opts.vsix,
              remote: Boolean(opts.remote),
            })
          );
        }
        if (json) {
          emitJson({ ok: true, results });
          return;
        }
        for (const r of results) console.log(`✓ ${r.message}`);
        return;
      }

      const profile = opts.profile ?? program.opts<{ vscodeProfile?: string }>().vscodeProfile;
      const res = await installVsCodeExtension({
        editor: opts.editor,
        profile,
        vsixPath: opts.vsix,
        remote: Boolean(opts.remote),
      });

      if (json) {
        emitJson({ ok: true, ...res });
        return;
      }

      console.log(`✓ ${res.message}`);
    });

  vscodeCmd
    .command('select-profile')
    .description('Detecta editores y perfiles de VS Code y abre el selector interactivo')
    .option('--editor <cmd>', 'Comando del editor (code, code-insiders, cursor, windsurf, agy, codium)')
    .option('--vsix <path>', 'Ruta personalizada a un archivo .vsix')
    .option('--remote', 'Descarga la última versión del .vsix directamente desde GitHub Pages')
    .option('--json', 'Salida JSON')
    .action(async (opts) => {
      const json = resolveJson(program, opts);
      const sel = await selectAndInstallVsCodeExtension({
        editor: opts.editor,
        vsixPath: opts.vsix,
        remote: Boolean(opts.remote),
      });
      if (json) {
        emitJson(sel);
        return;
      }
      if (sel.cancelled) {
        console.log(sel.message);
        return;
      }
      if (!sel.ok) {
        throw new CliError(sel.message, { code: 'VSIX_SELECT_FAILED', exitCode: EXIT_ERROR });
      }
      console.log(`✓ ${sel.message}`);
    });

  vscodeCmd
    .command('uninstall')
    .description('Desinstala la extensión de VS Code')
    .option('--editor <cmd>', 'Comando del editor (code, code-insiders, cursor, windsurf, agy, codium)')
    .option('--profile <name>', 'Desinstala la extensión de un perfil específico de VS Code')
    .option('--all-profiles', 'Desinstala de Default y de todos los perfiles detectados')
    .option('--json', 'Salida JSON')
    .action((opts) => {
      const json = resolveJson(program, opts);
      if (opts.allProfiles) {
        const profiles = listEditorProfiles({ editor: opts.editor });
        const targets: Array<string | undefined> = [undefined, ...profiles.map((p) => p.name)];
        const results = targets.map((p) =>
          uninstallVsCodeExtension({ editor: opts.editor, profile: p ?? '' })
        );
        if (json) {
          emitJson({ ok: true, results });
          return;
        }
        for (const r of results) console.log(`✓ ${r.message}`);
        return;
      }

      const profile = opts.profile ?? program.opts<{ vscodeProfile?: string }>().vscodeProfile;
      const res = uninstallVsCodeExtension({ editor: opts.editor, profile });

      if (json) {
        emitJson({ ok: true, ...res });
        return;
      }

      console.log(`✓ ${res.message}`);
    });

  // ── info ───────────────────────────────────────────────────────────────────
  program
    .command('info')
    .description('Muestra contexto detectado, paquetes del workspace y dependencias internas')
    .option('--json', 'Salida JSON')
    .action(async (opts) => {
      const cwd = resolveCwd(program);
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const ctx = resolveWorkspaceContext(cwd);

      if (isInteractive({ json, tui })) {
        await runWorkspaceInfoView(ctx);
        return;
      }

      if (json) {
        emitJson({ ok: true, context: ctx });
        return;
      }

      console.log(`cwd: ${ctx.cwd}`);
      console.log(`workspaceRoot: ${ctx.workspaceRoot ?? '(ninguno)'}`);
      console.log(`configSource: ${ctx.configSource}`);
      console.log(`scope: ${ctx.config.scope}`);
      console.log(`packages (${ctx.packages.length}):`);
      for (const p of ctx.packages) {
        const deps = p.internalDeps.length ? ` -> [${p.internalDeps.join(', ')}]` : '';
        console.log(`  - ${p.name} [${p.mode}] (${p.relativePath})${deps}`);
      }
    });

  // ── update ─────────────────────────────────────────────────────────────────
  program
    .command('update')
    .aliases(['upgrade', 'self-update'])
    .description('Comprueba o actualiza lit-nx (binario o npm/bun) y sincroniza la extensión VS Code')
    .option('--check', 'Solo comprueba si hay una versión más nueva sin instalarla')
    .option('--force', 'Reinstala aunque ya tengas la última versión')
    .option('--method <method>', 'Método: auto | binary | npm | bun', 'auto')
    .option('--json', 'Salida JSON')
    .action(async (opts) => {
      const json = resolveJson(program, opts);
      const tui = resolveTui(program);
      const currentVersion = getVersion();

      if (!opts.check && !opts.force && opts.method === 'auto' && isInteractive({ json, tui })) {
        const msg = await runUpdateView(currentVersion);
        if (msg) console.log(msg);
        return;
      }

      if (opts.check) {
        const check = await checkForUpdates({ currentVersion, forceLive: true });
        if (json) {
          emitJson({ ok: true, check });
          return;
        }
        if (!check.latestVersion) {
          console.log(`⚠ No se pudo comprobar actualizaciones: ${check.warning || 'sin conexión'}`);
          return;
        }
        if (check.updateAvailable) {
          console.log(
            `⬆ Nueva versión disponible: v${check.latestVersion} (actual v${check.currentVersion} · ${check.installMethod})`
          );
          console.log('  Ejecuta "lit-nx update" para actualizar.');
        } else {
          console.log(`✓ Ya estás al día con v${check.currentVersion} (${check.installMethod}).`);
        }
        return;
      }

      const method = String(opts.method || 'auto').toLowerCase();
      if (!['auto', 'binary', 'npm', 'bun'].includes(method)) {
        throw new CliError(
          `Método inválido "${opts.method}". Usa auto, binary, npm o bun.`,
          { code: 'INVALID_UPDATE_METHOD', exitCode: EXIT_USAGE }
        );
      }

      const result = await performSelfUpdate({
        currentVersion,
        methodOverride: method as 'auto' | 'binary' | 'npm' | 'bun',
        force: Boolean(opts.force),
        vscodeProfile: program.opts<{ vscodeProfile?: string }>().vscodeProfile,
      });

      if (json) {
        emitJson({ ok: true, update: result });
        return;
      }

      console.log(`✓ ${result.message}`);
    });

  return program;
}
