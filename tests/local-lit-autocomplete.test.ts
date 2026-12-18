import { describe, expect, it } from 'bun:test';
import {
  buildLitEventCompletionSpec,
  buildLitPropCompletionSpec,
  buildLocalComponentInsertionPlan,
  computeRelativeImportSpecifier,
  detectLitAttributeContext,
  detectLitCodeContext,
  detectLocalComponentTrigger,
  formatComponentDocsMarkdown,
} from '../vscode-extension/src/litComponentContext.ts';
import {
  extractLitEvents,
  extractLitProperties,
  type LitComponentInfo,
} from '../vscode-extension/src/workspace.ts';

describe('Rich Lit @property and CustomEvent extraction', () => {
  it('infers types, default values, binding kinds, JSDoc, and CustomEvents', () => {
    const source = `
import * as lit from "lit";
import { customElement, property } from "lit/decorators.js";

@customElement("test-component-g1")
export class TestComponentG1 extends lit.LitElement {
  /** Texto visible en la tarjeta */
  @property({ type: String })
  label = "test-component-g1";

  @property({ type: Boolean })
  disabled = false;

  // Cantidad de elementos activos
  @property({ type: Number })
  count: number = 3;

  @property({ attribute: false })
  items: VehicleItem[] = [];

  @property({ type: String, attribute: "badge-text" })
  badgeText = "Nuevo";

  private emitSave() {
    this.dispatchEvent(new CustomEvent<{ id: string }>("item-saved", { detail: { id: "1" } }));
    this.dispatchEvent(new CustomEvent("close"));
  }
}
`;

    const props = extractLitProperties(source);
    expect(props).toHaveLength(5);

    const label = props.find((p) => p.name === 'label');
    expect(label).toEqual({
      name: 'label',
      attributeName: 'label',
      type: 'string',
      defaultValue: '"test-component-g1"',
      bindingKind: 'attribute',
      description: 'Texto visible en la tarjeta',
    });

    const disabled = props.find((p) => p.name === 'disabled');
    expect(disabled?.bindingKind).toBe('boolean');
    expect(disabled?.type).toBe('boolean');
    expect(disabled?.defaultValue).toBe('false');

    const count = props.find((p) => p.name === 'count');
    expect(count?.bindingKind).toBe('property');
    expect(count?.type).toBe('number');
    expect(count?.description).toBe('Cantidad de elementos activos');

    const items = props.find((p) => p.name === 'items');
    expect(items?.bindingKind).toBe('property');
    expect(items?.attributeName).toBeUndefined();
    expect(items?.type).toBe('VehicleItem[]');

    const badgeText = props.find((p) => p.name === 'badgeText');
    expect(badgeText?.bindingKind).toBe('attribute');
    expect(badgeText?.attributeName).toBe('badge-text');

    const events = extractLitEvents(source);
    expect(events).toEqual([
      { name: 'item-saved', detailType: '{ id: string }' },
      { name: 'close', detailType: undefined },
    ]);
  });
});

describe('Local (same-package) Lit component autocomplete & relative auto-import', () => {
  const localComp: LitComponentInfo = {
    tag: 'test-component-g1',
    className: 'TestComponentG1',
    packageName: '@org/page-test',
    packageDir: '/ws/packages/page-test',
    packageRelPath: 'packages/page-test',
    filePath: '/ws/packages/page-test/src/test-component-g1/test-component-g1.ts',
    relFromSrc: 'test-component-g1/test-component-g1',
    exportedClass: true,
    exportedFromEntry: false,
    properties: [
      {
        name: 'label',
        attributeName: 'label',
        type: 'string',
        defaultValue: '"test-component-g1"',
        bindingKind: 'attribute',
      },
      {
        name: 'disabled',
        attributeName: 'disabled',
        type: 'boolean',
        defaultValue: 'false',
        bindingKind: 'boolean',
      },
      {
        name: 'items',
        type: 'string[]',
        defaultValue: '[]',
        bindingKind: 'property',
      },
    ],
    events: [{ name: 'item-saved', detailType: '{ id: string }' }],
  };

  it('triggers inside lit.html without `<` when matching a local component, and ignores unrelated text', () => {
    const doc = `import * as lit from "lit";
@customElement("page-test")
export class PageTest extends lit.LitElement {
  override render() {
    return lit.html\`<div>
      <h1>Hello</h1>
      test
    </div>\`;
  }
}`;
    const testLineStart = doc.indexOf('      test');
    const testCursor = testLineStart + '      test'.length;
    const ctx = detectLitCodeContext(doc, testCursor, '      test');
    expect(ctx.kind).toBe('lit-template');
    expect(ctx.inHtmlTagAttributes).toBe(false);

    const trigger = detectLocalComponentTrigger('      test', ctx, [localComp]);
    expect(trigger).not.toBeNull();
    expect(trigger?.hasOpenBracket).toBe(false);
    expect(trigger?.trigger).toBe('test');
    expect(trigger?.startCol).toBe(6);

    // Unrelated plain text inside template does NOT trigger
    const helloEnd = doc.indexOf('Hello') + 'Hello'.length;
    const helloCtx = detectLitCodeContext(doc, helloEnd, '      <h1>Hello');
    expect(detectLocalComponentTrigger('      <h1>Hello', helloCtx, [localComp])).toBeNull();
  });

  it('triggers inside lit.html with `<` or `<test` and ignores closing tags `</test`', () => {
    const docWithLt = `const r = lit.html\`<div>
      <test
    </div>\`;`;
    const ltCursor = docWithLt.indexOf('<test') + '<test'.length;
    const ctx = detectLitCodeContext(docWithLt, ltCursor, '      <test');
    expect(ctx.kind).toBe('lit-template');
    expect(ctx.inHtmlTagAttributes).toBe(false);
    expect(ctx.inHtmlTagName).toBe(true);

    const trigger = detectLocalComponentTrigger('      <test', ctx, [localComp]);
    expect(trigger).not.toBeNull();
    expect(trigger?.hasOpenBracket).toBe(true);
    expect(trigger?.trigger).toBe('<test');
    expect(trigger?.query).toBe('test');
    expect(trigger?.startCol).toBe(6);

    // Bare `<` also triggers immediately
    const bareDoc = 'const r = lit.html`<div>\n  <\n</div>`;';
    const bareCursor = bareDoc.indexOf('  <') + 3;
    const bareCtx = detectLitCodeContext(bareDoc, bareCursor, '  <');
    const bareTrigger = detectLocalComponentTrigger('  <', bareCtx, [localComp]);
    expect(bareTrigger?.hasOpenBracket).toBe(true);
    expect(bareTrigger?.query).toBe('');

    // Closing tag `</test` must NOT trigger
    const closeDoc = 'const r = lit.html`<div></test`;';
    const closeCursor = closeDoc.indexOf('</test') + 6;
    const closeCtx = detectLitCodeContext(closeDoc, closeCursor, '<div></test');
    expect(detectLocalComponentTrigger('<div></test', closeCtx, [localComp])).toBeNull();
  });

  it('computes clean relative imports and avoids duplicate imports (with or without .ts)', () => {
    expect(
      computeRelativeImportSpecifier(
        '/ws/packages/page-test/src/page-test.ts',
        '/ws/packages/page-test/src/test-component-g1/test-component-g1.ts'
      )
    ).toBe('./test-component-g1/test-component-g1');

    expect(
      computeRelativeImportSpecifier(
        '/ws/packages/page-test/src/modals/confirm-g1/confirm-g1.ts',
        '/ws/packages/page-test/src/test-component-g1/test-component-g1.ts'
      )
    ).toBe('../../test-component-g1/test-component-g1');

    const doc = `import * as lit from "lit";
import style from "./page-test.css?inline";

@customElement("page-test")
export class PageTest extends lit.LitElement {}`;

    const plan = buildLocalComponentInsertionPlan(
      localComp,
      '/ws/packages/page-test/src/page-test.ts',
      doc
    );
    expect(plan.snippet).toBe('<test-component-g1$1>$0</test-component-g1>');
    expect(plan.importEdit).not.toBeNull();
    expect(plan.importEdit?.insertLine).toBe(2);
    expect(plan.importEdit?.text).toBe('import "./test-component-g1/test-component-g1";\n');

    // Already imported -> no duplicate edit
    const docAlreadyImported = `import * as lit from "lit";
import "./test-component-g1/test-component-g1.ts";
export class PageTest extends lit.LitElement {}`;
    const plan2 = buildLocalComponentInsertionPlan(
      localComp,
      '/ws/packages/page-test/src/page-test.ts',
      docAlreadyImported
    );
    expect(plan2.importEdit).toBeNull();
  });

  it('detects attribute/property context inside open tag and formats beginner-friendly Lit bindings', () => {
    const doc = `const r = lit.html\`<test-component-g1 label="ok" \`;`;
    const cursor = doc.indexOf('label="ok" ') + 'label="ok" '.length;
    const ctx = detectLitCodeContext(doc, cursor, 'const r = lit.html`<test-component-g1 label="ok" ');

    expect(ctx.kind).toBe('lit-template');
    expect(ctx.inHtmlTagAttributes).toBe(true);
    expect(ctx.inHtmlAttrQuote).toBe(false);
    expect(ctx.openHtmlTagName).toBe('test-component-g1');

    const attrCtx = detectLitAttributeContext(
      'const r = lit.html`<test-component-g1 label="ok" ',
      ctx
    );
    expect(attrCtx).not.toBeNull();
    expect(attrCtx?.tagName).toBe('test-component-g1');
    expect(attrCtx?.usedNames.has('label')).toBe(true);
    expect(attrCtx?.usedNames.has('disabled')).toBe(false);

    // Must NOT trigger inside attribute quotes
    const inQuoteDoc = `const r = lit.html\`<test-component-g1 label="hel\`;`;
    const quoteCursor = inQuoteDoc.indexOf('"hel') + 4;
    const quoteCtx = detectLitCodeContext(
      inQuoteDoc,
      quoteCursor,
      'const r = lit.html`<test-component-g1 label="hel'
    );
    expect(quoteCtx.inHtmlAttrQuote).toBe(true);
    expect(
      detectLitAttributeContext('const r = lit.html`<test-component-g1 label="hel', quoteCtx)
    ).toBeNull();

    // Check beginner-friendly Lit binding specs
    const labelSpec = buildLitPropCompletionSpec(localComp.properties[0]);
    expect(labelSpec.label).toBe('label');
    expect(labelSpec.insertText).toBe('label="${1:test-component-g1}"');

    const disabledSpec = buildLitPropCompletionSpec(localComp.properties[1]);
    expect(disabledSpec.label).toBe('?disabled');
    expect(disabledSpec.insertText).toBe('?disabled=${${1:false}}');
    expect(disabledSpec.filterText).toContain('disabled');

    const itemsSpec = buildLitPropCompletionSpec(localComp.properties[2]);
    expect(itemsSpec.label).toBe('.items');
    expect(itemsSpec.insertText).toBe('.items=${${1:[]}}');
    expect(itemsSpec.filterText).toContain('items');

    const eventSpec = buildLitEventCompletionSpec(localComp.events![0]);
    expect(eventSpec.label).toBe('@item-saved');
    expect(eventSpec.insertText).toBe('@item-saved=${${1:this.onItemSaved}}');

    // Rich markdown docs table
    const md = formatComponentDocsMarkdown(localComp, {
      isLocal: true,
      importPreview: 'import "./test-component-g1/test-component-g1";',
    });
    expect(md).toContain('| Parámetro | Tipo | Cómo pasarlo en Lit | Por defecto |');
    expect(md).toContain('`?disabled=${true}`');
    expect(md).toContain('`.items=${[]}`');
    expect(md).toContain('@item-saved=${this.onItemSaved}');
    expect(md).toContain('import "./test-component-g1/test-component-g1";');
  });
});
