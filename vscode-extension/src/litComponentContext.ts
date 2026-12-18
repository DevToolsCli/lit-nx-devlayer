import path from 'node:path';
import type {
  LitComponentEventInfo,
  LitComponentInfo,
  LitComponentPropInfo,
  LitPropBindingKind,
} from './workspace.ts';

export type LitCodeContextKind =
  | 'lit-template'
  | 'class-body'
  | 'function-stmt'
  | 'function-expr'
  | 'top-level'
  | 'string'
  | 'comment';

export interface LitCodeContextResult {
  kind: LitCodeContextKind;
  inHtmlTagAttributes: boolean;
  inHtmlTagName?: boolean;
  inHtmlAttrQuote?: boolean;
  openHtmlTagName?: string;
  openHtmlTagText?: string;
}

export interface ComponentTriggerMatch {
  trigger: string;
  startCol: number;
  filterQuery: string;
  matchedBy: 'scope' | 'lit';
}

export interface LocalComponentTriggerMatch {
  trigger: string;
  startCol: number;
  query: string;
  hasOpenBracket: boolean;
}

export interface LitAttributeTriggerMatch {
  tagName: string;
  startCol: number;
  typed: string;
  prefixChar: '.' | '?' | '@' | '';
  usedNames: Set<string>;
}

export interface LitPropCompletionSpec {
  label: string;
  insertText: string;
  preview: string;
  filterText: string;
  detail: string;
  explanation: string;
  bindingKind: LitPropBindingKind;
  bindingExample: string;
}

export interface LitEventCompletionSpec {
  label: string;
  insertText: string;
  preview: string;
  filterText: string;
  detail: string;
  explanation: string;
}

export interface PlannedImportEdit {
  insertLine: number;
  replaceLine?: number;
  replaceEndCol?: number;
  text: string;
}

export interface ComponentInsertionPlan {
  snippet: string;
  preview: string;
  importEdit: PlannedImportEdit | null;
  requiresClassImport: boolean;
}

interface TemplateFrame {
  kind: 'template';
  isLitTemplate: boolean;
  inExpr: boolean;
  exprBraceDepth: number;
  inHtmlTag: boolean;
  inHtmlTagName: boolean;
  isClosingHtmlTag: boolean;
  htmlTagStartIdx: number;
  htmlTagName: string;
  htmlQuote: '"' | "'" | null;
}

interface BraceFrame {
  kind: 'class' | 'function' | 'block';
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tagToCamelCase(tag: string): string {
  return tag
    .split('-')
    .filter(Boolean)
    .map((part, idx) => (idx === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('');
}

function isLitTemplateTagBefore(code: string, backtickIdx: number): boolean {
  const before = code.slice(Math.max(0, backtickIdx - 60), backtickIdx).trimEnd();
  return /(?:^|[\s(=,?:!+&|;])(?:[A-Za-z_$][\w$]*\.)*(?:html|svg)$/.test(before);
}

function classifyOpeningBrace(
  code: string,
  braceIdx: number,
  stack: Array<TemplateFrame | BraceFrame>
): 'class' | 'function' | 'block' {
  const windowStart = Math.max(0, braceIdx - 220);
  const rawBefore = code.slice(windowStart, braceIdx);
  // Look only after the last statement/block delimiter so we classify this specific `{`
  const lastDelim = Math.max(
    rawBefore.lastIndexOf(';'),
    rawBefore.lastIndexOf('{'),
    rawBefore.lastIndexOf('}')
  );
  const before = (lastDelim >= 0 ? rawBefore.slice(lastDelim + 1) : rawBefore).trim();

  if (/\bclass\b/.test(before) && !/=>\s*$/.test(before)) {
    return 'class';
  }
  if (/=>\s*$/.test(before)) {
    return 'function';
  }
  if (/\bfunction\b/.test(before)) {
    return 'function';
  }
  if (/\b(?:if|for|while|switch|catch|try|else|finally|do)\b\s*(?:\([^)]*\))?\s*$/.test(before)) {
    return 'block';
  }
  // Method signature inside class or object: `render(): lit.TemplateResult {` or `async foo(a: string) {`
  if (/\)\s*(?::\s*[^=]+)?$/.test(before)) {
    const enclosing = [...stack].reverse().find((f): f is BraceFrame => f.kind !== 'template');
    if (enclosing?.kind === 'class' || /\b(?:get|set|async|override|public|private|protected|static)\b/.test(before)) {
      return 'function';
    }
    return 'function';
  }
  return 'block';
}

function isExpressionPrefix(beforeTriggerOnLine: string): boolean {
  const trimmed = beforeTriggerOnLine.trimEnd();
  if (!trimmed) return false;
  return /(?:=|=>|\breturn|\(|,|\[|\?|:|\+|\|\||&&|\?\?|\$\{)$/.test(trimmed);
}

/**
 * Classifies the TypeScript/Lit code context at `cursorOffset` (single-pass lexer).
 */
export function detectLitCodeContext(
  documentText: string,
  cursorOffset: number,
  beforeTriggerOnLine = ''
): LitCodeContextResult {
  const limit = Math.min(cursorOffset, documentText.length);
  const stack: Array<TemplateFrame | BraceFrame> = [];

  let i = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let inString: '"' | "'" | null = null;
  let escaped = false;

  const topTemplate = (): TemplateFrame | null => {
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k].kind === 'template') return stack[k] as TemplateFrame;
    }
    return null;
  };

  while (i < limit) {
    const ch = documentText[i];
    const next = documentText[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === inString) inString = null;
      i++;
      continue;
    }

    const activeTpl = topTemplate();
    if (activeTpl && !activeTpl.inExpr) {
      if (escaped) {
        escaped = false;
        i++;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        i++;
        continue;
      }
      if (ch === '`') {
        stack.pop();
        i++;
        continue;
      }
      if (ch === '$' && next === '{') {
        activeTpl.inExpr = true;
        activeTpl.exprBraceDepth = 0;
        i += 2;
        continue;
      }

      if (activeTpl.isLitTemplate) {
        if (activeTpl.htmlQuote) {
          if (ch === activeTpl.htmlQuote) activeTpl.htmlQuote = null;
        } else if (activeTpl.inHtmlTag) {
          if (ch === '>') {
            activeTpl.inHtmlTag = false;
            activeTpl.inHtmlTagName = false;
            activeTpl.isClosingHtmlTag = false;
            activeTpl.htmlTagStartIdx = -1;
            activeTpl.htmlTagName = '';
          } else if (activeTpl.inHtmlTagName) {
            if (/[a-zA-Z0-9_-]/.test(ch)) {
              activeTpl.htmlTagName += ch;
            } else if (/\s/.test(ch)) {
              activeTpl.inHtmlTagName = false;
            } else if (ch === '/' && activeTpl.htmlTagName.length === 0) {
              activeTpl.isClosingHtmlTag = true;
            }
          } else if (ch === '"' || ch === "'") {
            activeTpl.htmlQuote = ch;
          }
        } else if (ch === '<' && (next === undefined || /[a-zA-Z!/\s]/.test(next) || i + 1 === limit)) {
          if (next === '/') {
            activeTpl.inHtmlTag = true;
            activeTpl.inHtmlTagName = true;
            activeTpl.isClosingHtmlTag = true;
            activeTpl.htmlTagStartIdx = i;
            activeTpl.htmlTagName = '';
          } else if (next === '!') {
            activeTpl.inHtmlTag = true;
            activeTpl.inHtmlTagName = false;
            activeTpl.isClosingHtmlTag = false;
            activeTpl.htmlTagStartIdx = i;
            activeTpl.htmlTagName = '';
          } else if (i + 1 === limit || /[a-zA-Z]/.test(next || '')) {
            activeTpl.inHtmlTag = true;
            activeTpl.inHtmlTagName = true;
            activeTpl.isClosingHtmlTag = false;
            activeTpl.htmlTagStartIdx = i;
            activeTpl.htmlTagName = '';
          }
        }
      }

      i++;
      continue;
    }

    // Normal JS/TS code (either outside templates or inside `${...}`)
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      escaped = false;
      i++;
      continue;
    }
    if (ch === '`') {
      stack.push({
        kind: 'template',
        isLitTemplate: isLitTemplateTagBefore(documentText, i),
        inExpr: false,
        exprBraceDepth: 0,
        inHtmlTag: false,
        inHtmlTagName: false,
        isClosingHtmlTag: false,
        htmlTagStartIdx: -1,
        htmlTagName: '',
        htmlQuote: null,
      });
      i++;
      continue;
    }

    if (ch === '{') {
      if (activeTpl && activeTpl.inExpr) {
        activeTpl.exprBraceDepth++;
      }
      const frameKind = classifyOpeningBrace(documentText, i, stack);
      stack.push({ kind: frameKind });
      i++;
      continue;
    }

    if (ch === '}') {
      if (activeTpl && activeTpl.inExpr && activeTpl.exprBraceDepth === 0) {
        activeTpl.inExpr = false;
        i++;
        continue;
      }
      if (activeTpl && activeTpl.inExpr && activeTpl.exprBraceDepth > 0) {
        activeTpl.exprBraceDepth--;
      }
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].kind !== 'template') {
          stack.splice(k, 1);
          break;
        }
      }
      i++;
      continue;
    }

    i++;
  }

  if (inLineComment || inBlockComment) {
    return { kind: 'comment', inHtmlTagAttributes: false };
  }
  if (inString) {
    return { kind: 'string', inHtmlTagAttributes: false };
  }

  const activeTpl = topTemplate();
  if (activeTpl && !activeTpl.inExpr) {
    if (activeTpl.isLitTemplate) {
      const inTagAttrs = activeTpl.inHtmlTag && !activeTpl.inHtmlTagName && !activeTpl.isClosingHtmlTag;
      const openTagText =
        activeTpl.inHtmlTag && activeTpl.htmlTagStartIdx >= 0
          ? documentText.slice(activeTpl.htmlTagStartIdx, limit)
          : undefined;
      return {
        kind: 'lit-template',
        inHtmlTagAttributes: inTagAttrs,
        inHtmlTagName: activeTpl.inHtmlTag && activeTpl.inHtmlTagName && !activeTpl.isClosingHtmlTag,
        inHtmlAttrQuote: Boolean(activeTpl.htmlQuote),
        openHtmlTagName:
          activeTpl.inHtmlTag && !activeTpl.isClosingHtmlTag && activeTpl.htmlTagName
            ? activeTpl.htmlTagName.toLowerCase()
            : undefined,
        openHtmlTagText: openTagText,
      };
    }
    return { kind: 'string', inHtmlTagAttributes: false };
  }

  // Determine enclosing JS/TS scope from brace stack
  let inFunction = false;
  let inClass = false;
  for (let k = stack.length - 1; k >= 0; k--) {
    const f = stack[k];
    if (f.kind === 'function') {
      inFunction = true;
      break;
    }
    if (f.kind === 'class') {
      inClass = true;
      break;
    }
  }

  if (inFunction) {
    return {
      kind: isExpressionPrefix(beforeTriggerOnLine) ? 'function-expr' : 'function-stmt',
      inHtmlTagAttributes: false,
    };
  }
  if (inClass) {
    return { kind: 'class-body', inHtmlTagAttributes: false };
  }
  return { kind: 'top-level', inHtmlTagAttributes: false };
}

/**
 * Detects `@<scope>` (e.g. `@org`) or `@lit` trigger at the end of `linePrefix`.
 * Inside a Lit HTML template (outside tag attributes), also accepts bare `@` or partial prefixes.
 */
export function detectComponentTrigger(
  linePrefix: string,
  workspaceScope: string,
  context: LitCodeContextResult
): ComponentTriggerMatch | null {
  if (context.kind === 'string' || context.kind === 'comment') {
    return null;
  }

  const normalizedScope = workspaceScope.startsWith('@')
    ? workspaceScope.toLowerCase()
    : `@${workspaceScope.toLowerCase()}`;

  // Match explicit `@<scope>` or `@lit` followed by optional separator and query chars
  const tokenRegex = /(?:^|[\s(>=\[,:{?])(@[a-zA-Z0-9_-]*(?:[:/.][a-zA-Z0-9_-]*)?)$/;
  const match = tokenRegex.exec(linePrefix);
  if (!match) return null;

  const trigger = match[1];
  const lower = trigger.toLowerCase();
  const startCol = linePrefix.length - trigger.length;

  // Check exact match for workspace scope (`@org`, `@org/card`, `@org:card`, `@org-card`)
  if (
    lower === normalizedScope ||
    lower.startsWith(`${normalizedScope}/`) ||
    lower.startsWith(`${normalizedScope}:`) ||
    lower.startsWith(`${normalizedScope}-`)
  ) {
    const rest = trigger.slice(normalizedScope.length).replace(/^[:/\-]/, '');
    return { trigger, startCol, filterQuery: rest, matchedBy: 'scope' };
  }

  // Check exact match for `@lit` (`@lit`, `@lit/card`, `@lit:card`, `@lit-card`)
  if (
    lower === '@lit' ||
    lower.startsWith('@lit/') ||
    lower.startsWith('@lit:') ||
    lower.startsWith('@lit-')
  ) {
    const rest = trigger.slice('@lit'.length).replace(/^[:/\-]/, '');
    return { trigger, startCol, filterQuery: rest, matchedBy: 'lit' };
  }

  // Inside Lit HTML template text content (NOT inside `<tag @click=...>` attributes),
  // allow progressive typing starting from `@` so suggestions open immediately.
  if (context.kind === 'lit-template' && !context.inHtmlTagAttributes) {
    if (
      lower === '@' ||
      normalizedScope.startsWith(lower) ||
      '@lit'.startsWith(lower)
    ) {
      return {
        trigger,
        startCol,
        filterQuery: '',
        matchedBy: normalizedScope.startsWith(lower) && lower !== '@' ? 'scope' : 'lit',
      };
    }
  }

  return null;
}

function detectPreferredQuote(documentText: string): '"' | "'" {
  const doubleCount = (documentText.match(/from\s+"[^"]+"/g) ?? []).length;
  const singleCount = (documentText.match(/from\s+'[^']+'/g) ?? []).length;
  return singleCount > doubleCount ? "'" : '"';
}

export function computeImportEditForComponent(
  documentText: string,
  packageName: string,
  className?: string
): PlannedImportEdit | null {
  const lines = documentText.split(/\r?\n/);
  const quote = detectPreferredQuote(documentText);
  const escapedPkg = escapeRegExp(packageName);
  const isRelativeSpec = packageName.startsWith('./') || packageName.startsWith('../');
  const specPattern = isRelativeSpec
    ? `${escapedPkg}(?:\\.(?:ts|tsx|js|jsx))?`
    : escapedPkg;

  // Check existing imports from this package or relative module
  const namedImportRegex = new RegExp(
    `^(\\s*import\\s+(?!type\\b)\\{)([^}]+)(\\}\\s+from\\s+["']${specPattern}["'];?)`
  );
  const anyImportFromPkgRegex = new RegExp(
    `^\\s*import\\b.*["']${specPattern}["']`
  );

  let lastImportLine = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*import\b/.test(line)) {
      lastImportLine = i;
    }

    if (className) {
      const namedMatch = namedImportRegex.exec(line);
      if (namedMatch) {
        const existingSymbols = namedMatch[2]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (existingSymbols.some((s) => s === className || s.startsWith(`${className} as `))) {
          return null; // Already imported
        }
        const merged = [...existingSymbols, className].join(', ');
        return {
          insertLine: i,
          replaceLine: i,
          replaceEndCol: line.length,
          text: `${namedMatch[1]} ${merged} ${namedMatch[3]}`,
        };
      }
    } else if (anyImportFromPkgRegex.test(line)) {
      // Side-effect or named import from package already exists; customElement is already registered
      return null;
    }
  }

  const importLine = className
    ? `import { ${className} } from ${quote}${packageName}${quote};\n`
    : `import ${quote}${packageName}${quote};\n`;

  return {
    insertLine: lastImportLine >= 0 ? lastImportLine + 1 : 0,
    text: importLine,
  };
}

export function buildComponentInsertionPlan(
  comp: LitComponentInfo,
  context: LitCodeContextResult,
  documentText: string
): ComponentInsertionPlan {
  const camel = tagToCamelCase(comp.tag);

  if (context.kind === 'lit-template') {
    return {
      snippet: `<${comp.tag}$1>$0</${comp.tag}>`,
      preview: `<${comp.tag}></${comp.tag}>`,
      importEdit: computeImportEditForComponent(documentText, comp.packageName),
      requiresClassImport: false,
    };
  }

  if (context.kind === 'class-body') {
    if (comp.exportedClass) {
      return {
        snippet: `\${1:${camel}} = new ${comp.className}();`,
        preview: `${camel} = new ${comp.className}();`,
        importEdit: computeImportEditForComponent(documentText, comp.packageName, comp.className),
        requiresClassImport: true,
      };
    }
    return {
      snippet: `\${1:${camel}} = document.createElement("${comp.tag}");`,
      preview: `${camel} = document.createElement("${comp.tag}");`,
      importEdit: computeImportEditForComponent(documentText, comp.packageName),
      requiresClassImport: false,
    };
  }

  if (context.kind === 'function-expr') {
    return {
      snippet: `document.createElement("${comp.tag}")`,
      preview: `document.createElement("${comp.tag}")`,
      importEdit: computeImportEditForComponent(documentText, comp.packageName),
      requiresClassImport: false,
    };
  }

  if (context.kind === 'function-stmt') {
    return {
      snippet: `const \${1:${camel}} = document.createElement("${comp.tag}");`,
      preview: `const ${camel} = document.createElement("${comp.tag}");`,
      importEdit: computeImportEditForComponent(documentText, comp.packageName),
      requiresClassImport: false,
    };
  }

  // top-level
  const quote = detectPreferredQuote(documentText);
  const existingEdit = computeImportEditForComponent(documentText, comp.packageName);
  if (existingEdit === null) {
    return {
      snippet: `const \${1:${camel}} = document.createElement("${comp.tag}");`,
      preview: `const ${camel} = document.createElement("${comp.tag}");`,
      importEdit: null,
      requiresClassImport: false,
    };
  }
  return {
    snippet: `import ${quote}${comp.packageName}${quote};`,
    preview: `import ${quote}${comp.packageName}${quote};`,
    importEdit: null,
    requiresClassImport: false,
  };
}

/**
 * Computes a clean extensionless relative import specifier from `fromFilePath` to `toFilePath`.
 * Example: `src/page-test.ts` -> `src/test-component-g1/test-component-g1.ts` => `./test-component-g1/test-component-g1`
 */
export function computeRelativeImportSpecifier(fromFilePath: string, toFilePath: string): string {
  const fromDir = path.dirname(fromFilePath);
  let rel = path.relative(fromDir, toFilePath).replace(/\\/g, '/');
  rel = rel.replace(/\.(?:ts|tsx|js|jsx)$/, '');
  if (!rel.startsWith('.')) {
    rel = `./${rel}`;
  }
  return rel;
}

function matchesLocalComponentQuery(comp: LitComponentInfo, query: string): boolean {
  const q = query.toLowerCase();
  if (!q) return true;
  const tag = comp.tag.toLowerCase();
  if (tag.startsWith(q)) return true;
  // Match any hyphen-separated segment prefix (e.g. `card` matches `ui-card-g1`)
  const segments = tag.split('-');
  if (segments.some((seg) => seg.startsWith(q))) return true;
  if (comp.className.toLowerCase().startsWith(q)) return true;
  return false;
}

/**
 * Detects a local (same-package) Lit component trigger inside `lit.html\`...\``:
 * 1. Explicit `<` or `<partial-tag` (optional trigger — lists all local components of the package).
 * 2. Bare HTML-like tag name without `<` (e.g. `test` or `test-comp` — activates only when matching a local component).
 */
export function detectLocalComponentTrigger(
  linePrefix: string,
  context: LitCodeContextResult,
  localComponents: LitComponentInfo[]
): LocalComponentTriggerMatch | null {
  if (context.kind !== 'lit-template' || context.inHtmlTagAttributes || context.inHtmlAttrQuote) {
    return null;
  }
  if (localComponents.length === 0) return null;

  // Never trigger on closing tags like `</test`
  if (/<\/[a-zA-Z0-9-]*$/.test(linePrefix)) {
    return null;
  }

  // Mode 1: `<` or `<partial`
  const openBracketMatch = /(<([a-zA-Z][a-zA-Z0-9-]*)?)$/.exec(linePrefix);
  if (openBracketMatch) {
    const trigger = openBracketMatch[1];
    const query = openBracketMatch[2] ?? '';
    return {
      trigger,
      startCol: linePrefix.length - trigger.length,
      query,
      hasOpenBracket: true,
    };
  }

  // Mode 2: HTML-like bare word without `<` (only when it matches at least one local component)
  const bareMatch = /(?:^|[\s>])([a-zA-Z][a-zA-Z0-9-]*)$/.exec(linePrefix);
  if (bareMatch) {
    const word = bareMatch[1];
    if (localComponents.some((c) => matchesLocalComponentQuery(c, word))) {
      return {
        trigger: word,
        startCol: linePrefix.length - word.length,
        query: word,
        hasOpenBracket: false,
      };
    }
  }

  return null;
}

/**
 * Builds the insertion plan for a local (same-package) Lit component inside `lit.html\`...\``.
 * Automatically adds the relative side-effect import if not already imported.
 */
export function buildLocalComponentInsertionPlan(
  comp: LitComponentInfo,
  currentFilePath: string,
  documentText: string
): ComponentInsertionPlan {
  const relSpecifier = computeRelativeImportSpecifier(currentFilePath, comp.filePath);
  return {
    snippet: `<${comp.tag}$1>$0</${comp.tag}>`,
    preview: `<${comp.tag}></${comp.tag}>`,
    importEdit: computeImportEditForComponent(documentText, relSpecifier),
    requiresClassImport: false,
  };
}

/**
 * Extracts already-present attribute/property/event names inside an open tag snippet like
 * `<test-component-g1 label="x" ?disabled=${true} .items=${list} @save=${fn}`.
 */
export function extractUsedTagBindings(openTagText: string): Set<string> {
  const used = new Set<string>();
  // Remove leading `<tag-name`
  const body = openTagText.replace(/^<\s*[a-zA-Z][a-zA-Z0-9-]*/, '');
  const attrRegex = /(?:^|\s)([.?@]?[a-zA-Z_$][a-zA-Z0-9_$-]*)(?=\s*=|\s|$)/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(body)) !== null) {
    const raw = match[1];
    const stripped = raw.replace(/^[.?@]/, '');
    used.add(raw.toLowerCase());
    used.add(stripped.toLowerCase());
  }
  return used;
}

/**
 * Detects when the cursor is inside an open Lit HTML tag (`<my-tag |`) ready to receive
 * attributes, boolean bindings (`?prop`), JS property bindings (`.prop`), or event listeners (`@event`).
 */
export function detectLitAttributeContext(
  linePrefix: string,
  context: LitCodeContextResult
): LitAttributeTriggerMatch | null {
  if (
    context.kind !== 'lit-template' ||
    !context.inHtmlTagAttributes ||
    context.inHtmlAttrQuote ||
    !context.openHtmlTagName
  ) {
    return null;
  }

  // Do not trigger right after `=` (e.g. `label=|`)
  if (/=\s*$/.test(linePrefix)) {
    return null;
  }

  const tokenMatch = /(?:^|\s)([.?@]?[a-zA-Z0-9_$-]*)$/.exec(linePrefix);
  if (!tokenMatch) return null;

  const typed = tokenMatch[1] ?? '';
  const prefixChar: '.' | '?' | '@' | '' =
    typed.startsWith('.') || typed.startsWith('?') || typed.startsWith('@')
      ? (typed[0] as '.' | '?' | '@')
      : '';

  // Exclude the partial token currently being typed from `usedNames`
  const tagTextBeforeTyped =
    context.openHtmlTagText && typed.length > 0 && context.openHtmlTagText.endsWith(typed)
      ? context.openHtmlTagText.slice(0, -typed.length)
      : (context.openHtmlTagText ?? '');

  return {
    tagName: context.openHtmlTagName,
    startCol: linePrefix.length - typed.length,
    typed,
    prefixChar,
    usedNames: extractUsedTagBindings(tagTextBeforeTyped),
  };
}

function defaultPlaceholderForProp(prop: LitComponentPropInfo): string {
  const kind = prop.bindingKind ?? 'attribute';
  if (prop.defaultValue) {
    const trimmed = prop.defaultValue.trim();
    if (kind === 'attribute') {
      // Strip outer quotes for `attr="..."`
      const unquoted = trimmed.replace(/^["'](.*)["']$/, '$1');
      return unquoted.replace(/[$}\\]/g, '\\$&');
    }
    return trimmed.replace(/[$}\\]/g, '\\$&');
  }

  if (kind === 'boolean') return 'true';
  if (kind === 'attribute') return '';
  const lower = prop.type.toLowerCase();
  if (lower === 'number') return '0';
  if (lower.includes('[]') || lower.startsWith('array')) return '[]';
  if (lower === 'object' || lower.startsWith('record')) return '{}';
  return prop.name;
}

/**
 * Formats a beginner-friendly Lit completion spec for a `@property` field,
 * automatically choosing the right Lit binding prefix (`prop="..."`, `?prop=${...}`, `.prop=${...}`).
 */
export function buildLitPropCompletionSpec(prop: LitComponentPropInfo): LitPropCompletionSpec {
  const kind: LitPropBindingKind = prop.bindingKind ?? 'attribute';
  const placeholder = defaultPlaceholderForProp(prop);
  const attrName = prop.attributeName || prop.name.toLowerCase();

  if (kind === 'boolean') {
    const label = `?${attrName}`;
    return {
      label,
      insertText: `?${attrName}=\${\${1:${placeholder}}}`,
      preview: `?${attrName}=\${${placeholder}}`,
      filterText: `${prop.name} ${attrName} ?${attrName} ?${prop.name}`,
      detail: `${prop.type} · booleano Lit (?)`,
      explanation:
        'Atributo booleano en Lit (`?`): agrega el atributo si el valor es `true` y lo quita si es `false`.',
      bindingKind: 'boolean',
      bindingExample: `?${attrName}=\${true}`,
    };
  }

  if (kind === 'property') {
    const label = `.${prop.name}`;
    return {
      label,
      insertText: `.${prop.name}=\${\${1:${placeholder}}}`,
      preview: `.${prop.name}=\${${placeholder}}`,
      filterText: `${prop.name} .${prop.name}`,
      detail: `${prop.type} · propiedad JS (.)`,
      explanation:
        'Propiedad JS en Lit (`.`): pasa el valor real (número, objeto, array o instancia) sin convertirlo a texto.',
      bindingKind: 'property',
      bindingExample: `.${prop.name}=\${${placeholder}}`,
    };
  }

  // Standard string / HTML attribute
  return {
    label: attrName,
    insertText: placeholder ? `${attrName}="\${1:${placeholder}}"` : `${attrName}="$1"`,
    preview: `${attrName}="${placeholder || 'texto'}"`,
    filterText: `${prop.name} ${attrName} .${prop.name}`,
    detail: `${prop.type} · atributo HTML`,
    explanation:
      `Atributo HTML de texto: pásalo literal (\`${attrName}="valor"\`) o dinámico (\`${attrName}=\${variable}\`).`,
    bindingKind: 'attribute',
    bindingExample: `${attrName}="${placeholder || 'texto'}"`,
  };
}

/**
 * Formats a beginner-friendly Lit completion spec for an emitted `CustomEvent`.
 */
export function buildLitEventCompletionSpec(event: LitComponentEventInfo): LitEventCompletionSpec {
  const handlerName = `on${event.name
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('')}`;

  const label = `@${event.name}`;
  return {
    label,
    insertText: `@${event.name}=\${\${1:this.${handlerName}}}`,
    preview: `@${event.name}=\${this.${handlerName}}`,
    filterText: `${event.name} @${event.name}`,
    detail: event.detailType ? `CustomEvent<${event.detailType}> · evento (@)` : 'CustomEvent · evento (@)',
    explanation:
      `Listener de evento en Lit (\`@\`): escucha el \`CustomEvent("${event.name}")\` emitido por este componente.`,
  };
}

/**
 * Builds a clean, beginner-friendly Markdown guide for a Lit component:
 * usage preview, parameter table with exact Lit binding syntax, emitted events, and import note.
 */
export function formatComponentDocsMarkdown(
  comp: LitComponentInfo,
  opts: {
    isLocal: boolean;
    importPreview?: string;
    extraFooter?: string;
  }
): string {
  const lines: string[] = [];
  const scopeLabel = opts.isLocal
    ? `Componente local · \`src/${comp.relFromSrc}.ts\``
    : `\`${comp.packageName}\` · \`${comp.packageRelPath}\``;

  lines.push(`**\`<${comp.tag}>\`** (\`${comp.className}\`) — ${scopeLabel}`);
  lines.push('');

  // Quick copy-pasteable HTML usage example with up to 3 props
  const propSpecs = comp.properties.map((p) => ({ prop: p, spec: buildLitPropCompletionSpec(p) }));
  const sampleAttrs = propSpecs
    .slice(0, 3)
    .map(({ spec }) => spec.bindingExample)
    .join(' ');
  const exampleHtml = sampleAttrs
    ? `<${comp.tag} ${sampleAttrs}></${comp.tag}>`
    : `<${comp.tag}></${comp.tag}>`;

  lines.push('```html');
  lines.push(exampleHtml);
  lines.push('```');

  if (propSpecs.length > 0) {
    lines.push('');
    lines.push('**Parámetros que recibe:**');
    lines.push('');
    lines.push('| Parámetro | Tipo | Cómo pasarlo en Lit | Por defecto |');
    lines.push('| --- | --- | --- | --- |');
    for (const { prop, spec } of propSpecs.slice(0, 10)) {
      const safeType = prop.type.replace(/\|/g, '\\|');
      const safeDefault = prop.defaultValue
        ? `\`${prop.defaultValue.replace(/\|/g, '\\|')}\``
        : '—';
      const note = prop.description ? ` — ${prop.description.replace(/\|/g, '\\|')}` : '';
      lines.push(
        `| \`${prop.name}\`${note} | \`${safeType}\` | \`${spec.bindingExample}\` | ${safeDefault} |`
      );
    }
    lines.push('');
    lines.push(
      '_Guía rápida Lit: `attr="texto"` (texto), `?attr=${bool}` (booleano), `.prop=${dato}` (objeto/array/número), `@evento=${fn}` (evento)._'
    );
  } else {
    lines.push('');
    lines.push('_Este componente no declara `@property()` públicos todavía._');
  }

  const events = comp.events ?? [];
  if (events.length > 0) {
    lines.push('');
    lines.push('**Eventos que emite:**');
    for (const ev of events.slice(0, 6)) {
      const evSpec = buildLitEventCompletionSpec(ev);
      const detail = ev.detailType ? ` (\`${ev.detailType}\`)` : '';
      lines.push(`- \`${evSpec.preview}\`${detail}`);
    }
  }

  if (opts.importPreview) {
    lines.push('');
    lines.push(`Al aceptar se agregará automáticamente: \`${opts.importPreview}\``);
  }
  if (opts.extraFooter) {
    lines.push('');
    lines.push(opts.extraFooter);
  }

  return lines.join('\n');
}
