import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceContext } from '../src/core/config.ts';
import { suggestHierarchicalComponentTag } from '../src/core/naming.ts';
import { scaffoldComponent, scaffoldModule, scaffoldProject } from '../src/core/scaffold.ts';
import { setComponentExportedInIndex } from '../vscode-extension/src/componentExposure.ts';
import { ensureCrossPackageReferenceHealth } from '../vscode-extension/src/dependencyLinker.ts';
import {
  buildComponentInsertionPlan,
  detectComponentTrigger,
  detectLitCodeContext,
} from '../vscode-extension/src/litComponentContext.ts';
import {
  findDuplicateComponentTag,
  scanWorkspace,
  type LitComponentInfo,
} from '../vscode-extension/src/workspace.ts';

const tmpDirs: string[] = [];

function createTempDir(prefix = 'lit-nx-comp-ac-'): string {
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

describe('Lit component context detection & smart insertion (@<scope> and @lit)', () => {
  const sampleComp: LitComponentInfo = {
    tag: 'ui-login-card',
    className: 'UiLoginCard',
    packageName: '@flotip/component-ui',
    packageDir: '/ws/packages/component-ui',
    packageRelPath: 'packages/component-ui',
    filePath: '/ws/packages/component-ui/src/ui-login-card.ts',
    relFromSrc: 'ui-login-card',
    exportedClass: true,
    exportedFromEntry: true,
    properties: [{ name: 'title', type: 'string' }],
  };

  const sampleDoc = `import * as lit from "lit";
import { customElement } from "lit/decorators.js";

@customElement("page-home")
export class PageHome extends lit.LitElement {
\t@flotip

\toverride render(): lit.TemplateResult {
\t\t@lit
\t\tconst item = @lit
\t\treturn lit.html\`
\t\t\t<section>
\t\t\t\t@flotip
\t\t\t\t<button @click=\${() => {
\t\t\t\t\t@lit
\t\t\t\t}}>OK</button>
\t\t\t</section>
\t\t\`;
\t}
}
`;

  test('detects class-body, function-stmt, function-expr, lit-template, and HTML tag attributes accurately', () => {
    // 1. Inside class body
    const classPos = sampleDoc.indexOf('\t@flotip') + '\t@flotip'.length;
    const classCtx = detectLitCodeContext(sampleDoc, classPos, '\t');
    expect(classCtx.kind).toBe('class-body');

    const classTrigger = detectComponentTrigger('\t@flotip', '@flotip', classCtx);
    expect(classTrigger).toMatchObject({ trigger: '@flotip', matchedBy: 'scope' });

    const classPlan = buildComponentInsertionPlan(sampleComp, classCtx, sampleDoc);
    expect(classPlan.snippet).toBe('${1:uiLoginCard} = new UiLoginCard();');
    expect(classPlan.importEdit?.text).toBe(
      'import { UiLoginCard } from "@flotip/component-ui";\n'
    );

    // 2. Inside method statement
    const stmtMarker = '\t\t@lit';
    const stmtPos = sampleDoc.indexOf(stmtMarker) + stmtMarker.length;
    const stmtCtx = detectLitCodeContext(sampleDoc, stmtPos, '\t\t');
    expect(stmtCtx.kind).toBe('function-stmt');

    const stmtTrigger = detectComponentTrigger(stmtMarker, '@flotip', stmtCtx);
    expect(stmtTrigger).toMatchObject({ trigger: '@lit', matchedBy: 'lit' });

    const stmtPlan = buildComponentInsertionPlan(sampleComp, stmtCtx, sampleDoc);
    expect(stmtPlan.snippet).toBe('const ${1:uiLoginCard} = document.createElement("ui-login-card");');
    expect(stmtPlan.importEdit?.text).toBe('import "@flotip/component-ui";\n');

    // 3. Inside method expression (`const item = @lit`)
    const exprMarker = '\t\tconst item = @lit';
    const exprPos = sampleDoc.indexOf(exprMarker) + exprMarker.length;
    const exprCtx = detectLitCodeContext(sampleDoc, exprPos, '\t\tconst item = ');
    expect(exprCtx.kind).toBe('function-expr');

    const exprPlan = buildComponentInsertionPlan(sampleComp, exprCtx, sampleDoc);
    expect(exprPlan.snippet).toBe('document.createElement("ui-login-card")');

    // 4. Inside lit.html`` template content
    const tplMarker = '\t\t\t\t@flotip';
    const tplPos = sampleDoc.indexOf(tplMarker) + tplMarker.length;
    const tplCtx = detectLitCodeContext(sampleDoc, tplPos, '\t\t\t\t');
    expect(tplCtx).toMatchObject({ kind: 'lit-template', inHtmlTagAttributes: false });

    const tplPlan = buildComponentInsertionPlan(sampleComp, tplCtx, sampleDoc);
    expect(tplPlan.snippet).toBe('<ui-login-card$1>$0</ui-login-card>');
    expect(tplPlan.importEdit?.text).toBe('import "@flotip/component-ui";\n');

    // 5. Inside `<button @click=` attribute position -> must NOT trigger on `@click`
    const attrPos = sampleDoc.indexOf('@click') + '@click'.length;
    const attrCtx = detectLitCodeContext(sampleDoc, attrPos, '\t\t\t\t<button ');
    expect(attrCtx).toMatchObject({
      kind: 'lit-template',
      inHtmlTagAttributes: true,
      openHtmlTagName: 'button',
    });
    expect(detectComponentTrigger('\t\t\t\t<button @click', '@flotip', attrCtx)).toBeNull();

    // 6. Inside nested arrow function `${() => { @lit }}` inside lit.html``
    const nestedMarker = '\t\t\t\t\t@lit';
    const nestedPos = sampleDoc.indexOf(nestedMarker) + nestedMarker.length;
    const nestedCtx = detectLitCodeContext(sampleDoc, nestedPos, '\t\t\t\t\t');
    expect(nestedCtx.kind).toBe('function-stmt');
  });

  test('never triggers inside plain string literals or comments and avoids duplicate imports', () => {
    const strDoc = 'const x = "@org/foo";\n// @lit\n';
    const inStrCtx = detectLitCodeContext(strDoc, strDoc.indexOf('@org') + 4, 'const x = "');
    expect(inStrCtx.kind).toBe('string');
    expect(detectComponentTrigger('const x = "@org', '@org', inStrCtx)).toBeNull();

    const inCommentCtx = detectLitCodeContext(strDoc, strDoc.indexOf('@lit') + 4, '// ');
    expect(inCommentCtx.kind).toBe('comment');
    expect(detectComponentTrigger('// @lit', '@org', inCommentCtx)).toBeNull();

    // No duplicate side-effect import when package is already imported
    const alreadyImportedDoc = 'import "@flotip/component-ui";\nexport class X {}\n';
    const plan = buildComponentInsertionPlan(
      sampleComp,
      { kind: 'lit-template', inHtmlTagAttributes: false },
      alreadyImportedDoc
    );
    expect(plan.importEdit).toBeNull();

    // Merges named import into existing named import from the same package
    const existingNamed = 'import { OtherEl } from "@flotip/component-ui";\nexport class X {}\n';
    const mergedPlan = buildComponentInsertionPlan(
      sampleComp,
      { kind: 'class-body', inHtmlTagAttributes: false },
      existingNamed
    );
    expect(mergedPlan.importEdit?.replaceLine).toBe(0);
    expect(mergedPlan.importEdit?.text).toBe(
      'import { OtherEl, UiLoginCard } from "@flotip/component-ui";'
    );
  });
});

describe('Workspace Lit component discovery & discreet self-healing linker', () => {
  test('discovers Lit components across packages and discreetly repairs missing export, entrypoints, and consumer dependency', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@flotip' });
    const root = path.join(dir, 'mono');

    const uiMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'ui',
      type: 'component',
      mode: 'internal',
    });
    const loginMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
      mode: 'internal',
    });

    // Create a second component inside component-ui WITHOUT exporting it in src/index.ts
    scaffoldComponent({
      ctx: resolveWorkspaceContext(uiMod.moduleDir),
      name: 'ui-badge',
      exportFromIndex: false,
    });

    const idx = scanWorkspace(root)!;
    const uiPkg = idx.packages.find((p) => p.name === '@flotip/component-ui')!;
    expect(uiPkg.components.map((c) => c.tag)).toEqual(['component-ui', 'ui-badge']);

    const badgeComp = uiPkg.components.find((c) => c.tag === 'ui-badge')!;
    expect(badgeComp.className).toBe('UiBadge');
    expect(badgeComp.exportedFromEntry).toBe(false);

    // Run discreet health check & repair when login imports ui-badge from component-ui
    const health = ensureCrossPackageReferenceHealth({
      workspaceRoot: root,
      consumerPkgDir: loginMod.moduleDir,
      targetPkgName: uiPkg.name,
      targetPkgDir: uiPkg.absPath,
      versionSpec: '*',
      componentRelFromSrc: badgeComp.relFromSrc,
    });

    expect(health.targetEntryUpdated).toBe(true);
    expect(health.consumerPkgChanged).toBe(true);
    expect(health.symlinkValidBefore).toBe(false);
    expect(health.needsInstall).toBe(true);

    // Target src/index.ts now exports ./ui-badge
    const uiIndex = fs.readFileSync(path.join(uiMod.moduleDir, 'src', 'index.ts'), 'utf8');
    expect(uiIndex).toContain('export * from "./ui-badge";');

    // Consumer package.json now includes @flotip/component-ui
    const loginPkgJson = JSON.parse(
      fs.readFileSync(path.join(loginMod.moduleDir, 'package.json'), 'utf8')
    );
    expect(loginPkgJson.dependencies['@flotip/component-ui']).toBe('*');

    // Simulate symlink created by npm install -> next check reports needsInstall: false
    const linkParent = path.join(root, 'node_modules', '@flotip');
    fs.mkdirSync(linkParent, { recursive: true });
    fs.symlinkSync(uiMod.moduleDir, path.join(linkParent, 'component-ui'), 'dir');

    const healthAfter = ensureCrossPackageReferenceHealth({
      workspaceRoot: root,
      consumerPkgDir: loginMod.moduleDir,
      targetPkgName: uiPkg.name,
      targetPkgDir: uiPkg.absPath,
      versionSpec: '*',
      componentRelFromSrc: badgeComp.relFromSrc,
    });
    expect(healthAfter.symlinkValidBefore).toBe(true);
    expect(healthAfter.consumerPkgChanged).toBe(false);
    expect(healthAfter.targetEntryUpdated).toBe(false);
    expect(healthAfter.needsInstall).toBe(false);

    // When a NEW consumer module imports component-ui for the FIRST time while the
    // workspace symlink ALREADY exists, it records the dependency without triggering
    // an unnecessary root `npm install` (which would prune untracked dirs like `node_modules/@api`).
    const homeMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'home',
      type: 'page',
      mode: 'internal',
    });
    const healthFirstImportWithExistingSymlink = ensureCrossPackageReferenceHealth({
      workspaceRoot: root,
      consumerPkgDir: homeMod.moduleDir,
      targetPkgName: uiPkg.name,
      targetPkgDir: uiPkg.absPath,
      versionSpec: '*',
      componentRelFromSrc: badgeComp.relFromSrc,
    });
    expect(healthFirstImportWithExistingSymlink.consumerPkgChanged).toBe(true);
    expect(healthFirstImportWithExistingSymlink.symlinkValidBefore).toBe(true);
    expect(healthFirstImportWithExistingSymlink.needsInstall).toBe(false);
    const homePkgJson = JSON.parse(
      fs.readFileSync(path.join(homeMod.moduleDir, 'package.json'), 'utf8')
    );
    expect(homePkgJson.dependencies['@flotip/component-ui']).toBe('*');
  });
});

describe('Global component tag uniqueness & hierarchical naming fallback', () => {
  test('generates clean hierarchical tags deduplicating module prefix and falling back to subfolder / counter', () => {
    // Module `page-login` + colliding `ui-card` -> `page-login-ui-card`
    expect(
      suggestHierarchicalComponentTag({
        desiredTag: 'ui-card',
        moduleFolder: 'page-login',
        existingTags: new Set(['ui-card']),
      })
    ).toBe('page-login-ui-card');

    // Module `page-login` + colliding `page-card` -> collapses duplicated `page-` -> `page-login-card`
    expect(
      suggestHierarchicalComponentTag({
        desiredTag: 'page-card',
        moduleFolder: 'page-login',
        existingTags: new Set(['page-card']),
      })
    ).toBe('page-login-card');

    // If module-level tag is also taken, includes subfolder segment
    expect(
      suggestHierarchicalComponentTag({
        desiredTag: 'ui-card',
        moduleFolder: 'page-login',
        subfoldersFromSrc: ['modals'],
        existingTags: new Set(['ui-card', 'page-login-ui-card']),
      })
    ).toBe('page-login-modals-ui-card');

    // Numeric fallback if all hierarchy levels are taken
    expect(
      suggestHierarchicalComponentTag({
        desiredTag: 'ui-card',
        moduleFolder: 'page-login',
        existingTags: new Set(['ui-card', 'page-login-ui-card']),
      })
    ).toBe('page-login-ui-card-2');
  });

  test('blocks duplicate tag across packages by default, resolves with --auto-rename, and flags existing duplicates in VS Code', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@org' });
    const root = path.join(dir, 'mono');

    const uiMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'ui',
      type: 'component',
    });
    const loginMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });

    // Create ui-card inside component-ui
    scaffoldComponent({
      ctx: resolveWorkspaceContext(uiMod.moduleDir),
      name: 'ui-card',
    });

    // Trying to create ui-card inside page-login throws DUPLICATE_COMPONENT_TAG with short ID suggestion
    expect(() =>
      scaffoldComponent({
        ctx: resolveWorkspaceContext(loginMod.moduleDir),
        name: 'ui-card',
      })
    ).toThrow(/ui-card-[a-z0-9]{2,}/);

    // VS Code helper detects the exact same duplicate and proposes `ui-card-<id>`
    const idx = scanWorkspace(root)!;
    const dupCheck = findDuplicateComponentTag(idx, 'ui-card', path.join(loginMod.moduleDir, 'src'));
    expect(dupCheck.duplicate).toBe(true);
    expect(dupCheck.existing?.packageName).toBe('@org/component-ui');
    expect(dupCheck.suggestedTag).toMatch(/^ui-card-[a-z0-9]{2,}$/);

    // With autoRename: true, scaffolds using the short hierarchical ID cleanly
    const renamed = scaffoldComponent({
      ctx: resolveWorkspaceContext(loginMod.moduleDir),
      name: 'ui-card',
      autoRename: true,
    });
    expect(renamed.renamedFrom).toBe('ui-card');
    expect(renamed.spec.tag).toMatch(/^ui-card-[a-z0-9]{2,}$/);
    expect(fs.existsSync(path.join(loginMod.moduleDir, 'src', renamed.spec.viewFile))).toBe(true);

    // Manually introduce a duplicate tag in another file -> scanWorkspace flags DUPLICATE_COMPONENT_TAG
    fs.writeFileSync(
      path.join(loginMod.moduleDir, 'src/dup-test.ts'),
      'import { customElement } from "lit/decorators.js";\n@customElement("ui-card")\nexport class DupCard {}\n',
      'utf8'
    );
    const idxWithDup = scanWorkspace(root)!;
    const dupIssues = idxWithDup.configIssues.filter((i) => i.code === 'DUPLICATE_COMPONENT_TAG');
    expect(dupIssues.length).toBe(2);
    expect(
      dupIssues.some(
        (i) => i.packageName === '@org/page-login' && Boolean(i.suggestedTag) && i.suggestedTag !== 'ui-card'
      )
    ).toBe(true);
  });

  test('page-* modules keep sub-components private by default and setComponentExportedInIndex toggles exposure cleanly', () => {
    const dir = createTempDir();
    scaffoldProject({ cwd: dir, name: 'mono', scope: '@org' });
    const root = path.join(dir, 'mono');

    const pageMod = scaffoldModule({
      ctx: resolveWorkspaceContext(root),
      name: 'login',
      type: 'page',
    });

    // Sub-component created inside page-login should NOT be auto-exported in src/index.ts
    const subRes = scaffoldComponent({
      ctx: resolveWorkspaceContext(pageMod.moduleDir),
      name: 'ui-helper',
    });
    expect(subRes.exportedInIndex).toBeNull();
    const indexInitial = fs.readFileSync(path.join(pageMod.moduleDir, 'src', 'index.ts'), 'utf8');
    expect(indexInitial).toContain('export * from "./page-login";');
    expect(indexInitial).not.toContain('./ui-helper');

    let idx = scanWorkspace(root)!;
    let helper = idx.packages[0].components.find((c) => c.tag === 'ui-helper')!;
    expect(helper.exportedFromEntry).toBe(false);

    // Expose via sidebar toggle -> adds export line cleanly
    const exp1 = setComponentExportedInIndex(pageMod.moduleDir, helper.relFromSrc, true);
    expect(exp1.changed).toBe(true);
    expect(exp1.exposed).toBe(true);

    idx = scanWorkspace(root)!;
    helper = idx.packages[0].components.find((c) => c.tag === 'ui-helper')!;
    expect(helper.exportedFromEntry).toBe(true);

    // Hide via sidebar toggle -> removes only ./ui-helper while keeping ./page-login intact
    const hide1 = setComponentExportedInIndex(pageMod.moduleDir, helper.relFromSrc, false);
    expect(hide1.changed).toBe(true);
    expect(hide1.exposed).toBe(false);

    const indexAfterHide = fs.readFileSync(path.join(pageMod.moduleDir, 'src', 'index.ts'), 'utf8');
    expect(indexAfterHide).toContain('export * from "./page-login";');
    expect(indexAfterHide).not.toContain('./ui-helper');

    idx = scanWorkspace(root)!;
    helper = idx.packages[0].components.find((c) => c.tag === 'ui-helper')!;
    expect(helper.exportedFromEntry).toBe(false);
  });
});
