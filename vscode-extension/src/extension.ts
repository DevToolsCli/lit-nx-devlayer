import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  runLitNxComponentCli,
  runLitNxDoctorFixCli,
  runLitNxMigrateCli,
  runLitNxModeCli,
  runLitNxModuleCli,
  runLitNxRenameModuleCli,
  runLitNxViteTemplateInitCli,
  runLitNxViteTemplateSyncCli,
} from './cliRunner.ts';
import {
  LINK_COMPONENT_COMMAND,
  LINK_DEPENDENCY_COMMAND,
  LitAttributeCompletionProvider,
  LitComponentCompletionProvider,
  LitComponentHoverProvider,
  LocalLitComponentCompletionProvider,
  MissingWorkspaceDepCodeActionProvider,
  WorkspaceImportCompletionProvider,
  type WorkspaceIndexAccessor,
} from './completionProvider.ts';
import { setComponentExportedInIndex } from './componentExposure.ts';
import {
  CONVERT_MODE_DIRECT_COMMAND,
  DuplicateComponentTagCodeActionProvider,
  FIX_WORKSPACE_COMMAND,
  MIGRATE_COMPONENT_DIRECT_COMMAND,
  WorkspaceConfigCodeActionProvider,
  publishWorkspaceDiagnostics,
  summarizeConfigIssues,
} from './configDiagnostics.ts';
import {
  ensureCrossPackageReferenceHealth,
  runWorkspaceInstall,
} from './dependencyLinker.ts';
import { DependencyGraphPanel } from './graphPanel.ts';
import {
  CatalogPackageTreeItem,
  ModuleComponentTreeItem,
  ModuleComponentsTreeProvider,
  ModuleHeaderTreeItem,
  WorkspaceCatalogTreeProvider,
} from './sidebarViews.ts';
import {
  VALID_COMPONENT_TAG_REGEX,
  classifyExplorerTarget,
  detectPackageManager,
  evaluateAutoComponentFolder,
  findContainingPackage,
  findDuplicateComponentTag,
  findWorkspaceRoot,
  getDependencyVersionSpec,
  scanWorkspace,
  type PackageMode,
  type WorkspaceIndex,
} from './workspace.ts';

const VALID_TAG_REGEX = VALID_COMPONENT_TAG_REGEX;
const VALID_MODULE_NAME_REGEX = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const MODULE_TYPE_PICKS = [
  { label: 'page-<nombre>', description: 'Página o vista principal', value: 'page' },
  { label: 'module-<nombre>', description: 'Módulo funcional reutilizable', value: 'module' },
  { label: 'api-<nombre>', description: 'Capa o cliente de integración API', value: 'api' },
  { label: 'component-<nombre>', description: 'Componente UI independiente', value: 'component' },
  { label: '<nombre libre>', description: 'Sin prefijo fijo', value: 'custom' },
] as const;

const MODULE_MODE_PICKS: Array<{
  label: string;
  description: string;
  detail: string;
  value: PackageMode;
}> = [
  {
    label: 'Interno (monorepo)',
    description: 'Recomendado para módulos internos',
    detail: 'Se importa directo desde src/index.ts (noEmit: true, sin build previo).',
    value: 'internal',
  },
  {
    label: 'Externo (librería compilable / npm)',
    description: 'Publicable / reutilizable en otros proyectos',
    detail: 'Compila dist/index.js (Vite lib) + dist/*.d.ts (tsconfig.lib.json) y conserva <scope>/source.',
    value: 'external',
  },
];

const JSON_LANGUAGES: vscode.DocumentSelector = [
  { language: 'json', scheme: 'file' },
  { language: 'jsonc', scheme: 'file' },
];

const SUPPORTED_LANGUAGES: vscode.DocumentSelector = [
  { language: 'typescript', scheme: 'file' },
  { language: 'typescriptreact', scheme: 'file' },
  { language: 'javascript', scheme: 'file' },
  { language: 'javascriptreact', scheme: 'file' },
];

class WorkspaceCache implements WorkspaceIndexAccessor {
  private readonly cache = new Map<string, WorkspaceIndex>();

  getIndexForPath(filePath: string): WorkspaceIndex | null {
    const root = findWorkspaceRoot(filePath);
    if (!root) return null;
    const cached = this.cache.get(root);
    if (cached) return cached;
    return this.refreshRoot(root);
  }

  getActiveIndex(): WorkspaceIndex | null {
    const activeUri = vscode.window.activeTextEditor?.document.uri;
    if (activeUri?.scheme === 'file') {
      const idx = this.getIndexForPath(activeUri.fsPath);
      if (idx) return idx;
    }

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const idx = this.getIndexForPath(folder.uri.fsPath);
      if (idx) return idx;
    }
    return null;
  }

  refreshRoot(workspaceRoot: string): WorkspaceIndex | null {
    const scanned = scanWorkspace(workspaceRoot);
    if (scanned) {
      this.cache.set(workspaceRoot, scanned);
    } else {
      this.cache.delete(workspaceRoot);
    }
    return scanned;
  }

  getAllIndices(): WorkspaceIndex[] {
    return Array.from(this.cache.values());
  }

  refreshAll(): WorkspaceIndex | null {
    const roots = new Set<string>(this.cache.keys());
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const root = findWorkspaceRoot(folder.uri.fsPath);
      if (root) roots.add(root);
    }
    let last: WorkspaceIndex | null = null;
    for (const root of roots) {
      const idx = this.refreshRoot(root);
      if (idx) last = idx;
    }
    return last ?? this.getActiveIndex();
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const workspaceCache = new WorkspaceCache();
  const configDiagnostics = vscode.languages.createDiagnosticCollection('lit-nx');
  context.subscriptions.push(configDiagnostics);

  // Dedicated Lit Nx sidebar panel (2 sections: active module exposure + read-only workspace catalog)
  const moduleComponentsProvider = new ModuleComponentsTreeProvider(workspaceCache);
  const workspaceCatalogProvider = new WorkspaceCatalogTreeProvider(workspaceCache);
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('litNx.moduleComponentsView', moduleComponentsProvider),
    vscode.window.registerTreeDataProvider('litNx.workspaceCatalogView', workspaceCatalogProvider)
  );

  // Status bar shortcut to open dependency graph
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusBarItem.command = 'litNx.openDependencyGraph';

  const syncDiagnosticsAndStatus = () => {
    const idx = workspaceCache.getActiveIndex();
    publishWorkspaceDiagnostics(configDiagnostics, workspaceCache.getAllIndices());
    moduleComponentsProvider.refresh();
    workspaceCatalogProvider.refresh();
    if (idx) {
      const counts = summarizeConfigIssues(idx.configIssues);
      if (counts.errors > 0) {
        statusBarItem.text = `$(error) lit-nx (${idx.packages.length} · ${counts.errors} err)`;
        statusBarItem.tooltip = `lit-nx: ${counts.errors} error(es) y ${counts.warnings} aviso(s) de tsconfig/modo. Clic para abrir el grafo o ejecuta "lit-nx: Diagnosticar configuración".`;
      } else if (counts.warnings > 0) {
        statusBarItem.text = `$(warning) lit-nx (${idx.packages.length} · ${counts.warnings} avisos)`;
        statusBarItem.tooltip = `lit-nx: ${counts.warnings} aviso(s) de configuración. Clic para abrir el grafo o ejecuta "lit-nx: Diagnosticar configuración".`;
      } else {
        statusBarItem.text = `$(type-hierarchy) lit-nx (${idx.packages.length})`;
        statusBarItem.tooltip = 'Abrir grafo visual de dependencias (lit-nx)';
      }
      statusBarItem.show();
    } else {
      statusBarItem.hide();
    }
  };

  workspaceCache.refreshAll();
  syncDiagnosticsAndStatus();
  context.subscriptions.push(statusBarItem);

  // Watch package.json, nx-lit.json, tsconfig*, and vite.config.ts to keep autocomplete, diagnostics & graph live
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRefresh = () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      const idx = workspaceCache.refreshAll();
      syncDiagnosticsAndStatus();
      if (idx && DependencyGraphPanel.current) {
        DependencyGraphPanel.current.update(idx);
      }
    }, 250);
  };

  const pkgWatcher = vscode.workspace.createFileSystemWatcher('**/package.json');
  const cfgWatcher = vscode.workspace.createFileSystemWatcher('**/nx-lit.json');
  const tsWatcher = vscode.workspace.createFileSystemWatcher('**/tsconfig*.json');
  const viteWatcher = vscode.workspace.createFileSystemWatcher('**/vite.config.ts');
  const viteTplWatcher = vscode.workspace.createFileSystemWatcher('**/vite.template.ts');
  const compSrcWatcher = vscode.workspace.createFileSystemWatcher('**/src/**/*.ts');
  for (const w of [pkgWatcher, cfgWatcher, tsWatcher, viteWatcher, viteTplWatcher, compSrcWatcher]) {
    w.onDidChange(scheduleRefresh);
    w.onDidCreate(scheduleRefresh);
    w.onDidDelete(scheduleRefresh);
  }
  context.subscriptions.push(
    pkgWatcher,
    cfgWatcher,
    tsWatcher,
    viteWatcher,
    viteTplWatcher,
    compSrcWatcher
  );

  // Config diagnostics QuickFix provider (on tsconfig.base.json, tsconfig.json, package.json)
  // + Duplicate custom-element tag QuickFix provider (on TS/JS component files)
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      JSON_LANGUAGES,
      new WorkspaceConfigCodeActionProvider(workspaceCache),
      { providedCodeActionKinds: WorkspaceConfigCodeActionProvider.providedCodeActionKinds }
    ),
    vscode.languages.registerCodeActionsProvider(
      SUPPORTED_LANGUAGES,
      new DuplicateComponentTagCodeActionProvider(workspaceCache),
      { providedCodeActionKinds: DuplicateComponentTagCodeActionProvider.providedCodeActionKinds }
    )
  );

  // 1. Cross-package import autocomplete + `@<scope>` / `@lit` smart component autocomplete + QuickFix
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      SUPPORTED_LANGUAGES,
      new WorkspaceImportCompletionProvider(workspaceCache),
      '"',
      "'",
      '@',
      '/'
    )
  );

  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
      SUPPORTED_LANGUAGES,
      new LitComponentCompletionProvider(workspaceCache),
      '@',
      ':',
      '/',
      '-'
    ),
    vscode.languages.registerCompletionItemProvider(
      SUPPORTED_LANGUAGES,
      new LocalLitComponentCompletionProvider(workspaceCache),
      '<',
      '-'
    ),
    vscode.languages.registerCompletionItemProvider(
      SUPPORTED_LANGUAGES,
      new LitAttributeCompletionProvider(workspaceCache),
      ' ',
      '.',
      '?',
      '@'
    ),
    vscode.languages.registerHoverProvider(
      SUPPORTED_LANGUAGES,
      new LitComponentHoverProvider(workspaceCache)
    )
  );

  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      SUPPORTED_LANGUAGES,
      new MissingWorkspaceDepCodeActionProvider(workspaceCache),
      { providedCodeActionKinds: MissingWorkspaceDepCodeActionProvider.providedCodeActionKinds }
    )
  );

  const hasTsModuleRecognitionError = (docUriStr: string | undefined, targetPkgName: string): boolean => {
    if (!docUriStr) return false;
    try {
      const uri = vscode.Uri.parse(docUriStr);
      const diags = vscode.languages.getDiagnostics(uri);
      return diags.some(
        (d) =>
          d.severity === vscode.DiagnosticSeverity.Error &&
          (d.message.includes(targetPkgName) ||
            String(d.code) === '2307' ||
            String(d.code) === '2305')
      );
    } catch {
      return false;
    }
  };

  const linkAndVerifyReference = async (opts: {
    workspaceRoot: string;
    consumerPkgDir: string;
    targetPkgName: string;
    targetPkgDir?: string;
    componentTag?: string;
    componentRelFromSrc?: string;
    documentUri?: string;
  }) => {
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredPm = cfg.get<'auto' | 'npm' | 'bun' | 'pnpm'>('packageManager', 'auto');
    const pm = detectPackageManager(opts.workspaceRoot, configuredPm);
    const versionSpec = getDependencyVersionSpec(pm);

    const idx = workspaceCache.getIndexForPath(opts.workspaceRoot);
    const targetPkgDir =
      opts.targetPkgDir ?? idx?.packages.find((p) => p.name === opts.targetPkgName)?.absPath;

    try {
      const unresolvedInTs = hasTsModuleRecognitionError(opts.documentUri, opts.targetPkgName);
      const health = ensureCrossPackageReferenceHealth({
        workspaceRoot: opts.workspaceRoot,
        consumerPkgDir: opts.consumerPkgDir,
        targetPkgName: opts.targetPkgName,
        targetPkgDir,
        versionSpec,
        componentRelFromSrc: opts.componentRelFromSrc,
        forceInstallIfUnresolved: unresolvedInTs,
      });

      if (!health.needsInstall) {
        if (health.actions.length > 0) {
          const refreshed = workspaceCache.refreshRoot(opts.workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }
          if (health.targetEntryUpdated || health.targetPkgJsonFixed) {
            try {
              await vscode.commands.executeCommand('typescript.restartTsServer');
            } catch {
              // ignore if TS extension is not active
            }
          }
          const label = opts.componentTag
            ? `<${opts.componentTag}> (${opts.targetPkgName})`
            : opts.targetPkgName;
          vscode.window.setStatusBarMessage(
            `$(check) lit-nx: ${label} ${health.consumerPkgChanged ? 'registrado' : 'verificado'}`,
            3500
          );
        }

        // Already linked in workspace node_modules; schedule a discreet follow-up check
        // only in case TypeScript reports a delayed module resolution error.
        if (opts.documentUri) {
          setTimeout(() => {
            if (hasTsModuleRecognitionError(opts.documentUri, opts.targetPkgName)) {
              void runWorkspaceInstall(opts.workspaceRoot, pm).then(async (res) => {
                if (res.ok) {
                  try {
                    await vscode.commands.executeCommand('typescript.restartTsServer');
                  } catch {
                    // ignore if TS extension command unavailable
                  }
                  vscode.window.setStatusBarMessage(
                    `$(check) lit-nx: Referencias actualizadas para ${opts.targetPkgName}`,
                    4000
                  );
                }
              });
            }
          }, 1200);
        }
        return;
      }

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Window,
          title: `lit-nx: Enlazando ${opts.targetPkgName} (${pm} install)...`,
        },
        async () => {
          const res = await runWorkspaceInstall(opts.workspaceRoot, pm);
          const refreshed = workspaceCache.refreshRoot(opts.workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }

          if (res.ok) {
            if (!health.symlinkValidBefore || health.targetEntryUpdated || unresolvedInTs) {
              try {
                await vscode.commands.executeCommand('typescript.restartTsServer');
              } catch {
                // ignore if TS extension is not active
              }
            }
            const label = opts.componentTag
              ? `<${opts.componentTag}> (${opts.targetPkgName})`
              : opts.targetPkgName;
            vscode.window.setStatusBarMessage(
              `$(check) lit-nx: ${label} registrado y enlazado`,
              4500
            );
          } else {
            void vscode.window.showWarningMessage(
              `lit-nx registró "${opts.targetPkgName}" en package.json, pero "${res.command}" falló: ${res.stderr.trim() || 'ver terminal'}`
            );
          }
        }
      );
    } catch (err) {
      void vscode.window.showErrorMessage(
        `lit-nx: Error enlazando ${opts.targetPkgName}: ${(err as Error).message}`
      );
    }
  };

  // Link workspace dependency command (invoked ONLY on completion accept or QuickFix)
  context.subscriptions.push(
    vscode.commands.registerCommand(
      LINK_DEPENDENCY_COMMAND,
      async (consumerPkgDir?: string, targetPkgName?: string, workspaceRoot?: string) => {
        if (!consumerPkgDir || !targetPkgName || !workspaceRoot) return;
        await linkAndVerifyReference({
          workspaceRoot,
          consumerPkgDir,
          targetPkgName,
        });
      }
    ),
    vscode.commands.registerCommand(
      LINK_COMPONENT_COMMAND,
      async (payload?: {
        documentUri?: string;
        workspaceRoot?: string;
        consumerPkgDir?: string;
        targetPkgName?: string;
        targetPkgDir?: string;
        componentTag?: string;
        componentRelFromSrc?: string;
      }) => {
        if (!payload?.workspaceRoot || !payload.consumerPkgDir || !payload.targetPkgName) return;
        await linkAndVerifyReference({
          workspaceRoot: payload.workspaceRoot,
          consumerPkgDir: payload.consumerPkgDir,
          targetPkgName: payload.targetPkgName,
          targetPkgDir: payload.targetPkgDir,
          componentTag: payload.componentTag,
          componentRelFromSrc: payload.componentRelFromSrc,
          documentUri: payload.documentUri,
        });
      }
    )
  );

  // 2. Explorer context menu: create Lit module (`lit-nx module`) & component (`lit-nx component`)
  const scaffoldComponentDirect = async (
    targetDir: string,
    tag: string,
    optionsOrAutoRename:
      | boolean
      | { autoRename?: boolean; withId?: boolean; renameDir?: boolean } = false
  ): Promise<{ tag: string; targetDir: string; renamedDirFrom?: string } | null> => {
    const opts =
      typeof optionsOrAutoRename === 'boolean'
        ? { autoRename: optionsOrAutoRename }
        : optionsOrAutoRename;
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');
    const exportSetting = cfg.get<boolean>('exportComponentInIndex', true);
    const workspaceRoot = findWorkspaceRoot(targetDir);
    const idx = workspaceCache.getIndexForPath(targetDir);
    const containingPkg = idx ? findContainingPackage(idx, targetDir) : null;
    // Page modules (`page-*`) should only expose their entry component, not internal sub-components
    const exportFromIndex =
      exportSetting && !Boolean(containingPkg?.folderName.startsWith('page-'));
    let created: { tag: string; targetDir: string; renamedDirFrom?: string } | null = null;

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `lit-nx: Generando <${tag}>...`,
      },
      async () => {
        try {
          const res = await runLitNxComponentCli({
            configuredCliPath,
            workspaceRoot,
            targetDir,
            tag,
            exportFromIndex,
            autoRename: opts.autoRename,
            withId: opts.withId,
            renameDir: opts.renameDir,
          });
          created = {
            tag: res.component.spec.tag,
            targetDir: res.component.targetDir,
            renamedDirFrom: res.component.renamedDirFrom,
          };

          const viewAbs = path.join(res.component.targetDir, res.component.spec.viewFile);
          if (fs.existsSync(viewAbs)) {
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(viewAbs));
            await vscode.window.showTextDocument(doc);
          }

          const dirLabel = res.component.renamedDirFrom
            ? ` en ${path.basename(res.component.targetDir)}/`
            : '';
          vscode.window.setStatusBarMessage(
            res.component.renamedFrom
              ? `$(check) lit-nx: <${res.component.renamedFrom}> → <${res.component.spec.tag}> creado${dirLabel} por ID jerárquico`
              : res.component.hierarchyId
                ? `$(check) lit-nx: <${res.component.spec.tag}> creado${dirLabel} (ID: ${res.component.hierarchyId})`
                : `$(check) lit-nx: <${res.component.spec.tag}> creado (${res.component.files.length} archivos)`,
            5000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: No se pudo crear el componente: ${(err as Error).message}`
          );
        }
      }
    );

    return created;
  };

  const createComponentInDir = async (targetDir: string, initialValue = '') => {
    const idx = workspaceCache.getIndexForPath(targetDir);
    const tag = await vscode.window.showInputBox({
      title: 'lit-nx: Nuevo componente Lit',
      value: initialValue,
      prompt: 'Tag del custom element (generará <prefijo-nombre>.ts, <prefijo.nombre>.ts y .css)',
      placeHolder: 'ui-login-card',
      validateInput: (val) => {
        const clean = val.trim().toLowerCase();
        if (!clean) return 'Ingresa el nombre del componente (ej. ui-card).';
        if (!VALID_TAG_REGEX.test(clean)) {
          return 'Debe estar en minúsculas y contener al menos un guion (ej. ui-card o page-login).';
        }
        if (idx) {
          const dup = findDuplicateComponentTag(idx, clean, targetDir);
          if (dup.duplicate && dup.existing && dup.suggestedTag) {
            return {
              message: `"<${clean}>" ya está registrado en ${dup.existing.packageName}. Al confirmar podrás usar la jerarquía propuesta: "<${dup.suggestedTag}>".`,
              severity: vscode.InputBoxValidationSeverity.Warning,
            };
          }
        }
        return null;
      },
    });

    if (!tag) return;
    const cleanTag = tag.trim().toLowerCase();

    if (idx) {
      const dup = findDuplicateComponentTag(idx, cleanTag, targetDir);
      if (dup.duplicate && dup.existing && dup.suggestedTag) {
        const choice = await vscode.window.showQuickPick(
          [
            {
              label: `$(sparkle) Usar jerarquía propuesta: <${dup.suggestedTag}>`,
              description: 'Recomendado',
              detail: `<${cleanTag}> ya existe en ${dup.existing.packageName} (${dup.existing.packageRelPath}).`,
              action: 'hierarchy' as const,
            },
            {
              label: '$(edit) Escribir otro nombre...',
              action: 'rename' as const,
            },
          ],
          {
            title: `lit-nx: "<${cleanTag}>" ya está registrado en el proyecto`,
            placeHolder: 'Elige cómo resolver el conflicto de nombre',
          }
        );
        if (!choice) return;
        if (choice.action === 'rename') {
          await createComponentInDir(targetDir, dup.suggestedTag);
          return;
        }
        await scaffoldComponentDirect(targetDir, cleanTag, true);
        return;
      }
    }

    await scaffoldComponentDirect(targetDir, cleanTag);
  };

  const applyWorkspaceFix = async (
    workspaceRoot: string,
    strategy: 'standardize-base' | 'override-packages'
  ) => {
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `lit-nx: Reparando configuración (${strategy})...`,
      },
      async () => {
        try {
          const res = await runLitNxDoctorFixCli({
            configuredCliPath,
            workspaceRoot,
            strategy,
          });
          const refreshed = workspaceCache.refreshRoot(workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }
          vscode.window.setStatusBarMessage(
            `$(check) lit-nx: ${res.fix.files.length} archivo(s) actualizados (${res.fix.afterErrors} err restantes)`,
            5000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: Error reparando configuración: ${(err as Error).message}`
          );
        }
      }
    );
  };

  const applyPackageModeConversion = async (
    workspaceRoot: string,
    packageSelector: string,
    targetMode: PackageMode
  ) => {
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `lit-nx: Configurando ${packageSelector} como ${targetMode}...`,
      },
      async () => {
        try {
          const res = await runLitNxModeCli({
            configuredCliPath,
            workspaceRoot,
            packageSelector,
            targetMode,
          });
          const refreshed = workspaceCache.refreshRoot(workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }
          vscode.window.setStatusBarMessage(
            `$(check) lit-nx: ${res.result.packageName} ahora es librería ${targetMode === 'external' ? 'externa (compilable)' : 'interna'}`,
            5000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: No se pudo cambiar el modo de ${packageSelector}: ${(err as Error).message}`
          );
        }
      }
    );
  };

  const runDiagnoseFlow = async (workspaceRootOverride?: string) => {
    const idx = workspaceRootOverride
      ? workspaceCache.refreshRoot(workspaceRootOverride)
      : workspaceCache.refreshAll();
    syncDiagnosticsAndStatus();
    if (!idx) {
      void vscode.window.showWarningMessage(
        'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
      );
      return;
    }

    if (idx.configIssues.length === 0) {
      void vscode.window.showInformationMessage(
        `lit-nx: Sin incongruencias de configuración (${idx.packages.length} paquetes alineados).`
      );
      return;
    }

    const counts = summarizeConfigIssues(idx.configIssues);
    const pick = await vscode.window.showQuickPick(
      [
        {
          label: '$(wrench) Estandarizar tsconfig.base.json (base Lit) y alinear paquetes',
          description: 'Recomendado',
          detail: `Resuelve ${counts.errors} error(es) y ${counts.warnings} aviso(s): limpia flags de emit en la base y alinea cada módulo según su modo.`,
          action: 'standardize-base' as const,
        },
        {
          label: '$(file-code) Corregir solo los paquetes sin tocar tsconfig.base.json',
          description: 'Sin modificar la raíz',
          detail: 'Añade overrides defensivos en cada paquete manteniendo intacto tsconfig.base.json.',
          action: 'override-packages' as const,
        },
        {
          label: '$(arrow-swap) Cambiar modo de un módulo específico (interno ↔ externo)',
          description: 'Conversión individual',
          detail: 'Elige un paquete para configurarlo como librería interna o externa compilable.',
          action: 'change-mode' as const,
        },
        ...idx.configIssues.slice(0, 6).map((iss) => ({
          label: `${iss.severity === 'error' ? '$(error)' : '$(warning)'} ${iss.relativePath}`,
          description: iss.code,
          detail: iss.message,
          action: 'open-file' as const,
          filePath: iss.filePath,
        })),
      ],
      {
        title: `lit-nx: Diagnóstico (${counts.errors} err · ${counts.warnings} avisos)`,
        placeHolder: 'Selecciona una opción de solución o abre un archivo afectado',
      }
    );

    if (!pick) return;
    if (pick.action === 'standardize-base' || pick.action === 'override-packages') {
      await applyWorkspaceFix(idx.workspaceRoot, pick.action);
    } else if (pick.action === 'change-mode') {
      await runChangeModuleModeFlow(idx);
    } else if (pick.action === 'open-file' && 'filePath' in pick && fs.existsSync(pick.filePath)) {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(pick.filePath));
      await vscode.window.showTextDocument(doc);
    }
  };

  const runChangeModuleModeFlow = async (idx: WorkspaceIndex, preselectedPkgName?: string) => {
    let targetPkg = preselectedPkgName
      ? idx.packages.find((p) => p.name === preselectedPkgName || p.folderName === preselectedPkgName)
      : undefined;

    if (!targetPkg) {
      if (idx.packages.length === 0) {
        void vscode.window.showWarningMessage('lit-nx: No hay paquetes en este workspace.');
        return;
      }
      const pickedPkg = await vscode.window.showQuickPick(
        idx.packages.map((p) => ({
          label: p.name,
          description: `[${p.mode}] ${p.relativePath}`,
          detail: p.description || undefined,
          pkg: p,
        })),
        {
          title: 'lit-nx: Cambiar modo de módulo (1/2)',
          placeHolder: 'Selecciona el paquete que deseas configurar',
        }
      );
      if (!pickedPkg) return;
      targetPkg = pickedPkg.pkg;
    }

    const pickedMode = await vscode.window.showQuickPick(MODULE_MODE_PICKS, {
      title: `lit-nx: Modo para ${targetPkg.name} (actual: ${targetPkg.mode})`,
      placeHolder: 'Selecciona si el módulo será librería interna o externa compilable',
    });
    if (!pickedMode) return;

    await applyPackageModeConversion(idx.workspaceRoot, targetPkg.name, pickedMode.value);
  };

  const runRenameModuleFlow = async (idx: WorkspaceIndex, preselectedPkgName?: string) => {
    let targetPkg = preselectedPkgName
      ? idx.packages.find(
          (p) =>
            p.name === preselectedPkgName ||
            p.folderName === preselectedPkgName ||
            p.relativePath === preselectedPkgName
        )
      : undefined;

    if (!targetPkg) {
      if (idx.packages.length === 0) {
        void vscode.window.showWarningMessage('lit-nx: No hay módulos en este workspace.');
        return;
      }
      const pickedPkg = await vscode.window.showQuickPick(
        idx.packages.map((p) => ({
          label: p.name,
          description: `[${p.mode}] ${p.relativePath}`,
          detail: p.description || undefined,
          pkg: p,
        })),
        {
          title: 'lit-nx: Renombrar módulo (1/3)',
          placeHolder: 'Selecciona el módulo que deseas renombrar',
        }
      );
      if (!pickedPkg) return;
      targetPkg = pickedPkg.pkg;
    }

    // Detect current prefix so we can prefill base name cleanly
    const currentTypeEntry =
      MODULE_TYPE_PICKS.find(
        (t) => t.value !== 'custom' && targetPkg!.folderName.startsWith(`${t.value}-`)
      ) ?? MODULE_TYPE_PICKS[MODULE_TYPE_PICKS.length - 1];
    const currentBaseName =
      currentTypeEntry.value !== 'custom' &&
      targetPkg.folderName.startsWith(`${currentTypeEntry.value}-`)
        ? targetPkg.folderName.slice(currentTypeEntry.value.length + 1)
        : targetPkg.folderName;

    const typePicks = [
      ...MODULE_TYPE_PICKS.filter((t) => t.value === currentTypeEntry.value).map((t) => ({
        label: t.label,
        description: `${t.description} (actual)`,
        value: t.value,
      })),
      ...MODULE_TYPE_PICKS.filter((t) => t.value !== currentTypeEntry.value).map((t) => ({
        label: t.label,
        description: t.description,
        value: t.value,
      })),
    ];

    const pickedType = await vscode.window.showQuickPick(typePicks, {
      title: `lit-nx: Renombrar ${targetPkg.name} (1/3)`,
      placeHolder: 'Elige mantener el prefijo actual o cambiar el tipo de módulo',
    });
    if (!pickedType) return;

    const prefixStr = pickedType.value === 'custom' ? '' : `${pickedType.value}-`;
    const rawNewName = await vscode.window.showInputBox({
      title: `lit-nx: Renombrar ${targetPkg.name} (2/3)`,
      value: currentBaseName,
      prompt:
        pickedType.value === 'custom'
          ? 'Nuevo nombre completo de la carpeta/paquete (minúsculas, números y guiones)'
          : `Nuevo nombre base (quedará como ${prefixStr}<nombre>)`,
      placeHolder: currentBaseName,
      validateInput: (val) => {
        const clean = val.trim().toLowerCase();
        if (!clean) return 'Ingresa el nuevo nombre del módulo.';
        if (!VALID_MODULE_NAME_REGEX.test(clean)) {
          return 'Usa minúsculas, números y guiones (ej. auth o panel-usuarios).';
        }
        const computedFolder =
          prefixStr && !clean.startsWith(prefixStr) ? `${prefixStr}${clean}` : clean;
        if (computedFolder === targetPkg!.folderName) {
          return 'El nuevo nombre debe ser diferente al actual.';
        }
        const collision = idx.packages.find(
          (p) => p.absPath !== targetPkg!.absPath && p.folderName === computedFolder
        );
        if (collision) {
          return `Ya existe el módulo "${collision.name}" (${collision.relativePath}).`;
        }
        return null;
      },
    });
    if (!rawNewName) return;

    const cleanNewName = rawNewName.trim().toLowerCase();
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');

    let dryRes;
    try {
      dryRes = await runLitNxRenameModuleCli({
        configuredCliPath,
        workspaceRoot: idx.workspaceRoot,
        packageSelector: targetPkg.name,
        newName: cleanNewName,
        type: pickedType.value,
        renameMainComponent: true,
        dryRun: true,
      });
    } catch (err) {
      void vscode.window.showErrorMessage(
        `lit-nx: No se pudo preparar el renombrado: ${(err as Error).message}`
      );
      return;
    }

    const preview = dryRes.rename;
    const confirmItems = preview.mainComponentRenamed
      ? [
          {
            label: `$(edit) Renombrar módulo y componente principal (<${preview.mainComponentRenamed.oldTag}> → <${preview.mainComponentRenamed.newTag}>)`,
            description: 'Recomendado',
            detail: `${preview.oldPackageName} → ${preview.newPackageName} · ${preview.totalFilesUpdated} archivo(s), ${preview.totalReplacements} cambio(s).`,
            renameMainComponent: true,
          },
          {
            label: `$(folder) Renombrar solo el módulo (mantener <${preview.mainComponentRenamed.oldTag}>)`,
            description: 'Solo paquete',
            detail: `Renombra carpeta, package.json, imports, dependencias y hierarchyIds sin cambiar el tag.`,
            renameMainComponent: false,
          },
        ]
      : [
          {
            label: `$(edit) Confirmar renombrado: ${preview.oldPackageName} → ${preview.newPackageName}`,
            description: `${preview.oldRelativePath} → ${preview.newRelativePath}`,
            detail: `${preview.totalFilesUpdated} archivo(s) y ${preview.totalReplacements} cambio(s) en el workspace.`,
            renameMainComponent: false,
          },
        ];

    const pickedConfirm = await vscode.window.showQuickPick(confirmItems, {
      title: `lit-nx: Confirmar renombrado (3/3)`,
      placeHolder: `${preview.oldPackageName} → ${preview.newPackageName}`,
    });
    if (!pickedConfirm) return;

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `lit-nx: Renombrando ${preview.oldPackageName} → ${preview.newPackageName}...`,
      },
      async () => {
        try {
          const res = await runLitNxRenameModuleCli({
            configuredCliPath,
            workspaceRoot: idx.workspaceRoot,
            packageSelector: targetPkg!.name,
            newName: cleanNewName,
            type: pickedType.value,
            renameMainComponent: pickedConfirm.renameMainComponent,
            dryRun: false,
          });

          moduleComponentsProvider.setPinnedPackage(res.rename.newModuleDir);
          const refreshed = workspaceCache.refreshRoot(idx.workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }

          // Re-link workspace dependencies if any package consumed the renamed module
          if (res.rename.dependentsAffected.length > 0) {
            const configuredPm = cfg.get<'auto' | 'npm' | 'bun' | 'pnpm'>('packageManager', 'auto');
            const pm = detectPackageManager(idx.workspaceRoot, configuredPm);
            const installRes = await runWorkspaceInstall(idx.workspaceRoot, pm);
            if (installRes.ok) {
              try {
                await vscode.commands.executeCommand('typescript.restartTsServer');
              } catch {
                // ignore if TS server command unavailable
              }
            }
          }

          const compPart = res.rename.mainComponentRenamed
            ? ` · <${res.rename.mainComponentRenamed.oldTag}> → <${res.rename.mainComponentRenamed.newTag}>`
            : '';
          vscode.window.setStatusBarMessage(
            `$(check) lit-nx: ${res.rename.oldPackageName} → ${res.rename.newPackageName}${compPart} (${res.rename.totalFilesUpdated} archivo(s))`,
            6000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: Error renombrando módulo: ${(err as Error).message}`
          );
        }
      }
    );
  };

  const applyViteTemplateSync = async (workspaceRoot: string, packages?: string[]) => {
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: 'lit-nx: Sincronizando vite.template.ts en módulos...',
      },
      async () => {
        try {
          const res = await runLitNxViteTemplateSyncCli({
            configuredCliPath,
            workspaceRoot,
            packages,
          });
          const refreshed = workspaceCache.refreshRoot(workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }
          const changed = res.sync.updatedCount + res.sync.createdCount;
          vscode.window.setStatusBarMessage(
            changed > 0
              ? `$(check) lit-nx: vite.template.ts aplicado en ${changed} módulo(s)`
              : '$(check) lit-nx: Todos los módulos ya estaban al día con vite.template.ts',
            5000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: No se pudo sincronizar vite.template.ts: ${(err as Error).message}`
          );
        }
      }
    );
  };

  const applyViteTemplateInit = async (workspaceRoot: string, fromPackage?: string) => {
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');
    try {
      const res = await runLitNxViteTemplateInitCli({
        configuredCliPath,
        workspaceRoot,
        fromPackage,
        force: true,
      });
      const refreshed = workspaceCache.refreshRoot(workspaceRoot);
      syncDiagnosticsAndStatus();
      if (refreshed && DependencyGraphPanel.current) {
        DependencyGraphPanel.current.update(refreshed);
      }
      if (fs.existsSync(res.template.filePath)) {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(res.template.filePath));
        await vscode.window.showTextDocument(doc);
      }
      vscode.window.setStatusBarMessage(
        `$(check) lit-nx: ${res.template.relativePath} ${res.template.action === 'created' ? 'creado' : 'actualizado'}`,
        5000
      );
    } catch (err) {
      void vscode.window.showErrorMessage(
        `lit-nx: No se pudo crear vite.template.ts: ${(err as Error).message}`
      );
    }
  };

  const runInitViteTemplateFlow = async (idx: WorkspaceIndex, fromPackage?: string) => {
    if (fromPackage) {
      await applyViteTemplateInit(idx.workspaceRoot, fromPackage);
      return;
    }

    const pick = await vscode.window.showQuickPick(
      [
        {
          label: '$(new-file) Crear vite.template.ts base limpio',
          description: 'Plantilla estándar sin plugins extra',
          action: 'default' as const,
        },
        ...(idx.packages.length > 0
          ? [
              {
                label: '$(copy) Copiar desde el vite.config.ts de un módulo existente...',
                description: 'Recomendado si ya tienes plugins configurados',
                action: 'from-pkg' as const,
              },
            ]
          : []),
      ],
      {
        title: 'lit-nx: Crear / actualizar vite.template.ts',
        placeHolder: 'Elige cómo inicializar vite.template.ts en la raíz',
      }
    );
    if (!pick) return;

    if (pick.action === 'default') {
      await applyViteTemplateInit(idx.workspaceRoot);
      return;
    }

    const pickedPkg = await vscode.window.showQuickPick(
      idx.packages.map((p) => ({
        label: p.name,
        description: `${p.relativePath}/vite.config.ts`,
        pkg: p,
      })),
      { placeHolder: 'Selecciona el módulo cuyo vite.config.ts usar como plantilla' }
    );
    if (!pickedPkg) return;
    await applyViteTemplateInit(idx.workspaceRoot, pickedPkg.pkg.name);
  };

  const runSyncViteTemplateFlow = async (workspaceRootOverride?: string) => {
    const idx = workspaceRootOverride
      ? workspaceCache.refreshRoot(workspaceRootOverride)
      : workspaceCache.refreshAll();
    syncDiagnosticsAndStatus();
    if (!idx) {
      void vscode.window.showWarningMessage(
        'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
      );
      return;
    }

    if (!idx.viteTemplateExists) {
      await runInitViteTemplateFlow(idx);
      return;
    }

    const pick = await vscode.window.showQuickPick(
      [
        {
          label: `$(sync) Sincronizar todos los módulos (${idx.packagesDir}/*)`,
          description:
            idx.viteTemplateOutdatedCount > 0
              ? `${idx.viteTemplateOutdatedCount} desactualizado(s)`
              : 'Al día',
          detail: 'Actualiza vite.config.ts preservando build.lib en librerías externas.',
          action: 'sync-all' as const,
        },
        {
          label: '$(checklist) Elegir módulos específicos a actualizar...',
          description: 'Selección múltiple',
          detail: 'Escoge manualmente qué módulos recibirán vite.template.ts.',
          action: 'sync-select' as const,
        },
        {
          label: '$(edit) Abrir vite.template.ts',
          description: path.basename(idx.viteTemplatePath),
          action: 'open' as const,
        },
        {
          label: '$(copy) Reemplazar vite.template.ts desde un módulo existente...',
          action: 'init-from-pkg' as const,
        },
      ],
      {
        title: 'lit-nx: Plantilla vite.template.ts',
        placeHolder: 'Selecciona una acción',
      }
    );

    if (!pick) return;
    if (pick.action === 'sync-all') {
      await applyViteTemplateSync(idx.workspaceRoot);
    } else if (pick.action === 'sync-select') {
      const cleanApps = idx.appsDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const candidates = idx.packages.filter(
        (p) => !cleanApps || (p.relativePath !== cleanApps && !p.relativePath.startsWith(`${cleanApps}/`))
      );
      const picked = await vscode.window.showQuickPick(
        candidates.map((p) => ({
          label: p.name,
          description: `[${p.mode}] ${p.relativePath}`,
          picked: true,
        })),
        {
          canPickMany: true,
          title: 'lit-nx: Selecciona módulos a sincronizar',
          placeHolder: 'Marca los módulos cuyo vite.config.ts deseas actualizar',
        }
      );
      if (!picked || picked.length === 0) return;
      await applyViteTemplateSync(
        idx.workspaceRoot,
        picked.map((p) => p.label)
      );
    } else if (pick.action === 'open') {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(idx.viteTemplatePath));
      await vscode.window.showTextDocument(doc);
    } else if (pick.action === 'init-from-pkg') {
      await runInitViteTemplateFlow(idx);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('litNx.syncViteTemplate', async (uri?: vscode.Uri) => {
      const idx =
        uri?.scheme === 'file'
          ? workspaceCache.getIndexForPath(uri.fsPath)
          : workspaceCache.getActiveIndex();
      await runSyncViteTemplateFlow(idx?.workspaceRoot);
    }),
    vscode.commands.registerCommand('litNx.initViteTemplate', async (uri?: vscode.Uri) => {
      const idx =
        uri?.scheme === 'file'
          ? workspaceCache.getIndexForPath(uri.fsPath)
          : workspaceCache.getActiveIndex();
      if (!idx) {
        void vscode.window.showWarningMessage(
          'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
        );
        return;
      }
      const containing = uri?.scheme === 'file' ? findContainingPackage(idx, uri.fsPath) : null;
      await runInitViteTemplateFlow(idx, containing?.name);
    }),
    vscode.workspace.onDidSaveTextDocument(async (doc) => {
      if (doc.uri.scheme !== 'file') return;
      const autoSync = vscode.workspace
        .getConfiguration('litNx')
        .get<boolean>('autoSyncViteTemplateOnSave', false);
      if (!autoSync) return;
      const idx = workspaceCache.getIndexForPath(doc.uri.fsPath);
      if (!idx) return;
      if (path.resolve(doc.uri.fsPath) === path.resolve(idx.viteTemplatePath)) {
        await applyViteTemplateSync(idx.workspaceRoot);
      }
    })
  );

  const applyComponentMigration = async (
    workspaceRoot: string,
    target: string | undefined,
    renameFiles: boolean,
    all = false
  ) => {
    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: 'lit-nx: Migrando componente(s) y actualizando referencias en todo el proyecto...',
      },
      async () => {
        try {
          const res = await runLitNxMigrateCli({
            configuredCliPath,
            workspaceRoot,
            target,
            all,
            renameFiles,
            dryRun: false,
          });
          const refreshed = workspaceCache.refreshRoot(workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }
          if (res.migration.totalComponents === 0) {
            vscode.window.setStatusBarMessage(
              '$(check) lit-nx: El componente ya tenía ID jerárquico.',
              4000
            );
            return;
          }
          const summary =
            res.migration.migrations.length === 1
              ? `<${res.migration.migrations[0].oldTag}> → <${res.migration.migrations[0].newTag}>`
              : `${res.migration.totalComponents} componentes`;
          vscode.window.setStatusBarMessage(
            `$(check) lit-nx: Migrado ${summary} (${res.migration.totalReplacements} refs en ${res.migration.totalFilesAffected} archivo(s))`,
            6000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: Error migrando componente: ${(err as Error).message}`
          );
        }
      }
    );
  };

  const runMigrateComponentFlow = async (uri?: vscode.Uri) => {
    const idx =
      uri?.scheme === 'file'
        ? workspaceCache.getIndexForPath(uri.fsPath)
        : workspaceCache.getActiveIndex();
    if (!idx) {
      void vscode.window.showWarningMessage(
        'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
      );
      return;
    }

    let target: string | undefined;
    let migrateAll = false;

    if (uri?.scheme === 'file') {
      const rel = path.relative(idx.workspaceRoot, uri.fsPath).replace(/\\/g, '/');
      target = rel;
    } else {
      const allComponents = idx.packages.flatMap((p) => p.components);
      const picked = await vscode.window.showQuickPick(
        [
          ...allComponents.map((c) => ({
            label: `<${c.tag}>`,
            description: `${c.packageName} · ${path.relative(idx.workspaceRoot, c.filePath).replace(/\\/g, '/')}`,
            target: path.relative(idx.workspaceRoot, c.filePath).replace(/\\/g, '/'),
            all: false,
          })),
          ...idx.packages.map((p) => ({
            label: `$(folder) Todo el módulo ${p.name}`,
            description: `${p.components.length} componente(s) en ${p.relativePath}`,
            target: p.name,
            all: false,
          })),
          {
            label: '$(globe) Todos los componentes pendientes del workspace',
            description: 'Migración global a IDs jerárquicos cortos',
            target: undefined,
            all: true,
          },
        ],
        {
          title: 'lit-nx: Migrar componente a ID jerárquico (1/2)',
          placeHolder: 'Selecciona un componente, un módulo o todo el workspace',
        }
      );
      if (!picked) return;
      target = picked.target;
      migrateAll = picked.all;
    }

    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');

    let dryRes;
    try {
      dryRes = await runLitNxMigrateCli({
        configuredCliPath,
        workspaceRoot: idx.workspaceRoot,
        target,
        all: migrateAll,
        dryRun: true,
      });
    } catch (err) {
      void vscode.window.showErrorMessage(
        `lit-nx: No se pudo calcular la migración: ${(err as Error).message}`
      );
      return;
    }

    if (dryRes.migration.totalComponents === 0) {
      void vscode.window.showInformationMessage(
        'lit-nx: No hay componentes pendientes por migrar en esta selección.'
      );
      return;
    }

    const previewSummary =
      dryRes.migration.migrations.length === 1
        ? `<${dryRes.migration.migrations[0].oldTag}> → <${dryRes.migration.migrations[0].newTag}>`
        : `${dryRes.migration.totalComponents} componentes`;

    const choice = await vscode.window.showQuickPick(
      [
        {
          label: `$(sparkle) Migrar tag y actualizar referencias en todo el proyecto`,
          description: 'Recomendado',
          detail: `${previewSummary} · ${dryRes.migration.totalReplacements} referencia(s) en ${dryRes.migration.totalFilesAffected} archivo(s). Mantiene los nombres de archivo.`,
          renameFiles: false,
        },
        {
          label: `$(files) Migrar tag + referencias + renombrar archivos de la terna`,
          description: 'Tag + archivos',
          detail: `${previewSummary} · Actualiza referencias globales, renombra .ts/.logic.ts/.css y actualiza src/index.ts.`,
          renameFiles: true,
        },
      ],
      {
        title: `lit-nx: Confirmar migración (${previewSummary})`,
        placeHolder: 'Elige cómo aplicar la migración en el workspace',
      }
    );

    if (!choice) return;
    await applyComponentMigration(idx.workspaceRoot, target, choice.renameFiles, migrateAll);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand(
      MIGRATE_COMPONENT_DIRECT_COMMAND,
      async (workspaceRoot?: string, target?: string, renameFiles = false) => {
        if (!workspaceRoot || !target) return;
        await applyComponentMigration(workspaceRoot, target, Boolean(renameFiles), false);
      }
    ),
    vscode.commands.registerCommand(
      'litNx.migrateComponent',
      async (arg?: vscode.Uri | ModuleComponentTreeItem) => {
        if (arg instanceof ModuleComponentTreeItem) {
          await runMigrateComponentFlow(vscode.Uri.file(arg.component.filePath));
          return;
        }
        await runMigrateComponentFlow(arg);
      }
    ),
    vscode.commands.registerCommand('litNx.exposeComponent', (item?: ModuleComponentTreeItem) => {
      if (!(item instanceof ModuleComponentTreeItem)) return;
      const res = setComponentExportedInIndex(
        item.pkg.absPath,
        item.component.relFromSrc,
        true
      );
      const root = findWorkspaceRoot(item.pkg.absPath);
      if (root) workspaceCache.refreshRoot(root);
      syncDiagnosticsAndStatus();
      if (res.changed) {
        vscode.window.setStatusBarMessage(
          `$(eye) lit-nx: <${item.component.tag}> expuesto en ${item.pkg.relativePath}/src/index.ts`,
          4000
        );
      }
    }),
    vscode.commands.registerCommand('litNx.hideComponent', (item?: ModuleComponentTreeItem) => {
      if (!(item instanceof ModuleComponentTreeItem)) return;
      const res = setComponentExportedInIndex(
        item.pkg.absPath,
        item.component.relFromSrc,
        false
      );
      const root = findWorkspaceRoot(item.pkg.absPath);
      if (root) workspaceCache.refreshRoot(root);
      syncDiagnosticsAndStatus();
      if (res.changed) {
        vscode.window.setStatusBarMessage(
          `$(eye-closed) lit-nx: <${item.component.tag}> ocultado de ${item.pkg.relativePath}/src/index.ts`,
          4000
        );
      }
    }),
    vscode.commands.registerCommand('litNx.selectSidebarModule', async () => {
      const idx = workspaceCache.refreshAll();
      if (!idx || idx.packages.length === 0) {
        void vscode.window.showWarningMessage('lit-nx: No hay módulos en este workspace.');
        return;
      }
      const picked = await vscode.window.showQuickPick(
        idx.packages.map((p) => {
          const exp = p.components.filter((c) => c.exportedFromEntry).length;
          return {
            label: p.name,
            description: `${exp}/${p.components.length} expuestos · ${p.relativePath}`,
            pkg: p,
          };
        }),
        {
          title: 'lit-nx: Seleccionar módulo activo',
          placeHolder: 'Elige el módulo para gestionar la exposición de sus componentes',
        }
      );
      if (!picked) return;
      moduleComponentsProvider.setPinnedPackage(picked.pkg.absPath);
    }),
    vscode.commands.registerCommand('litNx.createComponentInActiveModule', async () => {
      const active = moduleComponentsProvider.resolveActivePackage();
      if (!active) {
        void vscode.window.showWarningMessage('lit-nx: No hay un módulo activo en el workspace.');
        return;
      }
      await createComponentInDir(path.join(active.pkg.absPath, 'src'));
    }),
    vscode.commands.registerCommand(
      'litNx.openPackageJsonFromCatalog',
      async (item?: CatalogPackageTreeItem) => {
        if (!(item instanceof CatalogPackageTreeItem)) return;
        const pkgJson = path.join(item.pkg.absPath, 'package.json');
        if (fs.existsSync(pkgJson)) {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(pkgJson));
          await vscode.window.showTextDocument(doc);
        }
      }
    ),
    vscode.commands.registerCommand(
      'litNx.openPackageEntryFromCatalog',
      async (item?: CatalogPackageTreeItem) => {
        if (!(item instanceof CatalogPackageTreeItem) || !item.pkg.entryPoint) return;
        if (fs.existsSync(item.pkg.entryPoint)) {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(item.pkg.entryPoint));
          await vscode.window.showTextDocument(doc);
        }
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      FIX_WORKSPACE_COMMAND,
      async (workspaceRoot?: string, strategy?: 'standardize-base' | 'override-packages') => {
        if (!workspaceRoot || !strategy) return;
        await applyWorkspaceFix(workspaceRoot, strategy);
      }
    ),
    vscode.commands.registerCommand(
      CONVERT_MODE_DIRECT_COMMAND,
      async (workspaceRoot?: string, packageName?: string, targetMode?: PackageMode) => {
        if (!workspaceRoot || !packageName || !targetMode) return;
        await applyPackageModeConversion(workspaceRoot, packageName, targetMode);
      }
    ),
    vscode.commands.registerCommand('litNx.diagnoseWorkspace', async () => {
      await runDiagnoseFlow();
    }),
    vscode.commands.registerCommand('litNx.changeModuleMode', async (uri?: vscode.Uri) => {
      const idx =
        uri?.scheme === 'file'
          ? workspaceCache.getIndexForPath(uri.fsPath)
          : workspaceCache.getActiveIndex();
      if (!idx) {
        void vscode.window.showWarningMessage(
          'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
        );
        return;
      }
      const containing = uri?.scheme === 'file' ? findContainingPackage(idx, uri.fsPath) : null;
      await runChangeModuleModeFlow(idx, containing?.name);
    }),
    vscode.commands.registerCommand(
      'litNx.renameModule',
      async (arg?: vscode.Uri | CatalogPackageTreeItem | ModuleHeaderTreeItem) => {
        let idx: WorkspaceIndex | null = null;
        let preselectedName: string | undefined;

        if (arg instanceof CatalogPackageTreeItem || arg instanceof ModuleHeaderTreeItem) {
          idx = workspaceCache.getIndexForPath(arg.pkg.absPath);
          preselectedName = arg.pkg.name;
        } else if (arg && 'scheme' in arg && arg.scheme === 'file') {
          idx = workspaceCache.getIndexForPath(arg.fsPath);
          if (idx) {
            preselectedName = findContainingPackage(idx, arg.fsPath)?.name;
          }
        } else {
          idx = workspaceCache.getActiveIndex();
        }

        if (!idx) {
          void vscode.window.showWarningMessage(
            'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
          );
          return;
        }
        const refreshed = workspaceCache.refreshRoot(idx.workspaceRoot) ?? idx;
        await runRenameModuleFlow(refreshed, preselectedName);
      }
    )
  );

  const createModuleInDir = async (workspaceRoot: string, targetParentDir: string) => {
    const pickedType = await vscode.window.showQuickPick(MODULE_TYPE_PICKS, {
      title: 'lit-nx: Nuevo módulo (1/4)',
      placeHolder: `Selecciona el prefijo/tipo del módulo en "${targetParentDir}/"`,
    });
    if (!pickedType) return;

    const pickedMode = await vscode.window.showQuickPick(MODULE_MODE_PICKS, {
      title: 'lit-nx: Nuevo módulo (2/4)',
      placeHolder: 'Selecciona el modo del paquete (interno o librería externa compilable)',
    });
    if (!pickedMode) return;

    const rawName = await vscode.window.showInputBox({
      title: 'lit-nx: Nuevo módulo (3/4)',
      prompt:
        pickedType.value === 'custom'
          ? `Nombre libre de la carpeta en ${targetParentDir}/ (ej. admin o registro-vehiculos)`
          : `Nombre base del módulo (se creará ${pickedType.value}-<nombre> en ${targetParentDir}/)`,
      placeHolder: pickedType.value === 'custom' ? 'admin' : 'login',
      validateInput: (val) => {
        const clean = val.trim().toLowerCase();
        if (!clean) return 'Ingresa el nombre del módulo.';
        if (!VALID_MODULE_NAME_REGEX.test(clean)) {
          return 'Usa minúsculas, números y guiones (ej. login o registro-vehiculos).';
        }
        return null;
      },
    });
    if (!rawName) return;

    const description = await vscode.window.showInputBox({
      title: 'lit-nx: Nuevo módulo (4/4)',
      prompt: 'Descripción corta del módulo (opcional, Enter para omitir)',
      placeHolder: 'Pantalla de acceso de usuarios',
    });
    if (description === undefined) return;

    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `lit-nx: Creando módulo "${rawName.trim().toLowerCase()}" (${pickedMode.value})...`,
      },
      async () => {
        try {
          const res = await runLitNxModuleCli({
            configuredCliPath,
            workspaceRoot,
            name: rawName.trim().toLowerCase(),
            type: pickedType.value,
            mode: pickedMode.value,
            description: description.trim() || undefined,
            targetParentDir,
          });

          const refreshed = workspaceCache.refreshRoot(workspaceRoot);
          syncDiagnosticsAndStatus();
          if (refreshed && DependencyGraphPanel.current) {
            DependencyGraphPanel.current.update(refreshed);
          }

          const viewAbs = path.join(
            res.module.moduleDir,
            'src',
            res.module.mainComponent.viewFile
          );
          if (fs.existsSync(viewAbs)) {
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(viewAbs));
            await vscode.window.showTextDocument(doc);
          }

          vscode.window.setStatusBarMessage(
            `$(check) lit-nx: módulo ${res.module.packageName} [${res.module.mode}] creado en ${res.module.relativeModuleDir}`,
            5000
          );

          if (res.module.warnings && res.module.warnings.length > 0) {
            const action = await vscode.window.showWarningMessage(
              `lit-nx: ${res.module.warnings[0]}`,
              'Ver opciones de solución'
            );
            if (action) {
              await runDiagnoseFlow(workspaceRoot);
            }
          }
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: No se pudo crear el módulo: ${(err as Error).message}`
          );
        }
      }
    );
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('litNx.createModule', async (uri?: vscode.Uri) => {
      const idx =
        uri?.scheme === 'file'
          ? workspaceCache.getIndexForPath(uri.fsPath)
          : workspaceCache.getActiveIndex();

      if (!idx) {
        void vscode.window.showWarningMessage(
          'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
        );
        return;
      }

      let targetParentDir = idx.packagesDir;
      if (uri?.scheme === 'file') {
        const stat = fs.existsSync(uri.fsPath) ? fs.statSync(uri.fsPath) : null;
        const folderPath = stat?.isDirectory() ? uri.fsPath : path.dirname(uri.fsPath);
        const classification = classifyExplorerTarget(idx, folderPath);
        if (classification.kind === 'module-container' && classification.targetParentDir) {
          targetParentDir = classification.targetParentDir;
        }
      }

      await createModuleInDir(idx.workspaceRoot, targetParentDir);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('litNx.createComponent', async (uri?: vscode.Uri) => {
      let targetDir: string | undefined;

      if (uri?.scheme === 'file') {
        const stat = fs.existsSync(uri.fsPath) ? fs.statSync(uri.fsPath) : null;
        const clickedDir = stat?.isDirectory() ? uri.fsPath : path.dirname(uri.fsPath);
        const idx = workspaceCache.getIndexForPath(clickedDir);
        if (idx) {
          const classification = classifyExplorerTarget(idx, clickedDir);
          if (classification.kind === 'component-dir' || classification.kind === 'package-root') {
            targetDir = classification.componentDir;
          } else {
            targetDir = clickedDir;
          }
        } else {
          targetDir = clickedDir;
        }
      } else {
        const idx = workspaceCache.getActiveIndex();
        if (idx && idx.packages.length > 0) {
          const picked = await vscode.window.showQuickPick(
            idx.packages.map((p) => ({
              label: p.name,
              description: `${p.relativePath}/src`,
              absDir: path.join(p.absPath, 'src'),
            })),
            { placeHolder: 'Selecciona el módulo donde crear el componente Lit' }
          );
          targetDir = picked?.absDir;
        } else if (vscode.window.activeTextEditor?.document.uri.scheme === 'file') {
          targetDir = path.dirname(vscode.window.activeTextEditor.document.uri.fsPath);
        } else if (vscode.workspace.workspaceFolders?.[0]) {
          targetDir = vscode.workspace.workspaceFolders[0].uri.fsPath;
        }
      }

      if (!targetDir) {
        void vscode.window.showWarningMessage(
          'lit-nx: Abre un folder o haz clic derecho dentro de un módulo (packages/<módulo>/src/).'
        );
        return;
      }

      await createComponentInDir(targetDir);
    })
  );

  // 2b. Auto-scaffold Lit component triplet when user creates a hyphenated folder inside `<pkg>/src/`
  const inFlightAutoFolders = new Set<string>();
  context.subscriptions.push(
    vscode.workspace.onDidCreateFiles(async (event) => {
      const enabled = vscode.workspace
        .getConfiguration('litNx')
        .get<boolean>('autoScaffoldComponentOnFolderCreate', true);
      if (!enabled) return;

      for (const uri of event.files) {
        if (uri.scheme !== 'file') continue;
        const absPath = path.resolve(uri.fsPath);
        if (inFlightAutoFolders.has(absPath)) continue;

        const idx = workspaceCache.getIndexForPath(absPath);
        if (!idx) continue;

        const check = evaluateAutoComponentFolder(idx, absPath);
        if (!check.eligible || !check.tag || !check.targetDir) continue;

        inFlightAutoFolders.add(absPath);
        try {
          const applyId = idx.componentIdMode !== 'off';
          const created = await scaffoldComponentDirect(check.targetDir, check.tag, {
            autoRename: true,
            withId: applyId,
            renameDir: applyId,
          });
          if (created?.targetDir && path.resolve(created.targetDir) !== absPath) {
            const renamedAbs = path.resolve(created.targetDir);
            inFlightAutoFolders.add(renamedAbs);
            setTimeout(() => inFlightAutoFolders.delete(renamedAbs), 1500);
          }
          workspaceCache.refreshRoot(idx.workspaceRoot);
          syncDiagnosticsAndStatus();
        } finally {
          inFlightAutoFolders.delete(absPath);
        }
      }
    })
  );

  // 3. Visual dependency graph panel
  context.subscriptions.push(
    vscode.commands.registerCommand('litNx.openDependencyGraph', () => {
      const idx = workspaceCache.refreshAll();
      if (!idx) {
        void vscode.window.showWarningMessage(
          'lit-nx: No se detectó un workspace Nx (nx.json o package.json con workspaces).'
        );
        return;
      }
      DependencyGraphPanel.createOrShow(idx, {
        onRefresh: () => {
          const refreshed = workspaceCache.refreshRoot(idx.workspaceRoot);
          syncDiagnosticsAndStatus();
          return refreshed;
        },
        onCreateComponentInDir: (dir) => {
          void createComponentInDir(dir);
        },
        onChangeModuleMode: (packageName) => {
          const current = workspaceCache.refreshRoot(idx.workspaceRoot) ?? idx;
          void runChangeModuleModeFlow(current, packageName);
        },
        onRenameModule: (packageName) => {
          const current = workspaceCache.refreshRoot(idx.workspaceRoot) ?? idx;
          void runRenameModuleFlow(current, packageName);
        },
        onDiagnoseWorkspace: () => {
          void runDiagnoseFlow(idx.workspaceRoot);
        },
        onSyncViteTemplate: () => {
          void runSyncViteTemplateFlow(idx.workspaceRoot);
        },
      });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('litNx.refreshWorkspace', () => {
      const idx = workspaceCache.refreshAll();
      syncDiagnosticsAndStatus();
      if (idx && DependencyGraphPanel.current) {
        DependencyGraphPanel.current.update(idx);
      }
      vscode.window.setStatusBarMessage(
        idx
          ? `$(sync) lit-nx: ${idx.packages.length} paquete(s) indexados`
          : 'lit-nx: Sin workspace Nx detectado',
        3000
      );
    })
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => syncDiagnosticsAndStatus())
  );
}

export function deactivate(): void {
  // Cleanup handled via context.subscriptions
}
