#!/usr/bin/env bun
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const rootDir = path.resolve(import.meta.dir, '..');
const extDir = path.join(rootDir, 'vscode-extension');
const extDistDir = path.join(extDir, 'dist');
const distDir = path.join(rootDir, 'dist');
const generatedDir = path.join(rootDir, 'src', 'generated');

interface ZipEntry {
  name: string;
  data: Buffer;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const checksum = crc32(uncompressed);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5921, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5921, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attr
    centralHeader.writeUInt32LE(0, 38); // external attr
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// 1. Typecheck VS Code extension
console.log('Typechecking vscode-extension...');
const tscRes = spawnSync(
  path.join(rootDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc'),
  ['--noEmit', '-p', path.join(extDir, 'tsconfig.json')],
  { encoding: 'utf8', shell: process.platform === 'win32' }
);
if (tscRes.status !== 0) {
  console.error('Typecheck failed for vscode-extension:');
  console.error(tscRes.stdout || tscRes.stderr);
  process.exit(1);
}

// 2. Bundle extension entrypoint -> vscode-extension/dist/extension.js
fs.mkdirSync(extDistDir, { recursive: true });
console.log('Bundling vscode-extension/src/extension.ts -> vscode-extension/dist/extension.js...');
const bundleRes = await Bun.build({
  entrypoints: [path.join(extDir, 'src', 'extension.ts')],
  outdir: extDistDir,
  naming: 'extension.js',
  target: 'node',
  format: 'cjs',
  external: ['vscode'],
  minify: true,
});

if (!bundleRes.success) {
  console.error('Bundle failed for vscode-extension:');
  for (const log of bundleRes.logs) console.error(log);
  process.exit(1);
}

// 3. Build VSIX archive
const extPkg = JSON.parse(fs.readFileSync(path.join(extDir, 'package.json'), 'utf8')) as {
  name: string;
  displayName: string;
  description: string;
  version: string;
  publisher: string;
  icon?: string;
  keywords?: string[];
  categories?: string[];
  repository?: { url?: string };
};

const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
  <Default Extension=".txt" ContentType="text/plain"/>
  <Default Extension=".svg" ContentType="image/svg+xml"/>
  <Default Extension=".png" ContentType="image/png"/>
</Types>
`;

const tags = (extPkg.keywords ?? []).join(',');
const categories = (extPkg.categories ?? ['Other']).join(',');
const repoUrl = extPkg.repository?.url ?? '';
const iconRelPath = extPkg.icon ? extPkg.icon.replace(/\\/g, '/').replace(/^\.\//, '') : '';
const iconZipPath = iconRelPath ? `extension/${iconRelPath}` : '';

const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${escapeXml(extPkg.name)}" Version="${escapeXml(extPkg.version)}" Publisher="${escapeXml(extPkg.publisher)}"/>
    <DisplayName>${escapeXml(extPkg.displayName)}</DisplayName>
    <Description xml:space="preserve">${escapeXml(extPkg.description)}</Description>
    <Tags>${escapeXml(tags)}</Tags>
    <Categories>${escapeXml(categories)}</Categories>${
      iconZipPath ? `\n    <Icon>${escapeXml(iconZipPath)}</Icon>` : ''
    }
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.85.0"/>
      <Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="${escapeXml(repoUrl)}"/>
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>${
      iconZipPath
        ? `\n    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="${escapeXml(iconZipPath)}" Addressable="true"/>`
        : ''
    }
  </Assets>
</PackageManifest>
`;

const entries: ZipEntry[] = [
  { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8') },
  { name: 'extension.vsixmanifest', data: Buffer.from(manifestXml, 'utf8') },
  { name: 'extension/package.json', data: fs.readFileSync(path.join(extDir, 'package.json')) },
  { name: 'extension/README.md', data: fs.readFileSync(path.join(extDir, 'README.md')) },
  { name: 'extension/LICENSE', data: fs.readFileSync(path.join(extDir, 'LICENSE')) },
  { name: 'extension/media/lit-nx-icon.svg', data: fs.readFileSync(path.join(extDir, 'media', 'lit-nx-icon.svg')) },
  ...(iconRelPath
    ? [{ name: iconZipPath, data: fs.readFileSync(path.join(extDir, iconRelPath)) }]
    : []),
  { name: 'extension/dist/extension.js', data: fs.readFileSync(path.join(extDistDir, 'extension.js')) },
];

const vsixBuffer = createZipBuffer(entries);
fs.mkdirSync(distDir, { recursive: true });
const vsixOut = path.join(distDir, 'lit-nx-vscode.vsix');
fs.writeFileSync(vsixOut, vsixBuffer);

// Copy VSIX into docs/ so GitHub Pages serves it directly as fallback/remote download
const docsDir = path.join(rootDir, 'docs');
fs.mkdirSync(docsDir, { recursive: true });
const docsVsixOut = path.join(docsDir, 'lit-nx-vscode.vsix');
fs.writeFileSync(docsVsixOut, vsixBuffer);

// 4. Emit embedded VSIX asset for self-contained CLI binaries & npm bundle
fs.mkdirSync(generatedDir, { recursive: true });
const embeddedTs = `// Auto-generated by scripts/build-vsix.ts — do not edit manually.
export const EMBEDDED_VSIX_ID = ${JSON.stringify(`${extPkg.publisher}.${extPkg.name}`)};
export const EMBEDDED_VSIX_VERSION = ${JSON.stringify(extPkg.version)};
export const EMBEDDED_VSIX_BASE64 = ${JSON.stringify(vsixBuffer.toString('base64'))};
`;
fs.writeFileSync(path.join(generatedDir, 'embeddedVsix.ts'), embeddedTs, 'utf8');

const kb = (vsixBuffer.length / 1024).toFixed(1);
console.log(`  OK: dist/lit-nx-vscode.vsix (${kb} KB)`);
console.log(`  OK: docs/lit-nx-vscode.vsix (${kb} KB)`);
console.log(`  OK: src/generated/embeddedVsix.ts`);
