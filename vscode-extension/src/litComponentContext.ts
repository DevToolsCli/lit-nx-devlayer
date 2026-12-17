import type { LitComponentInfo } from './workspace.ts';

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
}

export interface ComponentTriggerMatch {
  trigger: string;
  startCol: number;
  filterQuery: string;
  matchedBy: 'scope' | 'lit';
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
          if (ch === '"' || ch === "'") activeTpl.htmlQuote = ch;
          else if (ch === '>') activeTpl.inHtmlTag = false;
        } else if (ch === '<' && /[a-zA-Z!/]/.test(next || '')) {
          activeTpl.inHtmlTag = true;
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
      return { kind: 'lit-template', inHtmlTagAttributes: activeTpl.inHtmlTag };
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

  // Check existing imports from this package
  const namedImportRegex = new RegExp(
    `^(\\s*import\\s+(?!type\\b)\\{)([^}]+)(\\}\\s+from\\s+["']${escapedPkg}["'];?)`
  );
  const anyImportFromPkgRegex = new RegExp(
    `^\\s*import\\b.*["']${escapedPkg}["']`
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
