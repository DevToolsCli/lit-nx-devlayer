import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_FILE_NAME, PACKAGE_JSON_CONFIG_KEY } from './config.ts';
import { toKebabCase, VALID_TAG_REGEX } from './naming.ts';
import type { WorkspaceContext } from './types.ts';

const BASE36_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const SHORT_ID_SEGMENT_REGEX = /^[a-z0-9]{2,6}$/;

function randomBase36(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += BASE36_CHARS[bytes[i] % BASE36_CHARS.length];
  }
  return out;
}

/**
 * Computes the next ID length based on current occupancy so IDs stay as short as possible
 * (starts at `minLength` = 2 -> 1,296 IDs; scales to 3 -> 46,656 at >=50% occupancy; then 4 -> 1.6M).
 */
export function computeAdaptiveIdLength(usedIds: Set<string>, minLength = 2): number {
  let len = Math.max(2, Math.floor(minLength));
  for (;;) {
    let countAtLen = 0;
    for (const id of usedIds) {
      if (id.length === len) countAtLen++;
    }
    const capacity = Math.pow(BASE36_CHARS.length, len);
    if (countAtLen < Math.floor(capacity * 0.5)) {
      return len;
    }
    len++;
  }
}

export function generateUniqueShortId(usedIds: Set<string>, minLength = 2): string {
  let len = computeAdaptiveIdLength(usedIds, minLength);
  for (;;) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const candidate = randomBase36(len);
      if (!usedIds.has(candidate)) {
        return candidate;
      }
    }
    len++;
  }
}

export function normalizeHierarchyKey(workspaceRoot: string, absDir: string): string {
  return path.relative(workspaceRoot, absDir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || '.';
}

export function persistHierarchyIds(
  ctx: WorkspaceContext,
  nextIds: Record<string, string>
): string | null {
  if (!ctx.workspaceRoot) return null;
  const workspaceRoot = ctx.workspaceRoot;

  const configFilePath = path.join(workspaceRoot, CONFIG_FILE_NAME);
  if (ctx.configSource === 'nx-lit.json' || fs.existsSync(configFilePath)) {
    const raw = fs.existsSync(configFilePath)
      ? (JSON.parse(fs.readFileSync(configFilePath, 'utf8')) as Record<string, unknown>)
      : {};
    raw.hierarchyIds = nextIds;
    fs.writeFileSync(configFilePath, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
    ctx.config.hierarchyIds = { ...nextIds };
    return configFilePath;
  }

  const rootPkgPath = path.join(workspaceRoot, 'package.json');
  if (fs.existsSync(rootPkgPath)) {
    const rawText = fs.readFileSync(rootPkgPath, 'utf8');
    const indentMatch = rawText.match(/\n([ \t]+)"/);
    const indent = indentMatch ? indentMatch[1] : '  ';
    const pkg = JSON.parse(rawText) as Record<string, unknown>;
    const embedded =
      pkg[PACKAGE_JSON_CONFIG_KEY] &&
      typeof pkg[PACKAGE_JSON_CONFIG_KEY] === 'object' &&
      !Array.isArray(pkg[PACKAGE_JSON_CONFIG_KEY])
        ? { ...(pkg[PACKAGE_JSON_CONFIG_KEY] as Record<string, unknown>) }
        : {};
    embedded.hierarchyIds = nextIds;
    pkg[PACKAGE_JSON_CONFIG_KEY] = embedded;
    fs.writeFileSync(rootPkgPath, `${JSON.stringify(pkg, null, indent)}\n`, 'utf8');
    ctx.config.hierarchyIds = { ...nextIds };
    return rootPkgPath;
  }

  fs.writeFileSync(configFilePath, `${JSON.stringify({ hierarchyIds: nextIds }, null, 2)}\n`, 'utf8');
  ctx.config.hierarchyIds = { ...nextIds };
  return configFilePath;
}

export interface AllocatedHierarchyId {
  id: string;
  key: string;
  isNew: boolean;
  persistedTo: string | null;
}

/**
 * Ensures a stable, unique short ID for a workspace module (or subfolder key under a module).
 * When `persist` is true (default), writes the newly allocated ID to `nx-lit.json` or `package.json["nx-lit"]`.
 */
export function ensureHierarchyIdForKey(opts: {
  ctx: WorkspaceContext;
  key: string;
  parentId?: string;
  persist?: boolean;
}): AllocatedHierarchyId {
  const cleanKey = opts.key.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || '.';
  const existingMap = { ...(opts.ctx.config.hierarchyIds ?? {}) };

  if (existingMap[cleanKey] && SHORT_ID_SEGMENT_REGEX.test(existingMap[cleanKey])) {
    return {
      id: existingMap[cleanKey],
      key: cleanKey,
      isNew: false,
      persistedTo: null,
    };
  }

  const usedIds = new Set<string>(Object.values(existingMap));
  const minLen = opts.ctx.config.component.idLength || 2;
  let allocated: string;

  if (opts.parentId) {
    // Sub-level hierarchical ID: `<parentId><subId>` (e.g. `k4` + `b3` -> `k4b3`)
    const subUsed = new Set<string>();
    for (const val of usedIds) {
      if (val.startsWith(opts.parentId) && val.length > opts.parentId.length) {
        subUsed.add(val.slice(opts.parentId.length));
      }
    }
    let sub = generateUniqueShortId(subUsed, minLen);
    while (usedIds.has(`${opts.parentId}${sub}`)) {
      subUsed.add(sub);
      sub = generateUniqueShortId(subUsed, minLen);
    }
    allocated = `${opts.parentId}${sub}`;
  } else {
    allocated = generateUniqueShortId(usedIds, minLen);
  }

  existingMap[cleanKey] = allocated;
  let persistedTo: string | null = null;
  if (opts.persist !== false && opts.ctx.inWorkspace) {
    persistedTo = persistHierarchyIds(opts.ctx, existingMap);
  } else {
    opts.ctx.config.hierarchyIds = existingMap;
  }

  return {
    id: allocated,
    key: cleanKey,
    isNew: true,
    persistedTo,
  };
}

export function tagAlreadyHasHierarchyId(tag: string, moduleId?: string): boolean {
  const clean = toKebabCase(tag);
  if (moduleId && clean.endsWith(`-${moduleId}`)) {
    return true;
  }
  return false;
}

export function stripTrailingKnownId(tag: string, knownIds: Set<string>): string {
  const clean = toKebabCase(tag);
  for (const id of knownIds) {
    if (id && clean.endsWith(`-${id}`) && clean.length > id.length + 1) {
      const candidate = clean.slice(0, -(id.length + 1));
      if (VALID_TAG_REGEX.test(candidate)) {
        return candidate;
      }
    }
  }
  return clean;
}

/**
 * Resolves a guaranteed-unique tag with a short hierarchical ID suffix (`<tag>-<moduleId>`,
 * escalating to `<tag>-<moduleId><subId>` if another component inside the same module already
 * uses `<tag>-<moduleId>`).
 */
export function resolveHierarchicalIdTag(opts: {
  ctx: WorkspaceContext;
  desiredTag: string;
  moduleRelPath: string;
  subfoldersFromSrc?: string[];
  existingTags: Set<string>;
  persist?: boolean;
}): {
  tag: string;
  id: string;
  persistedTo: string | null;
} {
  const cleanDesired = toKebabCase(opts.desiredTag);
  const modAlloc = ensureHierarchyIdForKey({
    ctx: opts.ctx,
    key: opts.moduleRelPath,
    persist: opts.persist,
  });

  let persistedTo = modAlloc.persistedTo;

  // If desired tag already ends with `-${modAlloc.id}` and is unique, keep as-is
  if (cleanDesired.endsWith(`-${modAlloc.id}`) && !opts.existingTags.has(cleanDesired)) {
    return { tag: cleanDesired, id: modAlloc.id, persistedTo };
  }

  const baseCandidate = `${cleanDesired}-${modAlloc.id}`;
  if (VALID_TAG_REGEX.test(baseCandidate) && !opts.existingTags.has(baseCandidate)) {
    return { tag: baseCandidate, id: modAlloc.id, persistedTo };
  }

  // Subfolder level hierarchical ID (only if module-level tag already collides inside the same module)
  const subs = (opts.subfoldersFromSrc ?? [])
    .map((s) => toKebabCase(s))
    .filter((s) => Boolean(s) && s !== cleanDesired);

  if (subs.length > 0) {
    const subKey = `${opts.moduleRelPath}/${subs.join('/')}`;
    const subAlloc = ensureHierarchyIdForKey({
      ctx: opts.ctx,
      key: subKey,
      parentId: modAlloc.id,
      persist: opts.persist,
    });
    if (subAlloc.persistedTo) persistedTo = subAlloc.persistedTo;
    const subCandidate = `${cleanDesired}-${subAlloc.id}`;
    if (VALID_TAG_REGEX.test(subCandidate) && !opts.existingTags.has(subCandidate)) {
      return { tag: subCandidate, id: subAlloc.id, persistedTo };
    }
  }

  // Final guaranteed-unique short random suffix under module hierarchy
  const usedSuffixes = new Set<string>(Object.values(opts.ctx.config.hierarchyIds ?? {}));
  for (const existing of opts.existingTags) {
    if (existing.startsWith(`${cleanDesired}-${modAlloc.id}`)) {
      usedSuffixes.add(existing.slice(`${cleanDesired}-${modAlloc.id}`.length));
    }
  }
  const extra = generateUniqueShortId(usedSuffixes, opts.ctx.config.component.idLength || 2);
  return {
    tag: `${cleanDesired}-${modAlloc.id}${extra}`,
    id: `${modAlloc.id}${extra}`,
    persistedTo,
  };
}
