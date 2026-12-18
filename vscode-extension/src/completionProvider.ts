import * as vscode from 'vscode';
import {
  buildComponentInsertionPlan,
  buildLitEventCompletionSpec,
  buildLitPropCompletionSpec,
  buildLocalComponentInsertionPlan,
  computeRelativeImportSpecifier,
  detectComponentTrigger,
  detectLitAttributeContext,
  detectLitCodeContext,
  detectLocalComponentTrigger,
  formatComponentDocsMarkdown,
} from './litComponentContext.ts';
import {
  detectImportContext,
  extractImportedSpecifiers,
  findContainingPackage,
  hasDeclaredDependency,
  type LitComponentInfo,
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
        const extraFooter =
          !alreadyLinked && consumerPkg && autoInstall
            ? `Al confirmar, se registrará \`${comp.packageName}\` en \`${consumerPkg.relativePath}/package.json\` y se verificarán rutas/referencias del workspace Nx.`
            : undefined;
        docs.appendMarkdown(
          formatComponentDocsMarkdown(comp, {
            isLocal: false,
            importPreview: plan.importEdit?.text.trim(),
            extraFooter,
          })
        );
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

function buildTextEditFromPlan(
  importEdit: NonNullable<ReturnType<typeof buildLocalComponentInsertionPlan>['importEdit']>
): vscode.TextEdit {
  return importEdit.replaceLine !== undefined && importEdit.replaceEndCol !== undefined
    ? vscode.TextEdit.replace(
        new vscode.Range(
          importEdit.replaceLine,
          0,
          importEdit.replaceLine,
          importEdit.replaceEndCol
        ),
        importEdit.text
      )
    : vscode.TextEdit.insert(new vscode.Position(importEdit.insertLine, 0), importEdit.text);
}

/**
 * Same-package (local) Lit component autocomplete inside `lit.html\`...\``.
 * - Exclusively lists components belonging to the current package (private & exported),
 *   excluding the component defined in the currently edited file.
 * - Triggers naturally like normal HTML tags (typing the component name) OR optionally with `<`.
 * - Automatically inserts the relative side-effect import (`import "./...";`) without touching package.json.
 */
export class LocalLitComponentCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly accessor: WorkspaceIndexAccessor) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] | undefined {
    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index) return undefined;

    const currentPkg = findContainingPackage(index, document.uri.fsPath);
    if (!currentPkg || currentPkg.components.length === 0) return undefined;

    // Exclude components defined in the same file to prevent accidental self-nesting
    const localComponents = currentPkg.components.filter(
      (comp) => comp.filePath !== document.uri.fsPath
    );
    if (localComponents.length === 0) return undefined;

    const lineText = document.lineAt(position.line).text;
    const linePrefix = lineText.slice(0, position.character);
    const fullText = document.getText();
    const cursorOffset = document.offsetAt(position);

    const codeContext = detectLitCodeContext(fullText, cursorOffset, linePrefix);
    const trigger = detectLocalComponentTrigger(linePrefix, codeContext, localComponents);
    if (!trigger) return undefined;

    // Consume an immediate orphan `>` if user typed `<test|>` (without an existing closing tag)
    const afterCursor = lineText.slice(position.character);
    const consumeTrailingGt =
      trigger.hasOpenBracket && afterCursor.startsWith('>') && !afterCursor.startsWith('></');
    const replaceRange = new vscode.Range(
      position.line,
      trigger.startCol,
      position.line,
      position.character + (consumeTrailingGt ? 1 : 0)
    );

    const items: vscode.CompletionItem[] = [];

    for (const comp of localComponents) {
      const plan = buildLocalComponentInsertionPlan(comp, document.uri.fsPath, fullText);
      const relSpec = computeRelativeImportSpecifier(document.uri.fsPath, comp.filePath);
      const propCount = comp.properties.length;
      const propHint =
        propCount > 0 ? ` · ${propCount} ${propCount === 1 ? 'parámetro' : 'parámetros'}` : '';

      const item = new vscode.CompletionItem(
        {
          label: `<${comp.tag}>`,
          description: `local${propHint}`,
        },
        vscode.CompletionItemKind.Snippet
      );

      item.range = replaceRange;
      item.insertText = new vscode.SnippetString(plan.snippet);
      item.filterText = trigger.hasOpenBracket
        ? `<${comp.tag} ${comp.tag} ${comp.className}`
        : `${comp.tag} ${comp.className}`;
      item.sortText = `0_local_${comp.tag}`;
      item.detail = plan.importEdit
        ? `import "${relSpec}"  (componente local de ${currentPkg.folderName})`
        : `ya importado · componente local de ${currentPkg.folderName}`;

      const docs = new vscode.MarkdownString();
      docs.appendMarkdown(
        formatComponentDocsMarkdown(comp, {
          isLocal: true,
          importPreview: plan.importEdit?.text.trim(),
          extraFooter:
            propCount > 0
              ? '_Tip: tras insertar la etiqueta, pulsa **Espacio** dentro del tag para autocompletar sus parámetros con la sintaxis exacta de Lit._'
              : undefined,
        })
      );
      item.documentation = docs;

      if (plan.importEdit) {
        item.additionalTextEdits = [buildTextEditFromPlan(plan.importEdit)];
      }

      items.push(item);
    }

    return items.length > 0 ? items : undefined;
  }
}

function findComponentByTagInWorkspace(
  index: WorkspaceIndex,
  tagName: string,
  currentPkgAbsPath?: string
): { comp: LitComponentInfo; isLocal: boolean } | null {
  const lower = tagName.toLowerCase();
  // Prefer same-package component first if duplicates ever exist
  if (currentPkgAbsPath) {
    const currentPkg = index.packages.find((p) => p.absPath === currentPkgAbsPath);
    const localMatch = currentPkg?.components.find((c) => c.tag.toLowerCase() === lower);
    if (localMatch) return { comp: localMatch, isLocal: true };
  }
  for (const pkg of index.packages) {
    const found = pkg.components.find((c) => c.tag.toLowerCase() === lower);
    if (found) {
      return { comp: found, isLocal: pkg.absPath === currentPkgAbsPath };
    }
  }
  return null;
}

/**
 * Beginner-friendly Lit parameter & event autocomplete inside `<my-component |>` in `lit.html\`...\``.
 * Automatically formats each `@property` with the right Lit binding syntax (`attr="..."`, `?bool=${...}`,
 * `.prop=${...}`) and each emitted `CustomEvent` with `@event=${...}`, with plain-Spanish explanations.
 */
export class LitAttributeCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly accessor: WorkspaceIndexAccessor) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.CompletionItem[] | undefined {
    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index) return undefined;

    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
    const fullText = document.getText();
    const cursorOffset = document.offsetAt(position);

    const codeContext = detectLitCodeContext(fullText, cursorOffset, linePrefix);
    const attrCtx = detectLitAttributeContext(linePrefix, codeContext);
    if (!attrCtx) return undefined;

    const currentPkg = findContainingPackage(index, document.uri.fsPath);
    const found = findComponentByTagInWorkspace(index, attrCtx.tagName, currentPkg?.absPath);
    if (!found) return undefined;

    const { comp } = found;
    const replaceRange = new vscode.Range(
      position.line,
      attrCtx.startCol,
      position.line,
      position.character
    );

    const items: vscode.CompletionItem[] = [];

    // 1. `@property` parameters
    for (const prop of comp.properties) {
      const attrName = (prop.attributeName || prop.name).toLowerCase();
      if (attrCtx.usedNames.has(prop.name.toLowerCase()) || attrCtx.usedNames.has(attrName)) {
        continue;
      }

      const spec = buildLitPropCompletionSpec(prop);
      // If user explicitly typed `@`, focus on events; if `.` or `?`, still allow matching or prefer kind
      if (attrCtx.prefixChar === '@') continue;

      const item = new vscode.CompletionItem(
        {
          label: spec.label,
          description: spec.detail,
        },
        vscode.CompletionItemKind.Property
      );

      item.range = replaceRange;
      item.insertText = new vscode.SnippetString(spec.insertText);
      item.filterText = spec.filterText;
      item.sortText = `0_prop_${prop.name}`;
      item.detail = `${spec.preview}  (${comp.tag})`;

      const docs = new vscode.MarkdownString();
      docs.appendMarkdown(`**\`${spec.label}\`** — parámetro de \`<${comp.tag}>\`\n\n`);
      if (prop.description) {
        docs.appendMarkdown(`${prop.description}\n\n`);
      }
      docs.appendCodeblock(spec.preview, 'html');
      docs.appendMarkdown(`- **Tipo:** \`${prop.type}\`\n`);
      if (prop.defaultValue) {
        docs.appendMarkdown(`- **Por defecto:** \`${prop.defaultValue}\`\n`);
      }
      docs.appendMarkdown(`- **Cómo funciona en Lit:** ${spec.explanation}\n`);
      item.documentation = docs;

      items.push(item);
    }

    // 2. Emitted `CustomEvent`s
    const events = comp.events ?? [];
    for (const ev of events) {
      if (attrCtx.usedNames.has(ev.name.toLowerCase()) || attrCtx.usedNames.has(`@${ev.name.toLowerCase()}`)) {
        continue;
      }
      if (attrCtx.prefixChar === '.' || attrCtx.prefixChar === '?') continue;

      const spec = buildLitEventCompletionSpec(ev);
      const item = new vscode.CompletionItem(
        {
          label: spec.label,
          description: spec.detail,
        },
        vscode.CompletionItemKind.Event
      );

      item.range = replaceRange;
      item.insertText = new vscode.SnippetString(spec.insertText);
      item.filterText = spec.filterText;
      item.sortText = `1_event_${ev.name}`;
      item.detail = `${spec.preview}  (${comp.tag})`;

      const docs = new vscode.MarkdownString();
      docs.appendMarkdown(`**\`${spec.label}\`** — evento emitido por \`<${comp.tag}>\`\n\n`);
      docs.appendCodeblock(spec.preview, 'html');
      docs.appendMarkdown(`${spec.explanation}\n`);
      item.documentation = docs;

      items.push(item);
    }

    return items.length > 0 ? items : undefined;
  }
}

/**
 * Shows a rich Lit parameter & binding cheat-sheet when hovering over any workspace Lit custom element
 * tag inside `lit.html\`...\``.
 */
export class LitComponentHoverProvider implements vscode.HoverProvider {
  constructor(private readonly accessor: WorkspaceIndexAccessor) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const index = this.accessor.getIndexForPath(document.uri.fsPath);
    if (!index) return undefined;

    const wordRange = document.getWordRangeAtPosition(position, /[a-z][a-z0-9-]*/);
    if (!wordRange) return undefined;

    const tagName = document.getText(wordRange);
    if (!tagName.includes('-')) return undefined;

    const lineText = document.lineAt(position.line).text;
    const beforeTag = lineText.slice(0, wordRange.start.character);
    // Ensure we are hovering over `<tag-name` or `</tag-name`
    if (!/<\/?$/.test(beforeTag)) return undefined;

    const fullText = document.getText();
    const ctx = detectLitCodeContext(fullText, document.offsetAt(wordRange.start), beforeTag);
    if (ctx.kind !== 'lit-template') return undefined;

    const currentPkg = findContainingPackage(index, document.uri.fsPath);
    const found = findComponentByTagInWorkspace(index, tagName, currentPkg?.absPath);
    if (!found) return undefined;

    const md = new vscode.MarkdownString();
    md.appendMarkdown(
      formatComponentDocsMarkdown(found.comp, {
        isLocal: found.isLocal,
      })
    );
    return new vscode.Hover(md, wordRange);
  }
}
