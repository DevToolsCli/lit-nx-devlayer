import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceContext } from '../src/core/config.ts';
import { scaffoldModule, scaffoldProject } from '../src/core/scaffold.ts';
import {
  initViteTemplate,
  inspectViteTemplateSync,
  syncViteTemplate,
} from '../src/core/viteTemplate.ts';
import { scanWorkspace } from '../vscode-extension/src/workspace.ts';

const tmpDirs: string[] = [];

function createTempDir(prefix = 'lit-nx-vt-test-'): string {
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

const SAMPLE_TEMPLATE = `import { viteMockApi } from "@dev_tools_cli/vite-mock-api";
import { viteWebLog } from "@dev_tools_cli/vite-web-log";
import { defineConfig } from "vite";

export default defineConfig({
\tplugins: [viteWebLog(), viteMockApi()],
\tserver: { allowedHosts: true },
\tpreview: { allowedHosts: true },
});
`;

describe('vite.template.ts scaffolding and synchronization', () => {
  test('uses normal vite.config.ts when vite.template.ts does not exist, and copies template when present', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org' });
    const root = path.join(dir, 'ws');

    // Without vite.template.ts -> default
    const normalMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'plain',
      type: 'page',
      mode: 'internal',
    });
    expect(normalMod.viteConfigSource).toBe('default');
    expect(fs.readFileSync(path.join(normalMod.moduleDir, 'vite.config.ts'), 'utf8')).not.toContain(
      'viteWebLog'
    );

    // Add vite.template.ts at workspace root
    fs.writeFileSync(path.join(root, 'vite.template.ts'), SAMPLE_TEMPLATE, 'utf8');

    // New internal module copies template verbatim
    const templatedInt = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
      mode: 'internal',
    });
    expect(templatedInt.viteConfigSource).toBe('template');
    expect(fs.readFileSync(path.join(templatedInt.moduleDir, 'vite.config.ts'), 'utf8')).toBe(
      SAMPLE_TEMPLATE
    );

    // New external module copies template AND injects build.lib preserving plugins
    const templatedExt = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'ui-kit',
      type: 'component',
      mode: 'external',
    });
    expect(templatedExt.viteConfigSource).toBe('template');
    const extVite = fs.readFileSync(path.join(templatedExt.moduleDir, 'vite.config.ts'), 'utf8');
    expect(extVite).toContain('viteWebLog()');
    expect(extVite).toContain('viteMockApi()');
    expect(extVite).toContain('build: {');
    expect(extVite).toContain('lib: {');
  });

  test('syncViteTemplate updates packages/* preserving external build.lib and skipping apps/*', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org' });
    const root = path.join(dir, 'ws');

    const intMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
      mode: 'internal',
    });
    const extMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'shared-ui',
      type: 'component',
      mode: 'external',
    });
    const shellApp = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'shell',
      type: 'custom',
      targetDir: 'apps',
      mode: 'internal',
    });
    const customShellVite = '// custom shell vite config\nexport default {};\n';
    fs.writeFileSync(path.join(shellApp.moduleDir, 'vite.config.ts'), customShellVite, 'utf8');

    // Create vite.template.ts
    fs.writeFileSync(path.join(root, 'vite.template.ts'), SAMPLE_TEMPLATE, 'utf8');

    const reportBefore = inspectViteTemplateSync(resolveWorkspaceContext(root));
    expect(reportBefore.templateExists).toBe(true);
    expect(reportBefore.packages).toHaveLength(2); // apps/shell excluded by default
    expect(reportBefore.outdatedCount).toBe(2);

    // VS Code scanner sees viteTemplateExists and outdatedCount
    const vsIdx = scanWorkspace(root)!;
    expect(vsIdx.viteTemplateExists).toBe(true);
    expect(vsIdx.viteTemplateOutdatedCount).toBe(2);

    const synced = syncViteTemplate({ ctx: resolveWorkspaceContext(root) });
    expect(synced.updatedCount).toBe(2);
    expect(synced.skippedCount).toBe(0);

    // Internal module matches template
    expect(fs.readFileSync(path.join(intMod.moduleDir, 'vite.config.ts'), 'utf8')).toBe(
      SAMPLE_TEMPLATE
    );
    // External module has template plugins + build.lib
    const extViteAfter = fs.readFileSync(path.join(extMod.moduleDir, 'vite.config.ts'), 'utf8');
    expect(extViteAfter).toContain('viteWebLog()');
    expect(extViteAfter).toContain('lib: {');
    // apps/shell untouched!
    expect(fs.readFileSync(path.join(shellApp.moduleDir, 'vite.config.ts'), 'utf8')).toBe(
      customShellVite
    );

    const reportAfter = inspectViteTemplateSync(resolveWorkspaceContext(root));
    expect(reportAfter.outdatedCount).toBe(0);
    expect(reportAfter.syncedCount).toBe(2);
  });

  test('initViteTemplate --from extracts template from an existing module (stripping build.lib if external)', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org' });
    const root = path.join(dir, 'ws');

    const extMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'ui',
      type: 'component',
      mode: 'external',
    });
    fs.writeFileSync(
      path.join(extMod.moduleDir, 'vite.config.ts'),
      `import { fileURLToPath } from "node:url";\n${SAMPLE_TEMPLATE.replace(
        'plugins:',
        'build: {\n\t\tlib: { entry: fileURLToPath(new URL("./src/index.ts", import.meta.url)) },\n\t},\n\tplugins:'
      )}`,
      'utf8'
    );

    const res = initViteTemplate({
      ctx: resolveWorkspaceContext(root),
      fromPackage: 'component-ui',
    });
    expect(res.action).toBe('created');
    expect(res.sourcePackage).toBe('@org/component-ui');

    const tpl = fs.readFileSync(path.join(root, 'vite.template.ts'), 'utf8');
    expect(tpl).toContain('viteWebLog()');
    expect(tpl).not.toContain('lib: {');
  });
});

describe('CLI E2E: lit-nx vite-template init / status / sync --json', () => {
  const cliEntry = path.resolve(import.meta.dir, '..', 'src', 'index.tsx');
  const testEnv = { ...process.env, LIT_NX_NO_AUTO_VSCODE: '1' };

  test('runs vite-template init, module copy, and sync end-to-end', () => {
    const dir = createTempDir();
    spawnSync('bun', ['run', cliEntry, '--cwd', dir, 'project', 'mono', '--scope', '@demo', '--json'], {
      encoding: 'utf8',
      env: testEnv,
    });
    const root = path.join(dir, 'mono');

    spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'module', 'home', '--type', 'page', '--json'],
      { encoding: 'utf8', env: testEnv }
    );

    const initRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'vite-template', 'init', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(initRun.status).toBe(0);
    expect(JSON.parse(initRun.stdout).template.action).toBe('created');

    // Modify vite.template.ts and sync
    fs.writeFileSync(path.join(root, 'vite.template.ts'), SAMPLE_TEMPLATE, 'utf8');

    const syncRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'vite-template', 'sync', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(syncRun.status).toBe(0);
    const syncJson = JSON.parse(syncRun.stdout);
    expect(syncJson.sync.updatedCount).toBe(1);
    expect(fs.readFileSync(path.join(root, 'packages/page-home/vite.config.ts'), 'utf8')).toBe(
      SAMPLE_TEMPLATE
    );
  });
});
