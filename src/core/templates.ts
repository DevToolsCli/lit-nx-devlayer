import type { ParsedComponentSpec } from './naming.ts';
import type { LitNxConfig, PackageMode } from './types.ts';

export function renderComponentViewTs(spec: ParsedComponentSpec): string {
  return `import * as lit from "lit";
import { customElement, property } from "lit/decorators.js";
import script from "${spec.logicImportPath}";
import style from "${spec.styleImportPath}";

@customElement("${spec.tag}")
export class ${spec.className} extends lit.LitElement {
\t@property({ type: String })
\tlabel = "${spec.tag}";

\toverride render(): lit.TemplateResult {
\t\tconst message = script.demo(this.label);

\t\treturn lit.html\`<section class="host-container">
\t\t\t<p>\${message}</p>
\t\t</section>\`;
\t}

\tstatic override styles = lit.unsafeCSS(style);
}

declare global {
\tinterface HTMLElementTagNameMap {
\t\t"${spec.tag}": ${spec.className};
\t}
}
`;
}

export function renderComponentLogicTs(spec: ParsedComponentSpec): string {
  return `/** biome-ignore-all lint/complexity/noStaticOnlyClass: Decoupled component logic helper */
export default class ${spec.className}Script {
\tpublic static demo(label = "${spec.tag}"): string {
\t\treturn \`Hello from \${label}\`;
\t}
}
`;
}

export function renderComponentStyleCss(_spec: ParsedComponentSpec): string {
  return `:host {
\tdisplay: block;
}

.host-container {
\tpadding: 1rem;
}
`;
}

export function renderModulePackageJson(opts: {
  packageName: string;
  description: string;
  mode?: PackageMode;
  scope?: string;
}): string {
  const mode: PackageMode = opts.mode ?? 'internal';
  const scope =
    opts.scope ??
    (opts.packageName.startsWith('@') && opts.packageName.includes('/')
      ? opts.packageName.slice(0, opts.packageName.indexOf('/'))
      : '@org');

  if (mode === 'external') {
    const pkg = {
      name: opts.packageName,
      private: false,
      version: '0.1.0',
      description: opts.description,
      type: 'module',
      main: './dist/index.js',
      module: './dist/index.js',
      types: './dist/index.d.ts',
      exports: {
        '.': {
          [`${scope}/source`]: './src/index.ts',
          types: './dist/index.d.ts',
          import: './dist/index.js',
        },
      },
      files: ['dist'],
      scripts: {
        dev: 'vite',
        build: 'vite build && tsc -p tsconfig.lib.json',
        preview: 'vite preview --mode mock',
        demo: 'vite preview --mode demo --host',
        typecheck: 'tsc --noEmit',
        lint: 'biome check .',
      },
      peerDependencies: {
        lit: '^3.0.0',
      },
    };
    return `${JSON.stringify(pkg, null, 2)}\n`;
  }

  const pkg = {
    name: opts.packageName,
    private: true,
    version: '0.0.0',
    description: opts.description,
    type: 'module',
    main: './src/index.ts',
    types: './src/index.ts',
    exports: {
      '.': {
        types: './src/index.ts',
        import: './src/index.ts',
      },
    },
    scripts: {
      dev: 'vite',
      build: 'tsc && vite build',
      preview: 'vite preview --mode mock',
      demo: 'vite build && vite preview --mode demo --host',
      typecheck: 'tsc --noEmit',
      lint: 'biome check .',
    },
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

export function renderModuleTsconfigJson(
  extendsPathOrOpts:
    | string
    | null
    | {
        extendsPath: string | null;
        baseHasLitDefaults?: boolean;
      }
): string {
  const opts =
    typeof extendsPathOrOpts === 'object' && extendsPathOrOpts !== null
      ? extendsPathOrOpts
      : { extendsPath: extendsPathOrOpts, baseHasLitDefaults: false };

  const base: Record<string, unknown> = {};
  if (opts.extendsPath) {
    base.extends = opts.extendsPath;
  }

  if (opts.extendsPath && opts.baseHasLitDefaults) {
    base.compilerOptions = {
      types: ['vite/client'],
      allowImportingTsExtensions: true,
      composite: false,
      declaration: false,
      declarationMap: false,
      emitDeclarationOnly: false,
      noEmit: true,
    };
  } else {
    base.compilerOptions = {
      target: 'ES2023',
      experimentalDecorators: true,
      useDefineForClassFields: false,
      module: 'ESNext',
      moduleResolution: 'bundler',
      lib: ['ES2023', 'DOM', 'DOM.Iterable'],
      types: ['vite/client'],
      allowArbitraryExtensions: true,
      allowImportingTsExtensions: true,
      verbatimModuleSyntax: true,
      moduleDetection: 'force',
      composite: false,
      declaration: false,
      declarationMap: false,
      emitDeclarationOnly: false,
      noEmit: true,
      skipLibCheck: true,
    };
  }

  base.include = ['src'];
  return `${JSON.stringify(base, null, 2)}\n`;
}

export function renderModuleTsconfigLibJson(): string {
  const tsconfig = {
    extends: './tsconfig.json',
    compilerOptions: {
      composite: false,
      noEmit: false,
      declaration: true,
      declarationMap: true,
      emitDeclarationOnly: true,
      allowImportingTsExtensions: false,
      rootDir: './src',
      outDir: './dist',
    },
    include: ['src'],
  };
  return `${JSON.stringify(tsconfig, null, 2)}\n`;
}

export function renderModuleBiomeJson(): string {
  return `{
\t"$schema": "https://biomejs.dev/schemas/2.0.0/schema.json",
\t"vcs": {
\t\t"enabled": true,
\t\t"clientKind": "git",
\t\t"useIgnoreFile": true
\t},
\t"files": {
\t\t"includes": ["**", "!**/dist"]
\t},
\t"formatter": {
\t\t"enabled": true,
\t\t"indentStyle": "tab"
\t},
\t"linter": {
\t\t"enabled": true,
\t\t"rules": {
\t\t\t"recommended": true
\t\t}
\t},
\t"javascript": {
\t\t"formatter": {
\t\t\t"quoteStyle": "double"
\t\t}
\t},
\t"assist": {
\t\t"enabled": true,
\t\t"actions": {
\t\t\t"source": {
\t\t\t\t"organizeImports": "on"
\t\t\t}
\t\t}
\t}
}
`;
}

export function renderModuleViteConfigTs(mode: PackageMode = 'internal'): string {
  if (mode === 'external') {
    return `import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
\tbuild: {
\t\tlib: {
\t\t\tentry: fileURLToPath(new URL("./src/index.ts", import.meta.url)),
\t\t\tformats: ["es"],
\t\t\tfileName: () => "index.js",
\t\t},
\t\trollupOptions: {
\t\t\texternal: [/^lit(\\/.*)?$/],
\t\t},
\t},
\tserver: {
\t\tallowedHosts: true,
\t},
\tpreview: {
\t\tallowedHosts: true,
\t},
});
`;
  }

  return `import { defineConfig } from "vite";

export default defineConfig({
\tserver: {
\t\tallowedHosts: true,
\t},
\tpreview: {
\t\tallowedHosts: true,
\t},
});
`;
}

export function renderModuleIndexHtml(opts: {
  title: string;
  tag: string;
  viewFile: string;
}): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${opts.title}</title>
    <link rel="stylesheet" href="./src/index.css" />
    <script type="module" src="/src/${opts.viewFile}"></script>
  </head>
  <body>
    <${opts.tag}></${opts.tag}>
  </body>
</html>
`;
}

export function renderModuleIndexTs(spec: ParsedComponentSpec): string {
  return `export * from "./${spec.tag}";\n`;
}

export function renderModuleIndexCss(): string {
  return `:root {
\tcolor-scheme: light dark;
\tbackground-color: #ffffff;
}

@media (prefers-color-scheme: dark) {
\t:root {
\t\tbackground-color: #16171d;
\t}
}

body {
\tmargin: 0;
\tdisplay: flex;
\tjustify-content: center;
\talign-items: center;
\tmin-width: 320px;
\tmin-height: 100svh;
\tfont-synthesis: none;
\ttext-rendering: optimizeLegibility;
\t-webkit-font-smoothing: antialiased;
\t-moz-osx-font-smoothing: grayscale;
\toverflow-x: hidden;
}
`;
}

export function renderModuleViteEnvDts(): string {
  return `/// <reference types="vite/client" />\n`;
}

export function renderModuleGitignore(): string {
  return `dist
node_modules
.vite
`;
}

export function renderRootPackageJson(opts: {
  scope: string;
  packagesDir: string;
  appsDir: string;
  embedConfig: boolean;
  config: LitNxConfig;
}): string {
  const workspaces = Array.from(new Set([`${opts.appsDir}/*`, `${opts.packagesDir}/*`]));
  const pkg: Record<string, unknown> = {
    name: `${opts.scope}/source`,
    version: '0.0.0',
    license: 'MIT',
    private: true,
    scripts: {
      build: 'nx run-many -t build',
      typecheck: 'nx run-many -t typecheck',
      lint: 'nx run-many -t lint',
      graph: 'nx graph',
    },
    dependencies: {
      lit: '^3.3.0',
    },
    devDependencies: {
      '@biomejs/biome': '^2.0.0',
      '@nx/js': '^21.0.0',
      '@types/node': '^22.0.0',
      nx: '^21.0.0',
      tslib: '^2.8.0',
      typescript: '^5.8.0',
      vite: '^6.0.0',
    },
    workspaces,
  };

  if (opts.embedConfig) {
    pkg['nx-lit'] = {
      scope: opts.config.scope,
      packagesDir: opts.config.packagesDir,
      appsDir: opts.config.appsDir,
      skills: opts.config.skills,
    };
  }

  return `${JSON.stringify(pkg, null, 2)}\n`;
}

export function renderRootNxJson(packagesDir: string): string {
  const nxJson = {
    $schema: './node_modules/nx/schemas/nx-schema.json',
    namedInputs: {
      default: ['{projectRoot}/**/*', 'sharedGlobals'],
      production: ['default'],
      sharedGlobals: [],
    },
    targetDefaults: {
      build: {
        cache: true,
        inputs: ['default', '^default', `{workspaceRoot}/${packagesDir}/*/public/**/*`],
        outputs: ['{projectRoot}/dist'],
      },
      typecheck: {
        cache: true,
      },
      lint: {
        cache: true,
      },
    },
    analytics: false,
  };
  return `${JSON.stringify(nxJson, null, 2)}\n`;
}

export function renderRootTsconfigBaseJson(scope: string): string {
  const tsconfig = {
    compilerOptions: {
      target: 'ES2023',
      lib: ['ES2023', 'DOM', 'DOM.Iterable'],
      experimentalDecorators: true,
      useDefineForClassFields: false,
      module: 'ESNext',
      moduleResolution: 'bundler',
      allowArbitraryExtensions: true,
      verbatimModuleSyntax: true,
      moduleDetection: 'force',
      importHelpers: true,
      isolatedModules: true,
      noEmitOnError: true,
      noFallthroughCasesInSwitch: true,
      noImplicitOverride: true,
      noImplicitReturns: true,
      noUnusedLocals: true,
      skipLibCheck: true,
      strict: true,
      customConditions: [`${scope}/source`],
      noUncheckedSideEffectImports: false,
    },
  };
  return `${JSON.stringify(tsconfig, null, 2)}\n`;
}

export function renderRootTsconfigJson(): string {
  const tsconfig = {
    extends: './tsconfig.base.json',
    compileOnSave: false,
    files: [],
    references: [],
  };
  return `${JSON.stringify(tsconfig, null, 2)}\n`;
}

export function renderRootGitignore(): string {
  return `node_modules
dist
.nx/cache
.nx/workspace-data
.vite
.DS_Store
*.log
`;
}
