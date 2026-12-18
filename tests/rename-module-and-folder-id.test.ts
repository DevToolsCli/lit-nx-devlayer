import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceContext, saveWorkspaceConfig } from '../src/core/config.ts';
import { migrateComponents } from '../src/core/migrateComponent.ts';
import {
  renameModule,
  replacePackageSpecifierReferencesInText,
} from '../src/core/renameModule.ts';
import { scaffoldComponent, scaffoldModule, scaffoldProject } from '../src/core/scaffold.ts';

const tmpDirs: string[] = [];

function createTempDir(prefix = 'lit-nx-rename-test-'): string {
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

describe('component folder auto-scaffold with hierarchical ID and folder rename', () => {
  test('applies module hierarchical ID, renames folder, creates triplet inside, and exports renamed path', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org' });
    const root = path.join(dir, 'ws');

    const mod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'ui',
      type: 'component',
    });

    // Simulate user creating empty folder `packages/component-ui/src/target-card`
    const cardDir = path.join(mod.moduleDir, 'src', 'target-card');
    fs.mkdirSync(cardDir, { recursive: true });

    const res1 = scaffoldComponent({
      ctx: resolveWorkspaceContext(root),
      name: 'target-card',
      dir: cardDir,
      withId: true,
      autoRename: true,
      renameDir: true,
    });

    expect(res1.hierarchyId).toMatch(/^[a-z0-9]{2}$/);
    const expectedTag = `target-card-${res1.hierarchyId}`;
    const expectedDir = path.join(mod.moduleDir, 'src', expectedTag);

    expect(res1.spec.tag).toBe(expectedTag);
    expect(res1.targetDir).toBe(expectedDir);
    expect(res1.renamedDirFrom).toBe(cardDir);
    expect(fs.existsSync(cardDir)).toBe(false);
    expect(fs.existsSync(expectedDir)).toBe(true);
    expect(fs.existsSync(path.join(expectedDir, `${expectedTag}.ts`))).toBe(true);
    expect(fs.existsSync(path.join(expectedDir, `target.card-${res1.hierarchyId}.ts`))).toBe(true);
    expect(fs.existsSync(path.join(expectedDir, `${expectedTag}.css`))).toBe(true);

    const viewContent = fs.readFileSync(path.join(expectedDir, `${expectedTag}.ts`), 'utf8');
    expect(viewContent).toContain(`@customElement("${expectedTag}")`);
    expect(viewContent).toContain(`import script from "./target.card-${res1.hierarchyId}";`);

    const indexContent = fs.readFileSync(path.join(mod.moduleDir, 'src', 'index.ts'), 'utf8');
    expect(indexContent).toContain(`export * from "./${expectedTag}/${expectedTag}";`);

    // Second folder in same module reuses the exact same module ID
    const badgeDir = path.join(mod.moduleDir, 'src', 'target-badge');
    fs.mkdirSync(badgeDir, { recursive: true });
    const res2 = scaffoldComponent({
      ctx: resolveWorkspaceContext(root),
      name: 'target-badge',
      dir: badgeDir,
      withId: true,
      autoRename: true,
      renameDir: true,
    });
    expect(res2.hierarchyId).toBe(res1.hierarchyId);
    expect(path.basename(res2.targetDir)).toBe(`target-badge-${res1.hierarchyId}`);
    expect(fs.existsSync(badgeDir)).toBe(false);

    // Folder already ending with module ID does NOT double-append the ID
    const alreadyIdTag = `target-pill-${res1.hierarchyId}`;
    const alreadyIdDir = path.join(mod.moduleDir, 'src', alreadyIdTag);
    fs.mkdirSync(alreadyIdDir, { recursive: true });
    const res3 = scaffoldComponent({
      ctx: resolveWorkspaceContext(root),
      name: alreadyIdTag,
      dir: alreadyIdDir,
      withId: true,
      autoRename: true,
      renameDir: true,
    });
    expect(res3.spec.tag).toBe(alreadyIdTag);
    expect(res3.targetDir).toBe(alreadyIdDir);
    expect(res3.renamedDirFrom).toBeUndefined();

    // Same base name inside a subfolder escalates to <modId><subId> and renames folder
    const nestedDir = path.join(mod.moduleDir, 'src', 'modals', 'target-card');
    fs.mkdirSync(nestedDir, { recursive: true });
    const res4 = scaffoldComponent({
      ctx: resolveWorkspaceContext(root),
      name: 'target-card',
      dir: nestedDir,
      withId: true,
      autoRename: true,
      renameDir: true,
    });
    expect(res4.hierarchyId?.startsWith(res1.hierarchyId!)).toBe(true);
    expect(res4.hierarchyId!.length).toBeGreaterThan(res1.hierarchyId!.length);
    expect(fs.existsSync(nestedDir)).toBe(false);
    expect(fs.existsSync(res4.targetDir)).toBe(true);
    expect(path.basename(res4.targetDir)).toBe(res4.spec.tag);
  });

  test('migrate --rename-files also renames dedicated component folder and updates index export', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org' });
    const root = path.join(dir, 'ws');

    const mod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'ui',
      type: 'component',
    });

    const cardDir = path.join(mod.moduleDir, 'src', 'target-card');
    fs.mkdirSync(cardDir, { recursive: true });
    scaffoldComponent({
      ctx: resolveWorkspaceContext(root),
      name: 'target-card',
      dir: cardDir,
    });

    const mig = migrateComponents({
      ctx: resolveWorkspaceContext(root),
      target: 'target-card',
      renameFiles: true,
    });

    const newTag = mig.migrations[0].newTag;
    expect(newTag).toMatch(/^target-card-[a-z0-9]{2}$/);
    expect(fs.existsSync(cardDir)).toBe(false);
    const newDir = path.join(mod.moduleDir, 'src', newTag);
    expect(fs.existsSync(path.join(newDir, `${newTag}.ts`))).toBe(true);
    expect(fs.existsSync(path.join(newDir, `target.card-${newTag.slice('target-card-'.length)}.ts`))).toBe(
      true
    );
    const indexContent = fs.readFileSync(path.join(mod.moduleDir, 'src', 'index.ts'), 'utf8');
    expect(indexContent).toContain(`./${newTag}/${newTag}`);
  });
});

describe('module rename (folder, package.json, imports, internal refs, main component & hierarchyIds)', () => {
  test('replacePackageSpecifierReferencesInText updates ES imports, re-exports, dynamic imports, and subpaths without false positives', () => {
    const sample = [
      'import "@org/page-login";',
      'import { PageLogin } from "@org/page-login";',
      'export * from \'@org/page-login/utils\';',
      'const mod = await import("@org/page-login");',
      'const keep1 = "@org/page-login";',
      'import "@org/page-login-v2";',
    ].join('\n');

    const res = replacePackageSpecifierReferencesInText(sample, '@org/page-login', '@org/page-auth');
    expect(res.occurrences).toBe(4);
    expect(res.nextContent).toContain('import "@org/page-auth";');
    expect(res.nextContent).toContain('import { PageLogin } from "@org/page-auth";');
    expect(res.nextContent).toContain("export * from '@org/page-auth/utils';");
    expect(res.nextContent).toContain('await import("@org/page-auth")');
    expect(res.nextContent).toContain('const keep1 = "@org/page-login";');
    expect(res.nextContent).toContain('import "@org/page-login-v2";');
  });

  test('renames module, updates same-module references, consumer packages, main component, and hierarchyIds', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@acme', configIn: 'package' });
    const root = path.join(dir, 'mono');

    saveWorkspaceConfig(
      root,
      {
        scope: '@acme',
        component: { idMode: 'always', idLength: 2 },
      },
      'package'
    );

    const loginMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });
    const shellApp = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'shell',
      type: 'custom',
      targetDir: 'apps',
    });

    const oldMainTag = loginMod.mainComponent.tag;
    const modId = oldMainTag.slice('page-login-'.length);
    const oldMainClass = loginMod.mainComponent.className;

    // Add another file inside the SAME module that references the main component & class
    fs.writeFileSync(
      path.join(loginMod.moduleDir, 'src', 'helper.ts'),
      `import { ${oldMainClass} } from "./${oldMainTag}";
export function mountLogin() {
  const el = document.createElement("${oldMainTag}");
  return { el, ctor: ${oldMainClass} };
}
export const tpl = \`<${oldMainTag}></${oldMainTag}>\`;
`,
      'utf8'
    );

    // Make apps/shell depend on @acme/page-login and consume its main component
    const shellPkgJsonPath = path.join(shellApp.moduleDir, 'package.json');
    const shellPkg = JSON.parse(fs.readFileSync(shellPkgJsonPath, 'utf8'));
    shellPkg.dependencies = { '@acme/page-login': '*' };
    fs.writeFileSync(shellPkgJsonPath, `${JSON.stringify(shellPkg, null, 2)}\n`, 'utf8');

    const shellViewPath = path.join(shellApp.moduleDir, 'src', shellApp.mainComponent.viewFile);
    fs.writeFileSync(
      shellViewPath,
      `import * as lit from "lit";
import { customElement } from "lit/decorators.js";
import { ${oldMainClass} } from "@acme/page-login";

@customElement("${shellApp.mainComponent.tag}")
export class ShellApp extends lit.LitElement {
  ref?: ${oldMainClass};
  override render() {
    return lit.html\`<${oldMainTag}></${oldMainTag}>\`;
  }
}
`,
      'utf8'
    );

    // 1. Dry-run does not mutate disk
    const dry = renameModule({
      ctx: resolveWorkspaceContext(root),
      packageSelector: 'page-login',
      newName: 'auth',
      type: 'page',
      renameMainComponent: true,
      dryRun: true,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.newPackageName).toBe('@acme/page-auth');
    expect(dry.mainComponentRenamed?.newTag).toBe(`page-auth-${modId}`);
    expect(fs.existsSync(loginMod.moduleDir)).toBe(true);
    expect(fs.existsSync(path.join(root, 'packages', 'page-auth'))).toBe(false);

    // 2. Apply rename
    const applied = renameModule({
      ctx: resolveWorkspaceContext(root),
      packageSelector: '@acme/page-login',
      newName: 'auth',
      type: 'page',
      renameMainComponent: true,
      dryRun: false,
    });

    const newModDir = path.join(root, 'packages', 'page-auth');
    const newMainTag = `page-auth-${modId}`;
    const newMainClass = applied.mainComponentRenamed!.newClassName;

    expect(applied.oldPackageName).toBe('@acme/page-login');
    expect(applied.newPackageName).toBe('@acme/page-auth');
    expect(applied.mainComponentRenamed?.oldTag).toBe(oldMainTag);
    expect(applied.mainComponentRenamed?.newTag).toBe(newMainTag);
    expect(applied.dependentsAffected).toEqual(['@acme/shell']);
    expect(applied.hierarchyIdsUpdated).toEqual([
      { from: 'packages/page-login', to: 'packages/page-auth', id: modId },
    ]);

    // Directory renamed
    expect(fs.existsSync(loginMod.moduleDir)).toBe(false);
    expect(fs.existsSync(newModDir)).toBe(true);

    // Module package.json updated
    const renamedPkg = JSON.parse(fs.readFileSync(path.join(newModDir, 'package.json'), 'utf8'));
    expect(renamedPkg.name).toBe('@acme/page-auth');

    // Module index.html updated
    const html = fs.readFileSync(path.join(newModDir, 'index.html'), 'utf8');
    expect(html).toContain('<title>page-auth</title>');
    expect(html).toContain(`/src/${newMainTag}.ts`);
    expect(html).toContain(`<${newMainTag}></${newMainTag}>`);

    // Triplet files renamed & internal helper in same module updated
    expect(fs.existsSync(path.join(newModDir, 'src', `${newMainTag}.ts`))).toBe(true);
    expect(fs.existsSync(path.join(newModDir, 'src', `page.auth-${modId}.ts`))).toBe(true);
    expect(fs.existsSync(path.join(newModDir, 'src', `${newMainTag}.css`))).toBe(true);
    expect(fs.existsSync(path.join(newModDir, 'src', `${oldMainTag}.ts`))).toBe(false);

    const helperAfter = fs.readFileSync(path.join(newModDir, 'src', 'helper.ts'), 'utf8');
    expect(helperAfter).toContain(`import { ${newMainClass} } from "./${newMainTag}";`);
    expect(helperAfter).toContain(`document.createElement("${newMainTag}")`);
    expect(helperAfter).toContain(`<${newMainTag}></${newMainTag}>`);

    const modIndexAfter = fs.readFileSync(path.join(newModDir, 'src', 'index.ts'), 'utf8');
    expect(modIndexAfter).toContain(`export * from "./${newMainTag}";`);

    // Consumer package.json and source updated
    const shellPkgAfter = JSON.parse(fs.readFileSync(shellPkgJsonPath, 'utf8'));
    expect(shellPkgAfter.dependencies['@acme/page-auth']).toBe('*');
    expect(shellPkgAfter.dependencies['@acme/page-login']).toBeUndefined();

    const shellViewAfter = fs.readFileSync(shellViewPath, 'utf8');
    expect(shellViewAfter).toContain(`import { ${newMainClass} } from "@acme/page-auth";`);
    expect(shellViewAfter).toContain(`ref?: ${newMainClass};`);
    expect(shellViewAfter).toContain(`<${newMainTag}></${newMainTag}>`);

    // hierarchyIds preserved under new relativePath
    const refreshedCtx = resolveWorkspaceContext(root);
    expect(refreshedCtx.config.hierarchyIds['packages/page-auth']).toBe(modId);
    expect(refreshedCtx.config.hierarchyIds['packages/page-login']).toBeUndefined();
  });

  test('renameMainComponent: false renames module without touching component tags', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@org' });
    const root = path.join(dir, 'mono');

    const mod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'users',
      type: 'module',
    });

    const res = renameModule({
      ctx: resolveWorkspaceContext(root),
      packageSelector: 'module-users',
      newName: 'accounts',
      type: 'module',
      renameMainComponent: false,
    });

    expect(res.newPackageName).toBe('@org/module-accounts');
    expect(res.mainComponentRenamed).toBeNull();
    expect(fs.existsSync(mod.moduleDir)).toBe(false);
    expect(fs.existsSync(path.join(root, 'packages', 'module-accounts', 'src', 'module-users.ts'))).toBe(
      true
    );
  });

  test('CLI E2E: component --with-id --rename-dir and rename-module --json', () => {
    const cliEntry = path.resolve(import.meta.dir, '..', 'src', 'index.tsx');
    const testEnv = { ...process.env, LIT_NX_NO_AUTO_VSCODE: '1' };
    const dir = createTempDir();

    spawnSync('bun', ['run', cliEntry, '--cwd', dir, 'project', 'mono', '--scope', '@demo', '--json'], {
      encoding: 'utf8',
      env: testEnv,
    });
    const root = path.join(dir, 'mono');

    spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'module', 'login', '--type', 'page', '--json'],
      { encoding: 'utf8', env: testEnv }
    );

    const cardDir = path.join(root, 'packages', 'page-login', 'src', 'target-card');
    fs.mkdirSync(cardDir, { recursive: true });

    const compRun = spawnSync(
      'bun',
      [
        'run',
        cliEntry,
        '--cwd',
        root,
        'component',
        'target-card',
        '--dir',
        cardDir,
        '--with-id',
        '--auto-rename',
        '--rename-dir',
        '--json',
      ],
      { encoding: 'utf8', env: testEnv }
    );
    expect(compRun.status).toBe(0);
    const compJson = JSON.parse(compRun.stdout);
    expect(compJson.ok).toBe(true);
    expect(compJson.component.spec.tag).toMatch(/^target-card-[a-z0-9]{2}$/);
    expect(fs.existsSync(cardDir)).toBe(false);
    expect(fs.existsSync(compJson.component.targetDir)).toBe(true);

    const renRun = spawnSync(
      'bun',
      [
        'run',
        cliEntry,
        '--cwd',
        root,
        'rename-module',
        'page-login',
        'access',
        '--type',
        'page',
        '--json',
      ],
      { encoding: 'utf8', env: testEnv }
    );
    expect(renRun.status).toBe(0);
    const renJson = JSON.parse(renRun.stdout);
    expect(renJson.ok).toBe(true);
    expect(renJson.rename.newPackageName).toBe('@demo/page-access');
    expect(renJson.rename.mainComponentRenamed.newTag).toBe('page-access');
    expect(fs.existsSync(path.join(root, 'packages', 'page-access'))).toBe(true);
  });
});
