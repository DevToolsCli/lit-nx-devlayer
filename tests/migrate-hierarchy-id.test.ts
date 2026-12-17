import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceContext, saveWorkspaceConfig } from '../src/core/config.ts';
import { computeAdaptiveIdLength, generateUniqueShortId } from '../src/core/hierarchyId.ts';
import {
  migrateComponents,
  replaceComponentTagReferencesInText,
} from '../src/core/migrateComponent.ts';
import { scaffoldComponent, scaffoldModule, scaffoldProject } from '../src/core/scaffold.ts';

const tmpDirs: string[] = [];

function createTempDir(prefix = 'lit-nx-migrate-test-'): string {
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

describe('adaptive hierarchical short IDs', () => {
  test('scales ID length automatically from 2 -> 3 when >= 50% of 2-char space is occupied', () => {
    const smallSet = new Set(['a1', 'b2', 'c3']);
    expect(computeAdaptiveIdLength(smallSet, 2)).toBe(2);
    expect(generateUniqueShortId(smallSet, 2)).toHaveLength(2);

    // Fill 650 unique 2-char IDs (> 50% of 1,296)
    const saturated = new Set<string>();
    const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
    for (let i = 0; i < 650; i++) {
      saturated.add(`${chars[Math.floor(i / 36)]}${chars[i % 36]}`);
    }
    expect(computeAdaptiveIdLength(saturated, 2)).toBe(3);
    expect(generateUniqueShortId(saturated, 2)).toHaveLength(3);
  });

  test('component.idMode = always attaches consistent module ID and subfolder sub-ID on same-module collision', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'ws', scope: '@org' });
    const root = path.join(dir, 'ws');

    saveWorkspaceConfig(
      root,
      {
        scope: '@org',
        component: { idMode: 'always', idLength: 2 },
      },
      'package'
    );

    const loginMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });

    // Initial component of the module already gets the module's short hierarchical ID
    expect(loginMod.mainComponent.tag).toMatch(/^page-login-[a-z0-9]{2}$/);
    const modIdFromInitial = loginMod.mainComponent.tag.slice('page-login-'.length);

    const first = scaffoldComponent({
      ctx: resolveWorkspaceContext(loginMod.moduleDir),
      name: 'ui-card',
    });
    expect(first.hierarchyId).toBe(modIdFromInitial);
    expect(first.spec.tag).toBe(`ui-card-${first.hierarchyId}`);

    // Second component in same module reuses the exact same module ID
    const second = scaffoldComponent({
      ctx: resolveWorkspaceContext(loginMod.moduleDir),
      name: 'ui-button',
    });
    expect(second.hierarchyId).toBe(first.hierarchyId);
    expect(second.spec.tag).toBe(`ui-button-${first.hierarchyId}`);

    // Same name `ui-card` inside a subfolder `src/modals` gets hierarchical sub-ID `<modId><subId>`
    const modalsDir = path.join(loginMod.moduleDir, 'src', 'modals');
    fs.mkdirSync(modalsDir, { recursive: true });
    const nested = scaffoldComponent({
      ctx: resolveWorkspaceContext(loginMod.moduleDir),
      name: 'ui-card',
      dir: modalsDir,
    });
    expect(nested.hierarchyId?.startsWith(first.hierarchyId!)).toBe(true);
    expect(nested.hierarchyId!.length).toBeGreaterThan(first.hierarchyId!.length);
    expect(nested.spec.tag).toBe(`ui-card-${nested.hierarchyId}`);
  });
});

describe('workspace-wide component migration with global reference updates', () => {
  test('replaces HTML, Lit, DOM, query, and CSS tag references without touching classes or CSS vars', () => {
    const tsSample = `
      @customElement("motor-modal")
      export class MotorModal extends LitElement {
        @query("motor-modal") el?: HTMLElement;
        render() {
          const x = document.createElement("motor-modal");
          this.shadowRoot?.querySelector("section > motor-modal.active");
          return html\`<div class="motor-modal"><motor-modal label="hi"></motor-modal></div>\`;
        }
      }
      declare global {
        interface HTMLElementTagNameMap {
          "motor-modal": MotorModal;
        }
      }
    `;
    const resTs = replaceComponentTagReferencesInText(
      tsSample,
      '.ts',
      'motor-modal',
      'motor-modal-m7',
      true
    );
    expect(resTs.nextContent).toContain('@customElement("motor-modal-m7")');
    expect(resTs.nextContent).toContain('"motor-modal-m7": MotorModal');
    expect(resTs.nextContent).toContain('@query("motor-modal-m7")');
    expect(resTs.nextContent).toContain('document.createElement("motor-modal-m7")');
    expect(resTs.nextContent).toContain('querySelector("section > motor-modal-m7.active")');
    expect(resTs.nextContent).toContain('<motor-modal-m7 label="hi"></motor-modal-m7>');
    // Class attribute value `class="motor-modal"` stays untouched!
    expect(resTs.nextContent).toContain('class="motor-modal"');

    const cssSample = `
      motor-modal { display: block; }
      .motor-modal { color: red; }
      :root { --motor-modal-bg: #fff; }
      section > motor-modal::part(body) { padding: 8px; }
    `;
    const resCss = replaceComponentTagReferencesInText(
      cssSample,
      '.css',
      'motor-modal',
      'motor-modal-m7',
      false
    );
    expect(resCss.nextContent).toContain('motor-modal-m7 { display: block; }');
    expect(resCss.nextContent).toContain('section > motor-modal-m7::part(body)');
    expect(resCss.nextContent).toContain('.motor-modal { color: red; }');
    expect(resCss.nextContent).toContain('--motor-modal-bg: #fff;');
  });

  test('migrates a component across the workspace (updating consumers + optional file rename) and protects duplicate tags in other packages', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'flotip', scope: '@org' });
    const root = path.join(dir, 'flotip');

    const vehMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'vehiculos',
      type: 'module',
    });
    const shellApp = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'shell',
      type: 'custom',
      targetDir: 'apps',
    });
    const loginMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });

    // Create <motor-modal> in module-vehiculos
    scaffoldComponent({
      ctx: resolveWorkspaceContext(vehMod.moduleDir),
      name: 'motor-modal',
    });

    // Consume <motor-modal> inside apps/shell
    const shellViewPath = path.join(shellApp.moduleDir, 'src', 'shell-app.ts');
    fs.writeFileSync(
      shellViewPath,
      `import * as lit from "lit";
import { customElement } from "lit/decorators.js";
import "@org/module-vehiculos";

@customElement("main-app")
export class MainApp extends lit.LitElement {
  override render() {
    const m = document.createElement("motor-modal");
    return lit.html\`<motor-modal></motor-modal>\${m}\`;
  }
}
`,
      'utf8'
    );

    // Also create a DUPLICATE <main-app> inside packages/page-login
    const loginMainPath = path.join(loginMod.moduleDir, 'src', 'page-login.ts');
    fs.writeFileSync(
      loginMainPath,
      `import * as lit from "lit";
import { customElement } from "lit/decorators.js";

@customElement("main-app")
export class PageLoginMain extends lit.LitElement {
  override render() {
    return lit.html\`<div>login</div>\`;
  }
}
declare global {
  interface HTMLElementTagNameMap {
    "main-app": PageLoginMain;
  }
}
`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(loginMod.moduleDir, 'index.html'),
      `<body><main-app></main-app></body>\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(shellApp.moduleDir, 'index.html'),
      `<body><main-app></main-app></body>\n`,
      'utf8'
    );

    // 1. Dry-run migration of <motor-modal> leaves files untouched
    const dry = migrateComponents({
      ctx: resolveWorkspaceContext(root),
      target: 'motor-modal',
      dryRun: true,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.totalComponents).toBe(1);
    expect(dry.totalFilesAffected).toBeGreaterThanOrEqual(2);
    expect(fs.readFileSync(shellViewPath, 'utf8')).toContain('<motor-modal></motor-modal>');

    // 2. Apply migration of <motor-modal> with renameFiles: true
    const applied = migrateComponents({
      ctx: resolveWorkspaceContext(root),
      target: 'motor-modal',
      renameFiles: true,
    });
    const newMotorTag = applied.migrations[0].newTag;
    expect(newMotorTag).toMatch(/^motor-modal-[a-z0-9]{2}$/);

    // Consumer apps/shell was automatically updated!
    const shellAfter = fs.readFileSync(shellViewPath, 'utf8');
    expect(shellAfter).toContain(`<${newMotorTag}></${newMotorTag}>`);
    expect(shellAfter).toContain(`document.createElement("${newMotorTag}")`);

    // Triplet files were renamed and src/index.ts updated!
    expect(fs.existsSync(path.join(vehMod.moduleDir, 'src', `${newMotorTag}.ts`))).toBe(true);
    expect(fs.existsSync(path.join(vehMod.moduleDir, 'src', 'motor-modal.ts'))).toBe(false);
    expect(fs.readFileSync(path.join(vehMod.moduleDir, 'src', 'index.ts'), 'utf8')).toContain(
      `./${newMotorTag}`
    );

    // 3. Migrate duplicate <main-app> inside packages/page-login -> must NOT touch apps/shell!
    const dupMig = migrateComponents({
      ctx: resolveWorkspaceContext(root),
      target: 'packages/page-login/src/page-login.ts',
    });
    expect(dupMig.migrations[0].duplicateProtected).toBe(true);
    const newLoginTag = dupMig.migrations[0].newTag;
    expect(newLoginTag).toMatch(/^main-app-[a-z0-9]{2}$/);

    expect(fs.readFileSync(loginMainPath, 'utf8')).toContain(`@customElement("${newLoginTag}")`);
    expect(fs.readFileSync(path.join(loginMod.moduleDir, 'index.html'), 'utf8')).toContain(
      `<${newLoginTag}></${newLoginTag}>`
    );
    // apps/shell's own <main-app> stayed 100% untouched!
    expect(fs.readFileSync(shellViewPath, 'utf8')).toContain('@customElement("main-app")');
    expect(fs.readFileSync(path.join(shellApp.moduleDir, 'index.html'), 'utf8')).toContain(
      '<main-app></main-app>'
    );
  });

  test('CLI E2E: lit-nx migrate --dry-run --json and apply', () => {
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
      ['run', cliEntry, '--cwd', root, 'module', 'home', '--type', 'page', '--json'],
      { encoding: 'utf8', env: testEnv }
    );

    const migRun = spawnSync(
      'bun',
      ['run', cliEntry, '--cwd', root, 'migrate', 'page-home', '--json'],
      { encoding: 'utf8', env: testEnv }
    );
    expect(migRun.status).toBe(0);
    const parsed = JSON.parse(migRun.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.migration.totalComponents).toBe(1);
    expect(parsed.migration.migrations[0].newTag).toMatch(/^page-home-[a-z0-9]{2}$/);
  });
});
