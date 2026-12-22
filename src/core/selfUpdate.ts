import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError, EXIT_ERROR, EXIT_USAGE } from './types.ts';

export const PACKAGE_NAME = '@dev_tools_cli/lit-nx-devlayer';
export const GITHUB_REPO = 'DevToolsCli/lit-nx-devlayer';
export const UPDATE_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export type InstallMethod = 'binary' | 'npm' | 'bun' | 'dev';

export interface InstallDetection {
  method: InstallMethod;
  binaryPath: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  installMethod: InstallMethod;
  source: 'remote' | 'cache' | 'unavailable';
  releaseUrl: string;
  warning?: string;
}

export interface SelfUpdateResult {
  updated: boolean;
  alreadyUpToDate: boolean;
  previousVersion: string;
  targetVersion: string;
  installMethod: InstallMethod;
  binaryPath?: string;
  vscodeSynced: boolean;
  message: string;
}

interface CachedUpdateCheck {
  latestVersion: string;
  checkedAt: number;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '').split(/\s+/)[0] || '0.0.0';
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const parse = (v: string) => {
    const clean = normalizeVersion(v);
    const [core, pre] = clean.split('-', 2);
    const parts = core.split('.').map((n) => Number.parseInt(n, 10) || 0);
    return {
      major: parts[0] ?? 0,
      minor: parts[1] ?? 0,
      patch: parts[2] ?? 0,
      pre: pre ?? '',
    };
  };

  const a = parse(aRaw);
  const b = parse(bRaw);
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  return a.pre.localeCompare(b.pre);
}

export function getUpdateCachePath(): string {
  if (process.env.LIT_NX_UPDATE_CACHE_PATH) {
    return process.env.LIT_NX_UPDATE_CACHE_PATH;
  }
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'lit-nx', 'cache', 'update-check.json');
  }
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(base, 'lit-nx', 'update-check.json');
}

function readCachedCheck(): CachedUpdateCheck | null {
  try {
    const file = getUpdateCachePath();
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as CachedUpdateCheck;
    if (typeof parsed?.latestVersion === 'string' && typeof parsed?.checkedAt === 'number') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedCheck(latestVersion: string): void {
  try {
    const file = getUpdateCachePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `${JSON.stringify({ latestVersion, checkedAt: Date.now() }, null, 2)}\n`,
      'utf8'
    );
  } catch {
    // non-fatal
  }
}

export function detectInstallMethod(
  execPath = process.execPath,
  entryArg = process.argv[1] ?? ''
): InstallDetection {
  const execBase = execPath.replace(/\\/g, '/').split('/').pop()?.toLowerCase() ?? '';
  if (execBase === 'lit-nx' || execBase === 'lit-nx.exe') {
    return { method: 'binary', binaryPath: execPath };
  }

  const normalizedEntry = entryArg.replace(/\\/g, '/').toLowerCase();
  if (normalizedEntry.includes('/.bun/install/global/') || normalizedEntry.includes('/.bun/bin/')) {
    return { method: 'bun', binaryPath: entryArg };
  }
  if (normalizedEntry.includes('/node_modules/')) {
    return { method: 'npm', binaryPath: entryArg };
  }
  return { method: 'dev', binaryPath: entryArg || execPath };
}

/**
 * Cleans up leftover Windows `.exe.old` files created during an earlier in-place binary swap.
 */
export function cleanupOldBinaryBackup(execPath = process.execPath): void {
  if (process.platform !== 'win32') return;
  const oldPath = `${execPath}.old`;
  try {
    if (fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
  } catch {
    // ignore if still locked
  }
}

async function fetchWithTimeout(
  url: string,
  opts: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 4000, ...init } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLatestRemoteVersion(timeoutMs = 4500): Promise<string> {
  const errors: string[] = [];

  // 1. GitHub latest release redirect (avoids GitHub API rate limit)
  try {
    const res = await fetchWithTimeout(`https://github.com/${GITHUB_REPO}/releases/latest`, {
      method: 'HEAD',
      redirect: 'follow',
      timeoutMs,
    });
    const match = /\/releases\/tag\/v?([^/?#]+)/.exec(res.url || '');
    if (match?.[1]) {
      return normalizeVersion(match[1]);
    }
  } catch (err) {
    errors.push(`github-redirect: ${(err as Error).message}`);
  }

  // 2. GitHub Releases API fallback
  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'lit-nx-cli' },
        timeoutMs,
      }
    );
    if (res.ok) {
      const data = (await res.json()) as { tag_name?: string };
      if (data.tag_name) return normalizeVersion(data.tag_name);
    }
  } catch (err) {
    errors.push(`github-api: ${(err as Error).message}`);
  }

  // 3. npm registry fallback
  try {
    const res = await fetchWithTimeout(
      `https://registry.npmjs.org/${encodeURIComponent(PACKAGE_NAME)}/latest`,
      { timeoutMs }
    );
    if (res.ok) {
      const data = (await res.json()) as { version?: string };
      if (data.version) return normalizeVersion(data.version);
    }
  } catch (err) {
    errors.push(`npm-registry: ${(err as Error).message}`);
  }

  throw new Error(errors.join('; ') || 'No se pudo consultar la última versión');
}

export async function checkForUpdates(opts: {
  currentVersion: string;
  forceLive?: boolean;
  timeoutMs?: number;
} ): Promise<UpdateCheckResult> {
  const current = normalizeVersion(opts.currentVersion);
  const detected = detectInstallMethod();
  const releaseUrl = `https://github.com/${GITHUB_REPO}/releases/latest`;

  if (!opts.forceLive) {
    if (process.env.LIT_NX_NO_UPDATE_CHECK === '1' || process.env.CI === 'true') {
      return {
        currentVersion: current,
        latestVersion: null,
        updateAvailable: false,
        installMethod: detected.method,
        source: 'unavailable',
        releaseUrl,
      };
    }

    const cached = readCachedCheck();
    if (cached && Date.now() - cached.checkedAt < UPDATE_CACHE_TTL_MS) {
      return {
        currentVersion: current,
        latestVersion: cached.latestVersion,
        updateAvailable: compareSemver(cached.latestVersion, current) > 0,
        installMethod: detected.method,
        source: 'cache',
        releaseUrl,
      };
    }
  }

  try {
    const latest = await fetchLatestRemoteVersion(opts.timeoutMs ?? (opts.forceLive ? 6000 : 2000));
    writeCachedCheck(latest);
    return {
      currentVersion: current,
      latestVersion: latest,
      updateAvailable: compareSemver(latest, current) > 0,
      installMethod: detected.method,
      source: 'remote',
      releaseUrl,
    };
  } catch (err) {
    const cached = readCachedCheck();
    if (cached) {
      return {
        currentVersion: current,
        latestVersion: cached.latestVersion,
        updateAvailable: compareSemver(cached.latestVersion, current) > 0,
        installMethod: detected.method,
        source: 'cache',
        releaseUrl,
        warning: `Sin acceso remoto (${(err as Error).message}); usando caché local.`,
      };
    }
    return {
      currentVersion: current,
      latestVersion: null,
      updateAvailable: false,
      installMethod: detected.method,
      source: 'unavailable',
      releaseUrl,
      warning: (err as Error).message,
    };
  }
}

export function isValidExecutableSignature(buf: Buffer, platform = process.platform): boolean {
  if (buf.length < 1024) return false;
  if (platform === 'win32') {
    // PE header 'MZ'
    return buf[0] === 0x4d && buf[1] === 0x5a;
  }
  // ELF header '\x7fELF'
  return buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46;
}

async function downloadBinaryRelease(targetVersion: string, destTmpPath: string): Promise<void> {
  const isWin = process.platform === 'win32';
  const assetName = isWin ? 'lit-nx.exe' : 'lit-nx';
  const url = `https://github.com/${GITHUB_REPO}/releases/download/v${normalizeVersion(targetVersion)}/${assetName}`;

  const res = await fetchWithTimeout(url, { redirect: 'follow', timeoutMs: 60000 });
  if (!res.ok) {
    throw new CliError(`No se pudo descargar ${assetName} v${targetVersion}: HTTP ${res.status}`, {
      code: 'UPDATE_DOWNLOAD_FAILED',
      exitCode: EXIT_ERROR,
    });
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (!isValidExecutableSignature(buf)) {
    throw new CliError(
      `El archivo descargado desde ${url} no tiene una firma binaria válida para ${process.platform}.`,
      { code: 'INVALID_BINARY_SIGNATURE', exitCode: EXIT_ERROR }
    );
  }

  fs.writeFileSync(destTmpPath, buf);
  if (!isWin) {
    fs.chmodSync(destTmpPath, 0o755);
  }
}

function runWindowsSafeSync(
  bin: string,
  args: string[],
  opts: { timeout?: number } = {}
) {
  const isWin = process.platform === 'win32';
  const lower = bin.trim().toLowerCase();
  const needsCmd =
    isWin && (lower.endsWith('.cmd') || lower.endsWith('.bat') || !lower.endsWith('.exe'));
  if (!needsCmd) {
    return spawnSync(bin, args, {
      encoding: 'utf8',
      shell: false,
      stdio: 'pipe',
      timeout: opts.timeout,
    });
  }
  const quoteArg = (arg: string): string => {
    if (arg.length === 0) return '""';
    if (/^[a-zA-Z0-9_./:@\\+-]+$/.test(arg)) return arg;
    return arg
      .split('%')
      .map((seg) =>
        seg.length === 0
          ? ''
          : `"${seg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
      )
      .join('^%');
  };
  const cmdLine = [quoteArg(bin), ...args.map(quoteArg)].join(' ');
  return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${cmdLine}"`], {
    encoding: 'utf8',
    shell: false,
    windowsVerbatimArguments: true,
    stdio: 'pipe',
    timeout: opts.timeout,
  });
}

function syncVsCodeWithUpdatedBinary(binCmd: string, profile?: string): boolean {
  try {
    const cleanProfile = profile?.trim() || process.env.LIT_NX_VSCODE_PROFILE?.trim();
    const args = ['vscode', 'install', ...(cleanProfile ? ['--profile', cleanProfile] : []), '--json'];
    const res = runWindowsSafeSync(binCmd, args, { timeout: 20000 });
    return res.status === 0;
  } catch {
    return false;
  }
}

export async function performSelfUpdate(opts: {
  currentVersion: string;
  methodOverride?: 'auto' | 'binary' | 'npm' | 'bun';
  force?: boolean;
  vscodeProfile?: string;
}): Promise<SelfUpdateResult> {
  const check = await checkForUpdates({
    currentVersion: opts.currentVersion,
    forceLive: true,
    timeoutMs: 6000,
  });

  if (!check.latestVersion) {
    throw new CliError(
      `No se pudo comprobar la última versión de lit-nx: ${check.warning || 'sin conexión'}`,
      { code: 'UPDATE_CHECK_FAILED', exitCode: EXIT_ERROR }
    );
  }

  const detected = detectInstallMethod();
  const method: InstallMethod =
    opts.methodOverride && opts.methodOverride !== 'auto'
      ? opts.methodOverride
      : detected.method;

  if (!check.updateAvailable && !opts.force) {
    return {
      updated: false,
      alreadyUpToDate: true,
      previousVersion: check.currentVersion,
      targetVersion: check.latestVersion,
      installMethod: method,
      binaryPath: method === 'binary' ? detected.binaryPath : undefined,
      vscodeSynced: false,
      message: `Ya tienes la última versión de lit-nx (v${check.currentVersion}).`,
    };
  }

  if (method === 'dev') {
    throw new CliError(
      'Estás ejecutando lit-nx desde el código fuente local (modo dev). Usa "git pull" o especifica "--method npm" / "--method binary" para actualizar una instalación global.',
      { code: 'RUNNING_FROM_SOURCE', exitCode: EXIT_USAGE }
    );
  }

  if (method === 'binary') {
    const isWin = process.platform === 'win32';
    const defaultBin = isWin
      ? path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'lit-nx',
          'bin',
          'lit-nx.exe'
        )
      : path.join(os.homedir(), '.local', 'bin', 'lit-nx');
    const targetBin = detected.method === 'binary' ? detected.binaryPath : defaultBin;
    const targetDir = path.dirname(targetBin);
    fs.mkdirSync(targetDir, { recursive: true });

    const tmpFile = path.join(targetDir, `.lit-nx-update-${Date.now()}${isWin ? '.exe' : ''}`);
    try {
      await downloadBinaryRelease(check.latestVersion, tmpFile);

      if (isWin && fs.existsSync(targetBin)) {
        const backupPath = `${targetBin}.old`;
        try {
          if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
        } catch {
          // ignore
        }
        fs.renameSync(targetBin, backupPath);
      }

      fs.renameSync(tmpFile, targetBin);
      if (!isWin) {
        fs.chmodSync(targetBin, 0o755);
      }
    } catch (err) {
      if (fs.existsSync(tmpFile)) {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // ignore
        }
      }
      if (err instanceof CliError) throw err;
      throw new CliError(`Error reemplazando el binario en ${targetBin}: ${(err as Error).message}`, {
        code: 'UPDATE_INSTALL_FAILED',
        exitCode: EXIT_ERROR,
      });
    }

    const vscodeSynced = syncVsCodeWithUpdatedBinary(targetBin, opts.vscodeProfile);
    writeCachedCheck(check.latestVersion);

    return {
      updated: true,
      alreadyUpToDate: false,
      previousVersion: check.currentVersion,
      targetVersion: check.latestVersion,
      installMethod: 'binary',
      binaryPath: targetBin,
      vscodeSynced,
      message: `lit-nx actualizado de v${check.currentVersion} a v${check.latestVersion} (${targetBin})${
        vscodeSynced ? ' · extensión VS Code sincronizada' : ''
      }.`,
    };
  }

  // npm or bun global update
  const isWin = process.platform === 'win32';
  const pmBin = method === 'bun' ? (isWin ? 'bun.exe' : 'bun') : isWin ? 'npm.cmd' : 'npm';
  const pmArgs =
    method === 'bun'
      ? ['add', '-g', `${PACKAGE_NAME}@latest`]
      : ['install', '-g', `${PACKAGE_NAME}@latest`];

  const res = runWindowsSafeSync(pmBin, pmArgs);

  if (res.status !== 0) {
    throw new CliError(
      `Falló "${pmBin} ${pmArgs.join(' ')}": ${(res.stderr || res.stdout || 'error desconocido').trim()}`,
      { code: 'UPDATE_INSTALL_FAILED', exitCode: EXIT_ERROR }
    );
  }

  const vscodeSynced = syncVsCodeWithUpdatedBinary('lit-nx', opts.vscodeProfile);
  writeCachedCheck(check.latestVersion);

  return {
    updated: true,
    alreadyUpToDate: false,
    previousVersion: check.currentVersion,
    targetVersion: check.latestVersion,
    installMethod: method,
    vscodeSynced,
    message: `lit-nx actualizado vía ${method} de v${check.currentVersion} a v${check.latestVersion}${
      vscodeSynced ? ' · extensión VS Code sincronizada' : ''
    }.`,
  };
}
