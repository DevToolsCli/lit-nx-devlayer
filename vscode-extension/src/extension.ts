import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { runLitNxComponentCli } from './cliRunner.ts';
import {
  LINK_DEPENDENCY_COMMAND,
  MissingWorkspaceDepCodeActionProvider,
  WorkspaceImportCompletionProvider,
  type WorkspaceIndexAccessor,
} from './completionProvider.ts';
import { addDependencyToPackageJson, runWorkspaceInstall } from './dependencyLinker.ts';
import { DependencyGraphPanel } from './graphPanel.ts';
import {
  detectPackageManager,
  findWorkspaceRoot,
  getDependencyVersionSpec,
  scanWorkspace,
  type WorkspaceIndex,
} from './workspace.ts';

const VALID_TAG_REGEX = /^[a-z][a-z0-9]*-[a-z0-9]+(?:-[a-z0-9]+)*$/;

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

  // Status bar shortcut to open dependency graph
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusBarItem.command = 'litNx.openDependencyGraph';
  statusBarItem.tooltip = 'Abrir grafo visual de dependencias (lit-nx)';

  const updateStatusBar = () => {
    const idx = workspaceCache.getActiveIndex();
    if (idx) {
      statusBarItem.text = `$(type-hierarchy) lit-nx (${idx.packages.length})`;
      statusBarItem.show();
    } else {
      statusBarItem.hide();
    }
  };

  updateStatusBar();
  context.subscriptions.push(statusBarItem);

  // Watch package.json & nx-lit.json changes to keep autocomplete and graph live
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRefresh = () => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      const idx = workspaceCache.refreshAll();
      updateStatusBar();
      if (idx && DependencyGraphPanel.current) {
        DependencyGraphPanel.current.update(idx);
      }
    }, 250);
  };

  const pkgWatcher = vscode.workspace.createFileSystemWatcher('**/package.json');
  const cfgWatcher = vscode.workspace.createFileSystemWatcher('**/nx-lit.json');
  pkgWatcher.onDidChange(scheduleRefresh);
  pkgWatcher.onDidCreate(scheduleRefresh);
  pkgWatcher.onDidDelete(scheduleRefresh);
  cfgWatcher.onDidChange(scheduleRefresh);
  cfgWatcher.onDidCreate(scheduleRefresh);
  cfgWatcher.onDidDelete(scheduleRefresh);
  context.subscriptions.push(pkgWatcher, cfgWatcher);

  // 1. Cross-package import autocomplete + QuickFix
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
    vscode.languages.registerCodeActionsProvider(
      SUPPORTED_LANGUAGES,
      new MissingWorkspaceDepCodeActionProvider(workspaceCache),
      { providedCodeActionKinds: MissingWorkspaceDepCodeActionProvider.providedCodeActionKinds }
    )
  );

  // Link workspace dependency command (invoked ONLY on completion accept or QuickFix)
  context.subscriptions.push(
    vscode.commands.registerCommand(
      LINK_DEPENDENCY_COMMAND,
      async (consumerPkgDir?: string, targetPkgName?: string, workspaceRoot?: string) => {
        if (!consumerPkgDir || !targetPkgName || !workspaceRoot) return;

        const cfg = vscode.workspace.getConfiguration('litNx');
        const configuredPm = cfg.get<'auto' | 'npm' | 'bun' | 'pnpm'>('packageManager', 'auto');
        const pm = detectPackageManager(workspaceRoot, configuredPm);
        const versionSpec = getDependencyVersionSpec(pm);

        try {
          const added = addDependencyToPackageJson(consumerPkgDir, targetPkgName, versionSpec);
          if (!added.changed) {
            return;
          }

          await vscode.window.withProgress(
            {
              location: vscode.ProgressLocation.Window,
              title: `lit-nx: Enlazando ${targetPkgName} (${pm} install)...`,
            },
            async () => {
              const res = await runWorkspaceInstall(workspaceRoot, pm);
              const refreshed = workspaceCache.refreshRoot(workspaceRoot);
              updateStatusBar();
              if (refreshed && DependencyGraphPanel.current) {
                DependencyGraphPanel.current.update(refreshed);
              }

              if (res.ok) {
                vscode.window.setStatusBarMessage(
                  `$(check) lit-nx: ${targetPkgName} agregado y enlazado`,
                  4500
                );
              } else {
                void vscode.window.showWarningMessage(
                  `lit-nx agregó "${targetPkgName}" en package.json, pero "${res.command}" falló: ${res.stderr.trim() || 'ver terminal'}`
                );
              }
            }
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: Error enlazando ${targetPkgName}: ${(err as Error).message}`
          );
        }
      }
    )
  );

  // 2. Explorer context menu: create Lit component via `lit-nx component --json`
  const createComponentInDir = async (targetDir: string) => {
    const tag = await vscode.window.showInputBox({
      title: 'lit-nx: Nuevo componente Lit',
      prompt: 'Tag del custom element (generará <prefijo-nombre>.ts, <prefijo.nombre>.ts y .css)',
      placeHolder: 'ui-login-card',
      validateInput: (val) => {
        const clean = val.trim().toLowerCase();
        if (!clean) return 'Ingresa el nombre del componente (ej. ui-card).';
        if (!VALID_TAG_REGEX.test(clean)) {
          return 'Debe estar en minúsculas y contener al menos un guion (ej. ui-card o page-login).';
        }
        return null;
      },
    });

    if (!tag) return;

    const cfg = vscode.workspace.getConfiguration('litNx');
    const configuredCliPath = cfg.get<string>('cliPath', '');
    const exportFromIndex = cfg.get<boolean>('exportComponentInIndex', true);
    const workspaceRoot = findWorkspaceRoot(targetDir);

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `lit-nx: Generando <${tag.trim().toLowerCase()}>...`,
      },
      async () => {
        try {
          const res = await runLitNxComponentCli({
            configuredCliPath,
            workspaceRoot,
            targetDir,
            tag: tag.trim().toLowerCase(),
            exportFromIndex,
          });

          const viewAbs = path.join(res.component.targetDir, res.component.spec.viewFile);
          if (fs.existsSync(viewAbs)) {
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(viewAbs));
            await vscode.window.showTextDocument(doc);
          }

          vscode.window.setStatusBarMessage(
            `$(check) lit-nx: <${res.component.spec.tag}> creado (${res.component.files.length} archivos)`,
            5000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `lit-nx: No se pudo crear el componente: ${(err as Error).message}`
          );
        }
      }
    );
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('litNx.createComponent', async (uri?: vscode.Uri) => {
      let targetDir: string | undefined;

      if (uri?.scheme === 'file') {
        const stat = fs.existsSync(uri.fsPath) ? fs.statSync(uri.fsPath) : null;
        targetDir = stat?.isDirectory() ? uri.fsPath : path.dirname(uri.fsPath);
      } else {
        const idx = workspaceCache.getActiveIndex();
        if (idx && idx.packages.length > 0) {
          const picked = await vscode.window.showQuickPick(
            idx.packages.map((p) => ({
              label: p.name,
              description: `${p.relativePath}/src`,
              absDir: path.join(p.absPath, 'src'),
            })),
            { placeHolder: 'Selecciona el paquete donde crear el componente Lit' }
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
          'lit-nx: Abre un folder o haz clic derecho en una carpeta del explorador.'
        );
        return;
      }

      await createComponentInDir(targetDir);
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
          updateStatusBar();
          return refreshed;
        },
        onCreateComponentInDir: (dir) => {
          void createComponentInDir(dir);
        },
      });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('litNx.refreshWorkspace', () => {
      const idx = workspaceCache.refreshAll();
      updateStatusBar();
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
    vscode.window.onDidChangeActiveTextEditor(() => updateStatusBar())
  );
}

export function deactivate(): void {
  // Cleanup handled via context.subscriptions
}
