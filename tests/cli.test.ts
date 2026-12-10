import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceContext, saveWorkspaceConfig } from '../src/core/config.ts';
import { normalizeModuleFolderName, parseComponentSpec } from '../src/core/naming.ts';
import { scaffoldComponent, scaffoldModule, scaffoldProject } from '../src/core/scaffold.ts';
import { installSkills, loadSkillsCatalog } from '../src/core/skills.ts';

const tmpDirs: string[] = [];

function createTempDir(prefix = 'lit-nx-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

describe('naming helpers', () => {
  test('normalizes module folder names without duplicating prefix', () => {
    expect(normalizeModuleFolderName('login', 'page-')).toBe('page-login');
    expect(normalizeModuleFolderName('page-login', 'page-')).toBe('page-login');
    expect(normalizeModuleFolderName('UserAuth', 'module-')).toBe('module-user-auth');
    expect(normalizeModuleFolderName('admin', '')).toBe('admin');
  });

  test('parses component triplet names accurately', () => {
    const spec = parseComponentSpec('ui-login-card');
    expect(spec.tag).toBe('ui-login-card');
    expect(spec.prefix).toBe('ui');
    expect(spec.name).toBe('login-card');
    expect(spec.className).toBe('UiLoginCard');
    expect(spec.viewFile).toBe('ui-login-card.ts');
    expect(spec.logicFile).toBe('ui.login-card.ts');
    expect(spec.styleFile).toBe('ui-login-card.css');
    expect(spec.logicImportPath).toBe('./ui.login-card');
    expect(spec.styleImportPath).toBe('./ui-login-card.css?inline');
  });

  test('parses component triplet with explicit --prefix', () => {
    const spec = parseComponentSpec('card', 'ui');
    expect(spec.tag).toBe('ui-card');
    expect(spec.viewFile).toBe('ui-card.ts');
    expect(spec.logicFile).toBe('ui.card.ts');
    expect(spec.styleFile).toBe('ui-card.css');
  });

  test('rejects invalid custom element tag without hyphen', () => {
    expect(() => parseComponentSpec('button')).toThrow();
  });
});

describe('config resolution (optional nx-lit.json or package.json)', () => {
  test('works without config file and infers scope from root package.json', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'demo-mono', scope: '@acme', configIn: 'none' });
    const projectRoot = path.join(dir, 'demo-mono');

    const ctx = resolveWorkspaceContext(projectRoot);
    expect(ctx.inWorkspace).toBe(true);
    expect(ctx.workspaceRoot).toBe(projectRoot);
    expect(ctx.configSource).toBe('defaults');
    expect(ctx.config.scope).toBe('@acme');
  });

  test('reads embedded config from package.json["nx-lit"]', () => {
    const dir = createTempDir();
    scaffoldProject({
      cwd: dir,
      name: 'demo-pkg-cfg',
      scope: '@flotip',
      packagesDir: 'libs',
      configIn: 'package',
    });
    const projectRoot = path.join(dir, 'demo-pkg-cfg');

    const ctx = resolveWorkspaceContext(projectRoot);
    expect(ctx.configSource).toBe('package.json');
    expect(ctx.config.scope).toBe('@flotip');
    expect(ctx.config.packagesDir).toBe('libs');
  });

  test('prefers nx-lit.json over package.json when present', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'demo-file-cfg', scope: '@one', configIn: 'package' });
    const projectRoot = path.join(dir, 'demo-file-cfg');
    saveWorkspaceConfig(projectRoot, { scope: '@override', packagesDir: 'mods' }, 'file');

    const ctx = resolveWorkspaceContext(projectRoot);
    expect(ctx.configSource).toBe('nx-lit.json');
    expect(ctx.config.scope).toBe('@override');
    expect(ctx.config.packagesDir).toBe('mods');
  });
});

describe('scaffolding project, module, and component', () => {
  test('creates clean module skeleton with biome.json, tsconfig extends, src/index.ts, and triplet', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org', configIn: 'none' });
    const projectRoot = path.join(dir, 'ws');

    const ctx = resolveWorkspaceContext(projectRoot);
    const modRes = scaffoldModule({
      ctx,
      name: 'login',
      type: 'page',
      description: 'Login page',
    });

    expect(modRes.packageName).toBe('@org/page-login');
    expect(modRes.relativeModuleDir).toBe('packages/page-login');

    const modDir = modRes.moduleDir;
    expect(fs.existsSync(path.join(modDir, 'biome.json'))).toBe(true);
    expect(fs.existsSync(path.join(modDir, 'vite.config.ts'))).toBe(true);
    expect(fs.existsSync(path.join(modDir, 'src/index.ts'))).toBe(true);
    expect(fs.existsSync(path.join(modDir, 'src/page-login.ts'))).toBe(true);
    expect(fs.existsSync(path.join(modDir, 'src/page.login.ts'))).toBe(true);
    expect(fs.existsSync(path.join(modDir, 'src/page-login.css'))).toBe(true);

    // Must NOT contain legacy boilerplate
    expect(fs.existsSync(path.join(modDir, 'index.ts'))).toBe(false);
    expect(fs.existsSync(path.join(modDir, 'openapi'))).toBe(false);
    expect(fs.existsSync(path.join(modDir, 'orval.config.ts'))).toBe(false);
    expect(fs.existsSync(path.join(modDir, 'config'))).toBe(false);

    const tsconfig = JSON.parse(fs.readFileSync(path.join(modDir, 'tsconfig.json'), 'utf8'));
    expect(tsconfig.extends).toBe('../../tsconfig.base.json');

    const pkgJson = JSON.parse(fs.readFileSync(path.join(modDir, 'package.json'), 'utf8'));
    expect(pkgJson.main).toBe('./src/index.ts');
    expect(pkgJson.types).toBe('./src/index.ts');
    expect(pkgJson.scripts.dev).toBe('vite');
    expect(pkgJson.scripts.build).toBe('tsc && vite build');
  });

  test('scaffolds Lit component from inside a package and updates src/index.ts', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org' });
    const projectRoot = path.join(dir, 'ws');
    const modRes = scaffoldModule({
      ctx: resolveWorkspaceContext(projectRoot),
      name: 'auth',
      type: 'module',
    });

    // Simulate running `lit-nx component ui-form` inside packages/module-auth
    const innerCtx = resolveWorkspaceContext(modRes.moduleDir);
    expect(innerCtx.currentPackage?.name).toBe('@org/module-auth');

    const compRes = scaffoldComponent({ ctx: innerCtx, name: 'ui-form' });
    expect(fs.existsSync(path.join(modRes.moduleDir, 'src/ui-form.ts'))).toBe(true);
    expect(fs.existsSync(path.join(modRes.moduleDir, 'src/ui.form.ts'))).toBe(true);
    expect(fs.existsSync(path.join(modRes.moduleDir, 'src/ui-form.css'))).toBe(true);
    expect(compRes.exportedInIndex).toBe('packages/module-auth/src/index.ts');

    const indexContent = fs.readFileSync(path.join(modRes.moduleDir, 'src/index.ts'), 'utf8');
    expect(indexContent).toContain('export * from "./ui-form";');
  });
});

describe('docs/skills/skills.json catalog and offline installation', () => {
  test('loads bundled catalog offline and installs skills to targetDir', async () => {
    const dir = createTempDir();
    const ctx = resolveWorkspaceContext(dir);

    const loaded = await loadSkillsCatalog(ctx.config.skills, { offline: true });
    expect(loaded.catalog.skills.length).toBeGreaterThanOrEqual(3);
    expect(loaded.catalog.skills.some((s) => s.id === 'ui-design-basics')).toBe(true);

    const installed = await installSkills({
      baseDir: dir,
      config: ctx.config.skills,
      skillIds: ['ui-design-basics', 'lit-component-triplet'],
      offline: true,
    });

    expect(installed.installed).toHaveLength(2);
    expect(fs.existsSync(path.join(dir, '.agents/skills/ui-design-basics/SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.agents/skills/lit-component-triplet/SKILL.md'))).toBe(true);
  });
});

describe('CLI end-to-end non-TTY execution', () => {
  const cliEntry = path.resolve(import.meta.dir, '..', 'src', 'index.tsx');
  const testEnv = { ...process.env, LIT_NX_NO_AUTO_VSCODE: '1' };

  test('runs project, module, component, skills, and info commands with --json', () => {
    const dir = createTempDir();

    const projRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', dir, 'project', 'my-app', '--scope', '@demo', '--config-in', 'package', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(projRun.status).toBe(0);
    const projJson = JSON.parse(projRun.stdout);
    expect(projJson.ok).toBe(true);
    expect(projJson.project.scope).toBe('@demo');

    const projectRoot = path.join(dir, 'my-app');
    const modRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', projectRoot, 'module', 'home', '--type', 'page', '--description', 'Home page', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(modRun.status).toBe(0);
    const modJson = JSON.parse(modRun.stdout);
    expect(modJson.module.packageName).toBe('@demo/page-home');

    const compRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', path.join(projectRoot, 'packages/page-home'), 'component', 'hero', '--prefix', 'ui', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(compRun.status).toBe(0);
    const compJson = JSON.parse(compRun.stdout);
    expect(compJson.component.spec.tag).toBe('ui-hero');

    const infoRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', projectRoot, 'info', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(infoRun.status).toBe(0);
    const infoJson = JSON.parse(infoRun.stdout);
    expect(infoJson.context.packages).toHaveLength(1);
    expect(infoJson.context.configSource).toBe('package.json');
  });
});
