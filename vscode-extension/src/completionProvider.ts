import * as vscode from 'vscode';
import {
  buildComponentInsertionPlan,
  detectComponentTrigger,
  detectLitCodeContext,
} from './litComponentContext.ts';
import {
  detectImportContext,
  extractImportedSpecifiers,
  findContainingPackage,
  hasDeclaredDependency,
  type WorkspaceIndex,
} from './workspace.ts';

export const LINK_DEPENDENCY_COMMAND = 'litNx.linkWorkspaceDependency';
export const LINK_COMPONENT_COMMAND = 'litNx.linkLitComponentReference';

export interface WorkspaceIndexAccessor {
  getIndexForPath(filePath: string): WorkspaceIndex | null;
}

export class WorkspaceImportCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly accessor: WorkspaceIndexAccessor) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] | undefined {
    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
    const match = detectImportContext(linePrefix);
    if (!match) return undefined;

    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index || index.packages.length === 0) return undefined;

    const consumerPkg = findContainingPackage(index, document.uri.fsPath);
    const autoInstall = vscode.workspace
      .getConfiguration('litNx')
      .get<boolean>('autoInstallOnImport', true);

    const replaceRange = new vscode.Range(
      position.line,
      match.startCol,
      position.line,
      position.character
    );

    const items: vscode.CompletionItem[] = [];

    for (const targetPkg of index.packages) {
      if (consumerPkg && targetPkg.absPath === consumerPkg.absPath) {
        continue;
      }

      const alreadyLinked = consumerPkg
        ? hasDeclaredDependency(consumerPkg, targetPkg.name)
        : true;

      const item = new vscode.CompletionItem(targetPkg.name, vscode.CompletionItemKind.Module);
      item.range = replaceRange;
      item.insertText = targetPkg.name;
      item.filterText = `${targetPkg.name} ${targetPkg.folderName}`;
      item.sortText = alreadyLinked ? `0_${targetPkg.name}` : `1_${targetPkg.name}`;
      item.detail = alreadyLinked
        ? `${targetPkg.relativePath} · ya enlazado`
        : `${targetPkg.relativePath} · agregará dependencia al aceptar`;

      const docs = new vscode.MarkdownString();
      docs.appendMarkdown(`**${targetPkg.name}** (\`${targetPkg.relativePath}\`)\n\n`);
      if (targetPkg.description) {
        docs.appendMarkdown(`${targetPkg.description}\n\n`);
      }
      if (!alreadyLinked && consumerPkg && autoInstall) {
        docs.appendMarkdown(
          `Al confirmar, se agregará a \`${consumerPkg.relativePath}/package.json\` y se enlazará en la raíz Nx.`
        );
      }
      item.documentation = docs;

      // IMPORTANTE (Decisión 1.5): CompletionItem.command se ejecuta ÚNICAMENTE al confirmar
      // la sugerencia, nunca al navegar el menú de autocompletado.
      if (!alreadyLinked && consumerPkg && autoInstall) {
        item.command = {
          command: LINK_DEPENDENCY_COMMAND,
          title: `Enlazar ${targetPkg.name}`,
          arguments: [consumerPkg.absPath, targetPkg.name, index.workspaceRoot],
        };
      }

      items.push(item);
    }

    return items;
  }
}

export class MissingWorkspaceDepCodeActionProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly accessor: WorkspaceIndexAccessor) {}

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection
  ): vscode.CodeAction[] | undefined {
    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index) return undefined;

    const consumerPkg = findContainingPackage(index, document.uri.fsPath);
    if (!consumerPkg) return undefined;

    const pkgNames = new Set(index.packages.map((p) => p.name));
    const specifiers = extractImportedSpecifiers(document.getText());
    const actions: vscode.CodeAction[] = [];
    const seen = new Set<string>();

    for (const spec of specifiers) {
      if (spec.line < range.start.line || spec.line > range.end.line) continue;

      // Match either exact package name or subpath import like "@org/page-login/foo"
      const matchedPkgName = Array.from(pkgNames).find(
        (name) => spec.specifier === name || spec.specifier.startsWith(`${name}/`)
      );
      if (!matchedPkgName || matchedPkgName === consumerPkg.name) continue;
      if (hasDeclaredDependency(consumerPkg, matchedPkgName) || seen.has(matchedPkgName)) continue;

      seen.add(matchedPkgName);
      const action = new vscode.CodeAction(
        `lit-nx: Agregar "${matchedPkgName}" a package.json y enlazar workspace`,
        vscode.CodeActionKind.QuickFix
      );
      action.isPreferred = true;
      action.command = {
        command: LINK_DEPENDENCY_COMMAND,
        title: `Enlazar ${matchedPkgName}`,
        arguments: [consumerPkg.absPath, matchedPkgName, index.workspaceRoot],
      };
      actions.push(action);
    }

    return actions.length > 0 ? actions : undefined;
  }
}

/**
 * Context-aware Lit component autocomplete triggered by `@<scope>` (e.g. `@org`) or `@lit`.
 * - Inside `lit.html\`...\``: inserts `<tag></tag>` + side-effect package import
 * - Inside a class body: inserts typed field instantiation + class import
 * - Inside a function/method: inserts `const el = document.createElement("tag");` or expression
 * - On accept ONLY: discreetly verifies exports/paths/package.json and links via workspace install if needed
 */
export class LitComponentCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly accessor: WorkspaceIndexAccessor) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] | undefined {
    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
    // Do not overlap with string-literal import path autocomplete (`import ... from "@org/..."`)
    if (detectImportContext(linePrefix)) return undefined;

    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index || index.packages.length === 0) return undefined;

    const fullText = document.getText();
    const cursorOffset = document.offsetAt(position);
    const provisionalTrigger = /@[a-zA-Z0-9_:\-/.]*$/.exec(linePrefix);
    const beforeTriggerOnLine = provisionalTrigger
      ? linePrefix.slice(0, linePrefix.length - provisionalTrigger[0].length)
      : linePrefix;

    const codeContext = detectLitCodeContext(fullText, cursorOffset, beforeTriggerOnLine);
    const triggerMatch = detectComponentTrigger(linePrefix, index.scope, codeContext);
    if (!triggerMatch) return undefined;

    const consumerPkg = findContainingPackage(index, document.uri.fsPath);
    const autoInstall = vscode.workspace
      .getConfiguration('litNx')
      .get<boolean>('autoInstallOnImport', true);

    const replaceRange = new vscode.Range(
      position.line,
      triggerMatch.startCol,
      position.line,
      position.character
    );

    const items: vscode.CompletionItem[] = [];

    for (const pkg of index.packages) {
      if (consumerPkg && pkg.absPath === consumerPkg.absPath) {
        continue;
      }

      const alreadyLinked = consumerPkg ? hasDeclaredDependency(consumerPkg, pkg.name) : true;

      for (const comp of pkg.components) {
        // Respect module encapsulation: only expose public components exported in `src/index.ts`
        if (!comp.exportedFromEntry) continue;

        const plan = buildComponentInsertionPlan(comp, codeContext, fullText);
        const contextLabel =
          codeContext.kind === 'lit-template'
            ? 'HTML'
            : codeContext.kind === 'class-body'
              ? 'Clase'
              : codeContext.kind === 'function-stmt' || codeContext.kind === 'function-expr'
                ? 'Invocación'
                : 'Import';

        const item = new vscode.CompletionItem(
          {
            label: `<${comp.tag}>`,
            description: `${comp.packageName} · ${contextLabel}`,
          },
          vscode.CompletionItemKind.Class
        );

        item.range = replaceRange;
        item.insertText = new vscode.SnippetString(plan.snippet);
        // Filter matches `@org`, `@lit`, tag, className, and package name seamlessly
        item.filterText = `${triggerMatch.trigger} ${index.scope}/${comp.tag} ${index.scope}:${comp.tag} @lit/${comp.tag} @lit:${comp.tag} ${comp.tag} ${comp.className} ${comp.packageName}`;
        item.sortText = `${alreadyLinked ? '0' : '1'}_${comp.tag}`;
        item.detail = `${plan.preview}  (${pkg.relativePath}${alreadyLinked ? ' · enlazado' : ' · se registrará al aceptar'})`;

        const docs = new vscode.MarkdownString();
        docs.appendMarkdown(`**\`<${comp.tag}>\`** — \`${comp.className}\` en \`${comp.packageName}\`\n\n`);
        docs.appendCodeblock(plan.preview, 'typescript');
        if (comp.properties.length > 0) {
          const propList = comp.properties
            .slice(0, 6)
            .map((p) => `\`${p.name}: ${p.type}\``)
            .join(', ');
          docs.appendMarkdown(`**Propiedades:** ${propList}\n\n`);
        }
        if (!comp.exportedFromEntry) {
          docs.appendMarkdown(
            `Se agregará automáticamente el \`export\` en \`${pkg.relativePath}/src/index.ts\`.\n\n`
          );
        }
        if (!alreadyLinked && consumerPkg && autoInstall) {
          docs.appendMarkdown(
            `Al confirmar, se registrará \`${comp.packageName}\` en \`${consumerPkg.relativePath}/package.json\` y se verificarán rutas/referencias del workspace Nx.`
          );
        }
        item.documentation = docs;

        if (plan.importEdit) {
          const edit =
            plan.importEdit.replaceLine !== undefined && plan.importEdit.replaceEndCol !== undefined
              ? vscode.TextEdit.replace(
                  new vscode.Range(
                    plan.importEdit.replaceLine,
                    0,
                    plan.importEdit.replaceLine,
                    plan.importEdit.replaceEndCol
                  ),
                  plan.importEdit.text
                )
              : vscode.TextEdit.insert(
                  new vscode.Position(plan.importEdit.insertLine, 0),
                  plan.importEdit.text
                );
          item.additionalTextEdits = [edit];
        }

        // Executed ONLY on item acceptance — discreetly verifies exports, package.json, symlink & TS recognition
        if (consumerPkg && autoInstall) {
          item.command = {
            command: LINK_COMPONENT_COMMAND,
            title: `Enlazar componente <${comp.tag}>`,
            arguments: [
              {
                documentUri: document.uri.toString(),
                workspaceRoot: index.workspaceRoot,
                consumerPkgDir: consumerPkg.absPath,
                targetPkgName: comp.packageName,
                targetPkgDir: comp.packageDir,
                componentTag: comp.tag,
                componentRelFromSrc: comp.relFromSrc,
              },
            ],
          };
        }

        items.push(item);
      }
    }

    return items.length > 0 ? items : undefined;
  }
}
