import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  findContainingPackage,
  type WorkspaceConfigIssue,
  type WorkspaceIndex,
} from './workspace.ts';

export const FIX_WORKSPACE_COMMAND = 'litNx.fixWorkspaceConfig';
export const CONVERT_MODE_DIRECT_COMMAND = 'litNx.convertPackageModeDirect';
export const MIGRATE_COMPONENT_DIRECT_COMMAND = 'litNx.migrateComponentDirect';
export const DIAGNOSTIC_SOURCE = 'lit-nx';

function findKeyRange(filePath: string, key?: string): vscode.Range {
  try {
    if (!fs.existsSync(filePath)) {
      return new vscode.Range(0, 0, 0, 1);
    }
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    const searchKeys = key ? [key, 'compilerOptions', 'extends'] : ['compilerOptions', 'extends'];
    for (const candidate of searchKeys) {
      for (const needle of [`"${candidate}"`, `'${candidate}'`]) {
        for (let i = 0; i < lines.length; i++) {
          const col = lines[i].indexOf(needle);
          if (col >= 0) {
            return new vscode.Range(i, col, i, col + needle.length);
          }
        }
      }
    }
  } catch {
    // fallback to start of document
  }
  return new vscode.Range(0, 0, 0, 1);
}

export function publishWorkspaceDiagnostics(
  collection: vscode.DiagnosticCollection,
  indices: WorkspaceIndex[]
): void {
  collection.clear();
  const byFile = new Map<string, vscode.Diagnostic[]>();

  for (const idx of indices) {
    for (const issue of idx.configIssues) {
      const absFile = path.resolve(issue.filePath);
      const range = findKeyRange(absFile, issue.highlightKey);
      const severity =
        issue.severity === 'error'
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning;
      const diag = new vscode.Diagnostic(
        range,
        `${issue.message} (${issue.suggestion})`,
        severity
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = issue.code;

      const list = byFile.get(absFile) ?? [];
      list.push(diag);
      byFile.set(absFile, list);
    }
  }

  for (const [filePath, diags] of byFile.entries()) {
    collection.set(vscode.Uri.file(filePath), diags);
  }
}

export interface ConfigDiagnosticsIndexAccessor {
  getIndexForPath(filePath: string): WorkspaceIndex | null;
}

export class WorkspaceConfigCodeActionProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly accessor: ConfigDiagnosticsIndexAccessor) {}

  provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] | undefined {
    const litNxDiags = context.diagnostics.filter((d) => d.source === DIAGNOSTIC_SOURCE);
    if (litNxDiags.length === 0) return undefined;

    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index) return undefined;

    const actions: vscode.CodeAction[] = [];

    const standardizeAction = new vscode.CodeAction(
      'lit-nx: Estandarizar tsconfig.base.json (base Lit) y alinear paquetes',
      vscode.CodeActionKind.QuickFix
    );
    standardizeAction.isPreferred = true;
    standardizeAction.diagnostics = litNxDiags;
    standardizeAction.command = {
      command: FIX_WORKSPACE_COMMAND,
      title: 'Estandarizar tsconfig.base.json y alinear paquetes',
      arguments: [index.workspaceRoot, 'standardize-base'],
    };
    actions.push(standardizeAction);

    const overrideAction = new vscode.CodeAction(
      'lit-nx: Corregir solo los paquetes sin tocar tsconfig.base.json',
      vscode.CodeActionKind.QuickFix
    );
    overrideAction.diagnostics = litNxDiags;
    overrideAction.command = {
      command: FIX_WORKSPACE_COMMAND,
      title: 'Corregir solo paquetes',
      arguments: [index.workspaceRoot, 'override-packages'],
    };
    actions.push(overrideAction);

    const containingPkg = findContainingPackage(index, document.uri.fsPath);
    if (containingPkg) {
      const toInternal = new vscode.CodeAction(
        `lit-nx: Configurar ${containingPkg.name} como librería interna (monorepo)`,
        vscode.CodeActionKind.QuickFix
      );
      toInternal.diagnostics = litNxDiags;
      toInternal.command = {
        command: CONVERT_MODE_DIRECT_COMMAND,
        title: `Convertir ${containingPkg.name} a interna`,
        arguments: [index.workspaceRoot, containingPkg.name, 'internal'],
      };
      actions.push(toInternal);

      const toExternal = new vscode.CodeAction(
        `lit-nx: Configurar ${containingPkg.name} como librería externa (compilable / npm)`,
        vscode.CodeActionKind.QuickFix
      );
      toExternal.diagnostics = litNxDiags;
      toExternal.command = {
        command: CONVERT_MODE_DIRECT_COMMAND,
        title: `Convertir ${containingPkg.name} a externa`,
        arguments: [index.workspaceRoot, containingPkg.name, 'external'],
      };
      actions.push(toExternal);
    }

    return actions;
  }
}

export class DuplicateComponentTagCodeActionProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly accessor: ConfigDiagnosticsIndexAccessor) {}

  provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] | undefined {
    const dupDiags = context.diagnostics.filter(
      (d) => d.source === DIAGNOSTIC_SOURCE && d.code === 'DUPLICATE_COMPONENT_TAG'
    );
    if (dupDiags.length === 0) return undefined;

    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index) return undefined;

    const absFile = path.resolve(document.uri.fsPath);
    const matchingIssues = index.configIssues.filter(
      (i) =>
        i.code === 'DUPLICATE_COMPONENT_TAG' &&
        path.resolve(i.filePath) === absFile &&
        i.duplicateTag &&
        i.suggestedTag
    );

    const actions: vscode.CodeAction[] = [];
    for (const issue of matchingIssues) {
      const oldTag = issue.duplicateTag!;
      const newTag = issue.suggestedTag!;

      const migrateGlobal = new vscode.CodeAction(
        `lit-nx: Migrar "<${oldTag}>" a ID jerárquico y actualizar referencias en todo el proyecto`,
        vscode.CodeActionKind.QuickFix
      );
      migrateGlobal.isPreferred = true;
      migrateGlobal.diagnostics = dupDiags;
      migrateGlobal.command = {
        command: MIGRATE_COMPONENT_DIRECT_COMMAND,
        title: `Migrar <${oldTag}> globalmente`,
        arguments: [index.workspaceRoot, issue.relativePath, false],
      };
      actions.push(migrateGlobal);

      const migrateWithFiles = new vscode.CodeAction(
        `lit-nx: Migrar "<${oldTag}>" a ID jerárquico + referencias + renombrar archivos`,
        vscode.CodeActionKind.QuickFix
      );
      migrateWithFiles.diagnostics = dupDiags;
      migrateWithFiles.command = {
        command: MIGRATE_COMPONENT_DIRECT_COMMAND,
        title: `Migrar <${oldTag}> y renombrar archivos`,
        arguments: [index.workspaceRoot, issue.relativePath, true],
      };
      actions.push(migrateWithFiles);

      // Keep local single-file fallback previewed with `newTag` in case CLI is unavailable
      const text = document.getText();
      const edit = new vscode.WorkspaceEdit();
      let editsAdded = 0;
      const escapedOld = oldTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const tagLiteralRegex = new RegExp(`(["'])${escapedOld}\\1`, 'g');
      let match: RegExpExecArray | null;
      while ((match = tagLiteralRegex.exec(text)) !== null) {
        const quote = match[1];
        const start = document.positionAt(match.index);
        const end = document.positionAt(match.index + match[0].length);
        edit.replace(document.uri, new vscode.Range(start, end), `${quote}${newTag}${quote}`);
        editsAdded++;
      }
      if (editsAdded > 0) {
        const localAction = new vscode.CodeAction(
          `lit-nx: Renombrar solo en este archivo a "<${newTag}>"`,
          vscode.CodeActionKind.QuickFix
        );
        localAction.diagnostics = dupDiags;
        localAction.edit = edit;
        actions.push(localAction);
      }
    }

    return actions.length > 0 ? actions : undefined;
  }
}

export function summarizeConfigIssues(issues: WorkspaceConfigIssue[]): {
  errors: number;
  warnings: number;
} {
  let errors = 0;
  let warnings = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errors++;
    else warnings++;
  }
  return { errors, warnings };
}
