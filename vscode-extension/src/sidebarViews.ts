import path from 'node:path';
import * as vscode from 'vscode';
import {
  findContainingPackage,
  type LitComponentInfo,
  type WorkspaceIndex,
  type WorkspacePackageInfo,
} from './workspace.ts';

export interface SidebarIndexAccessor {
  getActiveIndex(): WorkspaceIndex | null;
  getIndexForPath(filePath: string): WorkspaceIndex | null;
}

export class ModuleHeaderTreeItem extends vscode.TreeItem {
  constructor(public readonly pkg: WorkspacePackageInfo) {
    const exposed = pkg.components.filter((c) => c.exportedFromEntry).length;
    const isPage = pkg.folderName.startsWith('page-');
    super(pkg.name, vscode.TreeItemCollapsibleState.None);
    this.description = `${exposed}/${pkg.components.length} expuestos${isPage ? ' · página' : ''}`;
    this.iconPath = new vscode.ThemeIcon(isPage ? 'browser' : 'package');
    this.contextValue = 'litActiveModuleHeader';
    this.tooltip = new vscode.MarkdownString(
      `**${pkg.name}** (\`${pkg.relativePath}\`)\n\n` +
        `Modo: \`${pkg.mode}\` · Expuestos en \`src/index.ts\`: **${exposed}/${pkg.components.length}**\n\n` +
        (isPage
          ? '_Módulo de página: normalmente solo se expone el componente de entrada._'
          : '_Paquete reutilizable: activa o desactiva la exposición de cada componente._')
    );
    if (pkg.entryPoint) {
      this.command = {
        command: 'vscode.open',
        title: 'Abrir src/index.ts',
        arguments: [vscode.Uri.file(pkg.entryPoint)],
      };
    }
  }
}

export class ModuleComponentTreeItem extends vscode.TreeItem {
  constructor(
    public readonly component: LitComponentInfo,
    public readonly pkg: WorkspacePackageInfo
  ) {
    super(`<${component.tag}>`, vscode.TreeItemCollapsibleState.None);
    const exposed = component.exportedFromEntry;
    this.description = `${exposed ? 'Expuesto' : 'Privado'} · ${component.className}`;
    this.contextValue = exposed ? 'litComponentExposed' : 'litComponentPrivate';
    this.iconPath = exposed
      ? new vscode.ThemeIcon('eye', new vscode.ThemeColor('testing.iconPassed'))
      : new vscode.ThemeIcon('eye-closed', new vscode.ThemeColor('descriptionForeground'));
    this.resourceUri = vscode.Uri.file(component.filePath);
    this.tooltip = new vscode.MarkdownString(
      `**\`<${component.tag}>\`** (\`${component.className}\`)\n\n` +
        `Archivo: \`${pkg.relativePath}/src/${component.relFromSrc}.ts\`\n\n` +
        `Estado: **${exposed ? 'Expuesto en src/index.ts (visible para otros paquetes)' : 'Privado del módulo (oculto para otros paquetes)'}**`
    );
    this.command = {
      command: 'vscode.open',
      title: `Abrir <${component.tag}>`,
      arguments: [vscode.Uri.file(component.filePath)],
    };
  }
}

export class EmptyInfoTreeItem extends vscode.TreeItem {
  constructor(label: string, description?: string) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description = description;
    this.iconPath = new vscode.ThemeIcon('info');
    this.contextValue = 'litInfoPlaceholder';
  }
}

type ModuleViewNode = ModuleHeaderTreeItem | ModuleComponentTreeItem | EmptyInfoTreeItem;

/**
 * Section 1 of the Lit Nx sidebar: components of the active module with 1-click expose/hide toggle.
 */
export class ModuleComponentsTreeProvider implements vscode.TreeDataProvider<ModuleViewNode> {
  private readonly emitter = new vscode.EventEmitter<ModuleViewNode | undefined | void>();
  public readonly onDidChangeTreeData = this.emitter.event;
  private pinnedPackagePath: string | null = null;

  constructor(private readonly accessor: SidebarIndexAccessor) {}

  public refresh(): void {
    this.emitter.fire();
  }

  public setPinnedPackage(pkgAbsPath: string | null): void {
    this.pinnedPackagePath = pkgAbsPath;
    this.emitter.fire();
  }

  public resolveActivePackage(): { index: WorkspaceIndex; pkg: WorkspacePackageInfo } | null {
    const activeUri = vscode.window.activeTextEditor?.document.uri;
    if (activeUri?.scheme === 'file') {
      const idx = this.accessor.getIndexForPath(activeUri.fsPath);
      if (idx) {
        const containing = findContainingPackage(idx, activeUri.fsPath);
        if (containing) {
          this.pinnedPackagePath = containing.absPath;
          return { index: idx, pkg: containing };
        }
      }
    }

    const idx = this.accessor.getActiveIndex();
    if (!idx || idx.packages.length === 0) return null;

    if (this.pinnedPackagePath) {
      const pinned = idx.packages.find((p) => p.absPath === this.pinnedPackagePath);
      if (pinned) return { index: idx, pkg: pinned };
    }

    return { index: idx, pkg: idx.packages[0] };
  }

  getTreeItem(element: ModuleViewNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: ModuleViewNode): ModuleViewNode[] {
    if (element) return [];

    const active = this.resolveActivePackage();
    if (!active) {
      return [
        new EmptyInfoTreeItem('Sin workspace Nx detectado', 'Abre un monorepo con nx.json'),
      ];
    }

    const { pkg } = active;
    const nodes: ModuleViewNode[] = [new ModuleHeaderTreeItem(pkg)];
    if (pkg.components.length === 0) {
      nodes.push(new EmptyInfoTreeItem('Sin componentes Lit aún', 'Usa + para crear uno'));
      return nodes;
    }

    // Exposed components first, then private
    const sorted = [...pkg.components].sort((a, b) => {
      if (a.exportedFromEntry !== b.exportedFromEntry) {
        return a.exportedFromEntry ? -1 : 1;
      }
      return a.tag.localeCompare(b.tag);
    });

    for (const comp of sorted) {
      nodes.push(new ModuleComponentTreeItem(comp, pkg));
    }
    return nodes;
  }
}

export class CatalogPackageTreeItem extends vscode.TreeItem {
  constructor(public readonly pkg: WorkspacePackageInfo) {
    const exposed = pkg.components.filter((c) => c.exportedFromEntry).length;
    const hasChildren = pkg.components.length > 0;
    super(
      pkg.name,
      hasChildren
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None
    );

    const modeTag =
      pkg.mode === 'external' ? 'ext' : pkg.mode === 'incongruent' ? '⚠' : 'int';
    this.description = `${modeTag} · ${exposed}/${pkg.components.length} exp.`;
    this.contextValue = 'litCatalogPackage';
    this.iconPath =
      pkg.mode === 'incongruent'
        ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'))
        : pkg.folderName.startsWith('page-')
          ? new vscode.ThemeIcon('browser')
          : new vscode.ThemeIcon('package');

    const depsText =
      pkg.internalDeps.length > 0 ? `Depende de: ${pkg.internalDeps.join(', ')}` : 'Sin deps internas';
    this.tooltip = new vscode.MarkdownString(
      `**${pkg.name}** (\`${pkg.relativePath}\`)\n\n` +
        `${pkg.description ? `${pkg.description}\n\n` : ''}` +
        `Modo: \`${pkg.mode}\` · Componentes expuestos: **${exposed}/${pkg.components.length}**\n\n` +
        depsText
    );
  }
}

export class CatalogComponentTreeItem extends vscode.TreeItem {
  constructor(
    public readonly component: LitComponentInfo,
    public readonly pkg: WorkspacePackageInfo
  ) {
    super(`<${component.tag}>`, vscode.TreeItemCollapsibleState.None);
    const exposed = component.exportedFromEntry;
    this.description = `${exposed ? 'público' : 'privado'} · ${component.className}`;
    this.contextValue = 'litCatalogComponent';
    this.iconPath = exposed
      ? new vscode.ThemeIcon('globe', new vscode.ThemeColor('testing.iconPassed'))
      : new vscode.ThemeIcon('lock', new vscode.ThemeColor('descriptionForeground'));
    this.resourceUri = vscode.Uri.file(component.filePath);
    this.tooltip = new vscode.MarkdownString(
      `**\`<${component.tag}>\`** — \`${component.className}\`\n\n` +
        `Paquete: \`${pkg.name}\` (\`${pkg.relativePath}\`)\n\n` +
        (exposed
          ? 'Disponible para importar en otros paquetes con `@org` / `@lit`.'
          : 'Componente interno de este módulo (no expuesto en `src/index.ts`).')
    );
    this.command = {
      command: 'vscode.open',
      title: `Ver <${component.tag}>`,
      arguments: [vscode.Uri.file(component.filePath)],
    };
  }
}

type CatalogNode = CatalogPackageTreeItem | CatalogComponentTreeItem | EmptyInfoTreeItem;

/**
 * Section 2 of the Lit Nx sidebar: read-only catalog of all modules and components in the workspace.
 */
export class WorkspaceCatalogTreeProvider implements vscode.TreeDataProvider<CatalogNode> {
  private readonly emitter = new vscode.EventEmitter<CatalogNode | undefined | void>();
  public readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly accessor: SidebarIndexAccessor) {}

  public refresh(): void {
    this.emitter.fire();
  }

  getTreeItem(element: CatalogNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: CatalogNode): CatalogNode[] {
    if (element instanceof CatalogPackageTreeItem) {
      const sorted = [...element.pkg.components].sort((a, b) => {
        if (a.exportedFromEntry !== b.exportedFromEntry) {
          return a.exportedFromEntry ? -1 : 1;
        }
        return a.tag.localeCompare(b.tag);
      });
      return sorted.map((c) => new CatalogComponentTreeItem(c, element.pkg));
    }

    if (element) return [];

    const idx = this.accessor.getActiveIndex();
    if (!idx || idx.packages.length === 0) {
      return [
        new EmptyInfoTreeItem('Sin módulos detectados', 'Crea uno con lit-nx module'),
      ];
    }

    return idx.packages.map((pkg) => new CatalogPackageTreeItem(pkg));
  }
}
