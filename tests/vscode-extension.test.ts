import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceContext } from '../src/core/config.ts';
import { scaffoldModule, scaffoldProject } from '../src/core/scaffold.ts';
import {
  buildEditorCommandArgs,
  ensureVsCodeExtensionInstalled,
  getEditorStoragePath,
  getVsCodeExtensionStatus,
  installVsCodeExtension,
  listEditorProfiles,
  resolveVsCodeProfile,
  selectAndInstallVsCodeExtension,
  uninstallVsCodeExtension,
  VSCODE_BUNDLED_VERSION,
  VSCODE_EXTENSION_ID,
  type EditorRunner,
} from '../src/core/vscode.ts';
import {
  buildWindowsCmdInvocation,
  needsWindowsCmdShell,
  quoteWindowsCmdArg,
  resolveLitNxCommand,
} from '../vscode-extension/src/cliRunner.ts';
import { addDependencyToPackageJson } from '../vscode-extension/src/dependencyLinker.ts';
import {
  classifyExplorerTarget,
  detectImportContext,
  detectPackageManager,
  evaluateAutoComponentFolder,
  extractImportedSpecifiers,
  findContainingPackage,
  getDependencyVersionSpec,
  hasDeclaredDependency,
  scanWorkspace,
} from '../vscode-extension/src/workspace.ts';

const tmpDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lit-nx-ext-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('VS Code extension import context detection', () => {
  test('matches ES import/export and dynamic import specifiers', () => {
    expect(detectImportContext(`import { Foo } from "@org/pa`)).toEqual({
      typed: '@org/pa',
      startCol: 21,
      quote: '"',
    });
    expect(detectImportContext(`import '@org/page`)).toEqual({
      typed: '@org/page',
      startCol: 8,
      quote: "'",
    });
    expect(detectImportContext(`export * from "@org/`)).toEqual({
      typed: '@org/',
      startCol: 15,
      quote: '"',
    });
    expect(detectImportContext(`const m = await import("@org/mod`)).toEqual({
      typed: '@org/mod',
      startCol: 24,
      quote: '"',
    });
    expect(detectImportContext(`const x = "@org/page-login`)).toBeNull();
  });

  test('extracts imported specifiers for QuickFix inspection', () => {
    const doc = [
      'import "@org/page-login";',
      'import { Auth } from "@org/module-auth";',
      'const y = await import("@org/api-users");',
    ].join('\n');

    const specs = extractImportedSpecifiers(doc);
    expect(specs.map((s) => s.specifier)).toEqual([
      '@org/page-login',
      '@org/module-auth',
      '@org/api-users',
    ]);
  });
});

describe('VS Code extension workspace graph & dependency linker', () => {
  test('adds missing dependency to consumer package.json and updates graph + cycles', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@acme' });
    const root = path.join(dir, 'mono');

    const login = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });
    const auth = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'auth',
      type: 'module',
    });

    const before = scanWorkspace(root);
    expect(before).not.toBeNull();
    expect(before!.packages).toHaveLength(2);
    expect(before!.cycles).toHaveLength(0);

    const loginPkgBefore = findContainingPackage(before!, path.join(login.moduleDir, 'src/index.ts'));
    expect(loginPkgBefore?.name).toBe('@acme/page-login');
    expect(hasDeclaredDependency(loginPkgBefore!, '@acme/module-auth')).toBe(false);

    // Link @acme/module-auth into @acme/page-login
    const pm = detectPackageManager(root);
    expect(pm).toBe('npm');
    const ver = getDependencyVersionSpec(pm);
    expect(ver).toBe('*');

    const res1 = addDependencyToPackageJson(login.moduleDir, '@acme/module-auth', ver);
    expect(res1.changed).toBe(true);
    // Calling again is idempotent
    const res2 = addDependencyToPackageJson(login.moduleDir, '@acme/module-auth', ver);
    expect(res2.changed).toBe(false);

    const after = scanWorkspace(root)!;
    const loginPkgAfter = after.packages.find((p) => p.name === '@acme/page-login')!;
    const authPkgAfter = after.packages.find((p) => p.name === '@acme/module-auth')!;
    expect(loginPkgAfter.internalDeps).toEqual(['@acme/module-auth']);
    expect(authPkgAfter.dependents).toEqual(['@acme/page-login']);
    expect(after.cycles).toHaveLength(0);

    // Create a circular dependency and verify cycle detection catches it
    addDependencyToPackageJson(auth.moduleDir, '@acme/page-login', ver);
    const cyclic = scanWorkspace(root)!;
    expect(cyclic.cycles.length).toBeGreaterThanOrEqual(1);
  });

  test('classifies explorer targets by hierarchy (module container vs package root vs component dir)', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@acme' });
    const root = path.join(dir, 'mono');
    const login = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });

    const idx = scanWorkspace(root)!;
    expect(classifyExplorerTarget(idx, root)).toMatchObject({
      kind: 'module-container',
      targetParentDir: 'packages',
    });
    expect(classifyExplorerTarget(idx, path.join(root, 'packages'))).toMatchObject({
      kind: 'module-container',
      targetParentDir: 'packages',
    });
    expect(classifyExplorerTarget(idx, path.join(root, 'apps'))).toMatchObject({
      kind: 'module-container',
      targetParentDir: 'apps',
    });
    expect(classifyExplorerTarget(idx, login.moduleDir)).toMatchObject({
      kind: 'package-root',
      componentDir: path.join(login.moduleDir, 'src'),
    });
    expect(classifyExplorerTarget(idx, path.join(login.moduleDir, 'src'))).toMatchObject({
      kind: 'component-dir',
      componentDir: path.join(login.moduleDir, 'src'),
    });
  });

  test('auto-scaffold folder evaluator accepts empty hyphenated folders inside <pkg>/src/ and rejects others', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@acme' });
    const root = path.join(dir, 'mono');
    const login = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });
    const idx = scanWorkspace(root)!;

    // Valid: empty hyphenated folder directly inside src/
    const validCard = path.join(login.moduleDir, 'src', 'ui-card');
    fs.mkdirSync(validCard, { recursive: true });
    expect(evaluateAutoComponentFolder(idx, validCard)).toMatchObject({
      eligible: true,
      tag: 'ui-card',
      targetDir: validCard,
    });

    // Valid: nested inside src/components/
    const validNested = path.join(login.moduleDir, 'src', 'components', 'page-header');
    fs.mkdirSync(validNested, { recursive: true });
    expect(evaluateAutoComponentFolder(idx, validNested)).toMatchObject({
      eligible: true,
      tag: 'page-header',
      targetDir: validNested,
    });

    // Reject: no hyphen (e.g. `components`, `utils`)
    const noHyphen = path.join(login.moduleDir, 'src', 'utils');
    fs.mkdirSync(noHyphen, { recursive: true });
    expect(evaluateAutoComponentFolder(idx, noHyphen)).toMatchObject({
      eligible: false,
      reason: 'invalid-tag',
    });

    // Reject: non-empty folder
    const nonEmpty = path.join(login.moduleDir, 'src', 'ui-existing');
    fs.mkdirSync(nonEmpty, { recursive: true });
    fs.writeFileSync(path.join(nonEmpty, 'note.txt'), 'hi', 'utf8');
    expect(evaluateAutoComponentFolder(idx, nonEmpty)).toMatchObject({
      eligible: false,
      reason: 'not-empty',
    });

    // Reject: hyphenated folder outside src/ (e.g. in package root or packages/)
    const outsideSrc = path.join(login.moduleDir, 'ui-outside');
    fs.mkdirSync(outsideSrc, { recursive: true });
    expect(evaluateAutoComponentFolder(idx, outsideSrc)).toMatchObject({
      eligible: false,
      reason: 'outside-src',
    });

    const inPackages = path.join(root, 'packages', 'ui-orphan');
    fs.mkdirSync(inPackages, { recursive: true });
    expect(evaluateAutoComponentFolder(idx, inPackages)).toMatchObject({
      eligible: false,
      reason: 'outside-package',
    });
  });
});

describe('CLI auto-install VS Code extension guardrails', () => {
  test('respects LIT_NX_NO_AUTO_VSCODE, optedOut state, and cached version fast-path', async () => {
    const dir = createTempDir();
    const stateFile = path.join(dir, 'vscode-state.json');
    const prevStateEnv = process.env.LIT_NX_VSCODE_STATE_PATH;
    const prevDisableEnv = process.env.LIT_NX_NO_AUTO_VSCODE;

    try {
      process.env.LIT_NX_VSCODE_STATE_PATH = stateFile;

      // 1. Env disable
      process.env.LIT_NX_NO_AUTO_VSCODE = '1';
      expect((await ensureVsCodeExtensionInstalled()).action).toBe('skipped');
      delete process.env.LIT_NX_NO_AUTO_VSCODE;

      // 2. Explicit opt-out respected (e.g. after `lit-nx vscode uninstall`)
      fs.writeFileSync(
        stateFile,
        JSON.stringify({
          editor: 'code',
          extensionId: VSCODE_EXTENSION_ID,
          optedOut: true,
          updatedAt: new Date().toISOString(),
        }),
        'utf8'
      );
      expect((await ensureVsCodeExtensionInstalled()).action).toBe('skipped');

      // 3. Cached current version fast-path avoids re-spawning editor
      fs.writeFileSync(
        stateFile,
        JSON.stringify({
          editor: 'code',
          extensionId: VSCODE_EXTENSION_ID,
          installedVersion: VSCODE_BUNDLED_VERSION,
          optedOut: false,
          updatedAt: new Date().toISOString(),
        }),
        'utf8'
      );
      expect((await ensureVsCodeExtensionInstalled()).action).toBe('already-installed');
    } finally {
      if (prevStateEnv === undefined) delete process.env.LIT_NX_VSCODE_STATE_PATH;
      else process.env.LIT_NX_VSCODE_STATE_PATH = prevStateEnv;
      if (prevDisableEnv === undefined) delete process.env.LIT_NX_NO_AUTO_VSCODE;
      else process.env.LIT_NX_NO_AUTO_VSCODE = prevDisableEnv;
    }
  });
});

describe('Windows CLI runner quoting & VSIX icon packaging', () => {
  test('detects when Windows cmd.exe wrapper is required', () => {
    expect(needsWindowsCmdShell('lit-nx.cmd', 'win32')).toBe(true);
    expect(needsWindowsCmdShell('C:\\Users\\Juan Perez\\proj\\node_modules\\.bin\\lit-nx.cmd', 'win32')).toBe(true);
    expect(needsWindowsCmdShell('npx.cmd', 'win32')).toBe(true);
    expect(needsWindowsCmdShell('npx', 'win32')).toBe(true);
    expect(needsWindowsCmdShell('script.BAT', 'win32')).toBe(true);
    expect(needsWindowsCmdShell('C:\\Users\\Juan Perez\\AppData\\Local\\lit-nx\\bin\\lit-nx.exe', 'win32')).toBe(false);
    expect(needsWindowsCmdShell('lit-nx.cmd', 'linux')).toBe(false);
  });

  test('quotes Windows arguments with spaces, trailing backslashes, quotes, and percent signs', () => {
    expect(quoteWindowsCmdArg('component')).toBe('component');
    expect(quoteWindowsCmdArg('--dir')).toBe('--dir');
    expect(quoteWindowsCmdArg('')).toBe('""');
    expect(
      quoteWindowsCmdArg('C:\\Users\\Juan Perez\\mi proyecto\\packages\\page-login\\src')
    ).toBe('"C:\\Users\\Juan Perez\\mi proyecto\\packages\\page-login\\src"');
    expect(quoteWindowsCmdArg('C:\\Users\\Juan Perez\\')).toBe('"C:\\Users\\Juan Perez\\\\"');
    expect(quoteWindowsCmdArg('Pantalla de acceso (v1 & v2)')).toBe(
      '"Pantalla de acceso (v1 & v2)"'
    );
    expect(quoteWindowsCmdArg('%TEMP%')).toBe('^%"TEMP"^%');
    expect(quoteWindowsCmdArg('100% listo')).toBe('"100"^%" listo"');
  });

  test('builds verbatim cmd.exe /d /s /c invocation preserving spaced paths and descriptions', () => {
    const cmd = 'C:\\Users\\Juan Perez\\mi app\\node_modules\\.bin\\lit-nx.cmd';
    const args = [
      'component',
      'ui-card',
      '--dir',
      'C:\\Users\\Juan Perez\\mi app\\packages\\page-login\\src',
      '--json',
    ];
    const inv = buildWindowsCmdInvocation(cmd, args, 'C:\\Windows\\System32\\cmd.exe');

    expect(inv.command).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(inv.windowsVerbatimArguments).toBe(true);
    expect(inv.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(inv.args[3]).toBe(
      '""C:\\Users\\Juan Perez\\mi app\\node_modules\\.bin\\lit-nx.cmd" component ui-card --dir "C:\\Users\\Juan Perez\\mi app\\packages\\page-login\\src" --json"'
    );
  });

  test('resolves local Windows .cmd shim inside workspace node_modules/.bin', () => {
    const dir = createTempDir();
    const binDir = path.join(dir, 'node_modules', '.bin');
    fs.mkdirSync(binDir, { recursive: true });
    const localCmd = path.join(binDir, 'lit-nx.cmd');
    fs.writeFileSync(localCmd, '@echo off\r\n', 'utf8');

    const resolved = resolveLitNxCommand('', dir, 'win32');
    expect(resolved).toEqual({ command: localCmd, prefixArgs: [] });
  });

  test('declares valid PNG extension icon and bundles it into dist/ and docs/ VSIX archives', () => {
    const repoRoot = path.resolve(import.meta.dir, '..');
    const extPkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'vscode-extension', 'package.json'), 'utf8')
    ) as { icon?: string; version: string };
    expect(extPkg.icon).toBe('media/icon.png');

    const iconBuf = fs.readFileSync(path.join(repoRoot, 'vscode-extension', 'media', 'icon.png'));
    expect(Array.from(iconBuf.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    for (const rel of ['dist/lit-nx-vscode.vsix', 'docs/lit-nx-vscode.vsix']) {
      const vsixPath = path.join(repoRoot, rel);
      expect(fs.existsSync(vsixPath)).toBe(true);
      const vsixBuf = fs.readFileSync(vsixPath);
      expect(vsixBuf.readUInt32LE(0)).toBe(0x04034b50);
      expect(vsixBuf.includes(Buffer.from('extension/media/icon.png'))).toBe(true);
    }
  });
});

describe('VS Code --profile propagation across CLI core & installer scripts', () => {
  test('buildEditorCommandArgs prepends --profile only when non-empty', () => {
    expect(buildEditorCommandArgs(['--list-extensions', '--show-versions'], 'mi-perfil')).toEqual([
      '--profile',
      'mi-perfil',
      '--list-extensions',
      '--show-versions',
    ]);
    expect(buildEditorCommandArgs(['--install-extension', '/tmp/a.vsix', '--force'], '  Trabajo Web  ')).toEqual([
      '--profile',
      'Trabajo Web',
      '--install-extension',
      '/tmp/a.vsix',
      '--force',
    ]);
    expect(buildEditorCommandArgs(['--uninstall-extension', VSCODE_EXTENSION_ID], '   ')).toEqual([
      '--uninstall-extension',
      VSCODE_EXTENSION_ID,
    ]);
    expect(buildEditorCommandArgs(['--list-extensions'], null)).toEqual(['--list-extensions']);
  });

  test('propagates --profile to --list-extensions, --install-extension, --uninstall-extension, and auto-install', async () => {
    const dir = createTempDir();
    const stateFile = path.join(dir, 'vscode-state.json');
    const prevStateEnv = process.env.LIT_NX_VSCODE_STATE_PATH;
    const prevProfileEnv = process.env.LIT_NX_VSCODE_PROFILE;
    const prevDisableEnv = process.env.LIT_NX_NO_AUTO_VSCODE;

    const calls: Array<{ editor: string; args: string[] }> = [];
    const fakeRunner: EditorRunner = (editor, args) => {
      calls.push({ editor, args });
      if (args.includes('--list-extensions')) {
        return {
          ok: true,
          enoent: false,
          stdout: `${VSCODE_EXTENSION_ID}@0.4.0\n`,
          stderr: '',
          exitCode: 0,
        };
      }
      return { ok: true, enoent: false, stdout: 'ok', stderr: '', exitCode: 0 };
    };

    try {
      process.env.LIT_NX_VSCODE_STATE_PATH = stateFile;
      delete process.env.LIT_NX_NO_AUTO_VSCODE;
      delete process.env.LIT_NX_VSCODE_PROFILE;

      // 1. status with explicit profile
      const st = getVsCodeExtensionStatus('code-insiders', 'mi-perfil', fakeRunner);
      expect(st.editor).toBe('code-insiders');
      expect(st.profile).toBe('mi-perfil');
      expect(st.installed).toBe(true);
      expect(calls.at(-1)).toEqual({
        editor: 'code-insiders',
        args: ['--profile', 'mi-perfil', '--list-extensions', '--show-versions'],
      });

      // 2. install with explicit profile
      const installRes = await installVsCodeExtension({
        editor: 'code',
        profile: 'Trabajo Web',
        runner: fakeRunner,
      });
      expect(installRes.profile).toBe('Trabajo Web');
      expect(installRes.message).toContain('[perfil: Trabajo Web]');
      const installCall = calls.at(-1)!;
      expect(installCall.editor).toBe('code');
      expect(installCall.args.slice(0, 3)).toEqual(['--profile', 'Trabajo Web', '--install-extension']);
      expect(installCall.args.at(-1)).toBe('--force');

      // 3. uninstall with explicit profile
      const uninstallRes = uninstallVsCodeExtension({
        editor: 'cursor',
        profile: 'mi-perfil',
        runner: fakeRunner,
      });
      expect(uninstallRes.profile).toBe('mi-perfil');
      expect(calls.at(-1)).toEqual({
        editor: 'cursor',
        args: ['--profile', 'mi-perfil', '--uninstall-extension', VSCODE_EXTENSION_ID],
      });

      // 4. ensureVsCodeExtensionInstalled propagates LIT_NX_VSCODE_PROFILE env var
      fs.rmSync(stateFile, { force: true });
      process.env.LIT_NX_VSCODE_PROFILE = 'Perfil Env';
      expect(resolveVsCodeProfile()).toBe('Perfil Env');
      const ensureRes = await ensureVsCodeExtensionInstalled({
        editor: 'code',
        forceLiveCheck: true,
        runner: fakeRunner,
      });
      expect(ensureRes.action).toBe('updated');
      expect(ensureRes.profile).toBe('Perfil Env');
      const lastTwo = calls.slice(-2);
      expect(lastTwo[0]).toEqual({
        editor: 'code',
        args: ['--profile', 'Perfil Env', '--list-extensions', '--show-versions'],
      });
      expect(lastTwo[1].args.slice(0, 3)).toEqual([
        '--profile',
        'Perfil Env',
        '--install-extension',
      ]);
    } finally {
      if (prevStateEnv === undefined) delete process.env.LIT_NX_VSCODE_STATE_PATH;
      else process.env.LIT_NX_VSCODE_STATE_PATH = prevStateEnv;
      if (prevProfileEnv === undefined) delete process.env.LIT_NX_VSCODE_PROFILE;
      else process.env.LIT_NX_VSCODE_PROFILE = prevProfileEnv;
      if (prevDisableEnv === undefined) delete process.env.LIT_NX_NO_AUTO_VSCODE;
      else process.env.LIT_NX_NO_AUTO_VSCODE = prevDisableEnv;
    }
  });

  test('PowerShell installers alias -Profile to $EditorProfile, have UTF-8 BOM, and avoid irm | iex', () => {
    const repoRoot = path.resolve(import.meta.dir, '..');
    for (const rel of ['docs/install.ps1', 'docs/install-vscode.ps1']) {
      const content = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      expect(content).toContain("[Alias('Profile')]");
      expect(content).toContain('[string]$EditorProfile');
      expect(content).not.toMatch(/\$Profile\b/);
    }

    const ps1Buf = fs.readFileSync(path.join(repoRoot, 'docs', 'install-vscode.ps1'));
    expect(Array.from(ps1Buf.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(ps1Buf.toString('utf8')).not.toMatch(/irm\s+.*\|\s*iex/i);
  });

  test('listEditorProfiles deduplicates storage.json and selectAndInstallVsCodeExtension covers single, all, manual, and cancel', async () => {
    const dir = createTempDir();
    const stateFile = path.join(dir, 'vscode-state.json');
    const storagePath = path.join(dir, 'storage.json');
    const prevStateEnv = process.env.LIT_NX_VSCODE_STATE_PATH;
    process.env.LIT_NX_VSCODE_STATE_PATH = stateFile;

    try {
      fs.writeFileSync(
        storagePath,
        JSON.stringify({
          userDataProfiles: [
            { location: 'aaa', name: 'navi-flotip' },
            { location: 'bbb', name: 'DevToolsCli' },
            { location: 'dup', name: 'NAVI-FLOTIP' },
          ],
        }),
        'utf8'
      );

      expect(listEditorProfiles({ storagePath }).map((p) => p.name)).toEqual([
        'navi-flotip',
        'DevToolsCli',
      ]);
      expect(
        getEditorStoragePath('code', {
          platform: 'win32',
          homedir: 'C:\\Users\\dev',
          env: { APPDATA: 'C:\\Users\\dev\\AppData\\Roaming' },
        })
      ).toContain('Code');
      expect(
        getEditorStoragePath('cursor', { platform: 'darwin', homedir: '/Users/dev', env: {} })
      ).toContain('Library/Application Support/Cursor');

      const installCalls: Array<[string, ...string[]]> = [];
      const mockRunner: EditorRunner = (editor, args) => {
        if (editor !== 'code') {
          return { ok: false, enoent: true, stdout: '', stderr: '', exitCode: 127 };
        }
        if (args[0] === '--version') {
          return { ok: true, enoent: false, stdout: '1.99.0', stderr: '', exitCode: 0 };
        }
        if (args.includes('--list-extensions')) {
          return { ok: true, enoent: false, stdout: '', stderr: '', exitCode: 0 };
        }
        if (args.includes('--install-extension')) {
          installCalls.push([editor, ...args]);
          return { ok: true, enoent: false, stdout: 'installed', stderr: '', exitCode: 0 };
        }
        return { ok: false, enoent: false, stdout: '', stderr: '', exitCode: 1 };
      };

      // 1. Choose option 2 -> navi-flotip
      const single = await selectAndInstallVsCodeExtension({
        storagePath,
        runner: mockRunner,
        prompt: async () => '2',
        output: () => {},
      });
      expect(single.ok).toBe(true);
      expect(single.results).toHaveLength(1);
      expect(single.results[0].profile).toBe('navi-flotip');

      // 2. Choose option 4 -> All profiles (Default + 2 custom)
      installCalls.length = 0;
      const all = await selectAndInstallVsCodeExtension({
        storagePath,
        runner: mockRunner,
        prompt: async () => '4',
        output: () => {},
      });
      expect(all.ok).toBe(true);
      expect(all.results).toHaveLength(3);
      expect(installCalls).toHaveLength(3);
      expect(installCalls.some((c) => c[1] === '--install-extension')).toBe(true);
      expect(installCalls.some((c) => c[1] === '--profile' && c[2] === 'navi-flotip')).toBe(true);
      expect(installCalls.some((c) => c[1] === '--profile' && c[2] === 'DevToolsCli')).toBe(true);

      // 3. Choose option 5 -> manual profile
      const answers = ['5', 'perfil-manual'];
      const manual = await selectAndInstallVsCodeExtension({
        storagePath,
        runner: mockRunner,
        prompt: async () => answers.shift() ?? '',
        output: () => {},
      });
      expect(manual.ok).toBe(true);
      expect(manual.results[0].profile).toBe('perfil-manual');

      // 4. Cancel with q
      const cancelled = await selectAndInstallVsCodeExtension({
        storagePath,
        runner: mockRunner,
        prompt: async () => 'q',
        output: () => {},
      });
      expect(cancelled.ok).toBe(false);
      expect(cancelled.cancelled).toBe(true);
    } finally {
      if (prevStateEnv === undefined) delete process.env.LIT_NX_VSCODE_STATE_PATH;
      else process.env.LIT_NX_VSCODE_STATE_PATH = prevStateEnv;
    }
  });

  test('install-vscode.sh passes bash -n and handles offline profile selection E2E', () => {
    if (process.platform === 'win32') return;
    const repoRoot = path.resolve(import.meta.dir, '..');
    const scriptPath = path.join(repoRoot, 'docs', 'install-vscode.sh');
    const vsixPath = path.join(repoRoot, 'docs', 'lit-nx-vscode.vsix');

    const syntax = Bun.spawnSync(['bash', '-n', scriptPath]);
    expect(syntax.exitCode).toBe(0);

    const dir = createTempDir();
    const binDir = path.join(dir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const logFile = path.join(dir, 'editor-calls.log');
    const fakeCode = path.join(binDir, 'code');
    fs.writeFileSync(fakeCode, `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${logFile}"\nexit 0\n`, 'utf8');
    fs.chmodSync(fakeCode, 0o755);

    const storagePath = path.join(dir, 'storage.json');
    fs.writeFileSync(
      storagePath,
      JSON.stringify({
        userDataProfiles: [
          { location: 'aaa', name: 'navi-flotip' },
          { location: 'bbb', name: 'DevToolsCli' },
        ],
      }),
      'utf8'
    );

    const baseEnv: Record<string, string> = {
      ...(process.env as Record<string, string>),
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      LIT_NX_EDITOR: 'code',
      LIT_NX_STORAGE_PATH: storagePath,
      LIT_NX_VSIX_PATH: vsixPath,
      LIT_NX_PROMPT_STDIN: '1',
      CI: '',
    };

    // 1. Pick profile 2
    const pickOne = Bun.spawnSync(['bash', scriptPath], { stdin: Buffer.from('2\n'), env: baseEnv });
    expect(pickOne.exitCode).toBe(0);
    const calls1 = fs.readFileSync(logFile, 'utf8').trim().split('\n');
    expect(calls1).toHaveLength(1);
    expect(calls1[0]).toMatch(/^--profile navi-flotip --install-extension .+ --force$/);

    // 2. Pick All (4)
    fs.writeFileSync(logFile, '', 'utf8');
    const pickAll = Bun.spawnSync(['bash', scriptPath], { stdin: Buffer.from('4\n'), env: baseEnv });
    expect(pickAll.exitCode).toBe(0);
    const calls2 = fs.readFileSync(logFile, 'utf8').trim().split('\n');
    expect(calls2).toHaveLength(3);
    expect(calls2[0]).toMatch(/^--install-extension .+ --force$/);
    expect(calls2[1]).toMatch(/^--profile navi-flotip --install-extension .+ --force$/);
    expect(calls2[2]).toMatch(/^--profile DevToolsCli --install-extension .+ --force$/);

    // 3. Manual (5)
    fs.writeFileSync(logFile, '', 'utf8');
    const pickManual = Bun.spawnSync(['bash', scriptPath], {
      stdin: Buffer.from('5\nperfil-manual\n'),
      env: baseEnv,
    });
    expect(pickManual.exitCode).toBe(0);
    const calls3 = fs.readFileSync(logFile, 'utf8').trim().split('\n');
    expect(calls3).toHaveLength(1);
    expect(calls3[0]).toMatch(/^--profile perfil-manual --install-extension .+ --force$/);

    // 4. Cancel (q)
    fs.writeFileSync(logFile, '', 'utf8');
    const cancelled = Bun.spawnSync(['bash', scriptPath], { stdin: Buffer.from('q\n'), env: baseEnv });
    expect(cancelled.exitCode).toBe(0);
    expect(fs.readFileSync(logFile, 'utf8').trim()).toBe('');
  });
});
