import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import {
  EMBEDDED_VSIX_BASE64,
  EMBEDDED_VSIX_ID,
  EMBEDDED_VSIX_VERSION,
} from '../generated/embeddedVsix.ts';
import { CliError, EXIT_ERROR } from './types.ts';

export const VSCODE_EXTENSION_ID = EMBEDDED_VSIX_ID;
export const VSCODE_BUNDLED_VERSION = EMBEDDED_VSIX_VERSION;
export const VSCODE_REMOTE_VSIX_URL =
  'https://devtoolscli.github.io/lit-nx-devlayer/lit-nx-vscode.vsix';
export const VSCODE_RELEASE_VSIX_URL =
  'https://github.com/DevToolsCli/lit-nx-devlayer/releases/latest/download/lit-nx-vscode.vsix';

export const CANDIDATE_EDITORS = [
  'code',
  'code-insiders',
  'cursor',
  'windsurf',
  'agy',
  'codium',
] as const;

const EDITOR_CONFIG_FOLDER_MAP: Record<string, string> = {
  code: 'Code',
  'code-insiders': 'Code - Insiders',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  agy: 'Antigravity',
  codium: 'VSCodium',
};

export interface EditorRunResult {
  ok: boolean;
  enoent: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export type EditorRunner = (editor: string, args: string[]) => EditorRunResult;

export interface VsCodeProfileInfo {
  name: string;
  location?: string;
}

export interface SelectProfileInstallResult {
  ok: boolean;
  cancelled?: boolean;
  editor?: string;
  results: VsCodeActionResult[];
  message: string;
}

export interface VsCodeExtensionStatus {
  editor: string;
  editorAvailable: boolean;
  profile: string | null;
  extensionId: string;
  bundledVersion: string;
  installed: boolean;
  installedVersion: string | null;
  updateAvailable: boolean;
}

export interface VsCodeActionResult {
  editor: string;
  profile: string | null;
  extensionId: string;
  bundledVersion: string;
  vsixSource: 'custom' | 'embedded' | 'remote';
  message: string;
  output: string;
}

export interface VsCodeAutoState {
  editor: string;
  profile?: string;
  extensionId: string;
  installedVersion?: string;
  optedOut?: boolean;
  updatedAt: string;
}

export interface EnsureVsCodeResult {
  action: 'installed' | 'updated' | 'already-installed' | 'skipped' | 'failed';
  editor?: string;
  profile?: string | null;
  message?: string;
}

export function resolveVsCodeProfile(explicitProfile?: string): string | null {
  const raw =
    explicitProfile ??
    process.env.LIT_NX_PROFILE ??
    process.env.LIT_NX_VSCODE_PROFILE ??
    process.env.VSCODE_PROFILE;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export function buildEditorCommandArgs(args: string[], profile?: string | null): string[] {
  const cleanProfile = profile?.trim();
  return cleanProfile ? ['--profile', cleanProfile, ...args] : [...args];
}

export function getVsCodeStatePath(): string {
  if (process.env.LIT_NX_VSCODE_STATE_PATH) {
    return process.env.LIT_NX_VSCODE_STATE_PATH;
  }
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'lit-nx', 'cache', 'vscode-extension-state.json');
  }
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(base, 'lit-nx', 'vscode-extension-state.json');
}

export function readVsCodeState(): VsCodeAutoState | null {
  try {
    const file = getVsCodeStatePath();
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as VsCodeAutoState;
    if (parsed && typeof parsed === 'object') return parsed;
    return null;
  } catch {
    return null;
  }
}

function writeVsCodeState(state: VsCodeAutoState): void {
  try {
    const file = getVsCodeStatePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  } catch {
    // non-fatal
  }
}

function quoteWindowsCmdArg(arg: string): string {
  if (arg.length === 0) return '""';
  if (/^[a-zA-Z0-9_./:@\\+-]+$/.test(arg)) {
    return arg;
  }
  const parts = arg.split('%').map((segment) => {
    if (segment.length === 0) return '';
    const escaped = segment
      .replace(/(\\*)"/g, '$1$1\\"')
      .replace(/(\\+)$/, '$1$1');
    return `"${escaped}"`;
  });
  return parts.join('^%');
}

function runEditor(editor: string, args: string[]): EditorRunResult {
  const isWin = process.platform === 'win32';
  const bin =
    isWin && !editor.endsWith('.cmd') && !editor.endsWith('.exe') ? `${editor}.cmd` : editor;
  const useWinCmd =
    isWin && (bin.toLowerCase().endsWith('.cmd') || bin.toLowerCase().endsWith('.bat'));
  const res = useWinCmd
    ? spawnSync(
        process.env.ComSpec || 'cmd.exe',
        ['/d', '/s', '/c', `"${[quoteWindowsCmdArg(bin), ...args.map(quoteWindowsCmdArg)].join(' ')}"`],
        {
          encoding: 'utf8',
          shell: false,
          windowsVerbatimArguments: true,
        }
      )
    : spawnSync(bin, args, {
        encoding: 'utf8',
        shell: false,
      });

  const errCode = (res.error as NodeJS.ErrnoException | undefined)?.code;
  return {
    ok: res.status === 0,
    enoent: errCode === 'ENOENT',
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
    exitCode: res.status ?? 1,
  };
}

export function detectAvailableEditors(runner: EditorRunner = runEditor): string[] {
  const found: string[] = [];
  for (const cmd of CANDIDATE_EDITORS) {
    const res = runner(cmd, ['--version']);
    if (res.ok) found.push(cmd);
  }
  return found;
}

export function resolveEditorCommand(
  explicitEditor?: string,
  runner: EditorRunner = runEditor
): string {
  const fromArgOrEnv =
    explicitEditor?.trim() ||
    process.env.LIT_NX_EDITOR?.trim() ||
    process.env.LIT_NX_VSCODE_EDITOR?.trim();
  if (fromArgOrEnv) return fromArgOrEnv;
  const available = detectAvailableEditors(runner);
  return available[0] || 'code';
}

export function getEditorStoragePath(
  editor: string,
  options?: {
    platform?: NodeJS.Platform;
    homedir?: string;
    env?: NodeJS.ProcessEnv;
  }
): string | null {
  const env = options?.env ?? process.env;
  if (env.LIT_NX_STORAGE_PATH) {
    return env.LIT_NX_STORAGE_PATH;
  }

  const normalized = path
    .basename(editor.trim())
    .toLowerCase()
    .replace(/\.(cmd|exe)$/i, '');
  const folderName = EDITOR_CONFIG_FOLDER_MAP[normalized];
  if (!folderName) return null;

  const platform = options?.platform ?? process.platform;
  const home = options?.homedir ?? os.homedir();

  if (platform === 'win32') {
    const base = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(base, folderName, 'User', 'globalStorage', 'storage.json');
  }
  if (platform === 'darwin') {
    return path.join(
      home,
      'Library',
      'Application Support',
      folderName,
      'User',
      'globalStorage',
      'storage.json'
    );
  }
  const base = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, folderName, 'User', 'globalStorage', 'storage.json');
}

export function listEditorProfiles(options?: {
  editor?: string;
  storagePath?: string;
  platform?: NodeJS.Platform;
  homedir?: string;
  env?: NodeJS.ProcessEnv;
  runner?: EditorRunner;
}): VsCodeProfileInfo[] {
  let storagePath = options?.storagePath;
  if (!storagePath) {
    const editor =
      options?.editor?.trim() ||
      resolveEditorCommand(undefined, options?.runner ?? runEditor);
    storagePath =
      getEditorStoragePath(editor, {
        platform: options?.platform,
        homedir: options?.homedir,
        env: options?.env,
      }) ?? undefined;
  }
  if (!storagePath || !fs.existsSync(storagePath)) return [];

  try {
    const parsed = JSON.parse(fs.readFileSync(storagePath, 'utf8')) as {
      userDataProfiles?: Array<{ name?: unknown; location?: unknown }>;
    };
    if (!Array.isArray(parsed.userDataProfiles)) return [];

    const seen = new Set<string>();
    const profiles: VsCodeProfileInfo[] = [];
    for (const item of parsed.userDataProfiles) {
      if (!item || typeof item !== 'object' || typeof item.name !== 'string') continue;
      const name = item.name.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      profiles.push({
        name,
        ...(typeof item.location === 'string' && item.location.trim()
          ? { location: item.location.trim() }
          : {}),
      });
    }
    return profiles;
  } catch {
    return [];
  }
}

export function getVsCodeExtensionStatus(
  explicitEditor?: string,
  explicitProfile?: string,
  runner: EditorRunner = runEditor
): VsCodeExtensionStatus {
  const editor = resolveEditorCommand(explicitEditor, runner);
  const profile = resolveVsCodeProfile(explicitProfile);
  const res = runner(editor, buildEditorCommandArgs(['--list-extensions', '--show-versions'], profile));
  if (res.enoent || !res.ok) {
    return {
      editor,
      editorAvailable: false,
      profile,
      extensionId: VSCODE_EXTENSION_ID,
      bundledVersion: VSCODE_BUNDLED_VERSION,
      installed: false,
      installedVersion: null,
      updateAvailable: false,
    };
  }

  const lines = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const prefix = `${VSCODE_EXTENSION_ID.toLowerCase()}@`;
  const match = lines.find((line) => line.toLowerCase().startsWith(prefix));
  const installedVersion = match ? match.slice(prefix.length) : null;
  const installed = Boolean(installedVersion);

  return {
    editor,
    editorAvailable: true,
    profile,
    extensionId: VSCODE_EXTENSION_ID,
    bundledVersion: VSCODE_BUNDLED_VERSION,
    installed,
    installedVersion,
    updateAvailable: installed && installedVersion !== VSCODE_BUNDLED_VERSION,
  };
}

async function fetchValidVsix(url: string, destPath: string, timeoutMs = 10000): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      throw new Error('El archivo descargado no parece un .vsix válido.');
    }
    fs.writeFileSync(destPath, buf);
  } finally {
    clearTimeout(timer);
  }
}

async function downloadRemoteVsix(url: string, destPath: string, timeoutMs = 10000): Promise<void> {
  const ts = Math.floor(Date.now() / 1000);
  const cacheBusted = url.includes('?') ? `${url}&t=${ts}` : `${url}?t=${ts}`;
  try {
    await fetchValidVsix(cacheBusted, destPath, timeoutMs);
  } catch (primaryErr) {
    if (url === VSCODE_REMOTE_VSIX_URL) {
      await fetchValidVsix(VSCODE_RELEASE_VSIX_URL, destPath, timeoutMs);
      return;
    }
    throw primaryErr;
  }
}

export async function installVsCodeExtension(opts: {
  editor?: string;
  profile?: string;
  vsixPath?: string;
  remote?: boolean;
  remoteUrl?: string;
  runner?: EditorRunner;
} = {}): Promise<VsCodeActionResult> {
  const runner = opts.runner ?? runEditor;
  const editor = resolveEditorCommand(opts.editor, runner);
  const profile = resolveVsCodeProfile(opts.profile);
  const remoteUrl = opts.remoteUrl?.trim() || VSCODE_REMOTE_VSIX_URL;
  let targetVsix: string;
  let tempDir: string | null = null;
  let vsixSource: 'custom' | 'embedded' | 'remote' = 'embedded';

  const ensureTempDir = () => {
    if (!tempDir) {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lit-nx-vsix-'));
    }
    return tempDir;
  };

  try {
    if (opts.vsixPath?.trim()) {
      targetVsix = path.resolve(opts.vsixPath.trim());
      if (!fs.existsSync(targetVsix)) {
        throw new CliError(`No se encontró el archivo .vsix en: ${targetVsix}`, {
          code: 'VSIX_NOT_FOUND',
          exitCode: EXIT_ERROR,
        });
      }
      vsixSource = 'custom';
    } else if (opts.remote) {
      targetVsix = path.join(ensureTempDir(), 'lit-nx-vscode-remote.vsix');
      try {
        await downloadRemoteVsix(remoteUrl, targetVsix);
        vsixSource = 'remote';
      } catch (err) {
        throw new CliError(
          `No se pudo descargar el .vsix desde ${remoteUrl}: ${(err as Error).message}`,
          { code: 'VSIX_DOWNLOAD_FAILED', exitCode: EXIT_ERROR }
        );
      }
    } else {
      targetVsix = path.join(ensureTempDir(), `lit-nx-devlayer-${VSCODE_BUNDLED_VERSION}.vsix`);
      const embeddedBuf = EMBEDDED_VSIX_BASE64
        ? Buffer.from(EMBEDDED_VSIX_BASE64, 'base64')
        : Buffer.alloc(0);

      if (embeddedBuf.length >= 1024 && embeddedBuf[0] === 0x50 && embeddedBuf[1] === 0x4b) {
        fs.writeFileSync(targetVsix, embeddedBuf);
        vsixSource = 'embedded';
      } else {
        await downloadRemoteVsix(remoteUrl, targetVsix);
        vsixSource = 'remote';
      }
    }

    let res = runner(
      editor,
      buildEditorCommandArgs(['--install-extension', targetVsix, '--force'], profile)
    );

    if (!res.ok && !res.enoent && vsixSource === 'embedded') {
      try {
        const fallbackPath = path.join(ensureTempDir(), 'lit-nx-vscode-fallback.vsix');
        await downloadRemoteVsix(remoteUrl, fallbackPath);
        const retry = runner(
          editor,
          buildEditorCommandArgs(['--install-extension', fallbackPath, '--force'], profile)
        );
        if (retry.ok) {
          res = retry;
          vsixSource = 'remote';
        }
      } catch {
        // keep original error below
      }
    }

    if (res.enoent) {
      throw new CliError(
        `No se encontró el ejecutable "${editor}" en tu PATH. Instala el comando CLI de VS Code o especifica --editor <cmd>.`,
        { code: 'EDITOR_NOT_FOUND', exitCode: EXIT_ERROR }
      );
    }
    if (!res.ok) {
      throw new CliError(
        `Falló la instalación de la extensión con "${editor}": ${res.stderr || res.stdout || 'error desconocido'}`,
        { code: 'VSIX_INSTALL_FAILED', exitCode: EXIT_ERROR }
      );
    }

    writeVsCodeState({
      editor,
      profile: profile ?? undefined,
      extensionId: VSCODE_EXTENSION_ID,
      installedVersion: VSCODE_BUNDLED_VERSION,
      optedOut: false,
      updatedAt: new Date().toISOString(),
    });

    const profileNote = profile ? ` [perfil: ${profile}]` : '';
    return {
      editor,
      profile,
      extensionId: VSCODE_EXTENSION_ID,
      bundledVersion: VSCODE_BUNDLED_VERSION,
      vsixSource,
      message: `Extensión ${VSCODE_EXTENSION_ID}@${VSCODE_BUNDLED_VERSION} instalada/actualizada en ${editor}${profileNote} (${vsixSource}).`,
      output: res.stdout,
    };
  } finally {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

export function uninstallVsCodeExtension(opts: {
  editor?: string;
  profile?: string;
  runner?: EditorRunner;
} = {}): VsCodeActionResult {
  const runner = opts.runner ?? runEditor;
  const editor = resolveEditorCommand(opts.editor, runner);
  const profile = resolveVsCodeProfile(opts.profile);
  const res = runner(
    editor,
    buildEditorCommandArgs(['--uninstall-extension', VSCODE_EXTENSION_ID], profile)
  );
  if (res.enoent) {
    throw new CliError(`No se encontró el ejecutable "${editor}" en tu PATH.`, {
      code: 'EDITOR_NOT_FOUND',
      exitCode: EXIT_ERROR,
    });
  }
  if (!res.ok) {
    throw new CliError(
      `No se pudo desinstalar ${VSCODE_EXTENSION_ID} en "${editor}": ${res.stderr || res.stdout}`,
      { code: 'VSIX_UNINSTALL_FAILED', exitCode: EXIT_ERROR }
    );
  }

  writeVsCodeState({
    editor,
    profile: profile ?? undefined,
    extensionId: VSCODE_EXTENSION_ID,
    optedOut: true,
    updatedAt: new Date().toISOString(),
  });

  const profileNote = profile ? ` [perfil: ${profile}]` : '';
  return {
    editor,
    profile,
    extensionId: VSCODE_EXTENSION_ID,
    bundledVersion: VSCODE_BUNDLED_VERSION,
    vsixSource: 'embedded',
    message: `Extensión ${VSCODE_EXTENSION_ID} desinstalada de ${editor}${profileNote}.`,
    output: res.stdout,
  };
}

export async function ensureVsCodeExtensionInstalled(opts: {
  forceLiveCheck?: boolean;
  editor?: string;
  profile?: string;
  runner?: EditorRunner;
} = {}): Promise<EnsureVsCodeResult> {
  if (
    process.env.LIT_NX_NO_AUTO_VSCODE === '1' ||
    process.env.LIT_NX_NO_AUTO_VSCODE === 'true' ||
    Boolean(process.env.CI)
  ) {
    return { action: 'skipped' };
  }

  const profile = resolveVsCodeProfile(opts.profile);
  const state = readVsCodeState();
  const sameProfile = (state?.profile ?? null) === profile;
  if (state?.optedOut && sameProfile) {
    return { action: 'skipped', editor: state.editor, profile };
  }

  if (
    !opts.forceLiveCheck &&
    state &&
    sameProfile &&
    state.extensionId === VSCODE_EXTENSION_ID &&
    state.installedVersion === VSCODE_BUNDLED_VERSION
  ) {
    return { action: 'already-installed', editor: state.editor, profile };
  }

  const status = getVsCodeExtensionStatus(opts.editor, profile ?? undefined, opts.runner);
  if (!status.editorAvailable) {
    return { action: 'skipped', editor: status.editor, profile };
  }

  if (status.installed && !status.updateAvailable) {
    writeVsCodeState({
      editor: status.editor,
      profile: profile ?? undefined,
      extensionId: VSCODE_EXTENSION_ID,
      installedVersion: status.installedVersion ?? VSCODE_BUNDLED_VERSION,
      optedOut: false,
      updatedAt: new Date().toISOString(),
    });
    return { action: 'already-installed', editor: status.editor, profile };
  }

  try {
    const wasInstalled = status.installed;
    await installVsCodeExtension({
      editor: status.editor,
      profile: profile ?? undefined,
      runner: opts.runner,
    });
    const profileNote = profile ? ` [perfil: ${profile}]` : '';
    return {
      action: wasInstalled ? 'updated' : 'installed',
      editor: status.editor,
      profile,
      message: wasInstalled
        ? `Extensión VS Code actualizada a v${VSCODE_BUNDLED_VERSION} en ${status.editor}${profileNote}.`
        : `Extensión VS Code v${VSCODE_BUNDLED_VERSION} instalada automáticamente en ${status.editor}${profileNote}.`,
    };
  } catch (err) {
    return {
      action: 'failed',
      editor: status.editor,
      profile,
      message: (err as Error).message,
    };
  }
}

export async function selectAndInstallVsCodeExtension(options?: {
  editor?: string;
  vsixPath?: string;
  remote?: boolean;
  storagePath?: string;
  runner?: EditorRunner;
  prompt?: (question: string) => Promise<string>;
  output?: (line: string) => void;
  isTTY?: boolean;
}): Promise<SelectProfileInstallResult> {
  const runner = options?.runner ?? runEditor;
  const output = options?.output ?? ((line: string) => console.log(line));
  const isTTY = options?.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (!options?.prompt && !isTTY) {
    return {
      ok: false,
      results: [],
      message:
        'La selección interactiva requiere una terminal TTY. Usa lit-nx vscode install --profile "<nombre>" en entornos no interactivos.',
    };
  }

  let selectedEditor = options?.editor?.trim() || null;
  let availableEditors: string[] = [];

  if (!selectedEditor) {
    availableEditors = detectAvailableEditors(runner);
    if (availableEditors.length === 0) {
      return {
        ok: false,
        results: [],
        message: `No se detectó ningún editor compatible (${CANDIDATE_EDITORS.join(', ')}).`,
      };
    }
    if (availableEditors.length === 1) {
      selectedEditor = availableEditors[0];
    }
  }

  const rl = options?.prompt
    ? null
    : readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = options?.prompt ?? ((question: string) => rl!.question(question));

  try {
    if (!selectedEditor && availableEditors.length > 1) {
      output('\nEditores detectados:');
      availableEditors.forEach((ed, idx) => {
        output(`  ${idx + 1}. ${ed}`);
      });
      const edAnswer = (
        await ask(`\nSelecciona el editor [1-${availableEditors.length}] (Enter = ${availableEditors[0]}): `)
      ).trim();

      if (!edAnswer) {
        selectedEditor = availableEditors[0];
      } else if (/^\d+$/.test(edAnswer)) {
        const idx = Number(edAnswer) - 1;
        if (idx < 0 || idx >= availableEditors.length) {
          return { ok: false, results: [], message: `Opción de editor inválida: "${edAnswer}".` };
        }
        selectedEditor = availableEditors[idx];
      } else {
        selectedEditor = edAnswer;
      }
    }

    const editor = selectedEditor!;
    const profiles = listEditorProfiles({
      editor,
      storagePath: options?.storagePath,
      runner,
    });

    output(`\nEditor detectado: ${editor}`);
    if (profiles.length > 0) {
      output('Perfiles detectados:');
    } else {
      output('No se detectaron perfiles personalizados (puedes elegir Default o escribir uno manualmente):');
    }

    const menuItems: Array<{
      label: string;
      kind: 'default' | 'profile' | 'all' | 'custom';
      profileName?: string;
    }> = [
      { label: 'Default (perfil predeterminado)', kind: 'default' },
      ...profiles.map((p) => ({ label: p.name, kind: 'profile' as const, profileName: p.name })),
    ];

    if (profiles.length > 0) {
      menuItems.push({
        label: `Todos los perfiles (Default + ${profiles.length} personalizado${profiles.length === 1 ? '' : 's'})`,
        kind: 'all',
      });
    }
    menuItems.push({
      label: 'Escribir otro nombre de perfil manualmente...',
      kind: 'custom',
    });

    menuItems.forEach((item, idx) => {
      output(`  ${idx + 1}. ${item.label}`);
    });

    const rawAnswer = (
      await ask(`\n¿En qué perfil deseas instalar la extensión? [1-${menuItems.length}] (Enter = 1, "q" para cancelar): `)
    ).trim();

    if (/^(q|quit|cancel|salir)$/i.test(rawAnswer)) {
      return {
        ok: false,
        cancelled: true,
        editor,
        results: [],
        message: 'Instalación cancelada por el usuario.',
      };
    }

    let targets: Array<string | undefined> = [];

    if (!rawAnswer || /^default$/i.test(rawAnswer)) {
      targets = [undefined];
    } else if (/^\d+$/.test(rawAnswer)) {
      const idx = Number(rawAnswer) - 1;
      const chosen = menuItems[idx];
      if (!chosen) {
        return {
          ok: false,
          editor,
          results: [],
          message: `Opción inválida: "${rawAnswer}". Debe estar entre 1 y ${menuItems.length}.`,
        };
      }
      if (chosen.kind === 'default') {
        targets = [undefined];
      } else if (chosen.kind === 'profile') {
        targets = [chosen.profileName];
      } else if (chosen.kind === 'all') {
        targets = [undefined, ...profiles.map((p) => p.name)];
      } else {
        const manualName = (await ask('Escribe el nombre exacto del perfil de VS Code: ')).trim();
        if (!manualName) {
          return {
            ok: false,
            cancelled: true,
            editor,
            results: [],
            message: 'No se ingresó ningún nombre de perfil. Operación cancelada.',
          };
        }
        targets = [manualName];
      }
    } else {
      const matched = profiles.find((p) => p.name.toLowerCase() === rawAnswer.toLowerCase());
      targets = [matched ? matched.name : rawAnswer];
    }

    const results: VsCodeActionResult[] = [];
    for (const targetProfile of targets) {
      const res = await installVsCodeExtension({
        editor,
        profile: targetProfile ?? '',
        vsixPath: options?.vsixPath,
        remote: options?.remote,
        runner,
      });
      results.push(res);
    }

    return {
      ok: true,
      editor,
      results,
      message:
        results.length === 1
          ? results[0].message
          : `Extensión instalada en ${results.length} perfiles de ${editor}.`,
    };
  } catch (err) {
    return {
      ok: false,
      editor: selectedEditor ?? undefined,
      results: [],
      message: (err as Error).message,
    };
  } finally {
    rl?.close();
  }
}
