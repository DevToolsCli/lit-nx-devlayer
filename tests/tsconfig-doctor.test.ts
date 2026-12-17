import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceContext } from '../src/core/config.ts';
import { scaffoldModule, scaffoldProject } from '../src/core/scaffold.ts';
import {
  convertPackageMode,
  diagnoseWorkspace,
  fixWorkspaceConfig,
  stripJsonComments,
  transformViteConfigForMode,
} from '../src/core/tsconfigDoctor.ts';
import { scanWorkspace } from '../vscode-extension/src/workspace.ts';

const tmpDirs: string[] = [];

function createTempDir(prefix = 'lit-nx-doctor-test-'): string {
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

describe('JSONC stripping for tsconfig parsing', () => {
  test('strips // and /* */ comments and trailing commas without corrupting URLs', () => {
    const raw = `{
      // leading comment
      "$schema": "https://json.schemastore.org/tsconfig",
      /* block comment */
      "compilerOptions": {
        "noEmit": true, // inline comment
      },
    }`;
    const parsed = JSON.parse(stripJsonComments(raw));
    expect(parsed.$schema).toBe('https://json.schemastore.org/tsconfig');
    expect(parsed.compilerOptions.noEmit).toBe(true);
  });
});

describe('internal & external module scaffolding + clean Lit tsconfig.base.json', () => {
  test('new project with both internal and external modules has zero doctor issues', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'clean-ws', scope: '@acme' });
    const root = path.join(dir, 'clean-ws');

    const internalMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
      mode: 'internal',
    });
    const externalMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'design-system',
      type: 'component',
      mode: 'external',
    });

    expect(internalMod.mode).toBe('internal');
    expect(internalMod.warnings).toHaveLength(0);
    expect(fs.existsSync(path.join(internalMod.moduleDir, 'tsconfig.lib.json'))).toBe(false);

    expect(externalMod.mode).toBe('external');
    expect(externalMod.warnings).toHaveLength(0);
    expect(fs.existsSync(path.join(externalMod.moduleDir, 'tsconfig.lib.json'))).toBe(true);

    const extPkg = JSON.parse(
      fs.readFileSync(path.join(externalMod.moduleDir, 'package.json'), 'utf8')
    );
    expect(extPkg.private).toBe(false);
    expect(extPkg.main).toBe('./dist/index.js');
    expect(extPkg.types).toBe('./dist/index.d.ts');
    expect(extPkg.exports['.']['@acme/source']).toBe('./src/index.ts');
    expect(extPkg.peerDependencies.lit).toBe('^3.0.0');
    expect(extPkg.scripts.build).toBe('vite build && tsc -p tsconfig.lib.json');

    const ctx = resolveWorkspaceContext(root);
    const diag = diagnoseWorkspace(ctx);
    expect(diag.baseHasLitDefaults).toBe(true);
    expect(diag.errorCount).toBe(0);
    expect(diag.warningCount).toBe(0);
    expect(diag.packages.find((p) => p.folderName === 'page-login')?.status).toBe('internal');
    expect(diag.packages.find((p) => p.folderName === 'component-design-system')?.status).toBe(
      'external'
    );

    // VS Code workspace scanner agrees 100%
    const vsIdx = scanWorkspace(root)!;
    expect(vsIdx.configIssues).toHaveLength(0);
    expect(vsIdx.packages.find((p) => p.folderName === 'page-login')?.mode).toBe('internal');
    expect(vsIdx.packages.find((p) => p.folderName === 'component-design-system')?.mode).toBe(
      'external'
    );
  });
});

describe('legacy Nx tsconfig.base.json incongruence detection & fix strategies', () => {
  function createLegacyNxWorkspace(): { root: string; loginDir: string } {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'legacy-ws', scope: '@org' });
    const root = path.join(dir, 'legacy-ws');

    // Simulate legacy Nx tsconfig.base.json with composite + declarationMap + emitDeclarationOnly
    fs.writeFileSync(
      path.join(root, 'tsconfig.base.json'),
      JSON.stringify(
        {
          compilerOptions: {
            composite: true,
            declarationMap: true,
            emitDeclarationOnly: true,
            module: 'nodenext',
            moduleResolution: 'nodenext',
            lib: ['es2022'],
            target: 'es2022',
            strict: true,
            customConditions: ['@org/source'],
          },
        },
        null,
        2
      )
    );

    const mod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
      mode: 'internal',
    });

    // Simulate old bug where module tsconfig omitted declarationMap: false -> TS5069
    fs.writeFileSync(
      path.join(mod.moduleDir, 'tsconfig.json'),
      JSON.stringify(
        {
          extends: '../../tsconfig.base.json',
          compilerOptions: {
            target: 'ES2023',
            experimentalDecorators: true,
            useDefineForClassFields: false,
            module: 'ESNext',
            moduleResolution: 'bundler',
            lib: ['ES2023', 'DOM', 'DOM.Iterable'],
            types: ['vite/client'],
            noEmit: true,
            emitDeclarationOnly: false,
            composite: false,
          },
          include: ['src'],
        },
        null,
        2
      )
    );

    return { root, loginDir: mod.moduleDir };
  }

  test('detects TS5069 declarationMap conflict and base emit conflict, and fixes with standardize-base', () => {
    const { root } = createLegacyNxWorkspace();
    const diag = diagnoseWorkspace(resolveWorkspaceContext(root));

    expect(diag.errorCount).toBeGreaterThanOrEqual(2);
    expect(diag.issues.some((i) => i.code === 'BASE_EMIT_FLAGS_CONFLICT')).toBe(true);
    expect(diag.issues.some((i) => i.code === 'PKG_DECLARATION_MAP_CONFLICT')).toBe(true);

    // VS Code scanner also detects the exact same conflicts
    const vsBefore = scanWorkspace(root)!;
    expect(vsBefore.configIssues.some((i) => i.code === 'BASE_EMIT_FLAGS_CONFLICT')).toBe(true);
    expect(vsBefore.configIssues.some((i) => i.code === 'PKG_DECLARATION_MAP_CONFLICT')).toBe(true);
    expect(vsBefore.packages[0].mode).toBe('incongruent');

    const fixed = fixWorkspaceConfig({
      ctx: resolveWorkspaceContext(root),
      strategy: 'standardize-base',
    });
    expect(fixed.afterErrors).toBe(0);
    expect(fixed.afterWarnings).toBe(0);

    const baseJson = JSON.parse(fs.readFileSync(path.join(root, 'tsconfig.base.json'), 'utf8'));
    expect(baseJson.compilerOptions.composite).toBeUndefined();
    expect(baseJson.compilerOptions.declarationMap).toBeUndefined();
    expect(baseJson.compilerOptions.emitDeclarationOnly).toBeUndefined();
    expect(baseJson.compilerOptions.experimentalDecorators).toBe(true);
    expect(baseJson.compilerOptions.moduleResolution).toBe('bundler');
  });

  test('override-packages strategy resolves package errors without modifying tsconfig.base.json', () => {
    const { root, loginDir } = createLegacyNxWorkspace();
    const baseBefore = fs.readFileSync(path.join(root, 'tsconfig.base.json'), 'utf8');

    const fixed = fixWorkspaceConfig({
      ctx: resolveWorkspaceContext(root),
      strategy: 'override-packages',
    });

    // Root tsconfig.base.json untouched
    expect(fs.readFileSync(path.join(root, 'tsconfig.base.json'), 'utf8')).toBe(baseBefore);

    // Package tsconfig now explicitly disables declarationMap & declaration -> zero package errors
    const pkgTsconfig = JSON.parse(fs.readFileSync(path.join(loginDir, 'tsconfig.json'), 'utf8'));
    expect(pkgTsconfig.compilerOptions.declarationMap).toBe(false);
    expect(pkgTsconfig.compilerOptions.declaration).toBe(false);
    expect(pkgTsconfig.compilerOptions.composite).toBe(false);
    expect(pkgTsconfig.compilerOptions.emitDeclarationOnly).toBe(false);
    expect(pkgTsconfig.compilerOptions.noEmit).toBe(true);

    expect(
      fixed.remainingIssues.filter((i) => i.scope === 'package' && i.severity === 'error')
    ).toHaveLength(0);
  });
});

describe('package mode conversion (internal <-> external) preserving custom Vite plugins', () => {
  const realWorldViteConfig = `import { autoOpenApi } from "@dev_tools_cli/auto-openapi/vite";
import { demoApiVite } from "@dev_tools_cli/demo-api-vite";
import { viteMockApi } from "@dev_tools_cli/vite-mock-api";
import { viteWebLog } from "@dev_tools_cli/vite-web-log";
import { defineConfig } from "vite";

export default defineConfig({
\tplugins: [
\t\tviteWebLog(),
\t\tautoOpenApi({ alias: "@api" }),
\t\tviteMockApi(),
\t\tdemoApiVite({
\t\t\ttarget: "http://100.64.0.13:8080",
\t\t\torg: "navi-flotip",
\t\t\tprefix: "/proxy",
\t\t}),
\t],
\tserver: { allowedHosts: true },
\tpreview: { allowedHosts: true },
});
`;

  test('round-trips vite.config.ts between internal and external preserving all plugins', () => {
    const ext = transformViteConfigForMode(realWorldViteConfig, 'external');
    expect(ext).toContain('import { fileURLToPath } from "node:url";');
    expect(ext).toContain('build: {');
    expect(ext).toContain('lib: {');
    expect(ext).toContain('viteWebLog()');
    expect(ext).toContain('autoOpenApi({ alias: "@api" })');
    expect(ext).toContain('demoApiVite(');

    const backToInternal = transformViteConfigForMode(ext, 'internal');
    expect(backToInternal).not.toContain('lib: {');
    expect(backToInternal).not.toContain('fileURLToPath');
    expect(backToInternal).toContain('viteWebLog()');
    expect(backToInternal).toContain('autoOpenApi({ alias: "@api" })');
    expect(backToInternal).toContain('demoApiVite(');
    expect(backToInternal).toContain('server: { allowedHosts: true }');
  });

  test('converts an internal module to external and back via convertPackageMode', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'conv-ws', scope: '@flotip' });
    const root = path.join(dir, 'conv-ws');
    const mod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
      mode: 'internal',
    });

    // Put real-world custom plugins in vite.config.ts
    fs.writeFileSync(path.join(mod.moduleDir, 'vite.config.ts'), realWorldViteConfig, 'utf8');

    // Convert to external
    const toExt = convertPackageMode({
      ctx: resolveWorkspaceContext(root),
      packageSelector: 'page-login',
      targetMode: 'external',
    });
    expect(toExt.previousMode).toBe('internal');
    expect(toExt.targetMode).toBe('external');
    expect(fs.existsSync(path.join(mod.moduleDir, 'tsconfig.lib.json'))).toBe(true);

    const extVite = fs.readFileSync(path.join(mod.moduleDir, 'vite.config.ts'), 'utf8');
    expect(extVite).toContain('viteWebLog()');
    expect(extVite).toContain('lib: {');

    const diagExt = diagnoseWorkspace(resolveWorkspaceContext(root));
    expect(diagExt.errorCount).toBe(0);
    expect(diagExt.warningCount).toBe(0);
    expect(diagExt.packages[0].status).toBe('external');

    // Convert back to internal
    const toInt = convertPackageMode({
      ctx: resolveWorkspaceContext(root),
      packageSelector: '@flotip/page-login',
      targetMode: 'internal',
    });
    expect(toInt.previousMode).toBe('external');
    expect(toInt.targetMode).toBe('internal');
    expect(fs.existsSync(path.join(mod.moduleDir, 'tsconfig.lib.json'))).toBe(false);

    const intVite = fs.readFileSync(path.join(mod.moduleDir, 'vite.config.ts'), 'utf8');
    expect(intVite).toContain('viteWebLog()');
    expect(intVite).not.toContain('lib: {');

    const diagInt = diagnoseWorkspace(resolveWorkspaceContext(root));
    expect(diagInt.errorCount).toBe(0);
    expect(diagInt.warningCount).toBe(0);
    expect(diagInt.packages[0].status).toBe('internal');
  });
});

describe('CLI E2E: module --mode, doctor --fix, and mode --to', () => {
  const cliEntry = path.resolve(import.meta.dir, '..', 'src', 'index.tsx');
  const testEnv = { ...process.env, LIT_NX_NO_AUTO_VSCODE: '1' };

  test('executes full non-TTY workflow with --json', () => {
    const dir = createTempDir();

    const pRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', dir, 'project', 'mono', '--scope', '@demo', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(pRun.status).toBe(0);
    const root = path.join(dir, 'mono');

    const mRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'module', 'ui-kit', '--type', 'component', '--mode', 'external', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(mRun.status).toBe(0);
    const mJson = JSON.parse(mRun.stdout);
    expect(mJson.module.mode).toBe('external');

    const dRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'doctor', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(dRun.status).toBe(0);
    const dJson = JSON.parse(dRun.stdout);
    expect(dJson.diagnosis.errorCount).toBe(0);
    expect(dJson.diagnosis.warningCount).toBe(0);

    const modeRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'mode', 'component-ui-kit', '--to', 'internal', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(modeRun.status).toBe(0);
    const modeJson = JSON.parse(modeRun.stdout);
    expect(modeJson.result.previousMode).toBe('external');
    expect(modeJson.result.targetMode).toBe('internal');
  });
});
