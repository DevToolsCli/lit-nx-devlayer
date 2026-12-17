import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkForUpdates,
  compareSemver,
  detectInstallMethod,
  isValidExecutableSignature,
} from '../src/core/selfUpdate.ts';

const tmpDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lit-nx-update-test-'));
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

describe('self-update helpers', () => {
  test('compares semver versions accurately', () => {
    expect(compareSemver('0.3.1', '0.3.0')).toBeGreaterThan(0);
    expect(compareSemver('0.10.0', '0.3.1')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '0.99.9')).toBeGreaterThan(0);
    expect(compareSemver('v0.3.0', '0.3.0')).toBe(0);
    expect(compareSemver('0.3.0', '0.3.1')).toBeLessThan(0);
    expect(compareSemver('0.3.1-beta.1', '0.3.1')).toBeLessThan(0);
  });

  test('detects install method across binary, npm, bun, and dev source', () => {
    expect(detectInstallMethod('/home/user/.local/bin/lit-nx', '').method).toBe('binary');
    expect(detectInstallMethod('C:\\Users\\u\\AppData\\Local\\lit-nx\\bin\\lit-nx.exe', '').method).toBe(
      'binary'
    );
    expect(
      detectInstallMethod(
        '/usr/bin/node',
        '/usr/local/lib/node_modules/@dev_tools_cli/lit-nx-devlayer/dist/npm/cli.mjs'
      ).method
    ).toBe('npm');
    expect(
      detectInstallMethod(
        '/home/user/.bun/bin/bun',
        '/home/user/.bun/install/global/node_modules/@dev_tools_cli/lit-nx-devlayer/dist/npm/cli.mjs'
      ).method
    ).toBe('bun');
    expect(detectInstallMethod('/home/user/.bun/bin/bun', '/repo/src/index.tsx').method).toBe('dev');
  });

  test('validates ELF (Linux) and PE (Windows) binary signatures', () => {
    const elfBuf = Buffer.alloc(2048);
    elfBuf[0] = 0x7f;
    elfBuf[1] = 0x45;
    elfBuf[2] = 0x4c;
    elfBuf[3] = 0x46;
    expect(isValidExecutableSignature(elfBuf, 'linux')).toBe(true);
    expect(isValidExecutableSignature(elfBuf, 'win32')).toBe(false);

    const peBuf = Buffer.alloc(2048);
    peBuf[0] = 0x4d;
    peBuf[1] = 0x5a;
    expect(isValidExecutableSignature(peBuf, 'win32')).toBe(true);
    expect(isValidExecutableSignature(peBuf, 'linux')).toBe(false);

    const htmlErr = Buffer.from('<!doctype html><html>404 Not Found</html>');
    expect(isValidExecutableSignature(htmlErr, 'linux')).toBe(false);
    expect(isValidExecutableSignature(htmlErr, 'win32')).toBe(false);
  });

  test('uses local cache within TTL and respects LIT_NX_NO_UPDATE_CHECK=1', async () => {
    const dir = createTempDir();
    const cacheFile = path.join(dir, 'update-check.json');
    const prevCache = process.env.LIT_NX_UPDATE_CACHE_PATH;
    const prevDisable = process.env.LIT_NX_NO_UPDATE_CHECK;

    try {
      process.env.LIT_NX_UPDATE_CACHE_PATH = cacheFile;
      delete process.env.LIT_NX_NO_UPDATE_CHECK;

      fs.writeFileSync(
        cacheFile,
        JSON.stringify({ latestVersion: '0.9.0', checkedAt: Date.now() }),
        'utf8'
      );

      const cached = await checkForUpdates({ currentVersion: '0.3.0' });
      expect(cached.source).toBe('cache');
      expect(cached.latestVersion).toBe('0.9.0');
      expect(cached.updateAvailable).toBe(true);

      process.env.LIT_NX_NO_UPDATE_CHECK = '1';
      const disabled = await checkForUpdates({ currentVersion: '0.3.0' });
      expect(disabled.source).toBe('unavailable');
      expect(disabled.updateAvailable).toBe(false);
    } finally {
      if (prevCache === undefined) delete process.env.LIT_NX_UPDATE_CACHE_PATH;
      else process.env.LIT_NX_UPDATE_CACHE_PATH = prevCache;
      if (prevDisable === undefined) delete process.env.LIT_NX_NO_UPDATE_CHECK;
      else process.env.LIT_NX_NO_UPDATE_CHECK = prevDisable;
    }
  });
});
