#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import type { BunPlugin } from 'bun';

const rootDir = path.resolve(import.meta.dir, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
  version: string;
};
const distDir = path.join(rootDir, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const stubDevtoolsPlugin: BunPlugin = {
  name: 'stub-react-devtools-core',
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
      path: 'react-devtools-core',
      namespace: 'stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export default { connectToDevTools() {} };',
      loader: 'js',
    }));
  },
};

type BinaryTargetSpec = {
  kind: 'binary';
  key: 'linux' | 'windows';
  bunTarget: 'bun-linux-x64' | 'bun-windows-x64';
  outfile: string;
};

type NpmTargetSpec = {
  kind: 'npm';
  key: 'npm';
  outdir: string;
  outfile: string;
};

type TargetSpec = BinaryTargetSpec | NpmTargetSpec;

const ALL_TARGETS: TargetSpec[] = [
  { kind: 'binary', key: 'linux', bunTarget: 'bun-linux-x64', outfile: path.join(distDir, 'lit-nx') },
  { kind: 'binary', key: 'windows', bunTarget: 'bun-windows-x64', outfile: path.join(distDir, 'lit-nx.exe') },
  { kind: 'npm', key: 'npm', outdir: path.join(distDir, 'npm'), outfile: path.join(distDir, 'npm', 'cli.mjs') },
];

const targetArg = process.argv.find((a) => a.startsWith('--target='));
const requested = targetArg ? targetArg.slice('--target='.length) : 'all';
const targets =
  requested === 'all' ? ALL_TARGETS : ALL_TARGETS.filter((t) => t.key === requested);

if (targets.length === 0) {
  console.error(`Unknown target "${requested}". Use linux, windows, npm, or all.`);
  process.exit(1);
}

for (const t of targets) {
  if (t.kind === 'npm') {
    fs.mkdirSync(t.outdir, { recursive: true });
    console.log(`Building npm (node ESM) -> ${path.relative(rootDir, t.outfile)}...`);
    const result = await Bun.build({
      entrypoints: [path.join(rootDir, 'src', 'index.tsx')],
      outdir: t.outdir,
      naming: path.basename(t.outfile),
      target: 'node',
      format: 'esm',
      external: ['commander', 'ink', 'react', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
      define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
        'process.env.DEV': JSON.stringify('false'),
        __LIT_NX_VERSION__: JSON.stringify(pkg.version),
      },
    });

    if (!result.success) {
      console.error('Build failed for npm:');
      for (const log of result.logs) console.error(log);
      process.exit(1);
    }

    const raw = fs.readFileSync(t.outfile, 'utf8');
    const withoutShebang = raw.replace(/^#![^\r\n]*\r?\n/, '');
    fs.writeFileSync(t.outfile, `#!/usr/bin/env node\n${withoutShebang}`, 'utf8');
    fs.chmodSync(t.outfile, 0o755);

    const stat = fs.statSync(t.outfile);
    const kb = (stat.size / 1024).toFixed(1);
    console.log(`  OK: ${path.relative(rootDir, t.outfile)} (${kb} KB)`);
    continue;
  }

  console.log(`Building ${t.key} (${t.bunTarget}) -> ${path.relative(rootDir, t.outfile)}...`);
  const result = await Bun.build({
    entrypoints: [path.join(rootDir, 'src', 'index.tsx')],
    plugins: [stubDevtoolsPlugin],
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      'process.env.DEV': JSON.stringify('false'),
      __LIT_NX_VERSION__: JSON.stringify(pkg.version),
    },
    compile: {
      target: t.bunTarget,
      outfile: t.outfile,
    },
  });

  if (!result.success) {
    console.error(`Build failed for ${t.key}:`);
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  const stat = fs.statSync(t.outfile);
  const mb = (stat.size / (1024 * 1024)).toFixed(1);
  console.log(`  OK: ${path.relative(rootDir, t.outfile)} (${mb} MB)`);
}
