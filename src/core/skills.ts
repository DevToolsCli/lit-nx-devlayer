import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import embeddedCatalog from '../../docs/skills/skills.json';
import embeddedLitComponentSkill from '../../docs/skills/lit-component-triplet/SKILL.md' with { type: 'text' };
import embeddedLitNxWorkspaceSkill from '../../docs/skills/lit-nx-workspace/SKILL.md' with { type: 'text' };
import embeddedUiDesignBasicsSkill from '../../docs/skills/ui-design-basics/SKILL.md' with { type: 'text' };
import { CliError, EXIT_USAGE, type SkillsConfig } from './types.ts';

export interface SkillCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  tags: string[];
  files: string[];
}

export interface SkillCatalog {
  version: number;
  updatedAt: string;
  skills: SkillCatalogEntry[];
}

export type SkillCatalogSource = 'remote' | 'cache' | 'bundled';

export interface LoadedCatalog {
  catalog: SkillCatalog;
  source: SkillCatalogSource;
  warning?: string;
}

export interface InstalledSkillResult {
  id: string;
  name: string;
  source: SkillCatalogSource;
  targetDir: string;
  files: string[];
}

export const SKILLS_INDEX_FILE = 'skills.json';

const EMBEDDED_FILES: Record<string, Record<string, string>> = {
  'ui-design-basics': {
    'SKILL.md': embeddedUiDesignBasicsSkill,
  },
  'lit-component-triplet': {
    'SKILL.md': embeddedLitComponentSkill,
  },
  'lit-nx-workspace': {
    'SKILL.md': embeddedLitNxWorkspaceSkill,
  },
};

export function getSkillsCacheDir(): string {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'lit-nx', 'cache', 'skills');
  }
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(base, 'lit-nx', 'skills');
}

function buildSkillUrl(config: SkillsConfig, relativeFile: string): string {
  const cleanBase = config.baseUrl.replace(/\/+$/, '');
  const cleanFile = relativeFile.replace(/^\/+/, '');
  return `${cleanBase}/${cleanFile}`;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 4000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function readCachedCatalog(): SkillCatalog | null {
  try {
    const cacheFile = path.join(getSkillsCacheDir(), SKILLS_INDEX_FILE);
    if (!fs.existsSync(cacheFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as SkillCatalog;
    if (Array.isArray(parsed.skills)) return parsed;
    return null;
  } catch {
    return null;
  }
}

function writeCachedFile(relativeFile: string, content: string): void {
  try {
    const dest = path.join(getSkillsCacheDir(), relativeFile);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, 'utf8');
  } catch {
    // cache write failures are non-fatal
  }
}

export async function loadSkillsCatalog(
  config: SkillsConfig,
  opts: { offline?: boolean; timeoutMs?: number } = {}
): Promise<LoadedCatalog> {
  let remoteError: string | undefined;

  if (!opts.offline) {
    try {
      const url = buildSkillUrl(config, SKILLS_INDEX_FILE);
      const raw = await fetchTextWithTimeout(url, opts.timeoutMs ?? 4000);
      const parsed = JSON.parse(raw) as SkillCatalog;
      if (!Array.isArray(parsed.skills)) {
        throw new Error(`Formato de ${SKILLS_INDEX_FILE} inválido`);
      }
      writeCachedFile(SKILLS_INDEX_FILE, raw);
      return { catalog: parsed, source: 'remote' };
    } catch (err) {
      remoteError = (err as Error).message;
    }
  }

  const cached = readCachedCatalog();
  if (cached) {
    return {
      catalog: cached,
      source: 'cache',
      warning: remoteError
        ? `Sin acceso remoto (${remoteError}); usando caché local.`
        : undefined,
    };
  }

  return {
    catalog: embeddedCatalog as SkillCatalog,
    source: 'bundled',
    warning: remoteError
      ? `Sin acceso remoto (${remoteError}); usando catálogo incluido en lit-nx.`
      : undefined,
  };
}

async function resolveSkillFileContent(
  config: SkillsConfig,
  skillId: string,
  relFile: string,
  preferredSource: SkillCatalogSource,
  offline: boolean
): Promise<{ content: string; source: SkillCatalogSource }> {
  const catalogRelPath = `${skillId}/${relFile}`;

  if (!offline && preferredSource === 'remote') {
    try {
      const url = buildSkillUrl(config, catalogRelPath);
      const content = await fetchTextWithTimeout(url, 4000);
      writeCachedFile(catalogRelPath, content);
      return { content, source: 'remote' };
    } catch {
      // fall through to cache/bundled
    }
  }

  const cachedPath = path.join(getSkillsCacheDir(), catalogRelPath);
  if (fs.existsSync(cachedPath)) {
    return { content: fs.readFileSync(cachedPath, 'utf8'), source: 'cache' };
  }

  const bundledContent = EMBEDDED_FILES[skillId]?.[relFile];
  if (bundledContent !== undefined) {
    return { content: bundledContent, source: 'bundled' };
  }

  throw new CliError(
    `No se pudo obtener el archivo "${relFile}" de la skill "${skillId}" (ni remoto ni en caché local).`,
    { code: 'SKILL_FILE_NOT_FOUND' }
  );
}

export async function installSkills(opts: {
  baseDir: string;
  config: SkillsConfig;
  skillIds: string[];
  targetDirOverride?: string;
  offline?: boolean;
  force?: boolean;
}): Promise<{
  source: SkillCatalogSource;
  warning?: string;
  installed: InstalledSkillResult[];
}> {
  if (opts.skillIds.length === 0) {
    throw new CliError('Debes indicar al menos una skill para instalar (o usar --all).', {
      code: 'NO_SKILLS_SELECTED',
      exitCode: EXIT_USAGE,
    });
  }

  const loaded = await loadSkillsCatalog(opts.config, { offline: opts.offline });
  const targetBaseRel = opts.targetDirOverride?.trim() || opts.config.targetDir;
  const targetBaseAbs = path.resolve(opts.baseDir, targetBaseRel);

  const selectedEntries: SkillCatalogEntry[] = [];
  for (const rawId of opts.skillIds) {
    const id = rawId.trim();
    const entry = loaded.catalog.skills.find((s) => s.id === id);
    if (!entry) {
      const validIds = loaded.catalog.skills.map((s) => s.id).join(', ');
      throw new CliError(`Skill desconocida: "${id}". Disponibles: ${validIds}`, {
        code: 'SKILL_NOT_FOUND',
        exitCode: EXIT_USAGE,
      });
    }
    if (!selectedEntries.some((s) => s.id === entry.id)) {
      selectedEntries.push(entry);
    }
  }

  const installed: InstalledSkillResult[] = [];
  for (const entry of selectedEntries) {
    const skillDestDir = path.join(targetBaseAbs, entry.id);
    if (fs.existsSync(skillDestDir) && !opts.force) {
      const existing = fs.readdirSync(skillDestDir);
      if (existing.length > 0) {
        throw new CliError(
          `La skill "${entry.id}" ya existe en ${skillDestDir}. Usa --force para actualizarla.`,
          { code: 'SKILL_ALREADY_EXISTS' }
        );
      }
    }

    const writtenFiles: string[] = [];
    let resolvedSource: SkillCatalogSource = loaded.source;

    for (const relFile of entry.files) {
      const { content, source } = await resolveSkillFileContent(
        opts.config,
        entry.id,
        relFile,
        loaded.source,
        Boolean(opts.offline)
      );
      resolvedSource = source;
      const absDest = path.join(skillDestDir, relFile);
      fs.mkdirSync(path.dirname(absDest), { recursive: true });
      fs.writeFileSync(absDest, content, 'utf8');
      writtenFiles.push(path.relative(opts.baseDir, absDest).replace(/\\/g, '/'));
    }

    installed.push({
      id: entry.id,
      name: entry.name,
      source: resolvedSource,
      targetDir: path.relative(opts.baseDir, skillDestDir).replace(/\\/g, '/'),
      files: writtenFiles,
    });
  }

  return {
    source: loaded.source,
    warning: loaded.warning,
    installed,
  };
}

export function listInstalledSkills(baseDir: string, targetDirRel: string): string[] {
  const dir = path.resolve(baseDir, targetDirRel);
  if (!fs.existsSync(dir)) return [];
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'SKILL.md')))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}
