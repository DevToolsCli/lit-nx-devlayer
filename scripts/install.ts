#!/usr/bin/env bun
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureVsCodeExtensionInstalled } from '../src/core/vscode.ts';

const isWin = process.platform === 'win32';
const rootDir = path.resolve(import.meta.dir, '..');
const binName = isWin ? 'lit-nx.exe' : 'lit-nx';
const sourceBin = path.join(rootDir, 'dist', binName);

function targetDir(): string {
  if (isWin) {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'lit-nx', 'bin');
  }
  return path.join(os.homedir(), '.local', 'bin');
}

const dir = targetDir();
const dest = path.join(dir, binName);
const args = process.argv.slice(2);

function parseProfileArg(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--profile') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        console.error('Error: --profile requiere el nombre del perfil de VS Code.');
        process.exit(2);
      }
      return next.trim() || undefined;
    }
    if (token.startsWith('--profile=')) {
      const val = token.slice('--profile='.length).trim();
      if (!val) {
        console.error('Error: --profile= requiere el nombre del perfil de VS Code.');
        process.exit(2);
      }
      return val;
    }
  }
  return process.env.LIT_NX_PROFILE?.trim() || process.env.LIT_NX_VSCODE_PROFILE?.trim() || undefined;
}

const vsCodeProfile = parseProfileArg(args);

if (args.includes('--uninstall')) {
  if (fs.existsSync(dest)) {
    fs.unlinkSync(dest);
    console.log(`Desinstalado: ${dest}`);
  } else {
    console.log(`No estaba instalado en ${dest}`);
  }
  process.exit(0);
}

if (!fs.existsSync(sourceBin)) {
  console.error(`Falta el binario compilado: ${sourceBin}`);
  console.error('Ejecuta primero: bun run build');
  process.exit(1);
}

fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(sourceBin, dest);
if (!isWin) {
  fs.chmodSync(dest, 0o755);
}
console.log(`Binario instalado en: ${dest}`);

const vsRes = await ensureVsCodeExtensionInstalled({
  forceLiveCheck: true,
  profile: vsCodeProfile,
});
if (vsRes.action === 'installed' || vsRes.action === 'updated') {
  console.log(`✓ ${vsRes.message}`);
} else if (vsRes.action === 'already-installed') {
  const profileNote = vsRes.profile ? ` [perfil: ${vsRes.profile}]` : '';
  console.log(`✓ Extensión de VS Code ya instalada en ${vsRes.editor}${profileNote}.`);
}

const pathEnv = (process.env.PATH || '').split(path.delimiter).map((p) => path.resolve(p || '.'));
if (!pathEnv.includes(path.resolve(dir))) {
  console.log('');
  console.log(`Nota: "${dir}" no parece estar en tu PATH.`);
  if (isWin) {
    console.log(
      `Agrégalo en PowerShell: [Environment]::SetEnvironmentVariable("Path", $env:Path + ";${dir}", "User")`
    );
  } else {
    console.log(`Agrega a tu ~/.bashrc o ~/.zshrc:  export PATH="${dir}:$PATH"`);
  }
} else {
  console.log('Listo: ya puedes ejecutar "lit-nx" desde cualquier directorio.');
}
