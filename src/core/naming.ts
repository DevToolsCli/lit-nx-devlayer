import { CliError, EXIT_USAGE } from './types.ts';

export const VALID_TAG_REGEX = /^[a-z][a-z0-9]*-[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const VALID_SEGMENT_REGEX = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function toKebabCase(raw: string): string {
  return raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s./\\]+/g, '-')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

export function toPascalCase(kebab: string): string {
  return kebab
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

export function normalizeScope(raw: string): string {
  const cleaned = raw.trim().replace(/^@+/, '').replace(/\/.*$/, '');
  const kebab = toKebabCase(cleaned);
  if (!kebab) {
    throw new CliError(`Scope inválido: "${raw}". Usa un formato como "@org".`, {
      code: 'INVALID_SCOPE',
      exitCode: EXIT_USAGE,
    });
  }
  return `@${kebab}`;
}

export function normalizeProjectName(raw: string): string {
  const kebab = toKebabCase(raw);
  if (!kebab || !VALID_SEGMENT_REGEX.test(kebab)) {
    throw new CliError(`Nombre de proyecto inválido: "${raw}". Usa letras minúsculas, números y guiones.`, {
      code: 'INVALID_PROJECT_NAME',
      exitCode: EXIT_USAGE,
    });
  }
  return kebab;
}

export function normalizeModuleFolderName(rawName: string, prefix: string): string {
  const normalizedName = toKebabCase(rawName);
  if (!normalizedName || !VALID_SEGMENT_REGEX.test(normalizedName)) {
    throw new CliError(`Nombre de módulo inválido: "${rawName}". Usa letras minúsculas, números y guiones.`, {
      code: 'INVALID_MODULE_NAME',
      exitCode: EXIT_USAGE,
    });
  }

  const cleanPrefix = prefix ? `${toKebabCase(prefix.replace(/-+$/, ''))}-` : '';
  if (!cleanPrefix) {
    return normalizedName;
  }

  if (normalizedName.startsWith(cleanPrefix) && normalizedName.length > cleanPrefix.length) {
    return normalizedName;
  }
  return `${cleanPrefix}${normalizedName}`;
}

export function deriveDefaultModuleTag(folderName: string): string {
  const clean = toKebabCase(folderName);
  if (VALID_TAG_REGEX.test(clean)) {
    return clean;
  }
  return `${clean}-app`;
}

export interface ParsedComponentSpec {
  tag: string;
  prefix: string;
  name: string;
  className: string;
  viewFile: string;
  logicFile: string;
  styleFile: string;
  logicImportPath: string;
  styleImportPath: string;
}

export function parseComponentSpec(
  rawName: string,
  explicitPrefix?: string,
  styleImportSuffix = '?inline'
): ParsedComponentSpec {
  const cleanRaw = toKebabCase(rawName);
  if (!cleanRaw) {
    throw new CliError('Debes indicar el nombre del componente (ej. "ui-card" o "card" con --prefix ui).', {
      code: 'INVALID_COMPONENT_NAME',
      exitCode: EXIT_USAGE,
    });
  }

  let prefix = '';
  let name = '';
  let tag = '';

  if (explicitPrefix && explicitPrefix.trim()) {
    const cleanPrefix = toKebabCase(explicitPrefix);
    if (!cleanPrefix || !VALID_SEGMENT_REGEX.test(cleanPrefix)) {
      throw new CliError(`Prefijo inválido: "${explicitPrefix}".`, {
        code: 'INVALID_COMPONENT_PREFIX',
        exitCode: EXIT_USAGE,
      });
    }
    prefix = cleanPrefix;
    const prefixWithDash = `${cleanPrefix}-`;
    name = cleanRaw.startsWith(prefixWithDash) && cleanRaw.length > prefixWithDash.length
      ? cleanRaw.slice(prefixWithDash.length)
      : cleanRaw;
    tag = `${prefix}-${name}`;
  } else {
    const dashIndex = cleanRaw.indexOf('-');
    if (dashIndex <= 0 || dashIndex === cleanRaw.length - 1) {
      throw new CliError(
        `El tag "${rawName}" necesita al menos un guion (estándar Web Components), por ejemplo "ui-${cleanRaw}" o usando --prefix.`,
        { code: 'INVALID_CUSTOM_ELEMENT_TAG', exitCode: EXIT_USAGE }
      );
    }
    prefix = cleanRaw.slice(0, dashIndex);
    name = cleanRaw.slice(dashIndex + 1);
    tag = cleanRaw;
  }

  if (!VALID_TAG_REGEX.test(tag)) {
    throw new CliError(
      `Nombre de custom element inválido: "${tag}". Debe iniciar con letra y contener al menos un guion (ej. "page-login" o "ui-button").`,
      { code: 'INVALID_CUSTOM_ELEMENT_TAG', exitCode: EXIT_USAGE }
    );
  }

  const viewFile = `${prefix}-${name}.ts`;
  const logicFile = `${prefix}.${name}.ts`;
  const styleFile = `${prefix}-${name}.css`;

  return {
    tag,
    prefix,
    name,
    className: toPascalCase(tag),
    viewFile,
    logicFile,
    styleFile,
    logicImportPath: `./${prefix}.${name}`,
    styleImportPath: `./${styleFile}${styleImportSuffix}`,
  };
}

function combineTagParts(prefixParts: string[], desiredTag: string): string {
  const cleanTag = toKebabCase(desiredTag);
  const cleanPrefixes = prefixParts
    .map((p) => toKebabCase(p))
    .filter(Boolean);

  if (cleanPrefixes.length === 0) return cleanTag;

  const joinedPrefix = cleanPrefixes.join('-');
  if (cleanTag === joinedPrefix || cleanTag.startsWith(`${joinedPrefix}-`)) {
    return cleanTag;
  }

  // Collapse duplicated leading segment (e.g., module `page-login` + tag `page-card` -> `page-login-card`)
  const firstPrefixSeg = cleanPrefixes[0].split('-')[0];
  const tagSegs = cleanTag.split('-');
  if (
    firstPrefixSeg &&
    tagSegs.length >= 2 &&
    tagSegs[0] === firstPrefixSeg &&
    cleanPrefixes[0].includes('-')
  ) {
    return `${joinedPrefix}-${tagSegs.slice(1).join('-')}`;
  }

  return `${joinedPrefix}-${cleanTag}`;
}

/**
 * Generates a unique custom-element tag based on workspace hierarchy
 * (`<moduleFolder>-[<subfolders>-]<desiredTag>`) that does not collide with `existingTags`.
 */
export function suggestHierarchicalComponentTag(opts: {
  desiredTag: string;
  moduleFolder?: string | null;
  subfoldersFromSrc?: string[];
  existingTags: Set<string>;
}): string {
  const desired = toKebabCase(opts.desiredTag);
  const mod = opts.moduleFolder ? toKebabCase(opts.moduleFolder) : '';
  const subs = (opts.subfoldersFromSrc ?? [])
    .map((s) => toKebabCase(s))
    .filter((s) => Boolean(s) && s !== desired && s !== mod);

  const candidates: string[] = [];

  if (mod) {
    candidates.push(combineTagParts([mod], desired));
  }
  if (mod && subs.length > 0) {
    candidates.push(combineTagParts([mod, ...subs], desired));
  } else if (subs.length > 0) {
    candidates.push(combineTagParts(subs, desired));
  }

  for (const cand of candidates) {
    if (VALID_TAG_REGEX.test(cand) && !opts.existingTags.has(cand)) {
      return cand;
    }
  }

  const base = candidates[0] || desired;
  let counter = 2;
  while (opts.existingTags.has(`${base}-${counter}`)) {
    counter++;
  }
  return `${base}-${counter}`;
}
